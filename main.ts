// Cutest Cat Picture Showdown — deterministic procedural picture.
// A tiny ginger kitten mid-yawn, wedged into a too-small cardboard box.
// Pure Node, no dependencies, no network: every pixel is computed here.
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;

type RGBA = [number, number, number, number];

const buf = new Uint8ClampedArray(W * H * 4);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smooth(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix(c1: RGBA, c2: RGBA, t: number): RGBA {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t), lerp(c1[3], c2[3], t)];
}

function put(x: number, y: number, c: RGBA): void {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const a = clamp(c[3], 0, 1);
  const o = (iy * W + ix) * 4;
  const inv = 1 - a;
  buf[o] = buf[o] * inv + c[0] * a;
  buf[o + 1] = buf[o + 1] * inv + c[1] * a;
  buf[o + 2] = buf[o + 2] * inv + c[2] * a;
  buf[o + 3] = 255;
}

// Soft-edged filled disc.
function disc(cx: number, cy: number, r: number, c: RGBA, soft: number): void {
  const x0 = Math.max(0, Math.floor(cx - r - soft));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + soft));
  const y0 = Math.max(0, Math.floor(cy - r - soft));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + soft));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const cov = smooth((r - d) / soft + 0.5);
      if (cov <= 0) continue;
      put(x, y, [c[0], c[1], c[2], c[3] * cov]);
    }
  }
}

// Soft-edged filled ellipse, optionally rotated (radians).
function ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, c: RGBA, soft: number): void {
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  const rr = Math.max(rx, ry) + soft;
  const x0 = Math.max(0, Math.floor(cx - rr));
  const x1 = Math.min(W - 1, Math.ceil(cx + rr));
  const y0 = Math.max(0, Math.floor(cy - rr));
  const y1 = Math.min(H - 1, Math.ceil(cy + rr));
  const edge = Math.min(rx, ry) / Math.max(soft, 0.001);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const u = dx * cos - dy * sin;
      const v = dx * sin + dy * cos;
      const d = Math.hypot(u / rx, v / ry);
      const cov = smooth((1 - d) * edge + 0.5);
      if (cov <= 0) continue;
      put(x, y, [c[0], c[1], c[2], c[3] * cov]);
    }
  }
}

// Soft-edged rounded rectangle.
function rrect(x: number, y: number, w: number, h: number, rad: number, c: RGBA, soft: number): void {
  const x0 = Math.max(0, Math.floor(x - soft));
  const x1 = Math.min(W - 1, Math.ceil(x + w + soft));
  const y0 = Math.max(0, Math.floor(y - soft));
  const y1 = Math.min(H - 1, Math.ceil(y + h + soft));
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hx = w / 2 - rad;
  const hy = h / 2 - rad;
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const px = xx + 0.5 - cx;
      const py = yy + 0.5 - cy;
      const qx = Math.abs(px) - hx;
      const qy = Math.abs(py) - hy;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
      const cov = smooth(-d / soft + 0.5);
      if (cov <= 0) continue;
      put(xx, yy, [c[0], c[1], c[2], c[3] * cov]);
    }
  }
}

// Filled polygon with 2x2 supersampling for smooth edges.
function poly(points: Array<[number, number]>, c: RGBA): void {
  let minX = W;
  let maxX = 0;
  let minY = H;
  let maxY = 0;
  for (const p of points) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  }
  const x0 = Math.max(0, Math.floor(minX));
  const x1 = Math.min(W - 1, Math.ceil(maxX));
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(H - 1, Math.ceil(maxY));
  const inside = (px: number, py: number): boolean => {
    let ok = false;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (a[1] > py !== b[1] > py) {
        const ix = a[0] + ((py - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
        if (px < ix) ok = !ok;
      }
    }
    return ok;
  };
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let hits = 0;
      for (const oy of [0.25, 0.75]) {
        for (const ox of [0.25, 0.75]) {
          if (inside(x + ox, y + oy)) hits++;
        }
      }
      if (hits === 0) continue;
      put(x, y, [c[0], c[1], c[2], (c[3] * hits) / 4]);
    }
  }
}

