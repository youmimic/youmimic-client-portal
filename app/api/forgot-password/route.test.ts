import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  transaction: vi.fn(),
  checkRateLimit: vi.fn(),
  checkEmailSendLimit: vi.fn(),
  sendForgotPasswordEmail: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    user: { findUnique: mocks.findUnique },
    passwordResetToken: { deleteMany: vi.fn(), create: vi.fn() },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit, getClientIp: () => "1.2.3.4" }));
vi.mock("@/lib/auth/email-send-limits", () => ({ checkEmailSendLimit: mocks.checkEmailSendLimit }));
vi.mock("@/lib/mailer", () => ({ sendForgotPasswordEmail: mocks.sendForgotPasswordEmail }));

import { POST } from "@/app/api/forgot-password/route";

const request = (email: string) =>
  new Request("http://localhost/api/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.checkEmailSendLimit.mockResolvedValue({ allowed: true });
});

describe("POST /api/forgot-password", () => {
  it("sends a reset link when under the caps", async () => {
    mocks.findUnique.mockResolvedValue({ id: "u1", name: "P" });
    const res = await POST(request("person@example.com"));
    expect(res.status).toBe(200);
    expect(mocks.checkEmailSendLimit).toHaveBeenCalledWith("reset", "person@example.com", "1.2.3.4");
    expect(mocks.sendForgotPasswordEmail).toHaveBeenCalledTimes(1);
  });

  it("stops at the cap with a wait message, before looking up the account", async () => {
    mocks.checkEmailSendLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 3000, message: "Too many, wait." });
    const res = await POST(request("person@example.com"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3000");
    expect(await res.json()).toEqual({ error: "Too many, wait." });
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.sendForgotPasswordEmail).not.toHaveBeenCalled();
  });
});
