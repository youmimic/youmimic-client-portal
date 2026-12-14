// app/api/verify-email/resend/route.ts
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { RESEND_VERIFICATION_MESSAGE as GENERIC_MESSAGE, sendNewVerificationEmail } from "@/lib/auth/verification-email";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { checkEmailSendLimit } from "@/lib/auth/email-send-limits";

// Sends a fresh verification link to an account that hasn't verified its
// email yet: from the login page ("Please verify your email"), after a signup
// whose first email failed, or after an expired link. Same answer whether or
// not the email has an account, or is already verified, so this can't be
// used to find out which emails are registered (same approach as
// forgot-password).

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const ipLimit = await checkRateLimit({
    key: `verify-resend:ip:${ip}`,
    limit: 5,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfterSeconds) } },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    rawBody = {};
  }

  // Same email rules as forgot-password (normalised, valid address).
  const parsed = forgotPasswordSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid email address.", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 422 },
    );
  }
  const { email } = parsed.data;

  // Caps per address and per IP (lib/auth/email-send-limits.ts), checked
  // before the lookup so they reveal nothing about the account.
  const cap = await checkEmailSendLimit("verify", email, ip);
  if (!cap.allowed) {
    return NextResponse.json(
      { error: cap.message },
      { status: 429, headers: { "Retry-After": String(cap.retryAfterSeconds) } },
    );
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, emailVerified: true, suspendedAt: true },
  });

  if (!user || user.emailVerified || user.suspendedAt) {
    return NextResponse.json({ message: GENERIC_MESSAGE });
  }

  try {
    await sendNewVerificationEmail(user);
  } catch (error) {
    console.error("Resend verification email failed:", error);
    return NextResponse.json(
      { error: "We couldn't send the email right now. Please try again in a few minutes." },
      { status: 502 },
    );
  }

  return NextResponse.json({ message: GENERIC_MESSAGE });
}
