import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import http from "node:http";
import { after, before, describe, it } from "node:test";

// Use rapid retry backoff during integration tests
process.env.RETRY_BASE_DELAY_MS = "20";

import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { leadPayloadSchema, normalizeLeadPayload } from "../src/schemas/leadSchema";
import {
  computeHmacSignature,
  computePayloadHash,
  verifyHmacSignature,
} from "../src/services/crypto";
import { buildSlackBlockKitPayload } from "../src/services/dispatcher";

const TEST_PREFIX = `test-suite-${Date.now().toString(36)}`;
const KELLSHUB_DEV_SECRET = "whsec_kellshub_dev_secret_2026";

describe("PulseSync Unit Tests", () => {
  it("validates and normalizes a lead payload with budget tiering", () => {
    const parsed = leadPayloadSchema.safeParse({
      name: "  Ada Lovelace  ",
      email: "ADA@AnalyticalEngine.IO",
      company: "Analytical Engine Ltd",
      budget: "$15,000",
      source: "Landing-Page",
    });

    assert.equal(parsed.success, true);
    if (!parsed.success) return;

    const normalized = normalizeLeadPayload(parsed.data, "2026-11-30T10:00:00.000Z");
    assert.equal(normalized.fullName, "Ada Lovelace");
    assert.equal(normalized.firstName, "Ada");
    assert.equal(normalized.lastName, "Lovelace");
    assert.equal(normalized.email, "ada@analyticalengine.io");
    assert.equal(normalized.emailDomain, "analyticalengine.io");
    assert.equal(normalized.budgetUsd, 15000);
    assert.equal(normalized.budgetFormatted, "$15,000");
    assert.equal(normalized.leadTier, "ENTERPRISE");
    assert.equal(normalized.sourceChannel, "landing-page");
  });

  it("rejects malformed lead payloads with structured Zod field errors", () => {
    const parsed = leadPayloadSchema.safeParse({
      name: "A",
      email: "invalid-email",
      budget: -100,
    });

    assert.equal(parsed.success, false);
    if (parsed.success) return;

    const flattened = parsed.error.flatten().fieldErrors;
    assert.ok(flattened.name);
    assert.ok(flattened.email);
    assert.ok(flattened.budget);
  });

  it("verifies HMAC SHA-256 signatures safely and rejects tampered payloads", () => {
    const body = JSON.stringify({ name: "Grace Hopper", email: "grace@navy.mil" });
    const digest = computeHmacSignature(body, KELLSHUB_DEV_SECRET);

    assert.equal(verifyHmacSignature(body, `sha256=${digest}`, KELLSHUB_DEV_SECRET), true);
    assert.equal(verifyHmacSignature(body, digest, KELLSHUB_DEV_SECRET), true);
    assert.equal(verifyHmacSignature(body, "sha256=" + "a".repeat(64), KELLSHUB_DEV_SECRET), false);
    assert.equal(verifyHmacSignature(body + " ", `sha256=${digest}`, KELLSHUB_DEV_SECRET), false);
    assert.equal(verifyHmacSignature(body, "short-bad-sig", KELLSHUB_DEV_SECRET), false);
  });

  it("computes deterministic SHA-256 fallback keys when object key order differs", () => {
    const hashA = computePayloadHash("kellshub-leads", undefined, { a: 1, b: { c: 2, d: 3 } });
    const hashB = computePayloadHash("kellshub-leads", undefined, { b: { d: 3, c: 2 }, a: 1 });
    assert.equal(hashA, hashB);
    assert.equal(hashA.length, 64);
  });

  it("builds valid Slack Block Kit cards from normalized leads", () => {
    const normalized = normalizeLeadPayload(
      leadPayloadSchema.parse({
        name: "Linus Torvalds",
        email: "linus@kernel.org",
        company: "Linux Foundation",
        budget: 5000,
        source: "cli",
      }),
      "2026-11-30T10:00:00.000Z"
    );

    const card = buildSlackBlockKitPayload(
      "KellsHub Lead Capture",
      "lead.captured",
      normalized,
      "evt-123",
      "2026-11-30T10:00:00.000Z"
    );

    assert.ok(card.text.includes("GROWTH"));
    assert.ok(Array.isArray(card.blocks));
    assert.equal(card.blocks[0].type, "header");
  });
});

