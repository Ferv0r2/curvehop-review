import { COMPANY_ICON_MAX_BYTES } from "./company-icon";
import { fail, validatePng } from "./company-icon-png";

/** The fetched file may be larger than the stored icon: a multi-size .ico carries several images. */
export const ICO_FETCH_MAX_BYTES = 64 * 1024;
export type ExtractedIcon = { mime: "image/png" | "image/x-icon"; bytes: Buffer; width: number; height: number };

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_ENTRIES = 16, HEADER = 6, ENTRY = 16;
const BIT_COUNTS = new Set([1, 4, 8, 24, 32]);
const rowBytes = (width: number, bits: number) => ((width * bits + 31) >> 5) * 4;

/** One uncompressed DIB image: BITMAPINFOHEADER, optional palette, XOR pixels, AND mask. Anything else is skipped. */
function bmpEntry(data: Buffer): ExtractedIcon | null {
  if (data.length < 40 || data.readUInt32LE(0) !== 40) return null;
  const width = data.readInt32LE(4), doubled = data.readInt32LE(8), height = doubled / 2;
  const planes = data.readUInt16LE(12), bits = data.readUInt16LE(14), compression = data.readUInt32LE(16), used = data.readUInt32LE(32);
  if (width < 16 || width > 256 || !Number.isInteger(height) || height < 16 || height > 256 || planes !== 1 || !BIT_COUNTS.has(bits) || compression !== 0) return null;
  const colors = bits <= 8 ? used || 1 << bits : 0;
  if (bits <= 8 ? used > 1 << bits : used !== 0) return null;
  const total = 40 + colors * 4 + rowBytes(width, bits) * height + rowBytes(width, 1) * height;
  if (total > data.length || HEADER + ENTRY + total > COMPANY_ICON_MAX_BYTES) return null;
  const head = Buffer.alloc(HEADER + ENTRY);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head[6] = width & 255; head[7] = height & 255; head[8] = colors > 0 && colors < 256 ? colors : 0;
  head.writeUInt16LE(1, 10); head.writeUInt16LE(bits, 12); head.writeUInt32LE(total, 14); head.writeUInt32LE(HEADER + ENTRY, 18);
  return { mime: "image/x-icon", bytes: Buffer.concat([head, data.subarray(0, total)]), width, height };
}

/**
 * Pure and deterministic: validates the container strictly, then picks one image. An embedded PNG wins
 * (largest that validates), otherwise the largest DIB that fits the stored size; ties go to the first entry.
 * The result is the PNG itself or a canonical single-entry ICO, so a replay recomputes exactly the same bytes.
 */
export function extractIco(bytes: Buffer): ExtractedIcon {
  if (bytes.length < HEADER + ENTRY || bytes.length > ICO_FETCH_MAX_BYTES || bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) return fail();
  const count = bytes.readUInt16LE(4), directoryEnd = HEADER + ENTRY * count;
  if (count < 1 || count > MAX_ENTRIES || directoryEnd > bytes.length) return fail();
  const regions: { start: number; end: number; index: number }[] = [];
  for (let index = 0; index < count; index++) {
    const at = HEADER + ENTRY * index, size = bytes.readUInt32LE(at + 8), start = bytes.readUInt32LE(at + 12);
    if (!size || start < directoryEnd || start + size > bytes.length) return fail();
    regions.push({ start, end: start + size, index });
  }
  const byOffset = [...regions].sort((a, b) => a.start - b.start);
  for (let i = 1; i < byOffset.length; i++) if (byOffset[i].start < byOffset[i - 1].end) return fail();
  const found: { icon: ExtractedIcon; index: number }[] = [];
  for (const { start, end, index } of regions) {
    const data = bytes.subarray(start, end);
    if (data.subarray(0, 8).equals(PNG_SIGNATURE)) {
      try { found.push({ icon: { mime: "image/png", bytes: Buffer.from(data), ...validatePng(data) }, index }); } catch { /* try the other images */ }
    } else {
      const icon = bmpEntry(data);
      if (icon) found.push({ icon, index });
    }
  }
  found.sort((a, b) => Number(b.icon.mime === "image/png") - Number(a.icon.mime === "image/png")
    || b.icon.width * b.icon.height - a.icon.width * a.icon.height || a.index - b.index);
  return found[0]?.icon ?? fail();
}

/** What a fetched icon file becomes: a bounded PNG as is, or the image chosen from an .ico container. */
export function extractIcon(bytes: Buffer, pngMaxDimension: 256 | 1024 = 256): ExtractedIcon {
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return { mime: "image/png", bytes, ...validatePng(bytes, pngMaxDimension) };
  return extractIco(bytes);
}

/** A stored ICO is exactly the canonical single-entry form extraction produces, never a PNG in disguise. */
export function validateStoredIco(bytes: Buffer): { width: number; height: number } {
  if (bytes.length > COMPANY_ICON_MAX_BYTES) return fail();
  const icon = extractIco(bytes);
  if (icon.mime !== "image/x-icon" || !icon.bytes.equals(bytes)) return fail();
  return { width: icon.width, height: icon.height };
}
