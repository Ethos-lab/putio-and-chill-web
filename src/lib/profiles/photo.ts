/** A chosen photo as profiles keep it (native `ProfilePhoto`): a 512-pixel square from its middle, as JPEG. */
import { MAX_PHOTO_BYTES } from "./profileStore";

export const PHOTO_SIZE = 512;
const QUALITY = 0.85;
/** Again at this quality when the first is over `MAX_PHOTO_BYTES` (larger isn't read back from put.io). */
const SMALLER_QUALITY = 0.7;

/** The largest square from the middle of a `width` × `height` picture. */
export function centreSquare(width: number, height: number): { sx: number; sy: number; size: number } {
  const size = Math.min(width, height);
  return { sx: Math.floor((width - size) / 2), sy: Math.floor((height - size) / 2), size };
}

/** JPEG at 0.85, again at 0.7 when that's over 2 MB; undefined when it can't be made or stays too big. */
export async function encodeWithin(encode: (quality: number) => Promise<Blob | undefined>): Promise<Blob | undefined> {
  for (const quality of [QUALITY, SMALLER_QUALITY]) {
    const jpeg = await encode(quality);
    if (!jpeg) return undefined;
    if (jpeg.size <= MAX_PHOTO_BYTES) return jpeg;
  }
  return undefined;
}

/** Decodes, centre-crops to 512 × 512, JPEG 0.85 (0.7 when over 2 MB); undefined when it can't be read or stays too
 * big. Browser only. */
export async function jpegFromFile(file: File): Promise<Blob | undefined> {
  let image: ImageBitmap;
  try {
    // Upright as the camera took it (EXIF orientation).
    image = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    // A browser that doesn't take the option (a TypeError) decodes without it; one that can't read the file is done.
    if (!(error instanceof TypeError)) return undefined;
    try {
      image = await createImageBitmap(file);
    } catch {
      return undefined;
    }
  }
  try {
    if (image.width === 0 || image.height === 0) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    // JPEG has no transparency: a see-through picture sits on black.
    context.fillStyle = "#000";
    context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    context.imageSmoothingQuality = "high";
    const { sx, sy, size } = centreSquare(image.width, image.height);
    context.drawImage(image, sx, sy, size, size, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    return await encodeWithin((quality) => new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? undefined), "image/jpeg", quality);
    }));
  } finally {
    image.close();
  }
}
