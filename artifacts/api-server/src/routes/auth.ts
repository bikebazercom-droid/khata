/**
 * Phone OTP authentication routes.
 *
 * These are intentionally public (no requireAuth middleware). They either
 * issue a session or verify identity.
 *
 * OTPs are only usable after the selected delivery provider accepts delivery.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { eq, and, gt, inArray, lt } from "drizzle-orm";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { supabaseProjectUrl } from "../../../../config/public-auth.json";
import {
  db,
  otpCodesTable,
  appUsersTable,
  userLoginEventsTable,
  userPresenceTable,
  adminOtpConfigTable,
  businessesTable,
  workerPartyAssignmentsTable,
  partiesTable,
} from "@workspace/db";
import { ExchangeSupabaseSessionBody, GoogleSignInBody, SendPhoneOtpBody } from "@workspace/api-zod";
import {
  clearFirebaseSession,
  clearGoogleSession,
  clearSupabaseSession,
  getOrCreatePhoneUser,
  getOrCreateFirebaseUser,
  getOrCreateGoogleUser,
  getOrCreateSupabaseUser,
  issuePhoneSession,
  issueFirebaseSession,
  issueGoogleSession,
  issueSupabaseSession,
  clearPhoneSession,
  isNativeWebViewSessionExchange,
  requireAuth,
  type AuthenticatedRequest,
} from "../middlewares/requireAuth";
import { ensureSmsReady, sendOtpSms, SmsGatewayError } from "../services/sms";
import { ensureWhatsAppReady, sendOtpWhatsApp, WhatsAppGatewayError } from "../services/whatsapp";
import { clientIp } from "../middlewares/ipBlock";
import { deviceDescription, recordFailedLoginAttempt } from "../lib/authTelemetry";
import { normalizeBdPhone } from "../lib/bdPhone";
import { normalizeOtpCode, OTP_VALIDITY_MS } from "../lib/otp";
import { verifyFirebaseIdToken } from "../lib/firebaseAuth";
import { verifyGoogleIdToken } from "../lib/googleAuth";
import { PostgresRateLimitStore } from "../lib/postgresRateLimitStore";
import { isDuplicateKeyError } from "../lib/mysqlHelpers";
import {
  getNormalizedOtpPhoneRateLimitKey,
  getVerifiedOtpIpRateLimitKey,
  shouldSkipOtpIpRateLimit,
} from "../lib/otpRateLimitKeys";
import {
  consumePreviewOtp,
  enforcePreviewOtpSendRateLimit,
  enforcePreviewOtpVerifyRateLimit,
  PreviewOtpRateLimitError,
  previewOtpTestMode,
  removePreviewOtp,
  savePreviewOtp,
} from "../lib/previewOtp";

const router: IRouter = Router();

router.post("/auth/firebase/session", rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
}), async (req: Request, res: Response): Promise<void> => {
  const idToken = typeof req.body?.idToken === "string" ? req.body.idToken : "";
  if (!idToken || idToken.length > 10_000) {
    res.status(400).json({ error: "A valid Firebase ID token is required" });
    return;
  }

  let identity;
  try {
    identity = await verifyFirebaseIdToken(idToken);
  } catch (error) {
    req.log?.error({ err: error }, "Firebase token verification unavailable");
    res.status(503).json({ error: "Google sign-in verification is temporarily unavailable" });
    return;
  }
  if (!identity) {
    res.status(401).json({ error: "Firebase identity is invalid or its email is not verified" });
    return;
  }

  try {
    const user = await getOrCreateFirebaseUser(identity.uid, identity.email, identity.displayName);
    if (user.workerAccessDeletedAt || user.status !== "active") {
      res.status(403).json({ error: "Account suspended or access removed" });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.update(appUsersTable).set({ lastLogin: new Date() })
        .where(eq(appUsersTable.id, user.id));
      await tx.insert(userLoginEventsTable).values({
        userId: user.id,
        ip: clientIp(req),
        device: deviceDescription(req),
        authMethod: "firebase",
        source: req.get("x-client-platform") === "mobile" ? "mobile" : "web",
      });
    });
    issueFirebaseSession(res, {
      userId: user.id,
      businessId: user.businessId,
      firebaseUid: identity.uid,
      sessionVersion: user.phoneSessionVersion,
    });
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("matches multiple accounts") || message.includes("already linked")) {
      res.status(409).json({ error: message });
      return;
    }
    throw error;
  }
});

router.post("/auth/google", rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
}), async (req: Request, res: Response): Promise<void> => {
  const parsed = GoogleSignInBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid Google credential is required" });
    return;
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    res.status(503).json({ error: "Google sign-in is not configured on the server" });
    return;
  }

  let identity;
  try {
    identity = await verifyGoogleIdToken(parsed.data.credential, clientId);
  } catch {
    req.log?.warn("Google ID token verification failed");
    res.status(401).json({ error: "Google sign-in could not verify this account. Please try again." });
    return;
  }
  if (!identity) {
    res.status(401).json({ error: "Google account is unverified or the sign-in token is invalid." });
    return;
  }

  try {
    const user = await getOrCreateGoogleUser(identity.sub, identity.email, identity.displayName);
    if (user.workerAccessDeletedAt || user.status !== "active") {
      res.status(403).json({ error: "Account suspended or access removed" });
      return;
    }

    const [business] = await db.select({ name: businessesTable.name })
      .from(businessesTable).where(eq(businessesTable.id, user.businessId)).limit(1);
    await db.transaction(async (tx) => {
      await tx.update(appUsersTable).set({ lastLogin: new Date() })
        .where(eq(appUsersTable.id, user.id));
      await tx.insert(userLoginEventsTable).values({
        userId: user.id,
        ip: clientIp(req),
        device: deviceDescription(req),
        authMethod: "google",
        source: req.get("x-client-platform") === "mobile" ? "mobile" : "web",
      });
    });
    issueGoogleSession(res, {
      userId: user.id,
      businessId: user.businessId,
      googleSub: identity.sub,
      sessionVersion: user.phoneSessionVersion,
    });
    res.json({
      success: true,
      user: {
        userId: user.id,
        email: user.verifiedEmail ?? identity.email,
        displayName: user.displayName,
        role: user.role,
        businessId: user.businessId,
        businessName: business?.name ?? "",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("matches multiple accounts") || message.includes("already linked")) {
      res.status(409).json({ error: message });
      return;
    }
    if (message.includes("deleted and cannot be restored")) {
      res.status(403).json({ error: message });
      return;
    }
    if (isDuplicateKeyError(error)) {
      res.status(409).json({ error: "This Google account is already linked to another user." });
      return;
    }
    throw error;
  }
});

router.post("/auth/supabase/session", rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
}), async (req: Request, res: Response): Promise<void> => {
  const parsed = ExchangeSupabaseSessionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid Supabase access token is required" });
    return;
  }
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim() || supabaseProjectUrl;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !anonKey) {
    res.status(503).json({ error: "Supabase sign-in is not configured" });
    return;
  }

  let providerResponse: globalThis.Response;
  try {
    providerResponse = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${parsed.data.accessToken}`,
      },
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) {
    req.log?.error({ err: error }, "Supabase identity verification unavailable");
    res.status(503).json({ error: "Supabase sign-in verification is temporarily unavailable" });
    return;
  }
  if (!providerResponse.ok) {
    res.status(401).json({ error: "Supabase identity is invalid" });
    return;
  }

  const identity = await providerResponse.json() as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    identities?: Array<{
      provider?: string;
      identity_data?: { email?: string; email_verified?: boolean };
    }>;
    user_metadata?: { full_name?: string; name?: string };
  };
  const email = identity.email?.trim().toLowerCase();
  const isGoogleIdentity = identity.identities?.some((item) =>
    item.provider === "google"
    && item.identity_data?.email_verified === true
    && item.identity_data.email?.trim().toLowerCase() === email
  );
  if (!identity.id || !email || !identity.email_confirmed_at || !isGoogleIdentity) {
    res.status(401).json({ error: "A verified Google identity is required" });
    return;
  }

  try {
    const user = await getOrCreateSupabaseUser(
      identity.id,
      email,
      identity.user_metadata?.full_name || identity.user_metadata?.name,
    );
    if (user.workerAccessDeletedAt || user.status !== "active") {
      res.status(403).json({ error: "Account suspended or access removed" });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.update(appUsersTable).set({ lastLogin: new Date() })
        .where(eq(appUsersTable.id, user.id));
      await tx.insert(userLoginEventsTable).values({
        userId: user.id,
        ip: clientIp(req),
        device: deviceDescription(req),
        authMethod: "supabase",
        source: req.get("x-client-platform") === "mobile" ? "mobile" : "web",
      });
    });
    issueSupabaseSession(res, {
      userId: user.id,
      businessId: user.businessId,
      supabaseUid: identity.id,
      sessionVersion: user.phoneSessionVersion,
    });
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("matches multiple accounts") || message.includes("already linked")) {
      res.status(409).json({ error: message });
      return;
    }
    throw error;
  }
});

// ─── Rate limiters ────────────────────────────────────────────────────────────

const SEND_OTP_IP_WINDOW_MS = 15 * 60_000;
const SEND_OTP_PHONE_WINDOW_MS = 15 * 60_000;
const VERIFY_OTP_IP_WINDOW_MS = 15 * 60_000;
const VERIFY_OTP_PHONE_WINDOW_MS = 10 * 60_000;

const verifiedOtpIpKey = (req: Request) =>
  getVerifiedOtpIpRateLimitKey(req) ?? "unverified";

/**
 * Send-OTP: 5 requests per IP per 15 minutes.
 * Use only verified client IPs. With no configured IP policy, this one limiter
 * is skipped rather than grouping every user behind a proxy into one bucket;
 * the per-phone limiter remains active.
 */
