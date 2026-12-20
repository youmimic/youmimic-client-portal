import sharp from "sharp";
import { del, put } from "@vercel/blob";

// Photos a client adds to guide an AI look (owner, 2026-12-20): an outfit, a
// room, a background they'd like. The provider takes up to 3 reference images
// with a prompt look (`reference_images`, each `{type: "url", url}`) and runs
// its own safety checks on them; the client also has to confirm they own the
// photos and no other person appears in them.
//
// The browser shrinks photos before sending (a Function only accepts 4.5 MB),
// and every photo is re-encoded here as a JPEG of at most 2048 px, which
// also drops its EXIF data (location, camera). Files are stored only once the
// request has passed every check, under the user's own folder, with public
// but unguessable URLs because the provider downloads them without signing in.
// They're deleted with the look, or straight away if the look isn't made.

export const REFERENCE_IMAGE_MAX = 3;
export const REFERENCE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
// Per photo as received. The browser sends much smaller files; this only stops
// something odd getting through.
export const REFERENCE_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const MAX_SIDE = 2048;
const MIN_SIDE = 256;

export class ReferenceImageError extends Error {}

export const referenceImageFolder = (userId: string) => `look-references/${userId}/`;

export async function prepareReferenceImages(files: File[]): Promise<Buffer[]> {
  if (files.length > REFERENCE_IMAGE_MAX) {
    throw new ReferenceImageError(`Add up to ${REFERENCE_IMAGE_MAX} photos.`);
  }
  const out: Buffer[] = [];
  for (const file of files) {
    if (!REFERENCE_IMAGE_TYPES.includes(file.type)) {
      throw new ReferenceImageError("Use JPG, PNG or WebP photos.");
    }
    if (file.size > REFERENCE_IMAGE_MAX_BYTES) {
      throw new ReferenceImageError("One of the photos is too large. Use photos under 4 MB.");
    }
    let image: Buffer;
    try {
      const input = Buffer.from(await file.arrayBuffer());
      const meta = await sharp(input).metadata();
      if (!meta.width || !meta.height || Math.min(meta.width, meta.height) < MIN_SIDE) {
        throw new ReferenceImageError(`One of the photos is too small. Use photos at least ${MIN_SIDE} pixels on each side.`);
      }
      image = await sharp(input)
        .rotate()
        .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch (err) {
      if (err instanceof ReferenceImageError) throw err;
      throw new ReferenceImageError("One of the photos couldn't be read. Try a different photo.");
    }
    out.push(image);
  }
  return out;
}

export async function storeReferenceImages(userId: string, images: Buffer[]): Promise<string[]> {
  const urls: string[] = [];
  try {
    for (const image of images) {
      const blob = await put(`${referenceImageFolder(userId)}photo.jpg`, image, {
        access: "public",
        addRandomSuffix: true,
        contentType: "image/jpeg",
      });
      urls.push(blob.url);
    }
  } catch (err) {
    await removeReferenceImages(urls);
    throw err;
  }
  return urls;
}

export async function removeReferenceImages(urls: string[]): Promise<void> {
  if (urls.length === 0) return;
  try {
    await del(urls);
  } catch (err) {
    console.error("AI look: removing reference photos failed", err instanceof Error ? err.message : err);
  }
}
