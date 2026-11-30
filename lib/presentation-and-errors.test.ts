import { describe, expect, it } from "vitest";
import { DEMO_IDENTITY, displayIdentity, isPresenting } from "@/lib/presentation";
import { friendlyVideoError, videoErrorFor } from "@/lib/video-errors";

describe("presentation mode", () => {
  it("is on only for an admin with the switch on", () => {
    expect(isPresenting({ adminRole: "ADMIN", clientModeEnabled: true })).toBe(true);
    expect(isPresenting({ adminRole: "ADMIN", clientModeEnabled: false })).toBe(false);
    expect(isPresenting({ adminRole: null, clientModeEnabled: true })).toBe(false);
    expect(isPresenting(null)).toBe(false);
  });

  it("swaps in the demo name and email while presenting, and only then", () => {
    const me = { name: "Milan A", email: "milan@example.org", adminRole: "SUPER_ADMIN", clientModeEnabled: true };
    expect(displayIdentity(me)).toEqual(DEMO_IDENTITY);
    expect(displayIdentity({ ...me, clientModeEnabled: false })).toEqual({ name: "Milan A", email: "milan@example.org" });
    expect(DEMO_IDENTITY.email.endsWith("@example.com")).toBe(true);
  });
});

describe("video error messages", () => {
  it("turns our provider-account problems into a plain 'our side' message", () => {
    expect(friendlyVideoError("Insufficient credits. Purchase credit packs to continue.")).toMatch(/problem on our side/);
    expect(friendlyVideoError("Request failed (502)")).toMatch(/problem on our side/);
  });

  it("uses a general plain message for anything else, never the raw text", () => {
    expect(friendlyVideoError("Avatar not found: abc123")).toBe("We couldn't make this video. Please try again, or contact us if it keeps happening.");
    expect(friendlyVideoError(null)).toMatch(/^We couldn't make this video/);
  });

  it("shows admins the original text, everyone else the plain one", () => {
    expect(videoErrorFor("Avatar not found: abc123", true)).toBe("Avatar not found: abc123");
    expect(videoErrorFor("Avatar not found: abc123", false)).toMatch(/^We couldn't make this video/);
    expect(videoErrorFor(null, true)).toMatch(/^We couldn't make this video/);
  });
});
