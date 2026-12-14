// lib/auth/email-send-limits.ts
import { checkRateLimit } from "@/lib/rate-limit";

// Caps on emails a visitor can trigger to an address: verification links
// (api/verify-email/resend) and password reset links (api/forgot-password).
// They stop someone flooding an inbox, or running up email costs, by
// pressing "send" over and over. Each route also keeps its own short
// per-IP limit.
//
// Checked before the account is looked up, and counted whether or not the
// email has an account, so hitting a cap says nothing about who is
// registered.
export type EmailSendKind = "verify" | "reset";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const EMAIL_SEND_LIMITS = [
  { scope: "email", limit: 3, windowMs: HOUR },
  { scope: "email", limit: 5, windowMs: DAY },
  { scope: "ip", limit: 20, windowMs: DAY },
] as const;

const KIND_NAME: Record<EmailSendKind, string> = {
  verify: "verification",
  reset: "password reset",
};

function waitText(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export type EmailSendLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; message: string };

export async function checkEmailSendLimit(
  kind: EmailSendKind,
  email: string,
  ip: string,
): Promise<EmailSendLimitResult> {
  for (const { scope, limit, windowMs } of EMAIL_SEND_LIMITS) {
    const who = scope === "email" ? email : ip;
    const result = await checkRateLimit({
      key: `email-send:${kind}:${scope}:${windowMs}:${who}`,
      limit,
      windowMs,
    });
    if (!result.allowed) {
      return {
        allowed: false,
        retryAfterSeconds: result.retryAfterSeconds,
        message: `Too many ${KIND_NAME[kind]} emails have been requested recently. Please try again in ${waitText(result.retryAfterSeconds)}.`,
      };
    }
  }
  return { allowed: true };
}