describe("PulseSync HTTP & PostgreSQL Integration Tests", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await prisma.webhookEvent.deleteMany({
      where: {
        idempotencyKey: {
          startsWith: TEST_PREFIX,
        },
      },
    });
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await prisma.$disconnect();
  });

  it("reports live Neon database connectivity on GET /api/health", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    const body = (await res.json()) as Record<string, unknown>;

    assert.equal(res.status, 200);
    assert.equal(body.status, "ok");
    assert.equal(body.database, "connected");
  });

  it("serves the dark-mode observability UI at /", async () => {
    const res = await fetch(`${baseUrl}/`);
    const html = await res.text();

    assert.equal(res.status, 200);
    assert.ok(html.includes("PulseSync"));
    assert.ok(html.includes("/app.js"));
  });

  it("masks secretKey in GET /api/sources", async () => {
    const res = await fetch(`${baseUrl}/api/sources`);
    const body = (await res.json()) as { sources: Array<Record<string, unknown>> };

    assert.equal(res.status, 200);
    assert.ok(body.sources.length >= 1);
    for (const src of body.sources) {
      assert.equal("secretKey" in src, false);
      assert.equal(typeof src.secretKeyMasked, "string");
    }
  });

  it("rejects invalid Zod payloads with 400 and fieldErrors", async () => {
    const res = await fetch(`${baseUrl}/api/webhooks/ingest/kellshub-leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-idempotency-key": `${TEST_PREFIX}-bad-zod`,
      },
      body: JSON.stringify({ name: "X", email: "not-valid" }),
    });

    const body = (await res.json()) as { code: string; details?: { fieldErrors?: Record<string, unknown> } };
    assert.equal(res.status, 400);
    assert.equal(body.code, "VALIDATION_ERROR");
    assert.ok(body.details?.fieldErrors?.name);
    assert.ok(body.details?.fieldErrors?.email);
  });

  it("rejects invalid HMAC signatures with 401", async () => {
    const res = await fetch(`${baseUrl}/api/webhooks/ingest/kellshub-leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-idempotency-key": `${TEST_PREFIX}-bad-hmac`,
        "x-webhook-signature": "sha256=" + "0".repeat(64),
      },
      body: JSON.stringify({ name: "Jane Doe", email: "jane@example.com" }),
    });

    assert.equal(res.status, 401);
  });

  it("ingests a signed lead webhook and deduplicates replays cleanly", async () => {
    const idempotencyKey = `${TEST_PREFIX}-signed-dedup`;
    const rawPayload = JSON.stringify({
      name: "Kemi Adeyemi",
      email: "Kemi@CloudScale.ng",
      company: "CloudScale",
      budget: 9500,
      source: "integration-test",
    });
    const sig = computeHmacSignature(rawPayload, KELLSHUB_DEV_SECRET);

    const firstRes = await fetch(`${baseUrl}/api/webhooks/ingest/kellshub-leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-idempotency-key": idempotencyKey,
        "x-webhook-signature": `sha256=${sig}`,
      },
      body: rawPayload,
    });

    const firstBody = (await firstRes.json()) as Record<string, unknown>;
    assert.equal(firstRes.status, 201);
    assert.equal(firstBody.status, "PROCESSED");
    assert.equal(firstBody.signatureVerified, true);
    assert.equal(firstBody.attempts, 1);

    const replayRes = await fetch(`${baseUrl}/api/webhooks/ingest/kellshub-leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-idempotency-key": idempotencyKey,
        "x-webhook-signature": `sha256=${sig}`,
      },
      body: rawPayload,
    });

    const replayBody = (await replayRes.json()) as Record<string, unknown>;
    assert.equal(replayRes.status, 200);
    assert.equal(replayBody.status, "DUPLICATE_IGNORED");
    assert.equal(replayBody.duplicateCount, 1);
  });

  it("exhausts 3 backoff attempts on simulated outage and recovers via manual retry", async () => {
    const idempotencyKey = `${TEST_PREFIX}-fail-then-retry`;
    const failRes = await fetch(`${baseUrl}/api/webhooks/ingest/kellshub-leads`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-idempotency-key": idempotencyKey,
        "x-simulate-failure": "true",
      },
      body: JSON.stringify({
        name: "Chidi Nwosu",
        email: "chidi@lagoslabs.io",
        company: "Lagos Labs",
        budget: 12000,
      }),
    });

    const failBody = (await failRes.json()) as {
      status: string;
      eventId: string;
      attempts: number;
    };
    assert.equal(failRes.status, 202);
    assert.equal(failBody.status, "FAILED");
    assert.equal(failBody.attempts, 3);

    const retryRes = await fetch(`${baseUrl}/api/events/${failBody.eventId}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    const retryBody = (await retryRes.json()) as { status: string; attempts: number; success: boolean };
    assert.equal(retryRes.status, 200);
    assert.equal(retryBody.success, true);
    assert.equal(retryBody.status, "PROCESSED");
    assert.equal(retryBody.attempts, 4);
  });
});
