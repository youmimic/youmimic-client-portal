import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  checkRateLimit: vi.fn(),
  sendNewVerificationEmail: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ default: { user: { findUnique: mocks.findUnique } } }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  getClientIp: () => "1.2.3.4",
}));
vi.mock("@/lib/auth/verification-email", () => ({
  RESEND_VERIFICATION_MESSAGE: "GENERIC",
  sendNewVerificationEmail: mocks.sendNewVerificationEmail,
}));

import { POST } from "@/app/api/verify-email/resend/route";

const request = (body: unknown) =>
  new Request("http://localhost/api/verify-email/resend", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const unverified = { id: "u1", email: "person@example.com", name: "Person", emailVerified: false, suspendedAt: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
});

describe("POST /api/verify-email/resend", () => {
  it("sends a new link to an unverified account", async () => {
    mocks.findUnique.mockResolvedValue(unverified);
    const res = await POST(request({ email: "Person@Example.com" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "GENERIC" });
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "person@example.com" } }));
    expect(mocks.sendNewVerificationEmail).toHaveBeenCalledWith(unverified);
  });

  it("gives the same answer, without sending, for an unknown, verified or suspended email", async () => {
    for (const user of [null, { ...unverified, emailVerified: true }, { ...unverified, suspendedAt: new Date() }]) {
      mocks.findUnique.mockResolvedValue(user);
      const res = await POST(request({ email: "person@example.com" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ message: "GENERIC" });
    }
    expect(mocks.sendNewVerificationEmail).not.toHaveBeenCalled();
  });

  it("says so when the email can't be sent", async () => {
    mocks.findUnique.mockResolvedValue(unverified);
    mocks.sendNewVerificationEmail.mockRejectedValue(new Error("domain not verified"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(request({ email: "person@example.com" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/couldn't send/);
  });

  it("rejects an invalid email", async () => {
    const res = await POST(request({ email: "nope" }));
    expect(res.status).toBe(422);
    expect(mocks.findUnique).not.toHaveBeenCalled();
  });

  it("limits requests per IP", async () => {
    mocks.checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 });
    const res = await POST(request({ email: "person@example.com" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("caps sends to one address, says when to try again, and never looks up the account", async () => {
    mocks.checkRateLimit
      .mockResolvedValueOnce({ allowed: true, retryAfterSeconds: 0 }) // per-IP, 15 min
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 600 }); // per-email, hourly
    mocks.findUnique.mockResolvedValue(unverified);
    const res = await POST(request({ email: "person@example.com" }));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe(
      "Too many verification emails have been requested recently. Please try again in 10 minutes.",
    );
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.sendNewVerificationEmail).not.toHaveBeenCalled();
  });
});
