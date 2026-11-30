# PulseSync — API & Webhook Data Integration Engine

**PulseSync** is a production-grade backend middleware service and real-time observability dashboard built with **Node.js, Express.js, TypeScript, PostgreSQL (Neon), Prisma ORM, and Zod**.

It ingests raw webhook payloads (inbound leads, checkout events, CRM triggers), verifies optional HMAC SHA-256 signatures, enforces PostgreSQL-backed idempotency deduplication, validates and normalizes payloads with Zod, and dispatches formatted **Slack Block Kit** cards with exponential backoff retries and full delivery audit logging.

---

## Architecture

```mermaid
flowchart LR
    Client["Upstream Webhook Sender\n(Forms / CRM / WooCommerce)"] -->|"POST /api/webhooks/ingest/:slug"| Limiter["Express Rate Limiter\n& Raw Body Capture"]
    Limiter --> Auth["Source Lookup & Optional\nHMAC SHA-256 Verification"]
    Auth --> Dedup["Idempotency Check\nx-idempotency-key / SHA-256"]
    Dedup -->|"Key Exists"| DupResp["200 OK\nDUPLICATE_IGNORED"]
    Dedup -->|"New Key"| Zod["Zod Schema Validation\n& Field Normalization"]
    Zod -->|"Invalid"| BadReq["400 Bad Request\nField Errors"]
    Zod -->|"Valid"| DB[("Neon PostgreSQL\nWebhookEvent")]
    DB --> Dispatcher["Slack Block Kit Dispatcher\n(3x Exponential Backoff)"]
    Dispatcher -->|"Log Every Attempt"| Logs[("PostgreSQL\nDeliveryLog")]
    Dispatcher -->|"LIVE or SIMULATED"| Slack["Slack Incoming Webhook"]
    UI["Dark-Mode Console\n(/)"] -->|"Poll / Simulate / Retry"| API["REST API\n/api/events & /api/sources"]
    API --> DB
```

### Request Lifecycle (`POST /api/webhooks/ingest/:sourceSlug`)

```mermaid
sequenceDiagram
    participant Caller
    participant Express as PulseSync API
    participant PG as Neon PostgreSQL
    participant Slack as Slack Dispatcher

    Caller->>Express: POST /api/webhooks/ingest/kellshub-leads
    Express->>PG: Find active WebhookSource by slug
    Express->>Express: Verify optional x-webhook-signature (timingSafeEqual)
    Express->>PG: Check x-idempotency-key (or deterministic SHA-256 hash)
    alt Duplicate Key Found
        PG-->>Express: Existing WebhookEvent
        Express->>PG: Increment duplicateCount
        Express-->>Caller: 200 OK { status: "DUPLICATE_IGNORED" }
    else Unique Event
        Express->>Express: Validate & normalize via Zod (leadSchema.ts)
        Express->>PG: Insert WebhookEvent (PENDING)
        loop Up to 3 attempts (exponential backoff)
            Express->>Slack: Send Slack Block Kit Card
            Express->>PG: Record DeliveryLog (attemptNumber, status, body)
        end
        Express->>PG: Update WebhookEvent (PROCESSED or FAILED)
        Express-->>Caller: 201 Created (PROCESSED) / 202 Accepted (FAILED)
    end
```

---

## Features & Engineering Highlights

- **PostgreSQL-Enforced Idempotency (`@unique` + `P2002` guard):** Prevents duplicate side effects via `x-idempotency-key` or a deterministic key-order-independent SHA-256 hash of the payload, safely handling concurrent duplicate bursts at the database constraint level.
- **HMAC SHA-256 Signature Verification:** Constant-time verification (`crypto.timingSafeEqual`) against the raw request buffer and `WebhookSource.secretKey` when `x-webhook-signature` is supplied (`sha256=<hex>` or raw `<hex>`).
- **Zod Schema Validation & Normalization:** Validates inbound fields (`name`, `email`, `company`, `budget`, `source`, `metadata`) and transforms raw payloads into enriched canonical records (`emailDomain`, formatted USD budget, `leadTier`: `STARTER` / `GROWTH` / `ENTERPRISE`).
- **Slack Block Kit Dispatch & Exponential Backoff:** Formats leads into structured Slack Block Kit cards and retries failed deliveries up to 3 times with exponential backoff, writing an immutable `DeliveryLog` row per attempt. Works out-of-the-box in `SIMULATED` mode when `SLACK_WEBHOOK_URL` is blank.
- **Rate Limiting & Security Hygiene:** Express rate limiting on ingestion and management routes, Helmet security headers, and automatic secret masking (`whsec_••••2026`) across read endpoints.
- **Dark-Mode Observability & Simulator Console (`/`):** Live KPI cards, one-click `"Simulate Incoming Lead"` & scenario testing (Valid Lead, Invalid Zod, Duplicate Key, Simulated Slack Outage, Valid/Invalid HMAC), payload inspection modal, and manual retry controls.

---

## Project Structure

