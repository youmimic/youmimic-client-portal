import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  transaction: vi.fn(),
  sendVerifyEmail: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  default: { user: { findUnique: mocks.findUnique }, $transaction: mocks.transaction },
}));
vi.mock("@/lib/mailer", () => ({ sendVerifyEmail: mocks.sendVerifyEmail }));
vi.mock("@/lib/invites/accept-invite", () => ({ claimInviteAndCreateMembership: vi.fn() }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "hash" } }));

import { registerUser } from "@/lib/auth/register-user";

const body = {
  name: "Test Person",
  email: "person@example.com",
  password: "Str0ng!Passw0rd",
  confirmPassword: "Str0ng!Passw0rd",
  accountType: "INDIVIDUAL",
  acceptTerms: true,
  termsLinkClicked: true,
  acceptPrivacyPolicy: true,
  privacyPolicyLinkClicked: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
  mocks.findUnique.mockResolvedValue(null);
  mocks.transaction.mockResolvedValue({
    user: { id: "u1", email: "person@example.com", name: "Test Person" },
    joinedEnterpriseName: null,
  });
});

describe("registerUser", () => {
  it("reports the verification email as sent", async () => {
    mocks.sendVerifyEmail.mockResolvedValue(undefined);
    const result = await registerUser(body);
    expect(result).toMatchObject({ ok: true, emailVerified: false, verificationEmailSent: true });
    expect(mocks.sendVerifyEmail.mock.calls[0][0].verifyUrl).toMatch(/^http:\/\/localhost:3000\/api\/verify-email\?token=/);
  });

  it("keeps the account when the verification email fails, and says so", async () => {
    mocks.sendVerifyEmail.mockRejectedValue(new Error("The youmimic.ca domain is not verified"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await registerUser(body);
    expect(result).toMatchObject({ ok: true, emailVerified: false, verificationEmailSent: false });
  });

  it("tells an existing user they can log in instead, and whether that account is verified", async () => {
    mocks.findUnique.mockResolvedValue({ id: "u1", emailVerified: true });
    expect(await registerUser(body)).toMatchObject({ ok: false, status: 409, accountVerified: true });
    mocks.findUnique.mockResolvedValue({ id: "u1", emailVerified: false });
    const result = await registerUser(body);
    expect(result).toMatchObject({ ok: false, status: 409, accountVerified: false });
    if (!result.ok) {
      expect(result.error).toMatch(/already exists\. You can log in instead\./);
      expect(result.fieldErrors?.email?.[0]).toMatch(/You can log in instead/);
    }
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
