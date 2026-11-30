import { NextFunction, Request, Response, Router } from "express";
import { webhookIngestLimiter } from "../middleware/rateLimiter";
import { ingestWebhook } from "../services/ingestion";

type RequestWithRawBody = Request & { rawBody?: Buffer };

export const webhooksRouter = Router();

webhooksRouter.post(
  "/ingest/:sourceSlug",
  webhookIngestLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { sourceSlug } = req.params;
      const rawBody = (req as RequestWithRawBody).rawBody;
      const idempotencyKeyHeader = req.header("x-idempotency-key");
      const signatureHeader = req.header("x-webhook-signature");
      const simulateFailure = req.header("x-simulate-failure")?.toLowerCase() === "true";

      const result = await ingestWebhook({
        sourceSlug,
        rawBody,
        body: req.body,
        idempotencyKeyHeader,
        signatureHeader,
        simulateFailure,
      });

      if (result.kind === "DUPLICATE") {
        res.status(200).json({
          status: result.status,
          eventId: result.eventId,
          idempotencyKey: result.idempotencyKey,
          duplicateCount: result.duplicateCount,
          message: "Duplicate idempotency key detected; side effects skipped.",
        });
        return;
      }

      const httpStatus = result.status === "PROCESSED" ? 201 : 202;
      res.status(httpStatus).json({
        status: result.status,
        eventId: result.eventId,
        idempotencyKey: result.idempotencyKey,
        signatureVerified: result.signatureVerified,
        attempts: result.attempts,
        deliveryMode: result.deliveryMode,
        errorMessage: result.errorMessage,
        normalizedPayload: result.normalizedPayload,
        slackPayload: result.slackPayload,
      });
    } catch (err) {
      next(err);
    }
  }
);