```text
pulsesync/
├── prisma/
│   ├── schema.prisma          # WebhookSource, WebhookEvent, DeliveryLog models
│   └── seed.ts                # Seeds KellsHub Lead Capture, WooCommerce Orders & sample logs
├── public/
│   ├── index.html             # Dark-mode observability & simulator UI (Tailwind CDN)
│   └── app.js                 # Client-side Web Crypto HMAC signing, polling, modal & filters
├── src/
│   ├── config/env.ts          # Environment variable parsing
│   ├── lib/prisma.ts          # PrismaClient singleton
│   ├── middleware/
│   │   ├── errorHandler.ts    # AppError & malformed JSON handling
│   │   └── rateLimiter.ts     # express-rate-limit policies
│   ├── routes/
│   │   ├── events.ts          # GET /api/events, GET /api/events/:id, POST /api/events/:id/retry
│   │   ├── health.ts          # GET /api/health (Neon DB ping + latency)
│   │   ├── sources.ts         # GET/POST/PATCH /api/sources
│   │   └── webhooks.ts        # POST /api/webhooks/ingest/:sourceSlug
│   ├── schemas/
│   │   ├── leadSchema.ts      # Zod validation + payload normalization
│   │   └── sourceSchema.ts    # Source creation/update schemas
│   ├── services/
│   │   ├── crypto.ts          # SHA-256 hashing, HMAC signing & timingSafeEqual verification
│   │   ├── dispatcher.ts      # Slack Block Kit builder & 3x exponential backoff dispatcher
│   │   └── ingestion.ts       # Core ingestion pipeline orchestration
│   ├── app.ts                 # Express app factory (testable without binding port)
│   └── index.ts               # HTTP server entrypoint + graceful shutdown
├── tests/
│   └── pulsesync.test.ts      # Unit + live Neon PostgreSQL integration tests
├── .env.example
├── package.json
└── tsconfig.json
```

---

## Local Setup

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Configure environment variables:**

   Copy `.env.example` to `.env` and paste your Neon (or local/Supabase) PostgreSQL URI:

   ```env
   PORT=4000
   DATABASE_URL="postgresql://neondb_owner:your_password@ep-your-endpoint.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
   SLACK_WEBHOOK_URL=""
   ```

3. **Generate Prisma Client, push schema, and seed data:**

   ```bash
   npx prisma generate
   npx prisma db push
   npx prisma db seed
   ```

4. **Start the development server:**

   ```bash
   npm run dev
   ```

   Open [http://localhost:4000](http://localhost:4000) to access the PulseSync developer console.

5. **Run automated tests & production build:**

   ```bash
   npm test
   npm run typecheck
   npm run build
   npm start
   ```

---

## API Reference & `curl` Examples

### 1. Ingest a Valid Lead Webhook

```bash
curl -X POST http://localhost:4000/api/webhooks/ingest/kellshub-leads \
  -H "Content-Type: application/json" \
  -H "x-idempotency-key: demo-lead-1001" \
  -d '{
    "name": "Amara Okafor",
    "email": "amara@finstack.io",
    "company": "FinStack Africa",
    "budget": 15000,
    "source": "landing-page",
    "metadata": { "campaign": "launch" }
  }'
```

### 2. Test Duplicate Idempotency Protection (`200 DUPLICATE_IGNORED`)

Re-run the exact same request with the same `x-idempotency-key`:

```bash
curl -X POST http://localhost:4000/api/webhooks/ingest/kellshub-leads \
  -H "Content-Type: application/json" \
  -H "x-idempotency-key: demo-lead-1001" \
  -d '{ "name": "Amara Okafor", "email": "amara@finstack.io" }'
```

### 3. Test Zod Validation Errors (`400 Bad Request`)

```bash
curl -X POST http://localhost:4000/api/webhooks/ingest/kellshub-leads \
  -H "Content-Type: application/json" \
  -d '{ "name": "A", "email": "invalid-email", "budget": -50 }'
```

### 4. Test Optional HMAC SHA-256 Verification

```bash
# Using the seeded dev secret: whsec_kellshub_dev_secret_2026
PAYLOAD='{"name":"Tunde Bakare","email":"tunde@paygrid.africa","budget":8500}'
SIG=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "whsec_kellshub_dev_secret_2026" | awk '{print $2}')

curl -X POST http://localhost:4000/api/webhooks/ingest/kellshub-leads \
  -H "Content-Type: application/json" \
  -H "x-webhook-signature: sha256=$SIG" \
  -d "$PAYLOAD"
```

### 5. List Events, Inspect, Retry, and Manage Sources

```bash
# Live metrics + recent events
curl http://localhost:4000/api/events

# Retry a failed event
curl -X POST http://localhost:4000/api/events/<EVENT_UUID>/retry

# Create a new webhook source
curl -X POST http://localhost:4000/api/sources \
  -H "Content-Type: application/json" \
  -d '{ "name": "HubSpot Inbound", "slug": "hubspot-inbound" }'
```

---

## Deployment (Render / Railway)

- **Build Command:** `npm install && npx prisma generate && npm run build`
- **Start Command:** `npx prisma db push && npm start`
- **Environment Variables:** `DATABASE_URL`, `PORT`, and optional `SLACK_WEBHOOK_URL`