const sendOtpIpLimiter = rateLimit({
  windowMs: SEND_OTP_IP_WINDOW_MS,
  limit: 5,
  store: new PostgresRateLimitStore("otp-send-ip", SEND_OTP_IP_WINDOW_MS),
  keyGenerator: verifiedOtpIpKey,
  skip: shouldSkipOtpIpRateLimit,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many OTP requests from this IP. Please wait 15 minutes before trying again." },
  handler: (req, res) => {
    void recordFailedLoginAttempt(req, {
      identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
      authMethod: "phone", stage: "send_otp", errorCode: "rate_limited_ip",
    });
    res.status(429).json({ error: "Too many OTP requests from this IP. Please wait 15 minutes before trying again." });
  },
});

const sendOtpPhoneLimiter = rateLimit({
  windowMs: SEND_OTP_PHONE_WINDOW_MS,
  limit: 3,
  store: new PostgresRateLimitStore("otp-send-phone", SEND_OTP_PHONE_WINDOW_MS),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: getNormalizedOtpPhoneRateLimitKey,
  message: { error: "Too many codes requested for this phone. Please try again later." },
  handler: (req, res) => {
    void recordFailedLoginAttempt(req, {
      identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
      authMethod: "phone", stage: "send_otp", errorCode: "rate_limited_phone",
    });
    res.status(429).json({ error: "Too many codes requested for this phone. Please try again later." });
  },
});

