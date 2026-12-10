// Makes the small copies that photos stored before upload-time resizing lack (convex/photos.ts),
// the way apps/web/src/lib/upload.ts makes them for every new upload: a 1600 px photo (used only
// when it is smaller than the stored one) and a 400 px copy for cards.
//
// Run by .github/workflows/photo-variants.yml from packages/backend, with CONVEX_DEPLOY_KEY set
// and sharp installed where SHARP_FROM points. DRY_RUN=1 lists what it would do.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const sharp = createRequire(process.env.SHARP_FROM ?? import.meta.url)("sharp");
const dryRun = process.env.DRY_RUN === "1";

/** Same sizes and qualities as PHOTO and THUMB in upload.ts. */
const PHOTO = { edge: 1600, quality: 82 };
const THUMB = { edge: 400, quality: 72 };

function convex(fn, args = {}) {
  const out = execFileSync("bunx", ["convex", "run", fn, JSON.stringify(args)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return out.trim() ? JSON.parse(out) : null;
}

async function webp(input, { edge, quality }) {
  // White behind transparent parts, as the browser pipeline draws them.
  return await sharp(input)
    .rotate()
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .webp({ quality })
    .toBuffer();
}

async function upload(body) {
  const [url] = convex("photos:uploadUrls", { count: 1 });
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "image/webp" }, body });
  if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
  return (await res.json()).storageId;
}

const kB = (n) => `${(n / 1000).toFixed(1)} kB`;
let listings = 0;
let before = 0;
let after = 0;

for (const listing of convex("photos:pending", { limit: 200 })) {
  const images = [];
  const thumbs = [];
  for (const photo of listing.photos) {
    // Vector placeholders and photos that already have their copy stay as they are.
    if (!photo.needsCopy || !photo.url) {
      images.push(photo.storageId);
      thumbs.push(photo.thumbId);
      continue;
    }
    const res = await fetch(photo.url);
    if (!res.ok) throw new Error(`Download failed for ${photo.storageId}: ${res.status}`);
    const original = Buffer.from(await res.arrayBuffer());
    const resized = await webp(original, PHOTO);
    const thumb = await webp(resized, THUMB);
    const smaller = resized.length < original.length * 0.75;
    console.log(
      `${listing.title}: ${photo.contentType} ${kB(original.length)} → photo ${smaller ? kB(resized.length) : "kept"}, card copy ${kB(thumb.length)}`,
    );
    before += original.length;
    after += smaller ? resized.length : original.length;
    if (dryRun) continue;
    images.push(smaller ? await upload(resized) : photo.storageId);
    thumbs.push(await upload(thumb));
  }
  if (dryRun) {
    listings += 1;
    continue;
  }
  const { attached } = convex("photos:attach", {
    listingId: listing.listingId,
    expected: listing.photos.map((p) => p.storageId),
    images,
    thumbs,
  });
  if (attached) listings += 1;
  else console.log(`${listing.title}: photos changed meanwhile, left as they are`);
}

console.log(`${dryRun ? "Would update" : "Updated"} ${listings} listings; their photos ${kB(before)} → ${kB(after)}.`);
