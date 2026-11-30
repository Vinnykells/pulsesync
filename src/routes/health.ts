import { Router } from "express";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Math.round((performance.now() - start) * 100) / 100;

    res.json({
      status: "ok",
      service: "pulsesync",
      database: "connected",
      dbLatencyMs,
      slackMode: env.SLACK_WEBHOOK_URL ? "live" : "simulated",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      status: "degraded",
      service: "pulsesync",
      database: "disconnected",
      error: err instanceof Error ? err.message : "Database health check failed",
      timestamp: new Date().toISOString(),
    });
  }
});
