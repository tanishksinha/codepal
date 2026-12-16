import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "icons");

const BG = [0x1a, 0x1b, 0x26, 0xff]; // --bg #1a1b26
const SURFACE = [0x1f, 0x23, 0x35, 0xff]; // --surface #1f2335
const BORDER = [0x2f, 0x33, 0x4d, 0xff]; // --border #2f334d
const ACCENT = [0x7a, 0xa2, 0xf7, 0xff]; // --accent #7aa2f7
const SUCCESS = [0x9e, 0xce, 0x6a, 0xff]; // --success #9ece6a

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function roundedBoxSdf(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

function blend(dst, src, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(dst[0] * (1 - a) + src[0] * a),
    Math.round(dst[1] * (1 - a) + src[1] * a),
    Math.round(dst[2] * (1 - a) + src[2] * a),
    255,
  ];
}

function renderIcon(size, maskable) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = maskable ? 0.66 : 0.84;
  const cx = size / 2;
  const cy = size / 2;
  const cardHalf = (size * scale) / 2;
  const cardRadius = size * (maskable ? 0.12 : 0.18);
  const borderWidth = Math.max(2, size * 0.025);
  const strokeHalf = Math.max(2, size * (maskable ? 0.044 : 0.056));

  // Terminal prompt ">_" centered in normalized coordinates relative to glyph box
  const gx = size * (maskable ? 0.24 : 0.3);
  const gy = size * (maskable ? 0.2 : 0.25);

  const p1 = [cx - gx * 0.78, cy - gy * 0.68];
  const p2 = [cx - gx * 0.08, cy];
  const p3 = [cx - gx * 0.78, cy + gy * 0.68];

  const u1 = [cx + gx * 0.14, cy + gy * 0.64];
  const u2 = [cx + gx * 0.86, cy + gy * 0.64];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;

      let color = BG;

      if (!maskable) {
        const cardDist = roundedBoxSdf(px, py, cx, cy, cardHalf, cardHalf, cardRadius);
        const cardAlpha = Math.max(0, Math.min(1, 0.5 - cardDist));
        if (cardAlpha > 0) {
          color = blend(color, SURFACE, cardAlpha);
        }
        const borderAlpha = Math.max(0, Math.min(1, borderWidth / 2 + 0.5 - Math.abs(cardDist)));
        if (borderAlpha > 0) {
          color = blend(color, BORDER, borderAlpha);
        }
      } else {
        const innerDist = roundedBoxSdf(px, py, cx, cy, cardHalf, cardHalf, cardRadius);
        const innerAlpha = Math.max(0, Math.min(1, 0.5 - innerDist));
        if (innerAlpha > 0) {
          color = blend(color, SURFACE, innerAlpha);
        }
      }

      // ">" chevron in --accent
      const dChev = Math.min(
        distToSegment(px, py, p1[0], p1[1], p2[0], p2[1]),
        distToSegment(px, py, p2[0], p2[1], p3[0], p3[1]),
      );
      const chevAlpha = Math.max(0, Math.min(1, strokeHalf + 0.6 - dChev));
      if (chevAlpha > 0) {
        color = blend(color, ACCENT, chevAlpha);
      }

      // "_" cursor bar in --success
      const dBar = distToSegment(px, py, u1[0], u1[1], u2[0], u2[1]);
      const barAlpha = Math.max(0, Math.min(1, strokeHalf + 0.6 - dBar));
      if (barAlpha > 0) {
        color = blend(color, SUCCESS, barAlpha);
      }

      const idx = (y * size + x) * 4;
      buf[idx] = color[0];
      buf[idx + 1] = color[1];
      buf[idx + 2] = color[2];
      buf[idx + 3] = color[3];
    }
  }

  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const specs = [
  { file: "icon-192.png", size: 192, maskable: false },
  { file: "icon-512.png", size: 512, maskable: false },
  { file: "icon-maskable-512.png", size: 512, maskable: true },
  { file: "apple-touch-icon.png", size: 180, maskable: false },
];

for (const spec of specs) {
  const png = renderIcon(spec.size, spec.maskable);
  fs.writeFileSync(path.join(OUT_DIR, spec.file), png);
}
