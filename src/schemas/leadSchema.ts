import { z } from "zod";

const budgetSchema = z
  .union([z.number(), z.string()])
  .optional()
  .transform((val, ctx) => {
    if (val === undefined || val === null || val === "") {
      return undefined;
    }

    if (typeof val === "number") {
      if (!Number.isFinite(val) || val < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Budget must be a non-negative number",
        });
        return z.NEVER;
      }
      return Math.round(val * 100) / 100;
    }

    const cleaned = val.replace(/[$,\s]/g, "");
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Budget must be a valid non-negative amount",
      });
      return z.NEVER;
    }
    return Math.round(parsed * 100) / 100;
  });

export const leadPayloadSchema = z.object({
  name: z
    .string({ required_error: "Lead name is required" })
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(120, "Name must be 120 characters or fewer"),
  email: z
    .string({ required_error: "Email is required" })
    .trim()
    .email("Must be a valid email address")
    .max(254, "Email must be 254 characters or fewer"),
  company: z
    .string()
    .trim()
    .min(1, "Company cannot be blank")
    .max(120, "Company must be 120 characters or fewer")
    .optional(),
  budget: budgetSchema,
  source: z
    .string()
    .trim()
    .min(1, "Source cannot be blank")
    .max(80, "Source must be 80 characters or fewer")
    .optional()
    .default("webhook"),
  eventType: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .default("lead.captured"),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(1000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

export type LeadPayloadInput = z.infer<typeof leadPayloadSchema>;

export interface NormalizedLead {
  fullName: string;
  firstName: string;
  lastName: string | null;
  email: string;
  emailDomain: string;
  company: string;
  budgetUsd: number | null;
  budgetFormatted: string;
  leadTier: "ENTERPRISE" | "GROWTH" | "STARTER";
  sourceChannel: string;
  eventType: string;
  phone: string | null;
  notes: string | null;
  metadata: Record<string, unknown>;
  receivedAt: string;
}

const formatUsd = (amount: number | undefined): string => {
  if (amount === undefined) return "Not specified";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
};

const classifyLeadTier = (budget: number | undefined): "ENTERPRISE" | "GROWTH" | "STARTER" => {
  if (budget !== undefined && budget >= 10000) return "ENTERPRISE";
  if (budget !== undefined && budget >= 2500) return "GROWTH";
  return "STARTER";
};

/**
 * Normalizes validated webhook lead fields into a uniform canonical schema
 * before persistence and downstream Slack Block Kit formatting.
 */
export const normalizeLeadPayload = (
  lead: LeadPayloadInput,
  receivedAt = new Date().toISOString()
): NormalizedLead => {
  const nameParts = lead.name.split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] ?? lead.name;
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : null;
  const normalizedEmail = lead.email.toLowerCase();
  const emailDomain = normalizedEmail.split("@")[1] ?? "";

  return {
    fullName: lead.name,
    firstName,
    lastName,
    email: normalizedEmail,
    emailDomain,
    company: lead.company ?? "Independent",
    budgetUsd: lead.budget ?? null,
    budgetFormatted: formatUsd(lead.budget),
    leadTier: classifyLeadTier(lead.budget),
    sourceChannel: lead.source.toLowerCase(),
    eventType: lead.eventType,
    phone: lead.phone ?? null,
    notes: lead.notes ?? null,
    metadata: lead.metadata ?? {},
    receivedAt,
  };
};