function otpDigest(phone: string, code: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET!)
    .update(`${phone}:${code}`).digest("hex");
}

function safeFailureCode(error: unknown): string {
  if (error instanceof SmsGatewayError) return error.code;
  if (error instanceof WhatsAppGatewayError) return error.code;
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(code)) return code;
  }
  return error instanceof Error ? error.name : "unknown_error";
}

function smsFailureLogFields(error: unknown) {
  if (!(error instanceof SmsGatewayError)) {
    return { errorCode: safeFailureCode(error) };
  }
  return {
    errorCode: error.code,
    ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
    ...(error.providerErrorCode !== undefined
      ? { providerErrorCode: error.providerErrorCode }
      : {}),
  };
}

function whatsappFailureLogFields(error: unknown) {
  if (!(error instanceof WhatsAppGatewayError)) {
    return { errorCode: safeFailureCode(error) };
  }
  return {
    errorCode: error.code,
    ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
    ...(error.providerErrorCode !== undefined ? { providerErrorCode: error.providerErrorCode } : {}),
  };
}

async function handlePreviewOtpSend(
  req: Request,
  res: Response,
  phone: string,
  deliveryMethod: "sms" | "whatsapp",
): Promise<void> {
  let codeHash: string | undefined;
  try {
    await enforcePreviewOtpSendRateLimit(phone, clientIp(req));
    if (deliveryMethod === "whatsapp") ensureWhatsAppReady();
    else await ensureSmsReady();

    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    codeHash = otpDigest(phone, code);
    await savePreviewOtp(phone, codeHash, new Date(Date.now() + OTP_VALIDITY_MS));

    try {
      if (deliveryMethod === "whatsapp") await sendOtpWhatsApp(phone, code);
      else await sendOtpSms(phone, code);
    } catch (error) {
      await removePreviewOtp(phone, codeHash);
      codeHash = undefined;
      throw error;
    }

    req.log.info({ stage: "preview_otp_delivery", providerStatus: "accepted" },
      "Preview OTP accepted by delivery provider");
    res.json({ success: true, previewOnly: true });
  } catch (error) {
    if (codeHash) {
      try {
        await removePreviewOtp(phone, codeHash);
      } catch {
        req.log.error({ stage: "preview_otp_cleanup" }, "Preview OTP cleanup failed");
      }
    }
    if (error instanceof PreviewOtpRateLimitError) {
      res.status(429).json({ error: error.message });
      return;
    }
    req.log.error({
      stage: "preview_otp_send",
      ...(error instanceof SmsGatewayError
        ? smsFailureLogFields(error)
        : error instanceof WhatsAppGatewayError
          ? whatsappFailureLogFields(error)
          : { errorCode: safeFailureCode(error) }),
    }, "Preview OTP could not be sent");
    res.status(503).json({
      error: `Could not send the ${deliveryMethod === "whatsapp" ? "WhatsApp" : "SMS"} code. Please try again later.`,
    });
  }
}

async function handlePreviewOtpVerify(
  req: Request,
  res: Response,
  phone: string,
  code: string,
): Promise<void> {
  try {
    await enforcePreviewOtpVerifyRateLimit(phone, clientIp(req));
    const completed = await consumePreviewOtp(phone, otpDigest(phone, code));
    if (!completed) {
      res.status(401).json({ error: "Invalid or expired code" });
      return;
    }
    res.json({
      success: true,
      userId: `preview-${randomUUID()}`,
      businessId: "preview-otp-test",
      phone,
      role: "owner",
      authMethod: "phone",
      businessName: "",
      needsBookName: false,
      previewOnly: true,
    });
  } catch (error) {
    if (error instanceof PreviewOtpRateLimitError) {
      res.status(429).json({ error: error.message });
      return;
    }
    req.log.error({
      stage: "preview_otp_verify",
      errorCode: safeFailureCode(error),
    }, "Preview OTP could not be verified");
    res.status(503).json({ error: "Preview sign-in is temporarily unavailable. Please try again." });
  }
}

/**
 * Verify-OTP (IP): 10 attempts per IP per 15 minutes.
 * First line of defence against distributed brute-force.
 */