// Thick line segment with rounded caps and soft edge.
function seg(x1: number, y1: number, x2: number, y2: number, w: number, c: RGBA, soft: number): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const pad = w / 2 + soft;
  const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
  const x1b = Math.min(W - 1, Math.ceil(Math.max(x1, x2) + pad));
  const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
  const y1b = Math.min(H - 1, Math.ceil(Math.max(y1, y2) + pad));
  for (let y = y0; y <= y1b; y++) {
    for (let x = x0; x <= x1b; x++) {
      const px = x + 0.5 - x1;
      const py = y + 0.5 - y1;
      let t = len2 === 0 ? 0 : (px * dx + py * dy) / len2;
      t = clamp(t, 0, 1);
      const d = Math.hypot(px - dx * t, py - dy * t);
      const cov = smooth((w / 2 - d) / soft + 0.5);
      if (cov <= 0) continue;
      put(x, y, [c[0], c[1], c[2], c[3] * cov]);
    }
  }
}

// Stroked arc (angles in radians, y-down screen coordinates).
function arcStroke(cx: number, cy: number, r: number, a0: number, a1: number, w: number, c: RGBA, soft: number): void {
  const pad = w / 2 + soft;
  const x0 = Math.max(0, Math.floor(cx - r - pad));
  const x1 = Math.min(W - 1, Math.ceil(cx + r + pad));
  const y0 = Math.max(0, Math.floor(cy - r - pad));
  const y1 = Math.min(H - 1, Math.ceil(cy + r + pad));
  const norm = (a: number): number => {
    let v = a;
    while (v < 0) v += Math.PI * 2;
    while (v >= Math.PI * 2) v -= Math.PI * 2;
    return v;
  };
  const s0 = norm(a0);
  const s1 = norm(a1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      const ang = norm(Math.atan2(dy, dx));
      let inArc = false;
      if (s0 <= s1) inArc = ang >= s0 && ang <= s1;
      else inArc = ang >= s0 || ang <= s1;
      if (!inArc) continue;
      const cov = smooth((w / 2 - Math.abs(d - r)) / soft + 0.5);
      if (cov <= 0) continue;
      put(x, y, [c[0], c[1], c[2], c[3] * cov]);
    }
  }
}

function heart(cx: number, cy: number, s: number, c: RGBA): void {
  disc(cx - s * 0.32, cy - s * 0.16, s * 0.36, c, 2);
  disc(cx + s * 0.32, cy - s * 0.16, s * 0.36, c, 2);
  poly(
    [
      [cx - s * 0.62, cy - s * 0.02],
      [cx + s * 0.62, cy - s * 0.02],
      [cx, cy + s * 0.78],
    ],
    c,
  );
}

// ---- palette ----
const GINGER: RGBA = [242, 164, 94, 1];
const GINGER_DARK: RGBA = [222, 138, 62, 1];
const GINGER_DEEP: RGBA = [206, 120, 48, 1];
const CREAM: RGBA = [252, 232, 200, 1];
const PINK: RGBA = [246, 168, 184, 1];
const PINK_DEEP: RGBA = [232, 122, 138, 1];
const DARK: RGBA = [90, 58, 40, 1];
const MOUTH: RGBA = [110, 42, 36, 1];
const TONGUE: RGBA = [242, 139, 155, 1];
const CARDBOARD: RGBA = [200, 155, 106, 1];
const CARDBOARD_DARK: RGBA = [168, 122, 76, 1];
const CARDBOARD_DEEP: RGBA = [138, 90, 51, 1];
const WHISKER: RGBA = [138, 106, 74, 0.85];

