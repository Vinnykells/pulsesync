import rateLimit from "express-rate-limit";

/**
 * Protects webhook ingestion endpoints from burst flooding while returning
 * standard RateLimit-* headers to upstream callers.
 */
export const webhookIngestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many webhook requests",
    code: "RATE_LIMIT_EXCEEDED",
    retryAfterSeconds: 60,
  },
});

/**
 * General API rate limiter for dashboard reads, source management, and manual retries.
 */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many API requests",
    code: "RATE_LIMIT_EXCEEDED",
    retryAfterSeconds: 60,
  },
});