const verifyOtpIpLimiter = rateLimit({
  windowMs: VERIFY_OTP_IP_WINDOW_MS,
  limit: 10,
  store: new PostgresRateLimitStore("otp-verify-ip", VERIFY_OTP_IP_WINDOW_MS),
  keyGenerator: verifiedOtpIpKey,
  skip: shouldSkipOtpIpRateLimit,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many verification attempts from this IP. Please wait 15 minutes." },
  handler: (req, res) => {
    void recordFailedLoginAttempt(req, {
      identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
      authMethod: "phone", stage: "verify_otp", errorCode: "rate_limited_ip",
    });
    res.status(429).json({ error: "Too many verification attempts from this IP. Please wait 15 minutes." });
  },
});

/**
 * Verify-OTP (phone): 5 attempts per phone number per 10 minutes.
 * Prevents brute-force from rotating IPs: an attacker cannot guess more than
 * 5 codes per OTP window regardless of how many source IPs they use.
 *
 * The key is the E.164-normalized form so that all equivalent representations
 * of the same number (01…, 8801…, +8801…) are counted against the same bucket.
 */
const verifyOtpPhoneLimiter = rateLimit({
  windowMs: VERIFY_OTP_PHONE_WINDOW_MS,
  limit: 5,
  store: new PostgresRateLimitStore("otp-verify-phone", VERIFY_OTP_PHONE_WINDOW_MS),
  keyGenerator: getNormalizedOtpPhoneRateLimitKey,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many verification attempts for this number. Please request a new code." },
  handler: (req, res) => {
    void recordFailedLoginAttempt(req, {
      identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
      authMethod: "phone", stage: "verify_otp", errorCode: "rate_limited_phone",
    });
    res.status(429).json({ error: "Too many verification attempts for this number. Please request a new code." });
  },
});

// ─── POST /api/auth/phone/send-otp ───────────────────────────────────────────

const sendOtpLimiters = previewOtpTestMode ? [] : [sendOtpIpLimiter, sendOtpPhoneLimiter];
const verifyOtpLimiters = previewOtpTestMode ? [] : [verifyOtpIpLimiter, verifyOtpPhoneLimiter];

router.post(
  "/auth/phone/send-otp",
  ...sendOtpLimiters,
  async (req: Request, res: Response): Promise<void> => {
    if (previewOtpTestMode) {
      const parsedBody = SendPhoneOtpBody.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: "phone and a supported delivery method are required" });
        return;
      }
      const normalized = normalizeBdPhone(parsedBody.data.phone.trim());
      if (!normalized) {
        res.status(400).json({ error: "Invalid Bangladeshi phone number. Use format: 01XXXXXXXXX" });
        return;
      }
      await handlePreviewOtpSend(req, res, normalized, parsedBody.data.deliveryMethod);
      return;
    }

    const [config] = await db.select({ enabled: adminOtpConfigTable.enabled })
      .from(adminOtpConfigTable).limit(1);
    if (config?.enabled === false) {
      await recordFailedLoginAttempt(req, {
        identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
        authMethod: "phone", stage: "send_otp", errorCode: "otp_disabled",
      });
      res.status(503).json({ error: "Phone OTP is temporarily disabled" });
      return;
    }
    const parsedBody = SendPhoneOtpBody.safeParse(req.body);
    if (!parsedBody.success) {
      await recordFailedLoginAttempt(req, {
        identifier: typeof req.body?.phone === "string"
          ? normalizeBdPhone(req.body.phone) ?? "invalid_phone"
          : "unknown",
        authMethod: "phone", stage: "send_otp", errorCode: "invalid_send_otp_body",
      });
      res.status(400).json({ error: "phone and a supported delivery method are required" });
      return;
    }
    const { phone, deliveryMethod } = parsedBody.data;
    if (typeof phone !== "string" || !phone.trim()) {
      await recordFailedLoginAttempt(req, {
        identifier: "unknown", authMethod: "phone", stage: "send_otp", errorCode: "missing_phone",
      });
      res.status(400).json({ error: "phone is required" });
      return;
    }

    const normalized = normalizeBdPhone(phone.trim());
    if (!normalized) {
      await recordFailedLoginAttempt(req, {
        identifier: phone.trim(), authMethod: "phone", stage: "send_otp", errorCode: "invalid_phone",
      });
      res.status(400).json({
        error: "Invalid Bangladeshi phone number. Use format: 01XXXXXXXXX",
      });
      return;
    }

    try {
      if (deliveryMethod === "whatsapp") ensureWhatsAppReady();
      else await ensureSmsReady();
    } catch (error) {
      const isWhatsApp = deliveryMethod === "whatsapp";
      req.log.error({
        stage: isWhatsApp ? "whatsapp_configuration" : "sms_configuration",
        ...(isWhatsApp ? whatsappFailureLogFields(error) : smsFailureLogFields(error)),
      }, `Phone OTP request cannot proceed because ${isWhatsApp ? "WhatsApp" : "SMS"} delivery is not configured`);
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "send_otp", errorCode: safeFailureCode(error),
      });
      res.status(503).json({ error: "Phone OTP is temporarily unavailable. Please try again later." });
      return;
    }

    let code: string;
    try {
      code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    } catch (error) {
      req.log.error({
        stage: "otp_generation",
        errorCode: safeFailureCode(error),
      }, "Phone OTP code generation failed");
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "send_otp", errorCode: safeFailureCode(error),
      });
      res.status(503).json({ error: "Could not prepare a sign-in code. Please try again later." });
      return;
    }

    let recordId: string;
    try {
      const nextId = randomUUID();
      await db.transaction(async (tx) => {
        await tx.delete(otpCodesTable).where(eq(otpCodesTable.phone, normalized));
        await tx.insert(otpCodesTable).values({
          id: nextId,
          phone: normalized,
          code: otpDigest(normalized, code),
          expiresAt: new Date(Date.now() + OTP_VALIDITY_MS),
        });
      });
      recordId = nextId;
    } catch (error) {
      req.log.error({
        stage: "otp_persist",
        errorCode: safeFailureCode(error),
      }, "Generated phone OTP could not be stored");
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "send_otp", errorCode: safeFailureCode(error),
      });
      res.status(503).json({ error: "Could not prepare a sign-in code. Please try again later." });
      return;
    }

    try {
      if (deliveryMethod === "whatsapp") {
        const receipt = await sendOtpWhatsApp(normalized, code);
        req.log.info({
          stage: "whatsapp_delivery",
          providerStatus: "accepted",
          ...(receipt?.providerMessageId ? { providerMessageId: receipt.providerMessageId } : {}),
        }, "Phone OTP WhatsApp template accepted by provider");
      } else {
        const receipt = await sendOtpSms(normalized, code);
        req.log.info({
          stage: "sms_delivery",
          providerStatus: "accepted",
          ...(receipt?.providerRequestId !== undefined
            ? { providerRequestId: receipt.providerRequestId }
            : {}),
        }, "Phone OTP SMS accepted by provider");
      }
    } catch (error) {
      req.log.error({
        stage: deliveryMethod === "whatsapp" ? "whatsapp_delivery" : "sms_delivery",
        ...(deliveryMethod === "whatsapp" ? whatsappFailureLogFields(error) : smsFailureLogFields(error)),
      }, `Phone OTP ${deliveryMethod === "whatsapp" ? "WhatsApp" : "SMS"} delivery failed`);
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "send_otp", errorCode: safeFailureCode(error),
      });
      try {
        await db.delete(otpCodesTable).where(eq(otpCodesTable.id, recordId));
      } catch (cleanupError) {
        req.log.error({
          stage: "otp_cleanup",
          errorCode: safeFailureCode(cleanupError),
        }, "Undelivered phone OTP record could not be removed");
      }
      res.status(503).json({
        error: `Could not send the ${deliveryMethod === "whatsapp" ? "WhatsApp" : "SMS"} code. Please try again later.`,
      });
      return;
    }
    res.json({ success: true });
  },
);

