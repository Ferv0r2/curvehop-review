import { inflateSync } from "node:zlib";
import { COMPANY_ICON_MAX_BYTES } from "./company-icon";
export const fail = (): never => { throw new Error("ICON_UNSUPPORTED"); };
const crcTable = Array.from({ length: 256 }, (_, i) => {
  let crc = i;
  for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc >>> 0;
});
function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

/** Deliberately bounded PNG subset: 8-bit, non-interlaced, no animation. */
export function validatePng(bytes: Buffer, maxDimension: 256 | 1024 = 256): { width: number; height: number } {
  if (bytes.length > COMPANY_ICON_MAX_BYTES || bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return fail();
  let offset = 8, width = 0, height = 0, channels = 0, color = -1, palette = false, ended = false, dataEnded = false;
  const data: Buffer[] = [];
  const metadata = new Set<string>();
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return fail();
    const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
    if (end > bytes.length) return fail();
    const kind = bytes.toString("ascii", offset + 4, offset + 8), body = bytes.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(kind) || kind[2] !== kind[2].toUpperCase() || crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return fail();
    if (offset === 8 && kind !== "IHDR") return fail();
    if (kind === "IHDR") {
      if (offset !== 8 || length !== 13) return fail();
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); color = body[9];
      channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color] ?? 0;
      if (width < 16 || width > maxDimension || height < 16 || height > maxDimension || body[8] !== 8 || !channels || body[10] || body[11] || body[12]) return fail();
    } else if (kind === "PLTE") {
      if (palette || data.length || !length || length % 3 || length > 768 || color === 0 || color === 4) return fail();
      palette = true;
    } else if (kind === "IDAT") {
      if (dataEnded || (color === 3 && !palette)) return fail();
      data.push(body);
    } else if (kind === "IEND") {
      if (length || !data.length || end !== bytes.length) return fail();
      ended = true;
    } else {
      // Do not pass compressed metadata or animation to a browser decoder.
      // The bounded subset only retains simple, uncompressed metadata.
      if (!["tRNS", "sRGB", "gAMA", "cHRM", "pHYs", "tIME", "tEXt"].includes(kind) || (kind !== "tEXt" && metadata.has(kind))) return fail();
      metadata.add(kind);
      if ((kind === "sRGB" && (length !== 1 || body[0] > 3)) || (kind === "gAMA" && (length !== 4 || !body.readUInt32BE(0)))
        || (kind === "cHRM" && length !== 32) || (kind === "pHYs" && (length !== 9 || body[8] > 1)) || (kind === "tIME" && length !== 7)) return fail();
      if (kind === "tRNS" && (data.length || (color === 0 ? length !== 2 : color === 2 ? length !== 6 : color === 3 ? !palette || !length || length > 256 : true))) return fail();
      if (["sRGB", "gAMA", "cHRM", "pHYs"].includes(kind) && data.length) return fail();
      if (data.length) dataEnded = true;
    }
    offset = end;
  }
  if (!ended) return fail();
  const rowBytes = width * channels + 1, expected = rowBytes * height;
  let raw: Buffer;
  try {
    const compressed = Buffer.concat(data), result = inflateSync(compressed, { maxOutputLength: expected, info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    if (result.engine.bytesWritten !== compressed.length) return fail();
    raw = result.buffer;
  } catch { return fail(); }
  if (raw.length !== expected) return fail();
  for (let row = 0; row < height; row++) if (raw[row * rowBytes] > 4) return fail();
  return { width, height };
}

