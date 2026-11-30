import { Prisma } from "@prisma/client";
import { NextFunction, Request, Response, Router } from "express";
import { prisma } from "../lib/prisma";
import { AppError } from "../middleware/errorHandler";
import { apiLimiter } from "../middleware/rateLimiter";
import { createSourceSchema, slugifySourceName, updateSourceSchema } from "../schemas/sourceSchema";
import { generateSecretKey, maskSecretKey } from "../services/crypto";

export const sourcesRouter = Router();

sourcesRouter.get(
  "/",
  apiLimiter,
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const sources = await prisma.webhookSource.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          _count: {
            select: { events: true },
          },
        },
      });

      const sanitized = sources.map(({ secretKey, ...rest }) => ({
        ...rest,
        secretKeyMasked: maskSecretKey(secretKey),
        ingestPath: `/api/webhooks/ingest/${rest.slug}`,
      }));

      res.json({ sources: sanitized });
    } catch (err) {
      next(err);
    }
  }
);

sourcesRouter.post(
  "/",
  apiLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = createSourceSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError("Invalid webhook source data", 400, "VALIDATION_ERROR", {
          fieldErrors: parsed.error.flatten().fieldErrors,
          issues: parsed.error.issues,
        });
      }

      const slug = parsed.data.slug ?? slugifySourceName(parsed.data.name);
      const secretKey = parsed.data.secretKey ?? generateSecretKey();

      try {
        const created = await prisma.webhookSource.create({
          data: {
            name: parsed.data.name,
            slug,
            secretKey,
            slackWebhookUrl: parsed.data.slackWebhookUrl ?? null,
            isActive: parsed.data.isActive,
          },
        });

        res.status(201).json({
          source: {
            ...created,
            secretKeyMasked: maskSecretKey(created.secretKey),
            ingestPath: `/api/webhooks/ingest/${created.slug}`,
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          throw new AppError(`A webhook source with slug '${slug}' already exists`, 409, "SLUG_CONFLICT");
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  }
);

sourcesRouter.patch(
  "/:id",
  apiLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = updateSourceSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError("Invalid source update payload", 400, "VALIDATION_ERROR", {
          fieldErrors: parsed.error.flatten().fieldErrors,
          issues: parsed.error.issues,
        });
      }

      const existing = await prisma.webhookSource.findUnique({
        where: { id: req.params.id },
      });

      if (!existing) {
        throw new AppError("Webhook source not found", 404, "SOURCE_NOT_FOUND");
      }

      const updated = await prisma.webhookSource.update({
        where: { id: req.params.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.slackWebhookUrl !== undefined
            ? { slackWebhookUrl: parsed.data.slackWebhookUrl }
            : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        },
      });

      const { secretKey, ...safeSource } = updated;
      res.json({
        source: {
          ...safeSource,
          secretKeyMasked: maskSecretKey(secretKey),
          ingestPath: `/api/webhooks/ingest/${safeSource.slug}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
