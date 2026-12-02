import { PNG } from "pngjs";

type Rgb = readonly [number, number, number];
const slateButton: Rgb = [156, 196, 255];
const slateInk: Rgb = [8, 32, 63];
const near = (bytes: Buffer, offset: number, color: Rgb, tolerance: number) =>
  color.every((value, index) => Math.abs(bytes[offset + index]! - value) <= tolerance);

export function readSlateButton(bytes: Uint8Array) {
  const picture = PNG.sync.read(Buffer.from(bytes));
  const { width, height, data } = picture;
  const offset = (x: number, y: number) => 4 * (y * width + x);
  const gutter = Math.round(width * 0.12);
  const fills: number[] = [];
  for (let y = Math.round(height * 0.2); y < height * 0.9; y++) {
    if (near(data, offset(gutter, y), slateButton, 2) && near(data, offset(width - gutter, y), slateButton, 2)) fills.push(y);
  }
  const top = fills[0];
  const bottom = fills.at(-1);
  if (top === undefined || bottom === undefined || bottom - top + 1 !== fills.length) throw new Error("One full-width blue Keychain button must be visible");
  let left = width;
  let right = 0;
  for (let y = top + 2; y <= bottom - 2; y++) {
    for (let x = gutter; x < width - gutter; x++) {
      if (!near(data, offset(x, y), slateInk, 28)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const cropTop = top - 8;
  const crop = new PNG({ width, height: bottom - top + 17 });
  PNG.bitblt(picture, crop, 0, cropTop, width, crop.height, 0, 0);
  return { left, right, top, bottom, screenWidth: width, hasCenteredText: left < width / 2 - width * 0.07 && right > width / 2 + width * 0.07, crop: PNG.sync.write(crop) };
}