// ─── POST /api/auth/phone/verify-otp ─────────────────────────────────────────

router.post(
  "/auth/phone/verify-otp",
  ...verifyOtpLimiters,
  async (req: Request, res: Response): Promise<void> => {
    if (previewOtpTestMode) {
      const { phone, code } = req.body ?? {};
      if (typeof phone !== "string" || typeof code !== "string") {
        res.status(400).json({ error: "phone and code are required" });
        return;
      }
      const normalized = normalizeBdPhone(phone.trim());
      if (!normalized) {
        res.status(400).json({ error: "Invalid phone number" });
        return;
      }
      const normalizedCode = normalizeOtpCode(code);
      if (!normalizedCode) {
        res.status(400).json({ error: "Enter the 6-digit code you received" });
        return;
      }
      await handlePreviewOtpVerify(req, res, normalized, normalizedCode);
      return;
    }

    const [config] = await db.select({ enabled: adminOtpConfigTable.enabled })
      .from(adminOtpConfigTable).limit(1);
    if (config?.enabled === false) {
      await recordFailedLoginAttempt(req, {
        identifier: typeof req.body?.phone === "string" ? normalizeBdPhone(req.body.phone) ?? "invalid_phone" : "unknown",
        authMethod: "phone", stage: "verify_otp", errorCode: "otp_disabled",
      });
      res.status(503).json({ error: "Phone OTP is temporarily disabled" });
      return;
    }
    const { phone, code } = req.body ?? {};
    if (typeof phone !== "string" || typeof code !== "string") {
      await recordFailedLoginAttempt(req, {
        identifier: typeof phone === "string" ? normalizeBdPhone(phone) ?? phone : "unknown",
        authMethod: "phone", stage: "verify_otp", errorCode: "missing_phone_or_code",
      });
      res.status(400).json({ error: "phone and code are required" });
      return;
    }

    const normalized = normalizeBdPhone(phone.trim());
    if (!normalized) {
      await recordFailedLoginAttempt(req, {
        identifier: phone.trim(), authMethod: "phone", stage: "verify_otp", errorCode: "invalid_phone",
      });
      res.status(400).json({ error: "Invalid phone number" });
      return;
    }

    const normalizedCode = normalizeOtpCode(code);
    if (!normalizedCode) {
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "verify_otp", errorCode: "invalid_code_format",
      });
      res.status(400).json({ error: "Enter the 6-digit code you received" });
      return;
    }

    const [record] = await db
      .select({ id: otpCodesTable.id })
      .from(otpCodesTable)
      .where(
        and(
          eq(otpCodesTable.phone, normalized),
          eq(otpCodesTable.code, otpDigest(normalized, normalizedCode)),
          gt(otpCodesTable.expiresAt, new Date()),
        ),
      )
      .limit(1);

    if (!record) {
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "verify_otp", errorCode: "invalid_or_expired_code",
      });
      res.status(401).json({ error: "Invalid or expired code" });
      return;
    }

    // Provision idempotently before consuming the code. A database/setup error
    // must not turn a still-valid OTP into an "expired" code on the next try.
    const user = await getOrCreatePhoneUser(normalized);
    if (user.workerAccessDeletedAt) {
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "account_status",
        errorCode: "staff_access_revoked",
      });
      clearPhoneSession(res);
      res.status(403).json({
        error: "Staff access removed. Ask the owner for a new invitation.",
        code: "STAFF_ACCESS_REVOKED",
      });
      return;
    }
    if (user.status !== "active") {
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "account_status",
        errorCode: "account_suspended",
      });
      res.status(403).json({ error: "Account suspended", code: "ACCOUNT_SUSPENDED" });
      return;
    }
    const completed = await db.transaction(async (tx) => {
      // Consumption and session bookkeeping commit together; rollback leaves
      // the OTP usable. Concurrent verification still permits only one winner.
      const [deleteResult] = await tx.delete(otpCodesTable).where(and(
        eq(otpCodesTable.id, record.id),
        gt(otpCodesTable.expiresAt, new Date()),
      ));
      if (!deleteResult.affectedRows) return false;
      await tx.update(appUsersTable).set({ lastLogin: new Date() })
        .where(eq(appUsersTable.id, user.id));
      await tx.insert(userLoginEventsTable).values({
        userId: user.id, ip: clientIp(req), device: deviceDescription(req),
        authMethod: "phone", source: req.get("x-client-platform") === "mobile" ? "mobile" : "web",
      });
      await tx.delete(userLoginEventsTable).where(lt(userLoginEventsTable.occurredAt,
        new Date(Date.now() - 90 * 24 * 60 * 60_000)));
      return true;
    });
    if (!completed) {
      await recordFailedLoginAttempt(req, {
        identifier: normalized, authMethod: "phone", stage: "verify_otp", errorCode: "invalid_or_expired_code",
      });
      res.status(401).json({ error: "Invalid or expired code" });
      return;
    }

    const sessionPayload = {
      userId: user.id,
      businessId: user.businessId,
      phone: normalized,
      sessionVersion: user.phoneSessionVersion,
    };

    issuePhoneSession(res, sessionPayload);

    // Also return the JWT token in the response body so mobile clients
    // (which have no cookie jar) can store it in SecureStore and attach
    // it as a Bearer token on subsequent API requests.
    // Mobile keeps this token in SecureStore; phoneSessionVersion revokes it on logout.
    const token = jwt.sign(sessionPayload, process.env.SESSION_SECRET!);
    const [business] = await db.select({ name: businessesTable.name })
      .from(businessesTable)
      .where(eq(businessesTable.id, user.businessId))
      .limit(1);

    res.json({
      success: true,
      userId: user.id,
      businessId: user.businessId,
      phone: normalized,
      token,
      role: user.role,
      authMethod: "phone",
      businessName: business?.name ?? "",
      needsBookName: user.role === "owner" && !business?.name.trim(),
    });
  },
);

