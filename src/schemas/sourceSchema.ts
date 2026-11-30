import { z } from "zod";

const optionalUrlSchema = z
  .union([z.string().trim().url("Must be a valid Slack webhook URL"), z.literal(""), z.null()])
  .optional()
  .transform((value) => (value ? value : null));

export const createSourceSchema = z.object({
  name: z
    .string({ required_error: "Source name is required" })
    .trim()
    .min(2, "Source name must be at least 2 characters")
    .max(100, "Source name must be 100 characters or fewer"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must use lowercase letters, numbers, and hyphens")
    .min(2, "Slug must be at least 2 characters")
    .max(60, "Slug must be 60 characters or fewer")
    .optional(),
  secretKey: z
    .string()
    .trim()
    .min(8, "Secret key must be at least 8 characters")
    .max(128, "Secret key must be 128 characters or fewer")
    .optional(),
  slackWebhookUrl: optionalUrlSchema,
  isActive: z.boolean().optional().default(true),
});

export const updateSourceSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  slackWebhookUrl: optionalUrlSchema,
  isActive: z.boolean().optional(),
});

/**
 * Generates a URL-safe slug from a human-readable webhook source name.
 */
export const slugifySourceName = (name: string): string => {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "webhook-source";
};
