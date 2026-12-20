import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const blob = vi.hoisted(() => ({ put: vi.fn(), del: vi.fn() }));
vi.mock("@vercel/blob", () => blob);

import {
  prepareReferenceImages,
  ReferenceImageError,
  removeReferenceImages,
  storeReferenceImages,
} from "@/lib/looks/reference-images";

async function photo(width: number, height: number, type: "png" | "jpeg" | "webp" = "png"): Promise<File> {
  const img = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } });
  const buf = await (type === "png" ? img.png() : type === "jpeg" ? img.jpeg() : img.webp()).toBuffer();
  return new File([new Uint8Array(buf)], `p.${type}`, { type: `image/${type}` });
}

beforeEach(() => {
  blob.put.mockReset();
  blob.del.mockReset();
});

describe("prepareReferenceImages", () => {
  it("re-encodes photos as JPEG and shrinks large ones to 2048 px", async () => {
    const [big, small] = await prepareReferenceImages([await photo(3000, 1500), await photo(800, 600, "webp")]);
    const a = await sharp(big).metadata();
    expect(a.format).toBe("jpeg");
    expect([a.width, a.height]).toEqual([2048, 1024]);
    const b = await sharp(small).metadata();
    expect([b.format, b.width, b.height]).toEqual(["jpeg", 800, 600]);
  });

  it("accepts no photos", async () => {
    expect(await prepareReferenceImages([])).toEqual([]);
  });

  it("refuses more than 3 photos, other file types, tiny photos and files that aren't images", async () => {
    const ok = await photo(400, 400);
    await expect(prepareReferenceImages([ok, ok, ok, ok])).rejects.toThrow("Add up to 3 photos.");
    await expect(prepareReferenceImages([new File(["x"], "a.gif", { type: "image/gif" })])).rejects.toThrow(
      "Use JPG, PNG or WebP photos.",
    );
    await expect(prepareReferenceImages([await photo(300, 100)])).rejects.toThrow(/too small/);
    await expect(prepareReferenceImages([new File(["not an image"], "a.png", { type: "image/png" })])).rejects.toBeInstanceOf(
      ReferenceImageError,
    );
  });

  it("refuses a photo over 4 MB", async () => {
    const huge = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" });
    await expect(prepareReferenceImages([huge])).rejects.toThrow(/too large/);
  });
});

describe("storeReferenceImages", () => {
  it("stores each photo publicly in the user's folder", async () => {
    blob.put.mockResolvedValueOnce({ url: "https://x.public.blob.vercel-storage.com/a.jpg" });
    blob.put.mockResolvedValueOnce({ url: "https://x.public.blob.vercel-storage.com/b.jpg" });
    const urls = await storeReferenceImages("u1", [Buffer.from("a"), Buffer.from("b")]);
    expect(urls).toHaveLength(2);
    expect(blob.put).toHaveBeenCalledWith(
      "look-references/u1/photo.jpg",
      expect.any(Buffer),
      expect.objectContaining({ access: "public", addRandomSuffix: true, contentType: "image/jpeg" }),
    );
  });

  it("removes the photos already stored if a later one fails", async () => {
    blob.put.mockResolvedValueOnce({ url: "https://x/a.jpg" });
    blob.put.mockRejectedValueOnce(new Error("store down"));
    await expect(storeReferenceImages("u1", [Buffer.from("a"), Buffer.from("b")])).rejects.toThrow("store down");
    expect(blob.del).toHaveBeenCalledWith(["https://x/a.jpg"]);
  });

  it("does nothing to remove when there are no photos, and never throws on a failed removal", async () => {
    await removeReferenceImages([]);
    expect(blob.del).not.toHaveBeenCalled();
    blob.del.mockRejectedValueOnce(new Error("gone"));
    await expect(removeReferenceImages(["https://x/a.jpg"])).resolves.toBeUndefined();
  });
});
