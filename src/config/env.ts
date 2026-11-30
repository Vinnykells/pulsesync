import dotenv from "dotenv";

dotenv.config();

const parsePositiveInt = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? "development",
  PORT: parsePositiveInt(process.env.PORT, 4000),
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  SLACK_WEBHOOK_URL: process.env.SLACK_WEBHOOK_URL?.trim() || "",
  RETRY_BASE_DELAY_MS: parsePositiveInt(process.env.RETRY_BASE_DELAY_MS, 400),
};
