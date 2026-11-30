import crypto from "node:crypto";

/**
 * Produces a deterministic SHA-256 hash for idempotency fallback when the
 * caller omits `x-idempotency-key`.
 */
export const computePayloadHash = (
  sourceSlug: string,
  rawBody: Buffer | undefined,
  parsedBody: unknown
): string => {
  const canonical =
    rawBody && rawBody.length > 0
      ? rawBody.toString("utf8")
      : JSON.stringify(sortObjectKeys(parsedBody));

  return crypto
    .createHash("sha256")
    .update(`${sourceSlug}:${canonical}`)
    .digest("hex");
};

/**
 * Computes an HMAC SHA-256 hex digest using the source's secret key.
 */
export const computeHmacSignature = (payload: Buffer | string, secretKey: string): string => {
  return crypto.createHmac("sha256", secretKey).update(payload).digest("hex");
};

/**
 * Constant-time verification for `x-webhook-signature` headers.
 * Accepts either `sha256=<hex>` or a raw `<hex>` digest.
 */
export const verifyHmacSignature = (
  payload: Buffer | string,
  signatureHeader: string,
  secretKey: string
): boolean => {
  const normalized = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) {
    return false;
  }

  const expectedHex = computeHmacSignature(payload, secretKey);
  const actualBuf = Buffer.from(normalized.toLowerCase(), "utf8");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "utf8");

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(actualBuf, expectedBuf);
};

/**
 * Masks sensitive webhook secrets before returning source metadata in list endpoints.
 */
export const maskSecretKey = (secretKey: string): string => {
  if (secretKey.length <= 8) return "••••••••";
  const prefix = secretKey.slice(0, 6);
  const suffix = secretKey.slice(-4);
  return `${prefix}••••${suffix}`;
};

/**
 * Generates a cryptographically strong webhook signing secret.
 */
export const generateSecretKey = (): string => {
  return `whsec_${crypto.randomBytes(24).toString("hex")}`;
};

const sortObjectKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value !== null && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortObjectKeys((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
};
