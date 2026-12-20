import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import sharp from "sharp";

const guard = vi.hoisted(() => vi.fn());
const looks = vi.hoisted(() => {
  class LookError extends Error {
    constructor(public code: string, public status: number, message: string) {
      super(message);
    }
  }
  return { createAiLook: vi.fn(), deleteAiLook: vi.fn(), LookError };
});
vi.mock("@/lib/auth/api-guards", () => ({ requireDashboardSession: guard }));
vi.mock("@/lib/looks/ai-looks", () => looks);
// lib/projects/http imports ProjectError from the project service.
vi.mock("@/lib/projects/service", () => ({ ProjectError: class extends Error {} }));

import { POST } from "./route";
import { DELETE } from "./[lookId]/route";

const body = {
  requestId: "7d6f2c1e-3b4a-4c5d-8e9f-0a1b2c3d4e5f",
  presetKey: "christmas-2026",
  prompt: "A red knit jumper in a festive living room",
  referenceLookId: "film1",
  aspectRatio: "16:9",
};
const post = (b: unknown) =>
  POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ avatarId: "av1" }) });
const del = () => DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ avatarId: "av1", lookId: "lk1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  guard.mockResolvedValue({ ok: true, session: { user: { id: "u1" } } });
  looks.createAiLook.mockResolvedValue({ lookId: "lk1" });
  looks.deleteAiLook.mockResolvedValue(undefined);
});

describe("POST /api/dashboard/avatars/[avatarId]/looks", () => {
  it("creates a look for the signed-in user", async () => {
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(looks.createAiLook).toHaveBeenCalledWith("u1", "av1", { ...body, referenceImages: [] });
  });

  it("takes photos sent as a form with the details in a data field", async () => {
    const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#c33" } }).png().toBuffer();
    const form = new FormData();
    form.set("data", JSON.stringify({ ...body, rightsConfirmed: true }));
    form.append("images", new File([new Uint8Array(png)], "outfit.png", { type: "image/png" }));
    const res = await POST(new Request("http://x", { method: "POST", body: form }), { params: Promise.resolve({ avatarId: "av1" }) });
    expect(res.status).toBe(201);
    const [, , input] = looks.createAiLook.mock.calls[0];
    expect(input).toMatchObject({ ...body, rightsConfirmed: true });
    expect(input.referenceImages).toHaveLength(1);
    expect((await sharp(input.referenceImages[0]).metadata()).format).toBe("jpeg");
  });

  it("refuses a form with a file that isn't a usable photo, or bad details", async () => {
    const form = new FormData();
    form.set("data", JSON.stringify(body));
    form.append("images", new File(["gif"], "a.gif", { type: "image/gif" }));
    const res = await POST(new Request("http://x", { method: "POST", body: form }), { params: Promise.resolve({ avatarId: "av1" }) });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "BAD_IMAGE" });

    const badForm = new FormData();
    badForm.set("data", JSON.stringify({ ...body, prompt: "short" }));
    const bad = await POST(new Request("http://x", { method: "POST", body: badForm }), { params: Promise.resolve({ avatarId: "av1" }) });
    expect(bad.status).toBe(422);
    expect(looks.createAiLook).not.toHaveBeenCalled();
  });

  it("refuses signed-out users", async () => {
    guard.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await post(body)).status).toBe(401);
    expect(looks.createAiLook).not.toHaveBeenCalled();
  });

  it("rejects bad input before anything runs", async () => {
    for (const bad of [
      { ...body, prompt: "short" },
      { ...body, prompt: "x".repeat(501) },
      { ...body, aspectRatio: "1:1" },
      { ...body, requestId: "not-a-uuid" },
    ]) {
      expect((await post(bad)).status).toBe(422);
    }
    expect(looks.createAiLook).not.toHaveBeenCalled();
  });

  it("passes the service's status and message through", async () => {
    looks.createAiLook.mockRejectedValueOnce(new looks.LookError("KEPT_LIMIT", 422, "You've used all 2 AI-look slots for this avatar."));
    const res = await post(body);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "KEPT_LIMIT", error: expect.stringMatching(/2 AI-look slots/) });
  });

  it("hides unexpected errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    looks.createAiLook.mockRejectedValueOnce(new Error("db down"));
    const res = await post(body);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("db down");
  });
});

describe("DELETE /api/dashboard/avatars/[avatarId]/looks/[lookId]", () => {
  it("deletes for the signed-in user and refuses signed-out users", async () => {
    expect((await del()).status).toBe(200);
    expect(looks.deleteAiLook).toHaveBeenCalledWith("u1", "av1", "lk1");
    guard.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await del()).status).toBe(401);
  });

  it("refuses filmed looks", async () => {
    looks.deleteAiLook.mockRejectedValueOnce(new looks.LookError("NOT_AI_LOOK", 422, "Filmed looks can only be removed by our team."));
    expect((await del()).status).toBe(422);
  });
});
