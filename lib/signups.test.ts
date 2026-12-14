import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  registerUser: vi.fn(),
  createCheckoutDraft: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/auth/register-user", () => ({ registerUser: mocks.registerUser }));
vi.mock("@/lib/checkout/create-draft", () => ({ createCheckoutDraft: mocks.createCheckoutDraft }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit, getClientIp: () => "1.2.3.4" }));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/stripe", () => ({ stripe: {}, default: {} }));

import { getStartedLink, signupsOpen, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { POST as register } from "@/app/api/register/route";
import { POST as createDraft } from "@/app/api/checkout-draft/route";
import { POST as guestStripeSession } from "@/app/api/stripe/guest-checkout-session/route";

const post = (url: string) =>
  new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new@example.com" }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.checkRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.registerUser.mockResolvedValue({ ok: false, status: 400, error: "invalid" });
});

afterEach(() => vi.unstubAllEnvs());

describe("signups open (unset, the Australian site)", () => {
  it("links Get Started to signup and lets register run", async () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUPS_CLOSED", "");
    expect(signupsOpen()).toBe(true);
    expect(getStartedLink()).toEqual({ href: "/signup", label: "Get Started" });
    await register(post("/api/register"));
    expect(mocks.registerUser).toHaveBeenCalled();
  });
});

describe("signups closed (NEXT_PUBLIC_SIGNUPS_CLOSED=true)", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_SIGNUPS_CLOSED", "true"));

  it("points Get Started at the contact page", () => {
    expect(signupsOpen()).toBe(false);
    expect(getStartedLink()).toEqual({ href: "/contact", label: "Contact us" });
  });

  it.each([
    ["/api/register", register],
    ["/api/checkout-draft", createDraft],
    ["/api/stripe/guest-checkout-session", guestStripeSession],
  ])("%s refuses with 403 before creating anything", async (url, handler) => {
    const res = await handler(post(url));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: SIGNUPS_CLOSED_MESSAGE });
    expect(mocks.registerUser).not.toHaveBeenCalled();
    expect(mocks.createCheckoutDraft).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
  });
});
