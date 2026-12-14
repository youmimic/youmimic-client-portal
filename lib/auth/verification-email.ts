// lib/auth/verification-email.ts
import crypto from "crypto";
import prisma from "@/lib/prisma";
import { sendVerifyEmail } from "@/lib/mailer";

// Verification links last 24 hours, same as the one sent at signup
// (lib/auth/register-user.ts).
const VERIFY_TOKEN_TTL_MS = 1000 * 60 * 60 * 24;

// The one answer /api/verify-email/resend gives for every valid email.
export const RESEND_VERIFICATION_MESSAGE =
  "If that email has an account waiting to be verified, we've sent a new link. Check your spam folder too.";

export function verifyEmailUrl(token: string, callbackUrl?: string | null): string {
  const appUrl = process.env.NEXTAUTH_URL;
  if (!appUrl) {
    throw new Error("NEXTAUTH_URL is not configured");
  }
  return callbackUrl
    ? `${appUrl}/api/verify-email?token=${token}&callbackUrl=${encodeURIComponent(callbackUrl)}`
    : `${appUrl}/api/verify-email?token=${token}`;
}

// Issues a fresh verification link for an account that isn't verified yet:
// any earlier unused links stop working, so only the newest email counts.
// Throws if the email can't be sent (the caller decides what to tell the
// user).
export async function sendNewVerificationEmail(user: {
  id: string;
  email: string;
  name: string | null;
}): Promise<void> {
  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS);

  await prisma.$transaction([
    prisma.emailVerificationToken.deleteMany({ where: { userId: user.id, used: false } }),
    prisma.emailVerificationToken.create({
      data: { userId: user.id, token, expiresAt, used: false },
    }),
  ]);

  await sendVerifyEmail({
    to: user.email,
    name: user.name ?? "there",
    verifyUrl: verifyEmailUrl(token),
    idempotencyKey: `verify-email/${token}`,
  });
}
