import { DeliveryLog, EventStatus } from "@prisma/client";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { NormalizedLead } from "../schemas/leadSchema";

export interface SlackBlockKitPayload {
  text: string;
  blocks: Array<Record<string, unknown>>;
}

export interface DispatchOptions {
  baseDelayMs?: number;
  maxAttempts?: number;
  simulateFailure?: boolean;
}

export interface DispatchResult {
  success: boolean;
  status: EventStatus;
  attempts: number;
  errorMessage: string | null;
  mode: "LIVE" | "SIMULATED";
  slackPayload: SlackBlockKitPayload;
  deliveryLogs: DeliveryLog[];
}

interface HttpDispatchOutcome {
  ok: boolean;
  status: number;
  body: string;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const truncate = (text: string, maxLength = 800): string =>
  text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;

/**
 * Formats a normalized lead event into a Slack Block Kit card with
 * structured fields for Lead Name, Email, Company, Budget/Value, Source, and Timestamp.
 */
export const buildSlackBlockKitPayload = (
  sourceName: string,
  eventType: string,
  lead: NormalizedLead,
  eventId: string,
  timestampIso: string
): SlackBlockKitPayload => {
  const tierBadge =
    lead.leadTier === "ENTERPRISE"
      ? "ENTERPRISE"
      : lead.leadTier === "GROWTH"
        ? "GROWTH"
        : "STARTER";

  const blocks: Array<Record<string, unknown>> = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `PulseSync Lead Alert — ${sourceName}`,
        emoji: true,
      },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Lead Name:*\n${lead.fullName}` },
        { type: "mrkdwn", text: `*Email:*\n${lead.email}` },
        { type: "mrkdwn", text: `*Company:*\n${lead.company}` },
        { type: "mrkdwn", text: `*Budget / Value:*\n${lead.budgetFormatted} (${tierBadge})` },
        { type: "mrkdwn", text: `*Source:*\n${sourceName} • \`${lead.sourceChannel}\`` },
        { type: "mrkdwn", text: `*Timestamp:*\n${timestampIso}` },
      ],
    },
  ];

  if (lead.notes) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Notes:*\n${lead.notes}`,
      },
    });
  }

  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: `Event ID: \`${eventId}\` | Type: \`${eventType}\` | Domain: \`${lead.emailDomain}\``,
      },
    ],
  });

  return {
    text: `New ${tierBadge} lead: ${lead.fullName} (${lead.company}) — ${lead.budgetFormatted}`,
    blocks,
  };
};

const sendSlackAttempt = async (
  targetUrl: string | null,
  payload: SlackBlockKitPayload,
  simulateFailure: boolean
): Promise<HttpDispatchOutcome> => {
  if (simulateFailure) {
    return {
      ok: false,
      status: 503,
      body: "SIMULATED_503: Simulated downstream Slack webhook outage",
    };
  }

  if (!targetUrl) {
    return {
      ok: true,
      status: 200,
      body: "SIMULATED_OK: Slack Block Kit payload logged (configure SLACK_WEBHOOK_URL for live delivery)",
    };
  }

  try {
    const response = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });

    const responseText = truncate(await response.text().catch(() => ""));
    return {
      ok: response.ok,
      status: response.status,
      body: responseText || (response.ok ? "ok" : response.statusText),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network request failed";
    return {
      ok: false,
      status: 502,
      body: truncate(`NETWORK_ERROR: ${message}`),
    };
  }
};

/**
 * Dispatches a normalized webhook event to Slack with up to 3 attempts
 * using exponential backoff, persisting a DeliveryLog row per attempt.
 */
export const dispatchToSlack = async (
  event: { id: string; eventType: string; attempts: number; createdAt: Date },
  source: { name: string; slug: string; slackWebhookUrl: string | null },
  lead: NormalizedLead,
  options: DispatchOptions = {}
): Promise<DispatchResult> => {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? env.RETRY_BASE_DELAY_MS;
  const simulateFailure = Boolean(options.simulateFailure);
  const targetUrl = source.slackWebhookUrl?.trim() || env.SLACK_WEBHOOK_URL || null;
  const mode: "LIVE" | "SIMULATED" = targetUrl && !simulateFailure ? "LIVE" : "SIMULATED";

  const slackPayload = buildSlackBlockKitPayload(
    source.name,
    event.eventType,
    lead,
    event.id,
    event.createdAt.toISOString()
  );

  const deliveryLogs: DeliveryLog[] = [];
  let lastError: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      const backoffMs = baseDelayMs * Math.pow(2, attempt - 2);
      await sleep(backoffMs);
    }

    const attemptNumber = event.attempts + attempt;
    const outcome = await sendSlackAttempt(targetUrl, slackPayload, simulateFailure);

    const log = await prisma.deliveryLog.create({
      data: {
        eventId: event.id,
        destination: "SLACK",
        attemptNumber,
        responseStatus: outcome.status,
        responseBody: outcome.body,
      },
    });
    deliveryLogs.push(log);

    if (outcome.ok) {
      await prisma.webhookEvent.update({
        where: { id: event.id },
        data: {
          status: EventStatus.PROCESSED,
          attempts: attemptNumber,
          errorMessage: null,
          processedAt: new Date(),
        },
      });

      return {
        success: true,
        status: EventStatus.PROCESSED,
        attempts: attemptNumber,
        errorMessage: null,
        mode,
        slackPayload,
        deliveryLogs,
      };
    }

    lastError = `HTTP ${outcome.status}: ${outcome.body}`;
  }

  const totalAttempts = event.attempts + maxAttempts;
  await prisma.webhookEvent.update({
    where: { id: event.id },
    data: {
      status: EventStatus.FAILED,
      attempts: totalAttempts,
      errorMessage: lastError,
    },
  });

  return {
    success: false,
    status: EventStatus.FAILED,
    attempts: totalAttempts,
    errorMessage: lastError,
    mode,
    slackPayload,
    deliveryLogs,
  };
};
