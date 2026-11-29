import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ backgroundMedia: { findFirst: vi.fn(), create: vi.fn() } }));
const blob = vi.hoisted(() => ({ put: vi.fn(async (p: string) => ({ url: `https://x.public.blob.vercel-storage.com/${p}` })), head: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@vercel/blob", () => blob);

import { importStock, pixabayConfigured, searchStock } from "@/lib/backgrounds/pixabay";
import { BackgroundMediaError } from "@/lib/backgrounds/media";

const imageHit = {
  id: 123,
  pageURL: "https://pixabay.com/photos/office-123/",
  user: "Ann",
  previewURL: "https://cdn.pixabay.com/p_150.jpg",
  webformatURL: "https://pixabay.com/get/w_640.jpg",
  largeImageURL: "https://pixabay.com/get/l_1280.jpg",
  imageWidth: 4000,
  imageHeight: 2250,
};
const vf = (w: number, size: number) => ({ url: `https://cdn.pixabay.com/v_${w}.mp4`, width: w, height: Math.round((w * 9) / 16), size, thumbnail: `https://cdn.pixabay.com/t_${w}.jpg` });
const videoHit = (mediumSize = 20e6) => ({
  id: 456,
  pageURL: "https://pixabay.com/videos/sea-456/",
  user: "Bo",
  duration: 14,
  videos: { large: vf(3840, 90e6), medium: vf(1920, mediumSize), small: vf(1280, 9e6), tiny: vf(960, 4e6) },
});

const fetchMock = vi.fn();
function respondWith(...bodies: unknown[]) {
  for (const b of bodies) {
    fetchMock.mockResolvedValueOnce(b instanceof Response ? b : new Response(JSON.stringify(b), { status: 200 }));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("PIXABAY_API_KEY", "test-key");
  db.backgroundMedia.findFirst.mockResolvedValue(null);
  db.backgroundMedia.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "bg1", kind: data.kind, url: data.url, contentType: data.contentType, sizeBytes: data.sizeBytes }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("searchStock", () => {
  it("asks for safe, wide, high-res photos and caches for 24 hours", async () => {
    respondWith({ totalHits: 30, hits: [imageHit] });
    const r = await searchStock("IMAGE", "  office  ", 1);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit & { next?: { revalidate: number } }];
    expect(url.origin + url.pathname).toBe("https://pixabay.com/api/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ key: "test-key", q: "office", safesearch: "true", image_type: "photo", orientation: "horizontal", min_width: "1280", per_page: "24", page: "1" });
    expect(init.next?.revalidate).toBe(86400);
    expect(r).toEqual({ items: [expect.objectContaining({ id: "123", kind: "IMAGE", thumbUrl: imageHit.webformatURL, contributor: "Ann" })], hasMore: true });
  });

  it("searches films for videos and shows the small thumbnail", async () => {
    respondWith({ totalHits: 1, hits: [videoHit()] });
    const r = await searchStock("VIDEO", "sea");
    const [url] = fetchMock.mock.calls[0] as [URL];
    expect(url.pathname).toBe("/api/videos/");
    expect(url.searchParams.get("video_type")).toBe("film");
    expect(r.items[0]).toMatchObject({ id: "456", kind: "VIDEO", thumbUrl: "https://cdn.pixabay.com/t_960.jpg", width: 1920, durationSeconds: 14 });
    expect(r.hasMore).toBe(false);
  });

  it("leaves out clips tagged as moving-camera shots and offers a small preview file", async () => {
    respondWith({ totalHits: 3, hits: [
      { ...videoHit(), id: 1, tags: "office, timelapse, desk" },
      { ...videoHit(), id: 2, tags: "drone, aerial, coast" },
      { ...videoHit(), id: 3, tags: "car, driving, road" },
    ] });
    const r = await searchStock("VIDEO", "office timelapse");
    expect(r.items.map((i) => i.id)).toEqual(["1"]);
    expect(r.items[0].previewVideoUrl).toBe("https://cdn.pixabay.com/v_960.mp4");
  });

  it("explains a busy library and a missing key in plain words", async () => {
    respondWith(new Response("API rate limit exceeded", { status: 429 }));
    await expect(searchStock("IMAGE", "x")).rejects.toThrow(/busy/);
    vi.stubEnv("PIXABAY_API_KEY", "");
    expect(pixabayConfigured()).toBe(false);
    await expect(searchStock("IMAGE", "x")).rejects.toBeInstanceOf(BackgroundMediaError);
  });
});

describe("importStock", () => {
  it("looks the item up again by id, downloads the large photo and records where it came from", async () => {
    respondWith({ totalHits: 1, hits: [imageHit] }, new Response(new Uint8Array(1000)));
    const media = await importStock("u1", "IMAGE", "123");
    expect((fetchMock.mock.calls[0][0] as URL).searchParams.get("id")).toBe("123");
    expect(fetchMock.mock.calls[1][0]).toBe(imageHit.largeImageURL);
    expect(blob.put).toHaveBeenCalledWith(expect.stringMatching(/^backgrounds\/u1\/pixabay-123\.jpg$/), expect.any(Buffer), expect.objectContaining({ contentType: "image/jpeg" }));
    expect(db.backgroundMedia.create.mock.calls[0][0].data).toMatchObject({ userId: "u1", kind: "IMAGE", source: "pixabay", sourceId: "123", sourceUrl: imageHit.pageURL, sourceCredit: "Ann" });
    expect(media).toMatchObject({ id: "bg1", kind: "IMAGE" });
  });

  it("takes the 1080p video, or 720p when the 1080p file is over the limit", async () => {
    respondWith({ totalHits: 1, hits: [videoHit(20e6)] }, new Response(new Uint8Array(10)));
    await importStock("u1", "VIDEO", "456");
    expect(fetchMock.mock.calls[1][0]).toBe("https://cdn.pixabay.com/v_1920.mp4");

    respondWith({ totalHits: 1, hits: [videoHit(70e6)] }, new Response(new Uint8Array(10)));
    await importStock("u1", "VIDEO", "456");
    expect(fetchMock.mock.calls[3][0]).toBe("https://cdn.pixabay.com/v_1280.mp4");
  });

  it("reuses an earlier copy of the same item, and refuses bad ids before any request", async () => {
    db.backgroundMedia.findFirst.mockResolvedValueOnce({ id: "bg-old", kind: "IMAGE", url: "u", contentType: "image/jpeg", sizeBytes: 1 });
    expect(await importStock("u1", "IMAGE", "123")).toMatchObject({ id: "bg-old" });
    await expect(importStock("u1", "IMAGE", "https://evil.example/x.jpg")).rejects.toBeInstanceOf(BackgroundMediaError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says so when the item no longer exists", async () => {
    respondWith({ totalHits: 0, hits: [] });
    await expect(importStock("u1", "IMAGE", "999")).rejects.toThrow(/no longer available/);
    expect(blob.put).not.toHaveBeenCalled();
  });
});