// ─── Authenticated owner phone linking ────────────────────────────────────────
// A Firebase Google account owner can add a verified phone to the existing BanglaKhata
// account without creating a second owner or moving any ledger data.

router.post(
  "/auth/phone/link/send-otp",
  requireAuth,
  sendOtpIpLimiter,
  sendOtpPhoneLimiter,
  async (req: Request, res: Response): Promise<void> => {
    const auth = req as AuthenticatedRequest;
    if (auth.role !== "owner") {
      res.status(403).json({ error: "Only the owner can link a phone number." });
      return;
    }
    const { phone } = req.body ?? {};
    const normalized = typeof phone === "string" ? normalizeBdPhone(phone.trim()) : null;
    if (!normalized) {
      res.status(400).json({ error: "Enter a valid Bangladeshi mobile number." });
      return;
    }
    const [linkedUser] = await db.select({ id: appUsersTable.id })
      .from(appUsersTable).where(eq(appUsersTable.phone, normalized)).limit(1);
    if (linkedUser && linkedUser.id !== auth.userId) {
      res.status(409).json({ error: "This phone number is already linked to another account." });
      return;
    }
    const [config] = await db.select({ enabled: adminOtpConfigTable.enabled })
      .from(adminOtpConfigTable).limit(1);
    if (config?.enabled === false) {
      res.status(503).json({ error: "Phone verification is temporarily disabled." });
      return;
    }
    try {
      await ensureSmsReady();
    } catch {
      res.status(503).json({ error: "Phone verification is temporarily unavailable." });
      return;
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    let recordId: string;
    try {
      const nextId = randomUUID();
      await db.transaction(async (tx) => {
        await tx.delete(otpCodesTable).where(eq(otpCodesTable.phone, normalized));
        await tx.insert(otpCodesTable).values({
          id: nextId,
          phone: normalized,
          code: otpDigest(normalized, code),
          expiresAt: new Date(Date.now() + OTP_VALIDITY_MS),
        });
      });
      recordId = nextId;
    } catch {
      res.status(503).json({ error: "Could not prepare a verification code." });
      return;
    }
    try {
      await sendOtpSms(normalized, code);
    } catch {
      await db.delete(otpCodesTable).where(eq(otpCodesTable.id, recordId)).catch((error) => {
        req.log.error({ errorCode: safeFailureCode(error) }, "Undelivered phone-link OTP cleanup failed");
      });
      res.status(503).json({ error: "Could not send the verification SMS." });
      return;
    }
    res.json({ success: true });
  },
);

router.post(
  "/auth/phone/link/verify-otp",
  requireAuth,
  verifyOtpIpLimiter,
  verifyOtpPhoneLimiter,
  async (req: Request, res: Response): Promise<void> => {
    const auth = req as AuthenticatedRequest;
    if (auth.role !== "owner") {
      res.status(403).json({ error: "Only the owner can link a phone number." });
      return;
    }
    const { phone, code } = req.body ?? {};
    const normalized = typeof phone === "string" ? normalizeBdPhone(phone.trim()) : null;
    const normalizedCode = typeof code === "string" ? normalizeOtpCode(code) : null;
    if (!normalized) {
      res.status(400).json({ error: "Enter a valid Bangladeshi mobile number." });
      return;
    }
    if (!normalizedCode) {
      res.status(400).json({ error: "Enter the 6-digit code from the SMS." });
      return;
    }

    try {
      const result = await db.transaction(async (tx) => {
        const [otp] = await tx.select({ id: otpCodesTable.id })
          .from(otpCodesTable)
          .where(and(
            eq(otpCodesTable.phone, normalized),
            eq(otpCodesTable.code, otpDigest(normalized, normalizedCode)),
            gt(otpCodesTable.expiresAt, new Date()),
          ))
          .limit(1)
          .for("update");
        if (!otp) return "invalid" as const;

        const [linkedUser] = await tx.select({ id: appUsersTable.id })
          .from(appUsersTable).where(eq(appUsersTable.phone, normalized)).limit(1);
        if (linkedUser && linkedUser.id !== auth.userId) return "phone_in_use" as const;

        const [existingOwner] = await tx.select({ id: appUsersTable.id })
          .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1);
        if (!existingOwner) return "account_missing" as const;

        await tx.update(appUsersTable)
          .set({ phone: normalized })
          .where(eq(appUsersTable.id, auth.userId));

        const [consumed] = await tx.delete(otpCodesTable)
          .where(and(eq(otpCodesTable.id, otp.id), gt(otpCodesTable.expiresAt, new Date())));
        if (!consumed.affectedRows) return "invalid" as const;
        return "linked" as const;
      });

      if (result === "invalid") {
        await recordFailedLoginAttempt(req, {
          identifier: normalized, authMethod: "phone", stage: "link_phone", errorCode: "invalid_or_expired_code",
        });
        res.status(401).json({ error: "Invalid or expired code. Request a new code and try again." });
        return;
      }
      if (result === "phone_in_use") {
        res.status(409).json({ error: "This phone number is already linked to another account." });
        return;
      }
      if (result === "account_missing") {
        res.status(404).json({ error: "Owner account not found." });
        return;
      }
      res.json({ success: true, phone: normalized });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        res.status(409).json({ error: "This phone number is already linked to another account." });
        return;
      }
      req.log.error({ errorCode: safeFailureCode(error) }, "Phone could not be linked to owner account");
      res.status(503).json({ error: "Phone number could not be linked. Please try again." });
    }
  },
);

