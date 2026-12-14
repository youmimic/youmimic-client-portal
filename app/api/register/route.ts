// app/api/register/route.ts
import { NextResponse } from "next/server";
import { registerUser } from "@/lib/auth/register-user";
import { signupsOpen, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: Request) {
  if (!signupsOpen()) {
    return NextResponse.json({ error: SIGNUPS_CLOSED_MESSAGE }, { status: 403 });
  }
  try {
    const ip = getClientIp(req);
    const rateLimit = await checkRateLimit({
      key: `register:ip:${ip}`,
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many signup attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        },
      );
    }

    const body = await req.json();

    const result = await registerUser(body);

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          fieldErrors: result.fieldErrors,
          accountVerified: result.accountVerified,
        },
        { status: result.status },
      );
    }

    return NextResponse.json(
      {
        message: result.emailVerified
          ? "Account created successfully."
          : result.verificationEmailSent
            ? "User registered successfully. Please verify your email. Make sure to check the spam folder."
            : "Account created, but we couldn't send the verification email. You can ask for a new one on the login page.",
        emailVerified: result.emailVerified,
        verificationEmailSent: result.verificationEmailSent,
        joinedEnterpriseName: result.joinedEnterpriseName,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Register error:", error);

    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 },
    );
  }
}
