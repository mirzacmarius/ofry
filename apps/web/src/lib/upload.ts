import type { Id } from "@ofry/backend/convex/_generated/dataModel";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** A long edge in pixels and the quality to write at it. */
type Size = readonly [edge: number, quality: number];

/** The photo on a listing page or in a chat. Phones upload 4000 px and more. */
export const PHOTO: Size = [1600, 0.82];
/** The copy in cards, thumbnails and lists (cards are at most about 300 px wide). Seen small, so a lower quality. */
export const THUMB: Size = [400, 0.72];

/** WebP where the browser can write it; older Safari writes JPEG instead. */
async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await toBlob("image/webp");
  return webp?.type === "image/webp" ? webp : await toBlob("image/jpeg");
}

/** Draws `source` with its long edge at most `edge` pixels, on white so a JPEG fallback keeps transparent parts light. */
function draw(source: CanvasImageSource, width: number, height: number, edge: number) {
  const scale = Math.min(1, edge / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * The image decoded once and written at each size, largest first; each size is drawn from the one
 * before it, which looks sharper than one large reduction. Null when the browser cannot decode or
 * write the file (for example HEIC outside Safari): the caller then stores the original.
 */
export async function shrink(file: Blob, sizes: readonly Size[]): Promise<Blob[] | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const blobs: Blob[] = [];
    let source: CanvasImageSource = bitmap;
    let [width, height] = [bitmap.width, bitmap.height];
    for (const [edge, quality] of sizes) {
      const canvas = draw(source, width, height, edge);
      const blob = canvas && (await encode(canvas, quality));
      if (!canvas || !blob) return null;
      blobs.push(blob);
      [source, width, height] = [canvas, canvas.width, canvas.height];
    }
    return blobs;
  } finally {
    bitmap.close();
  }
}

async function put(body: Blob, generateUploadUrl: () => Promise<string>): Promise<Id<"_storage">> {
  const url = await generateUploadUrl();
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": body.type }, body });
  if (!res.ok) throw new Error("Încărcarea a eșuat.");
  const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
  return storageId;
}

function check(file: File) {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} nu este o imagine.`);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name} depășește 8 MB.`);
}

/**
 * Uploads a listing photo at PHOTO size plus a THUMB copy for cards and thumbnails. The original is
 * not kept. `thumbId` is null when the browser could not resize the file and the original was stored.
 */
export async function uploadPhoto(
  file: File,
  generateUploadUrl: () => Promise<string>,
): Promise<{ storageId: Id<"_storage">; thumbId: Id<"_storage"> | null }> {
  check(file);
  // Null when the browser can't resize: the file is stored as it is, without a thumbnail.
  const resized = await shrink(file, [PHOTO, THUMB]);
  const [storageId, thumbId] = await Promise.all([
    put(resized?.[0] ?? file, generateUploadUrl),
    resized?.[1] ? put(resized[1], generateUploadUrl) : null,
  ]);
  return { storageId, thumbId };
}

/** Uploads one image (a chat photo, an avatar) at `size`, or as it is when it cannot be resized. Throws a readable error. */
export async function uploadImage(
  file: File,
  generateUploadUrl: () => Promise<string>,
  size: Size = PHOTO,
): Promise<Id<"_storage">> {
  check(file);
  const resized = await shrink(file, [size]);
  return await put(resized?.[0] ?? file, generateUploadUrl);
}
