import { EventStatus, Prisma } from "@prisma/client";
import { AppError } from "../middleware/errorHandler";
import { prisma } from "../lib/prisma";
import { leadPayloadSchema, NormalizedLead, normalizeLeadPayload } from "../schemas/leadSchema";
import { computePayloadHash, verifyHmacSignature } from "./crypto";
import { dispatchToSlack, SlackBlockKitPayload } from "./dispatcher";

export interface IngestWebhookInput {
  sourceSlug: string;
  rawBody?: Buffer;
  body: unknown;
  idempotencyKeyHeader?: string;
  signatureHeader?: string;
  simulateFailure?: boolean;
}

export type IngestWebhookResult =
  | {
      kind: "DUPLICATE";
      status: "DUPLICATE_IGNORED";
      idempotencyKey: string;
      eventId: string;
      duplicateCount: number;
    }
  | {
      kind: "INGESTED";
      status: EventStatus;
      eventId: string;
      idempotencyKey: string;
      signatureVerified: boolean;
      attempts: number;
      deliveryMode: "LIVE" | "SIMULATED";
      errorMessage: string | null;
      normalizedPayload: NormalizedLead;
      slackPayload: SlackBlockKitPayload;
    };

const recordDuplicateHit = async (idempotencyKey: string): Promise<IngestWebhookResult> => {
  const updated = await prisma.webhookEvent.update({
    where: { idempotencyKey },
    data: {
      duplicateCount: { increment: 1 },
      lastDuplicateAt: new Date(),
    },
    select: {
      id: true,
      idempotencyKey: true,
      duplicateCount: true,
    },
  });

  return {
    kind: "DUPLICATE",
    status: "DUPLICATE_IGNORED",
    idempotencyKey: updated.idempotencyKey,
    eventId: updated.id,
    duplicateCount: updated.duplicateCount,
  };
};

/**
 * Validates, deduplicates, persists, normalizes, and dispatches an incoming webhook.
 */
export const ingestWebhook = async (input: IngestWebhookInput): Promise<IngestWebhookResult> => {
  const source = await prisma.webhookSource.findUnique({
    where: { slug: input.sourceSlug },
  });

  if (!source) {
    throw new AppError(`Webhook source '${input.sourceSlug}' not found`, 404, "SOURCE_NOT_FOUND");
  }

  if (!source.isActive) {
    throw new AppError(`Webhook source '${input.sourceSlug}' is inactive`, 403, "SOURCE_INACTIVE");
  }

  let signatureVerified = false;
  if (input.signatureHeader) {
    const payloadToVerify =
      input.rawBody && input.rawBody.length > 0 ? input.rawBody : JSON.stringify(input.body ?? {});

    if (!verifyHmacSignature(payloadToVerify, input.signatureHeader, source.secretKey)) {
      throw new AppError("Invalid webhook HMAC signature", 401, "INVALID_SIGNATURE");
    }
    signatureVerified = true;
  }

  const trimmedHeaderKey = input.idempotencyKeyHeader?.trim();
  const idempotencyKey =
    trimmedHeaderKey && trimmedHeaderKey.length > 0
      ? trimmedHeaderKey
      : computePayloadHash(source.slug, input.rawBody, input.body);

  const existingEvent = await prisma.webhookEvent.findUnique({
    where: { idempotencyKey },
    select: { id: true },
  });

  if (existingEvent) {
    return recordDuplicateHit(idempotencyKey);
  }

  const parsed = leadPayloadSchema.safeParse(input.body);
  if (!parsed.success) {
    throw new AppError("Webhook payload validation failed", 400, "VALIDATION_ERROR", {
      fieldErrors: parsed.error.flatten().fieldErrors,
      formErrors: parsed.error.flatten().formErrors,
      issues: parsed.error.issues,
    });
  }

  const normalized = normalizeLeadPayload(parsed.data);
  const metadataIndicatesFailure = parsed.data.metadata?.simulateFailure === true;
  const shouldSimulateFailure = Boolean(input.simulateFailure || metadataIndicatesFailure);

  let createdEvent;
  try {
    createdEvent = await prisma.webhookEvent.create({
      data: {
        sourceId: source.id,
        idempotencyKey,
        eventType: normalized.eventType,
        rawPayload: input.body as Prisma.InputJsonValue,
        normalizedPayload: normalized as unknown as Prisma.InputJsonValue,
        status: EventStatus.PENDING,
        attempts: 0,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return recordDuplicateHit(idempotencyKey);
    }
    throw err;
  }

  const dispatchResult = await dispatchToSlack(createdEvent, source, normalized, {
    simulateFailure: shouldSimulateFailure,
  });

  return {
    kind: "INGESTED",
    status: dispatchResult.status,
    eventId: createdEvent.id,
    idempotencyKey,
    signatureVerified,
    attempts: dispatchResult.attempts,
    deliveryMode: dispatchResult.mode,
    errorMessage: dispatchResult.errorMessage,
    normalizedPayload: normalized,
    slackPayload: dispatchResult.slackPayload,
  };
};
