import { createHmac } from "node:crypto";
import { Pool } from "pg";

const PREVIEW_OTP_SEND_WINDOW_MS = 15 * 60_000;
const PREVIEW_OTP_VERIFY_WINDOW_MS = 10 * 60_000;
const PREVIEW_OTP_SEND_LIMIT = 3;
const PREVIEW_OTP_VERIFY_LIMIT = 5;

export const previewOtpTestMode =
  process.env.NODE_ENV === "development" &&
  process.env.PREVIEW_OTP_TEST_MODE === "true";

const previewPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
});

export class PreviewOtpRateLimitError extends Error {
  constructor(readonly scope: "send" | "verify") {
    super(scope === "send"
      ? "Too many OTP requests. Please wait before trying again."
      : "Too many verification attempts. Please request a new code later.");
    this.name = "PreviewOtpRateLimitError";
  }
}

function hashLimitKey(scope: string, key: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required for Preview OTP rate limits");
  return createHmac("sha256", secret)
    .update("preview-otp-rate-limit")
    .update("\0")
    .update(scope)
    .update("\0")
    .update(key)
    .digest("hex");
}

async function incrementRateLimit(
  scope: string,
  key: string,
  windowMs: number,
  limit: number,
  errorScope: "send" | "verify",
  now = new Date(),
): Promise<void> {
  const nextResetAt = new Date(now.getTime() + windowMs);
  const result = await previewPool.query<{ total_hits: number }>(
    `INSERT INTO preview_otp_rate_limits (scope, key_hash, total_hits, reset_at)
     VALUES ($1, $2, 1, $4)
     ON CONFLICT (scope, key_hash) DO UPDATE SET
       total_hits = CASE
         WHEN preview_otp_rate_limits.reset_at <= $3 THEN 1
         ELSE preview_otp_rate_limits.total_hits + 1
       END,
       reset_at = CASE
         WHEN preview_otp_rate_limits.reset_at <= $3 THEN $4
         ELSE preview_otp_rate_limits.reset_at
       END
     RETURNING total_hits`,
    [scope, hashLimitKey(scope, key), now, nextResetAt],
  );

  if (result.rows[0]?.total_hits > limit) {
    throw new PreviewOtpRateLimitError(errorScope);
  }
}

export async function enforcePreviewOtpSendRateLimit(
  phone: string,
  verifiedIp?: string | null,
): Promise<void> {
  const now = new Date();
  if (verifiedIp) {
    await incrementRateLimit(
      "send-ip",
      verifiedIp,
      PREVIEW_OTP_SEND_WINDOW_MS,
      5,
      "send",
      now,
    );
  }
  await incrementRateLimit(
    "send-phone",
    phone,
    PREVIEW_OTP_SEND_WINDOW_MS,
    PREVIEW_OTP_SEND_LIMIT,
    "send",
    now,
  );
}

export async function enforcePreviewOtpVerifyRateLimit(
  phone: string,
  verifiedIp?: string | null,
): Promise<void> {
  const now = new Date();
  if (verifiedIp) {
    await incrementRateLimit(
      "verify-ip",
      verifiedIp,
      PREVIEW_OTP_VERIFY_WINDOW_MS,
      10,
      "verify",
      now,
    );
  }
  await incrementRateLimit(
    "verify-phone",
    phone,
    PREVIEW_OTP_VERIFY_WINDOW_MS,
    PREVIEW_OTP_VERIFY_LIMIT,
    "verify",
    now,
  );
}

export async function savePreviewOtp(
  phone: string,
  codeHash: string,
  expiresAt: Date,
): Promise<void> {
  await previewPool.query(
    `INSERT INTO preview_otp_codes (phone, code_hash, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (phone) DO UPDATE SET
       code_hash = EXCLUDED.code_hash,
       expires_at = EXCLUDED.expires_at,
       created_at = NOW()`,
    [phone, codeHash, expiresAt],
  );
}

export async function consumePreviewOtp(
  phone: string,
  codeHash: string,
  now = new Date(),
): Promise<boolean> {
  const result = await previewPool.query(
    `DELETE FROM preview_otp_codes
     WHERE phone = $1 AND code_hash = $2 AND expires_at > $3
     RETURNING phone`,
    [phone, codeHash, now],
  );
  return result.rowCount === 1;
}

export async function removePreviewOtp(phone: string, codeHash: string): Promise<void> {
  await previewPool.query(
    "DELETE FROM preview_otp_codes WHERE phone = $1 AND code_hash = $2",
    [phone, codeHash],
  );
}

export async function closePreviewOtpPool(): Promise<void> {
  await previewPool.end();
}
