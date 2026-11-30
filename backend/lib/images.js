// Server-side photo handling. Every upload is:
//   1. checked by its first bytes (magic number): only JPEG, PNG or WebP get through, whatever the file name says;
//   2. decoded by sharp, which must agree on the format and be able to read the whole image;
//   3. re-encoded as a new WebP, rotated upright, resized to at most 1600 px wide, with ALL metadata
//      (EXIF, GPS, XMP, ICC comments) dropped - sharp writes none unless asked to keep it.
// Anything else is rejected.
import sharp from 'sharp';

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS = 3;
export const MAX_WIDTH = 1600;
export const MAX_STORED_BYTES = 600 * 1024; // hard ceiling per stored photo (target is 400 KB)

export function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export class PhotoError extends Error {}

export async function processPhoto(buf) {
  if (!buf || !buf.length) throw new PhotoError('One of the photos is empty.');
  if (buf.length > MAX_BYTES) throw new PhotoError('Each photo must be 5 MB or smaller.');
  const kind = sniff(buf);
  if (!kind) throw new PhotoError('Photos must be JPG, PNG or WebP images. One of the files isn’t a real image of those types.');
  let meta;
  try {
    meta = await sharp(buf, { failOn: 'error', limitInputPixels: 50_000_000 }).metadata();
  } catch {
    throw new PhotoError('One of the photos couldn’t be read as an image.');
  }
  if (meta.format !== kind) throw new PhotoError('One of the photos isn’t the type it claims to be.');
  // Re-encode, keeping each stored photo small (target 400 KB): lower the quality first, then the width.
  const TARGET = 400 * 1024;
  let last = null;
  try {
    for (const [width, quality] of [[MAX_WIDTH, 80], [MAX_WIDTH, 70], [MAX_WIDTH, 60], [1280, 60], [1024, 55]]) {
      const out = await sharp(buf, { failOn: 'error', limitInputPixels: 50_000_000, animated: false })
        .rotate()                                          // apply EXIF orientation, then forget it
        .resize({ width, withoutEnlargement: true })
        .webp({ quality })                                 // fresh encode; no metadata is copied
        .toBuffer({ resolveWithObject: true });
      last = { buffer: out.data, width: out.info.width, height: out.info.height };
      if (out.data.length <= TARGET) return last;
    }
  } catch {
    throw new PhotoError('One of the photos couldn\u2019t be processed.');
  }
  if (last && last.buffer.length <= MAX_STORED_BYTES) return last;
  throw new PhotoError('One of the photos is too detailed to store at a small size. Please try a different photo.');
}
