import { EventStatus, Prisma } from "@prisma/client";
import { NextFunction, Request, Response, Router } from "express";
import { prisma } from "../lib/prisma";
import { AppError } from "../middleware/errorHandler";
import { apiLimiter } from "../middleware/rateLimiter";
import { NormalizedLead } from "../schemas/leadSchema";
import { maskSecretKey } from "../services/crypto";
import { dispatchToSlack } from "../services/dispatcher";

export const eventsRouter = Router();

const VALID_STATUSES = new Set<string>(Object.values(EventStatus));

const computeMetrics = async () => {
  const [grouped, duplicateSum, deliveryAttempts] = await Promise.all([
    prisma.webhookEvent.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.webhookEvent.aggregate({
      _sum: { duplicateCount: true },
    }),
    prisma.deliveryLog.count(),
  ]);

  const counts: Record<EventStatus, number> = {
    PENDING: 0,
    PROCESSED: 0,
    FAILED: 0,
    DUPLICATE: 0,
  };

  for (const row of grouped) {
    counts[row.status] = row._count._all;
  }

  const duplicateHits = duplicateSum._sum.duplicateCount ?? 0;
  const uniqueEvents =
    counts.PENDING + counts.PROCESSED + counts.FAILED + counts.DUPLICATE;

  return {
    totalIngested: uniqueEvents + duplicateHits,
    uniqueEvents,
    processed: counts.PROCESSED,
    failed: counts.FAILED,
    pending: counts.PENDING,
    duplicatesBlocked: counts.DUPLICATE + duplicateHits,
    totalDeliveryAttempts: deliveryAttempts,
  };
};

eventsRouter.get(
  "/",
  apiLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const statusParam = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
      const sourceSlug = typeof req.query.sourceSlug === "string" ? req.query.sourceSlug.trim() : "";
      const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
      const rawLimit = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 50;

      const where: Prisma.WebhookEventWhereInput = {};
      if (statusParam && statusParam !== "ALL") {
        if (!VALID_STATUSES.has(statusParam)) {
          throw new AppError(`Invalid status filter '${statusParam}'`, 400, "INVALID_FILTER");
        }
        where.status = statusParam as EventStatus;
      }

      if (sourceSlug && sourceSlug !== "ALL") {
        where.source = { slug: sourceSlug };
      }

      if (search) {
        where.OR = [
          { idempotencyKey: { contains: search, mode: "insensitive" } },
          { eventType: { contains: search, mode: "insensitive" } },
          { errorMessage: { contains: search, mode: "insensitive" } },
          { source: { name: { contains: search, mode: "insensitive" } } },
        ];
      }

      const [events, metrics] = await Promise.all([
        prisma.webhookEvent.findMany({
          where,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            source: {
              select: {
                id: true,
                name: true,
                slug: true,
                isActive: true,
              },
            },
            deliveryLogs: {
              orderBy: { attemptNumber: "desc" },
            },
          },
        }),
        computeMetrics(),
      ]);

      res.json({
        metrics,
        events,
        count: events.length,
      });
    } catch (err) {
      next(err);
    }
  }
);

eventsRouter.get(
  "/:id",
  apiLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const event = await prisma.webhookEvent.findUnique({
        where: { id: req.params.id },
        include: {
          source: true,
          deliveryLogs: {
            orderBy: { attemptNumber: "asc" },
          },
        },
      });

      if (!event) {
        throw new AppError("Webhook event not found", 404, "EVENT_NOT_FOUND");
      }

      const { secretKey, ...safeSource } = event.source;
      res.json({
        event: {
          ...event,
          source: {
            ...safeSource,
            secretKeyMasked: maskSecretKey(secretKey),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

eventsRouter.post(
  "/:id/retry",
  apiLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const event = await prisma.webhookEvent.findUnique({
        where: { id: req.params.id },
        include: { source: true },
      });

      if (!event) {
        throw new AppError("Webhook event not found", 404, "EVENT_NOT_FOUND");
      }

      if (event.status === EventStatus.PROCESSED) {
        throw new AppError("Webhook event has already been processed", 409, "ALREADY_PROCESSED");
      }

      if (event.status === EventStatus.DUPLICATE) {
        throw new AppError("Duplicate events cannot be dispatched", 409, "DUPLICATE_NOT_RETRYABLE");
      }

      const normalizedLead = event.normalizedPayload as unknown as NormalizedLead;
      const simulateFailure = req.body?.simulateFailure === true;

      const dispatchResult = await dispatchToSlack(event, event.source, normalizedLead, {
        simulateFailure,
      });

      const updatedEvent = await prisma.webhookEvent.findUnique({
        where: { id: event.id },
        include: {
          source: {
            select: {
              id: true,
              name: true,
              slug: true,
              isActive: true,
            },
          },
          deliveryLogs: {
            orderBy: { attemptNumber: "desc" },
          },
        },
      });

      res.status(dispatchResult.success ? 200 : 502).json({
        status: dispatchResult.status,
        success: dispatchResult.success,
        attempts: dispatchResult.attempts,
        deliveryMode: dispatchResult.mode,
        errorMessage: dispatchResult.errorMessage,
        slackPayload: dispatchResult.slackPayload,
        event: updatedEvent,
      });
    } catch (err) {
      next(err);
    }
  }
);
