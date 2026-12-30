/**
 * Pure-Node PNG + ICO generator for Wildan Face Attendance.
 * Generates build/icon.png (256x256) and build/icon.ico (multi-size 256/64/48/32/16).
 * Zero external dependencies — uses built-in node:zlib and node:fs.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.22;
  const pad = size * 0.04;
  const box = size - pad * 2;

  function sdRoundedBox(px, py, hw, hh, r) {
    const qx = Math.abs(px) - hw + r;
    const qy = Math.abs(py) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }

  function blend(idx, r, g, b, a) {
    if (a <= 0) return;
    const sa = Math.min(1, a);
    const da = buf[idx + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
    buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
    buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  }

  function drawSegment(x, y, x1, y1, x2, y2, width, r, g, b, alphaScale = 1) {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const wx = x - x1;
    const wy = y - y1;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
    const dx = x - (x1 + t * vx);
    const dy = y - (y1 + t * vy);
    const d = Math.hypot(dx, dy) - width / 2;
    const a = Math.max(0, Math.min(1, 0.8 - d)) * alphaScale;
    return a > 0 ? { r, g, b, a } : null;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = x - cx;
      const ny = y - cy;
      const d = sdRoundedBox(nx, ny, box / 2, box / 2, radius);
      const mask = Math.max(0, Math.min(1, 0.8 - d));
      if (mask <= 0) continue;

      // Deep navy diagonal gradient background
      const t = (x + y) / (size * 2);
      let r = Math.round(11 + t * 14);
      let g = Math.round(18 + t * 28);
      let b = Math.round(35 + t * 52);

      // Subtle inner radial glow
      const gd = Math.hypot(nx, ny) / (size * 0.48);
      if (gd < 1) {
        const glow = (1 - gd) * (1 - gd) * 0.35;
        r = Math.round(r + glow * 37);
        g = Math.round(g + glow * 99);
        b = Math.round(b + glow * 235);
      }

      blend(idx, r, g, b, mask);

      // Outer subtle border
      const bd = Math.abs(d + size * 0.012) - size * 0.008;
      if (bd < 1) {
        blend(idx, 56, 189, 248, Math.max(0, 1 - bd) * 0.45 * mask);
      }

      // Corner scanner brackets
      const s = size;
      const bLen = s * 0.14;
      const bOff = s * 0.23;
      const bW = Math.max(1.5, s * 0.032);
      const brackets = [
        [cx - bOff, cy - bOff, cx - bOff + bLen, cy - bOff],
        [cx - bOff, cy - bOff, cx - bOff, cy - bOff + bLen],
        [cx + bOff, cy - bOff, cx + bOff - bLen, cy - bOff],
        [cx + bOff, cy - bOff, cx + bOff, cy - bOff + bLen],
        [cx - bOff, cy + bOff, cx - bOff + bLen, cy + bOff],
        [cx - bOff, cy + bOff, cx - bOff, cy + bOff - bLen],
        [cx + bOff, cy + bOff, cx + bOff - bLen, cy + bOff],
        [cx + bOff, cy + bOff, cx + bOff, cy + bOff - bLen],
      ];
      for (const [x1, y1, x2, y2] of brackets) {
        const hit = drawSegment(x, y, x1, y1, x2, y2, bW, 56, 189, 248, 0.98);
        if (hit) blend(idx, hit.r, hit.g, hit.b, hit.a);
      }

      // Stylised face outline (oval) + scan line + eyes/smile
      const ex = (x - cx) / (s * 0.145);
      const ey = (y - (cy - s * 0.01)) / (s * 0.185);
      const ed = Math.abs(Math.hypot(ex, ey) - 1) * (s * 0.16);
      const ovalW = Math.max(1.2, s * 0.022);
      if (ed < ovalW * 0.9) {
        blend(idx, 226, 232, 240, Math.max(0, 1 - ed / (ovalW * 0.9)) * 0.92);
      }

      // Eyes
      const eyeY = cy - s * 0.055;
      const eyeOffX = s * 0.055;
      const eyeR = Math.max(1.0, s * 0.02);
      for (const sx of [-1, 1]) {
        const dEye = Math.hypot(x - (cx + sx * eyeOffX), y - eyeY) - eyeR;
        if (dEye < 0.8) blend(idx, 241, 245, 249, Math.max(0, 0.8 - dEye));
      }

      // Smile arc
      const sy = y - (cy + s * 0.025);
      const sx = x - cx;
      if (sy > 0 && Math.abs(sx) < s * 0.075) {
        const sd = Math.abs(Math.hypot(sx, sy) - s * 0.068);
        if (sd < Math.max(1.0, s * 0.018)) {
          blend(idx, 16, 185, 129, Math.max(0, 1 - sd / Math.max(1.0, s * 0.018)) * 0.95);
        }
      }

      // Horizontal biometric scan laser bar
      const scanY = cy + s * 0.01;
      const dScan = Math.abs(y - scanY);
      if (Math.abs(x - cx) < s * 0.25 && dScan < Math.max(1.0, s * 0.018)) {
        blend(idx, 59, 130, 246, Math.max(0, 1 - dScan / Math.max(1.0, s * 0.018)) * 0.72);
      }
    }
  }
  return buf;
}

function encodePNG(rgba, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}

function buildICO(pngBuffers) {
  // Each entry: { size, data }
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const dir = Buffer.alloc(count * 16);
  let offset = 6 + count * 16;
  pngBuffers.forEach((entry, i) => {
    const pos = i * 16;
    dir[pos] = entry.size >= 256 ? 0 : entry.size;
    dir[pos + 1] = entry.size >= 256 ? 0 : entry.size;
    dir[pos + 2] = 0;
    dir[pos + 3] = 0;
    dir.writeUInt16LE(1, pos + 4);
    dir.writeUInt16LE(32, pos + 6);
    dir.writeUInt32LE(entry.data.length, pos + 8);
    dir.writeUInt32LE(offset, pos + 12);
    offset += entry.data.length;
  });
  return Buffer.concat([header, dir, ...pngBuffers.map((e) => e.data)]);
}

const outDir = path.resolve(__dirname, '..', 'build');
fs.mkdirSync(outDir, { recursive: true });

const sizes = [16, 32, 48, 64, 128, 256];
const pngEntries = sizes.map((size) => {
  const rgba = renderIconRGBA(size);
  return { size, data: encodePNG(rgba, size) };
});

fs.writeFileSync(path.join(outDir, 'icon.png'), pngEntries[pngEntries.length - 1].data);
fs.writeFileSync(path.join(outDir, 'icon.ico'), buildICO(pngEntries));
console.log('Generated build/icon.png and build/icon.ico successfully.');
