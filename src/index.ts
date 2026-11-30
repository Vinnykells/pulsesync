import { env } from "./config/env";
import { prisma } from "./lib/prisma";
import { createApp } from "./app";

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(
    `[PulseSync] Server running at http://localhost:${env.PORT} (Slack mode: ${
      env.SLACK_WEBHOOK_URL ? "LIVE" : "SIMULATED"
    })`
  );
});

const shutdown = async (signal: string) => {
  console.log(`[PulseSync] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
