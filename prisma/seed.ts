import { EventStatus, Prisma } from "@prisma/client";
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { LeadPayloadInput, normalizeLeadPayload } from "../src/schemas/leadSchema";

interface SeedEventSpec {
  sourceSlug: string;
  idempotencyKey: string;
  rawPayload: LeadPayloadInput;
  status: EventStatus;
  attempts: number;
  duplicateCount: number;
  errorMessage: string | null;
  minutesAgo: number;
  logs: Array<{
    attemptNumber: number;
    responseStatus: number;
    responseBody: string;
  }>;
}

async function main() {
  console.log("[PulseSync Seed] Seeding webhook sources and sample events...");

  const kellshub = await prisma.webhookSource.upsert({
    where: { slug: "kellshub-leads" },
    update: {
      name: "KellsHub Lead Capture",
      isActive: true,
    },
    create: {
      name: "KellsHub Lead Capture",
      slug: "kellshub-leads",
      secretKey: "whsec_kellshub_dev_secret_2026",
      slackWebhookUrl: null,
      isActive: true,
    },
  });

  const woocommerce = await prisma.webhookSource.upsert({
    where: { slug: "woocommerce-orders" },
    update: {
      name: "WooCommerce Orders",
      isActive: true,
    },
    create: {
      name: "WooCommerce Orders",
      slug: "woocommerce-orders",
      secretKey: "whsec_woo_orders_dev_secret_2026",
      slackWebhookUrl: null,
      isActive: true,
    },
  });

  const sourceMap = new Map<string, string>([
    [kellshub.slug, kellshub.id],
    [woocommerce.slug, woocommerce.id],
  ]);

  const now = Date.now();

  const sampleEvents: SeedEventSpec[] = [
    {
      sourceSlug: "kellshub-leads",
      idempotencyKey: "seed-kells-lead-001",
      rawPayload: {
        name: "Amara Okafor",
        email: "Amara.Okafor@FinStack.io",
        company: "FinStack Africa",
        budget: 18500,
        source: "website-hero-form",
        eventType: "lead.captured",
        notes: "Interested in multi-region API gateway & webhook automation.",
        metadata: { utmCampaign: "q4-backend-launch", page: "/enterprise" },
      },
      status: EventStatus.PROCESSED,
      attempts: 1,
      duplicateCount: 1,
      errorMessage: null,
      minutesAgo: 95,
      logs: [
        {
          attemptNumber: 1,
          responseStatus: 200,
          responseBody:
            "SIMULATED_OK: Slack Block Kit card dispatched (configure SLACK_WEBHOOK_URL for live delivery)",
        },
      ],
    },
    {
      sourceSlug: "kellshub-leads",
      idempotencyKey: "seed-kells-lead-002",
      rawPayload: {
        name: "Daniel Lindqvist",
        email: "daniel@nordicpay.se",
        company: "NordicPay AB",
        budget: 6400,
        source: "pricing-calculator",
        eventType: "lead.captured",
        notes: "Needs automated Slack alerts for failed payment webhooks.",
        metadata: { plan: "growth", region: "eu-north" },
      },
      status: EventStatus.PROCESSED,
      attempts: 2,
      duplicateCount: 0,
      errorMessage: null,
      minutesAgo: 52,
      logs: [
        {
          attemptNumber: 1,
          responseStatus: 503,
          responseBody: "SIMULATED_503: Temporary Slack rate limit",
        },
        {
          attemptNumber: 2,
          responseStatus: 200,
          responseBody:
            "SIMULATED_OK: Slack Block Kit card dispatched (configure SLACK_WEBHOOK_URL for live delivery)",
        },
      ],
    },
    {
      sourceSlug: "woocommerce-orders",
      idempotencyKey: "seed-woo-order-003",
      rawPayload: {
        name: "Sofia Martinez",
        email: "sofia.m@ateliercloud.com",
        company: "Atelier Cloud",
        budget: 12000,
        source: "checkout-webhook",
        eventType: "order.high_value",
        metadata: { orderId: "WOO-89421", currency: "USD" },
      },
      status: EventStatus.FAILED,
      attempts: 3,
      duplicateCount: 0,
      errorMessage: "HTTP 503: SIMULATED_503: Simulated downstream Slack webhook outage",
      minutesAgo: 24,
      logs: [
        {
          attemptNumber: 1,
          responseStatus: 503,
          responseBody: "SIMULATED_503: Downstream Slack webhook timeout",
        },
        {
          attemptNumber: 2,
          responseStatus: 503,
          responseBody: "SIMULATED_503: Downstream Slack webhook timeout",
        },
        {
          attemptNumber: 3,
          responseStatus: 503,
          responseBody: "SIMULATED_503: Downstream Slack webhook timeout",
        },
      ],
    },
    {
      sourceSlug: "kellshub-leads",
      idempotencyKey: "seed-kells-dup-004",
      rawPayload: {
        name: "Marcus Chen",
        email: "marcus@orbitaldata.dev",
        company: "Orbital Data",
        budget: 4200,
        source: "hubspot-sync",
        eventType: "lead.captured",
        metadata: { duplicateOf: "seed-kells-lead-001", blockedAtEdge: true },
      },
      status: EventStatus.DUPLICATE,
      attempts: 0,
      duplicateCount: 0,
      errorMessage: null,
      minutesAgo: 12,
      logs: [],
    },
  ];

  for (const spec of sampleEvents) {
    const sourceId = sourceMap.get(spec.sourceSlug);
    if (!sourceId) continue;

    const existing = await prisma.webhookEvent.findUnique({
      where: { idempotencyKey: spec.idempotencyKey },
      select: { id: true },
    });

    if (existing) {
      continue;
    }

    const createdAt = new Date(now - spec.minutesAgo * 60_000);
    const normalized = normalizeLeadPayload(spec.rawPayload, createdAt.toISOString());

    await prisma.webhookEvent.create({
      data: {
        sourceId,
        idempotencyKey: spec.idempotencyKey,
        eventType: spec.rawPayload.eventType ?? "lead.captured",
        rawPayload: spec.rawPayload as unknown as Prisma.InputJsonValue,
        normalizedPayload: normalized as unknown as Prisma.InputJsonValue,
        status: spec.status,
        attempts: spec.attempts,
        duplicateCount: spec.duplicateCount,
        lastDuplicateAt: spec.duplicateCount > 0 ? new Date(now - 5 * 60_000) : null,
        errorMessage: spec.errorMessage,
        processedAt: spec.status === EventStatus.PROCESSED ? createdAt : null,
        createdAt,
        deliveryLogs:
          spec.logs.length > 0
            ? {
                create: spec.logs.map((log, idx) => ({
                  destination: "SLACK",
                  attemptNumber: log.attemptNumber,
                  responseStatus: log.responseStatus,
                  responseBody: log.responseBody,
                  createdAt: new Date(createdAt.getTime() + idx * 500),
                })),
              }
            : undefined,
      },
    });
  }

  console.log("[PulseSync Seed] Seeded sources: kellshub-leads, woocommerce-orders");
  console.log("[PulseSync Seed] Completed successfully.");
}

main()
  .catch((err) => {
    console.error("[PulseSync Seed] Failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