// ─── POST /api/auth/phone/logout ──────────────────────────────────────────────

router.post("/auth/phone/logout", async (req: Request, res: Response): Promise<void> => {
  const bearerToken = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7) : undefined;
  const token = isNativeWebViewSessionExchange(req)
    ? bearerToken
    : (req as any).cookies?.phone_session ?? bearerToken;
  if (token) {
    let payload: { userId?: string; phone?: string; sessionVersion?: number } | null = null;
    try {
      payload = jwt.verify(token, process.env.SESSION_SECRET!, { ignoreExpiration: true }) as {
        userId?: string; phone?: string; sessionVersion?: number;
      };
    } catch {
      // Invalid sessions are already unusable; still clear the browser cookie.
    }
    if (payload?.userId && payload.phone) {
      const [user] = await db.select().from(appUsersTable).where(eq(appUsersTable.id, payload.userId)).limit(1);
      if (user?.phone === payload.phone &&
          user.phoneSessionVersion === payload.sessionVersion) {
        // A DB error must fail the request. The client must keep its credential
        // and retry rather than claiming the copied token was revoked.
        await db.update(appUsersTable)
          .set({ phoneSessionVersion: user.phoneSessionVersion + 1, lastLogout: new Date() })
          .where(eq(appUsersTable.id, user.id));
        await db.delete(userPresenceTable).where(eq(userPresenceTable.userId, user.id));
      }
    }
  }
  clearPhoneSession(res);
  res.json({ success: true });
});

