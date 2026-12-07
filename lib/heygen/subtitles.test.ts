import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ generatedVideo: { findFirst: vi.fn() } }));
const heygen = vi.hoisted(() => ({ getHeyGenVideoStatus: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/heygen", () => heygen);

import { hasSubtitles, subtitleFile, subtitleFileName } from "@/lib/heygen/subtitles";

const SRT = "1\n00:00:00,000 --> 00:00:00,930\nSubtitles test.\n";
const video = (over: Record<string, unknown> = {}) => ({ status: "COMPLETED", heygenVideoId: "hg1", title: "D2LT PR: Launch", script: "Hello", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.generatedVideo.findFirst.mockResolvedValue(video());
  heygen.getHeyGenVideoStatus.mockResolvedValue({ status: "completed", subtitle_url: "https://heygen/sub.srt" });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(SRT)));
});

describe("subtitles", () => {
  it("downloads the video's .srt, fetched fresh from HeyGen and named after the video", async () => {
    expect(await hasSubtitles("u1", "v1")).toBe(true);
    expect(await subtitleFile("u1", "v1")).toEqual({ srt: SRT, fileName: "d2lt-pr-launch.srt" });
    expect(db.generatedVideo.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "v1", userId: "u1" } }));
    expect(heygen.getHeyGenVideoStatus).toHaveBeenCalledWith("hg1");
    expect(fetch).toHaveBeenCalledWith("https://heygen/sub.srt", expect.anything());
  });

  it("names it from the script when the video has no title", async () => {
    db.generatedVideo.findFirst.mockResolvedValue(video({ title: null, script: "Welcome to our quarterly update" }));
    expect((await subtitleFile("u1", "v1"))?.fileName).toBe("welcome-to-our-quarterly-update.srt");
  });

  it("has none for older uncaptioned videos, avatar-on-slides videos, unfinished ones and other people's", async () => {
    heygen.getHeyGenVideoStatus.mockResolvedValueOnce({ status: "completed", subtitle_url: null });
    expect(await hasSubtitles("u1", "v1")).toBe(false);

    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ heygenVideoId: null }));
    expect(await hasSubtitles("u1", "v1")).toBe(false);

    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ status: "PROCESSING" }));
    expect(await hasSubtitles("u1", "v1")).toBe(false);

    db.generatedVideo.findFirst.mockResolvedValueOnce(null);
    expect(await subtitleFile("intruder", "v1")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("treats a video HeyGen no longer has, or a failed download, as no subtitles", async () => {
    heygen.getHeyGenVideoStatus.mockRejectedValueOnce(new Error("video_not_found"));
    expect(await hasSubtitles("u1", "v1")).toBe(false);
    vi.mocked(fetch).mockResolvedValueOnce(new Response("gone", { status: 403 }));
    expect(await subtitleFile("u1", "v1")).toBeNull();
  });

  it("makes safe file names", () => {
    expect(subtitleFileName("  Hello, World! / Q4 ")).toBe("hello-world-q4");
    expect(subtitleFileName("***")).toBe("subtitles");
  });
});
