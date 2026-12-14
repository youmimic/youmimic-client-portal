// app/api/verify-email/route.ts
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function GET(req: Request) {
  const ip = getClientIp(req);
  const rateLimit = await checkRateLimit({
    key: `verify-email:ip:${ip}`,
    limit: 10,
    windowMs: 15 * 60 * 1000,
  });

  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      },
    );
  }

  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");

  // A missing, used or expired link sends the person to /login, which
  // explains it and offers a new link (api/verify-email/resend), instead of
  // a bare JSON error.
  const expiredUrl = new URL("/login", process.env.NEXTAUTH_URL);
  expiredUrl.searchParams.set("verify", "expired");

  if (!token) {
    return NextResponse.redirect(expiredUrl);
  }

  const record = await prisma.emailVerificationToken.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!record || record.used || record.expiresAt < new Date()) {
    // Already verified (e.g. the link clicked twice): just log in.
    if (record?.user.emailVerified) {
      const loginUrl = new URL("/login", process.env.NEXTAUTH_URL);
      loginUrl.searchParams.set("verified", "1");
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.redirect(expiredUrl);
  }

  await prisma.user.update({
    where: { id: record.userId },
    data: { emailVerified: true },
  });

  await prisma.emailVerificationToken.update({
    where: { id: record.id },
    data: { used: true },
  });

  const loginUrl = new URL("/login", process.env.NEXTAUTH_URL);
  loginUrl.searchParams.set("verified", "1");

  const callbackUrl = searchParams.get("callbackUrl");
  if (callbackUrl && callbackUrl.startsWith("/") && !callbackUrl.startsWith("//")) {
    loginUrl.searchParams.set("callbackUrl", callbackUrl);
  }

  return NextResponse.redirect(loginUrl);
}
