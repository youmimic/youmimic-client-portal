import { beforeEach, describe, expect, it, vi } from "vitest";

const checkRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...args: unknown[]) => checkRateLimit(...args) }));

import { checkEmailSendLimit } from "@/lib/auth/email-send-limits";

const ok = { allowed: true, retryAfterSeconds: 0 };

beforeEach(() => {
  checkRateLimit.mockReset();
});

describe("checkEmailSendLimit", () => {
  it("allows a send when every cap has room, checking 3/hour and 5/day per address and 20/day per IP", async () => {
    checkRateLimit.mockResolvedValue(ok);
    expect(await checkEmailSendLimit("reset", "a@b.com", "1.2.3.4")).toEqual({ allowed: true });
    const calls = checkRateLimit.mock.calls.map(([c]) => [c.key, c.limit]);
    expect(calls).toEqual([
      ["email-send:reset:email:3600000:a@b.com", 3],
      ["email-send:reset:email:86400000:a@b.com", 5],
      ["email-send:reset:ip:86400000:1.2.3.4", 20],
    ]);
  });

  it("keeps verification and reset counts separate", async () => {
    checkRateLimit.mockResolvedValue(ok);
    await checkEmailSendLimit("verify", "a@b.com", "1.2.3.4");
    expect(checkRateLimit.mock.calls[0][0].key).toBe("email-send:verify:email:3600000:a@b.com");
  });

  it("stops at the first full cap and says how long to wait", async () => {
    checkRateLimit.mockResolvedValueOnce(ok).mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 5 * 3600 });
    const result = await checkEmailSendLimit("reset", "a@b.com", "1.2.3.4");
    expect(result).toEqual({
      allowed: false,
      retryAfterSeconds: 18000,
      message: "Too many password reset emails have been requested recently. Please try again in 5 hours.",
    });
    expect(checkRateLimit).toHaveBeenCalledTimes(2);
  });

  it("rounds short waits up to a whole minute", async () => {
    checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 20 });
    const result = await checkEmailSendLimit("verify", "a@b.com", "1.2.3.4");
    expect(result.allowed === false && result.message).toMatch(/in 1 minute\.$/);
  });
});