// Called only by an explicit user-initiated sign-out action. Session expiry and
// ordinary auth failures must never update lastLogout.
router.post("/auth/logout-event", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const auth = req as AuthenticatedRequest;
  await db.transaction(async (tx) => {
    await tx.delete(userPresenceTable).where(eq(userPresenceTable.userId, auth.userId));
    if (auth.authMethod === "firebase" || auth.authMethod === "google" || auth.authMethod === "supabase") {
      const [current] = await tx.select({ phoneSessionVersion: appUsersTable.phoneSessionVersion })
        .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1);
      if (current) {
        await tx.update(appUsersTable).set({
          phoneSessionVersion: current.phoneSessionVersion + 1,
        }).where(eq(appUsersTable.id, auth.userId));
      }
    }
    await tx.update(appUsersTable).set({ lastLogout: new Date() }).where(and(
      eq(appUsersTable.id, auth.userId),
      eq(appUsersTable.businessId, auth.businessId),
    ));
  });
  if (auth.authMethod === "firebase") clearFirebaseSession(res);
  if (auth.authMethod === "google") clearGoogleSession(res);
  if (auth.authMethod === "supabase") clearSupabaseSession(res);
  if (auth.authMethod === "phone") clearPhoneSession(res);
  res.status(204).end();
});

// Called only while the app is foregrounded, never by an admin list view or
// background fetch. Refreshes existing presence without generating login events.
router.post("/auth/presence", requireAuth, async (req: Request, res: Response): Promise<void> => {
  const auth = req as AuthenticatedRequest;
  if (auth.authMethod === "dev") { res.status(204).end(); return; }
  const sessionId = auth.authMethod === "google"
    ? `google:${(await db.select({ sub: appUsersTable.googleSub })
      .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1))[0]?.sub}`
    : auth.authMethod === "firebase"
    ? `firebase:${(await db.select({ uid: appUsersTable.firebaseUid })
      .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1))[0]?.uid}`
    : auth.authMethod === "supabase"
      ? `supabase:${(await db.select({ uid: appUsersTable.supabaseUid })
        .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1))[0]?.uid}`
    : `phone:${(await db.select({ version: appUsersTable.phoneSessionVersion })
      .from(appUsersTable).where(eq(appUsersTable.id, auth.userId)).limit(1))[0]?.version}`;
  const now = new Date();
  await db.insert(userPresenceTable).values({
    userId: auth.userId, sessionId, lastSeenAt: now,
  }).onDuplicateKeyUpdate({
    set: { lastSeenAt: now },
  });
  await db.delete(userPresenceTable).where(lt(userPresenceTable.lastSeenAt,
    new Date(Date.now() - 24 * 60 * 60_000)));
  res.status(204).end();
});

// ─── GET /api/auth/me ─────────────────────────────────────────────────────────

router.get(
  "/auth/me",
  (_req, res, next) => {
    // This identity response is user-specific and is also the frontend's
    // initial connectivity probe. Do not let browser/CDN caches revalidate it
    // into a body-less 304 that the probe can mistake for an offline server.
    res.setHeader("Cache-Control", "private, no-store");
    next();
  },
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const auth = req as AuthenticatedRequest;
    const [business] = await db.select({ name: businessesTable.name }).from(businessesTable)
      .where(eq(businessesTable.id, auth.businessId)).limit(1);
    const [user] = await db.select({
      ids: appUsersTable.adjustmentPartyIds,
      phone: appUsersTable.phone,
      email: appUsersTable.verifiedEmail,
      phoneSessionVersion: appUsersTable.phoneSessionVersion,
    }).from(appUsersTable)
      .where(eq(appUsersTable.id, auth.userId)).limit(1);
    if (isNativeWebViewSessionExchange(req)) {
      if (
        auth.authMethod === "phone"
        && user?.phone
        && Number.isInteger(user.phoneSessionVersion)
      ) {
        issuePhoneSession(res, {
          userId: auth.userId,
          businessId: auth.businessId,
          phone: user.phone,
          sessionVersion: user.phoneSessionVersion,
        });
      }
    }
    const targets = auth.role === "staff" && user?.ids.length
      ? await db.select({ id: partiesTable.id }).from(partiesTable)
        .where(and(eq(partiesTable.businessId, auth.businessId), inArray(partiesTable.id, user.ids)))
      : [];
    res.json({
      role: auth.role,
      businessId: auth.businessId,
      userId: auth.userId,
      businessName: business?.name ?? "",
      needsBookName: auth.role === "owner" && !business?.name.trim(),
      authMethod: auth.authMethod,
      adjustmentPartyIds: auth.role === "staff" ? targets.map((party) => party.id) : [],
      ...(auth.phone ? { phone: auth.phone } : {}),
      ...(user?.email ? { email: user.email } : {}),
    });
  },
);

export default router;