function drawBackground(): void {
  const top: RGBA = [255, 239, 217, 1];
  const bottom: RGBA = [255, 211, 184, 1];
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const base = mix(top, bottom, t);
    for (let x = 0; x < W; x++) {
      const gd = Math.hypot(x - 360, y - 240) / 430;
      const glow = Math.max(0, 1 - gd) * 0.5;
      const r = lerp(base[0], 255, glow);
      const g = lerp(base[1], 247, glow);
      const b = lerp(base[2], 232, glow);
      const o = (y * W + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
  // Soft bokeh dots.
  disc(120, 180, 70, [255, 201, 168, 0.25], 30);
  disc(900, 140, 55, [255, 185, 143, 0.22], 26);
  disc(880, 330, 40, [255, 217, 194, 0.2], 20);
  disc(90, 520, 48, [255, 196, 163, 0.18], 22);
  // Floor.
  rrect(-20, 860, W + 40, 184, 0, [243, 196, 154, 1], 2);
  ellipse(512, 952, 360, 42, 0, [185, 127, 78, 0.28], 18);
}

function drawBox(): void {
  // Dark opening behind the kitten.
  rrect(190, 556, 644, 120, 18, CARDBOARD_DEEP, 3);
  // Open flaps.
  poly(
    [
      [192, 560],
      [118, 496],
      [150, 646],
      [192, 664],
    ],
    [217, 168, 111, 1],
  );
  poly(
    [
      [832, 560],
      [906, 496],
      [874, 646],
      [832, 664],
    ],
    [200, 155, 106, 1],
  );
  // Front face.
  rrect(170, 640, 684, 320, 22, CARDBOARD, 3);
  // Soft shadow under the rim.
  ellipse(512, 662, 330, 26, 0, [138, 90, 51, 0.25], 12);
  // Packing tape down the middle.
  rrect(492, 648, 40, 312, 6, [232, 200, 143, 0.9], 2);
  // Little stamped heart on the front.
  heart(512, 838, 34, [180, 100, 60, 0.85]);
}

function drawKitten(): void {
  // Ears first so the head overlaps their bases.
  ellipse(330, 282, 80, 108, -0.5, GINGER_DARK, 3);
  ellipse(694, 282, 80, 108, 0.5, GINGER_DARK, 3);
  ellipse(344, 302, 44, 62, -0.5, PINK, 3);
  ellipse(680, 302, 44, 62, 0.5, PINK, 3);
  // Soft rim shadow, then the head.
  disc(512, 478, 228, [217, 138, 68, 0.55], 6);
  disc(512, 470, 225, GINGER, 3);
  // Forehead stripes.
  ellipse(512, 282, 15, 40, 0, GINGER_DARK, 3);
  ellipse(456, 298, 13, 36, -0.35, GINGER_DARK, 3);
  ellipse(568, 298, 13, 36, 0.35, GINGER_DARK, 3);
  // Cheek stripes.
  ellipse(330, 470, 12, 30, 0.5, GINGER_DARK, 3);
  ellipse(694, 470, 12, 30, -0.5, GINGER_DARK, 3);
  // Muzzle patches.
  ellipse(460, 588, 64, 50, 0, CREAM, 3);
  ellipse(564, 588, 64, 50, 0, CREAM, 3);
  // Blush.
  ellipse(356, 542, 36, 21, 0, [244, 154, 160, 0.55], 8);
  ellipse(668, 542, 36, 21, 0, [244, 154, 160, 0.55], 8);
  // Eyes squeezed shut in a happy yawn (arched closed eyes).
  arcStroke(420, 428, 48, Math.PI, Math.PI * 2, 11, DARK, 2);
  arcStroke(604, 428, 48, Math.PI, Math.PI * 2, 11, DARK, 2);
  // Lashes at the outer corners.
  seg(376, 402, 356, 388, 6, DARK, 2);
  seg(380, 424, 356, 420, 6, DARK, 2);
  seg(648, 402, 668, 388, 6, DARK, 2);
  seg(644, 424, 668, 420, 6, DARK, 2);
  // Wide open yawning mouth with tongue, drawn before the nose so the
  // nose sits on top of it.
  ellipse(512, 630, 52, 62, 0, MOUTH, 3);
  ellipse(512, 658, 33, 28, 0, TONGUE, 3);
  // Nose.
  poly(
    [
      [488, 536],
      [536, 536],
      [512, 562],
    ],
    PINK_DEEP,
  );
  disc(504, 542, 5, [255, 255, 255, 0.5], 2);
  // Whiskers.
  seg(438, 566, 306, 528, 3.5, WHISKER, 2);
  seg(436, 588, 300, 580, 3.5, WHISKER, 2);
  seg(438, 608, 312, 636, 3.5, WHISKER, 2);
  seg(586, 566, 718, 528, 3.5, WHISKER, 2);
  seg(588, 588, 724, 580, 3.5, WHISKER, 2);
  seg(586, 608, 712, 636, 3.5, WHISKER, 2);
}

function drawPaws(): void {
  // Front paws draped over the box rim.
  ellipse(382, 668, 64, 42, -0.12, CREAM, 3);
  ellipse(642, 668, 64, 42, 0.12, CREAM, 3);
  ellipse(382, 652, 58, 26, -0.12, GINGER, 3);
  ellipse(642, 652, 58, 26, 0.12, GINGER, 3);
  // Toe lines.
  seg(368, 690, 368, 706, 3, GINGER_DEEP, 2);
  seg(388, 692, 388, 708, 3, GINGER_DEEP, 2);
  seg(628, 692, 628, 708, 3, GINGER_DEEP, 2);
  seg(648, 690, 648, 706, 3, GINGER_DEEP, 2);
}

function drawYarnAndHearts(): void {
  // Red yarn ball beside the box with a loose strand.
  disc(846, 884, 48, [217, 79, 79, 1], 3);
  arcStroke(846, 884, 34, 0.4, 2.4, 6, [178, 58, 58, 1], 2);
  arcStroke(846, 884, 20, 2.6, 4.6, 6, [178, 58, 58, 1], 2);
  arcStroke(846, 884, 44, 3.6, 5.4, 5, [178, 58, 58, 0.9], 2);
  seg(812, 916, 790, 936, 5, [217, 79, 79, 1], 2);
  seg(790, 936, 762, 944, 5, [217, 79, 79, 1], 2);
  seg(762, 944, 730, 936, 5, [217, 79, 79, 1], 2);
  // Floating hearts.
  heart(142, 306, 26, [242, 139, 155, 0.8]);
  heart(888, 436, 22, [242, 139, 155, 0.7]);
  heart(176, 742, 16, [242, 139, 155, 0.55]);
}

function vignette(): void {
  const cx = W / 2;
  const cy = H / 2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const f = 1 - 0.07 * smooth((d - 400) / 330);
      const o = (y * W + x) * 4;
      buf[o] = buf[o] * f;
      buf[o + 1] = buf[o + 1] * f;
      buf[o + 2] = buf[o + 2] * f;
    }
  }
}

function drawScene(): void {
  drawBackground();
  drawBox();
  drawKitten();
  drawPaws();
  drawYarnAndHearts();
  vignette();
}

// ---- minimal PNG encoder (8-bit RGBA, filter 0) ----
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  const crc = crc32(Buffer.concat([Buffer.from(type, "ascii"), data]));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    const rowStart = y * (1 + W * 4);
    raw[rowStart] = 0;
    Buffer.from(buf.buffer, y * W * 4, W * 4).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function main(): void {
  try {
    drawScene();
    const outDir = process.env.MAKEFUN_OUTPUT_DIR || path.join(process.cwd(), "output");
    fs.mkdirSync(outDir, { recursive: true });
    const out = path.join(outDir, "entry.png");
    fs.writeFileSync(out, encodePNG());
    fs.chmodSync(out, 0o644);
    const size = fs.statSync(out).size;
    console.log(`wrote ${out} (${size} bytes, ${W}x${H})`);
    if (size > 1048576) {
      console.error("entry.png is over the 1 MiB gate");
      process.exit(1);
    }
  } catch (err) {
    console.error("render failed, writing nothing:", err);
    process.exit(1);
  }
}

main();
