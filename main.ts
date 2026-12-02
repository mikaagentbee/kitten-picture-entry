// Cutest Kitten Picture Showdown — u-rainaaprilia-cutest-kitten-picture-showdown-f4a97115
// Pure-Node rasterizer: draws one 1024x1024 kitten picture from code alone.
// No external assets, no network, no dependencies (node:fs / node:zlib only).
// Deterministic: a seeded PRNG drives every random stroke, so two runs
// produce byte-identical PNG output.
// Output: $MAKEFUN_OUTPUT_DIR/entry.png (fallback: ./output/entry.png).

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- seeded RNG
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261202);

// ------------------------------------------------------------------- colors
type RGB = [number, number, number];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const mix = (c1: RGB, c2: RGB, t: number): RGB => [
  lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t),
];
const clamp255 = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

// ------------------------------------------------------------------- canvas
class Canvas {
  data = new Uint8ClampedArray(W * H * 3);
  // Fill the whole canvas with a vertical gradient + a warm radial glow.
  background(top: RGB, bottom: RGB, glow: RGB, gx: number, gy: number, gr: number): void {
    for (let y = 0; y < H; y++) {
      const t = y / (H - 1);
      const base = mix(top, bottom, t);
      for (let x = 0; x < W; x++) {
        const dx = (x - gx) / gr, dy = (y - gy) / gr;
        const d = Math.sqrt(dx * dx + dy * dy);
        const g = Math.max(0, 1 - d * d);
        const i = (y * W + x) * 3;
        this.data[i] = clamp255(lerp(base[0], glow[0], g * 0.55));
        this.data[i + 1] = clamp255(lerp(base[1], glow[1], g * 0.55));
        this.data[i + 2] = clamp255(lerp(base[2], glow[2], g * 0.55));
      }
    }
  }
  blend(x: number, y: number, c: RGB, a: number): void {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H || a <= 0) return;
    const i = (iy * W + ix) * 3;
    const inv = 1 - a;
    this.data[i] = clamp255(this.data[i] * inv + c[0] * a);
    this.data[i + 1] = clamp255(this.data[i + 1] * inv + c[1] * a);
    this.data[i + 2] = clamp255(this.data[i + 2] * inv + c[2] * a);
  }
  // Filled ellipse, optional rotation (radians).
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1, rot = 0): void {
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const x0 = Math.max(0, Math.floor(cx - rx - ry)), x1 = Math.min(W - 1, Math.ceil(cx + rx + ry));
    const y0 = Math.max(0, Math.floor(cy - rx - ry)), y1 = Math.min(H - 1, Math.ceil(cy + rx + ry));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy;
        const px = dx * cos + dy * sin, py = -dx * sin + dy * cos;
        const v = (px * px) / (rx * rx) + (py * py) / (ry * ry);
        if (v <= 1) this.blend(x, y, c, a);
      }
    }
  }
  // Ellipse with a soft feathered edge (for shadows and glows).
  softEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a: number, feather = 0.35): void {
    const x0 = Math.max(0, Math.floor(cx - rx * 1.4)), x1 = Math.min(W - 1, Math.ceil(cx + rx * 1.4));
    const y0 = Math.max(0, Math.floor(cy - ry * 1.4)), y1 = Math.min(H - 1, Math.ceil(cy + ry * 1.4));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const v = ((x - cx) ** 2) / (rx * rx) + ((y - cy) ** 2) / (ry * ry);
        if (v > 1.4 * 1.4) continue;
        const edge = v <= 1 ? 1 : 1 - (Math.sqrt(v) - 1) / (1.4 - 1) * feather - (1 - feather);
        const aa = a * Math.max(0, Math.min(1, edge));
        if (aa > 0) this.blend(x, y, c, aa);
      }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
    this.ellipse(cx, cy, r, r, c, a);
  }
  // Scanline-filled polygon.
  poly(pts: [number, number][], c: RGB, a = 1): void {
    let minY = H, maxY = 0;
    for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.ceil(maxY)); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(W - 1, Math.floor(xs[k + 1])); x++) {
          this.blend(x, y, c, a);
        }
      }
    }
  }
  // Thick line with round caps (capsule).
  line(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB, a = 1): void {
    const r = w / 2;
    const x0 = Math.max(0, Math.floor(Math.min(x1, x2) - r)), x1b = Math.min(W - 1, Math.ceil(Math.max(x1, x2) + r));
    const y0 = Math.max(0, Math.floor(Math.min(y1, y2) - r)), y1b = Math.min(H - 1, Math.ceil(Math.max(y1, y2) + r));
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1b; y++) {
      for (let x = x0; x <= x1b; x++) {
        let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const px = x1 + t * dx, py = y1 + t * dy;
        const d = Math.hypot(x - px, y - py);
        if (d <= r) {
          // Slightly feather the edge so strokes look soft, not aliased.
          const aa = a * Math.max(0, Math.min(1, r - d + 0.5));
          this.blend(x, y, c, aa);
        }
      }
    }
  }
  // Polyline through points (used for arcs, yarn curls, whiskers).
  path(pts: [number, number][], w: number, c: RGB, a = 1): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      this.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], w, c, a);
    }
  }
  // Arc points helper.
  arc(cx: number, cy: number, r: number, a0: number, a1: number, steps = 24): [number, number][] {
    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const t = a0 + ((a1 - a0) * i) / steps;
      pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
    return pts;
  }
}

const cv = new Canvas();

// ------------------------------------------------------------------ palette
const CREAM: RGB = [255, 241, 220];
const FUR: RGB = [245, 165, 74];
const FUR_DARK: RGB = [224, 138, 46];
const FUR_LIGHT: RGB = [252, 196, 120];
const STRIPE: RGB = [214, 122, 32];
const PINK: RGB = [247, 168, 168];
const NOSE: RGB = [238, 120, 120];
const EYE_AMBER: RGB = [242, 177, 52];
const EYE_AMBER_DARK: RGB = [200, 130, 20];
const PUPIL: RGB = [43, 27, 18];
const WHITE: RGB = [255, 255, 255];
const YARN: RGB = [233, 79, 79];
const YARN_DARK: RGB = [190, 50, 50];
const WOOD: RGB = [217, 160, 102];
const WOOD_DARK: RGB = [190, 130, 70];
const RUG: RGB = [232, 178, 150];
const RUG_EDGE: RGB = [205, 140, 110];

// ------------------------------------------------------------- 1. backdrop
cv.background([255, 233, 201], [255, 201, 143], [255, 247, 230], 512, 420, 520);

// Soft bokeh dots, low alpha, warm tones — depth without clutter.
for (let i = 0; i < 26; i++) {
  const x = 40 + rand() * 944, y = 30 + rand() * 560, r = 8 + rand() * 26;
  const warm: RGB = rand() > 0.5 ? [255, 220, 160] : [255, 200, 180];
  cv.softEllipse(x, y, r, r, warm, 0.10 + rand() * 0.10);
}
// A few tiny floating dust motes / sparkles near the light.
for (let i = 0; i < 14; i++) {
  const x = 120 + rand() * 780, y = 90 + rand() * 420;
  cv.circle(x, y, 2 + rand() * 2.5, [255, 255, 240], 0.5);
}

// ------------------------------------------------------------- 2. floor + rug
cv.poly([[0, 800], [1024, 800], [1024, 1024], [0, 1024]], WOOD, 1);
for (let y = 830; y < 1024; y += 46) cv.line(0, y, 1024, y, 3, WOOD_DARK, 0.55);
for (let i = 0; i < 5; i++) {
  const x = 130 + i * 200;
  cv.line(x, 800, x - 30, 1024, 2, WOOD_DARK, 0.35);
}
// Round rug under the kitten.
cv.ellipse(512, 872, 330, 92, RUG_EDGE, 1);
cv.ellipse(512, 868, 312, 82, RUG, 1);
cv.ellipse(512, 868, 312, 82, [255, 255, 255], 0.06);
// Rug ring pattern.
cv.ellipse(512, 868, 250, 62, RUG_EDGE, 0.5);

// ------------------------------------------------------------- 3. tail (behind body)
cv.path([[700, 760], [780, 800], [850, 760], [872, 680], [840, 620]], 54, FUR, 1);
cv.path([[700, 760], [780, 800], [850, 760], [872, 680], [840, 620]], 54, FUR_LIGHT, 0.25);
// Tail stripes (v2: cream tip removed — it read as a detached white ball).
cv.line(800, 796, 836, 748, 10, STRIPE, 0.85);
cv.line(852, 724, 872, 676, 10, STRIPE, 0.85);
cv.line(846, 652, 830, 622, 9, STRIPE, 0.85);

// ------------------------------------------------------------- 4. body
// Soft ground shadow first.
cv.softEllipse(512, 884, 250, 46, [120, 70, 30], 0.28);
// Sitting body: big rounded shape.
cv.ellipse(512, 700, 205, 185, FUR, 1);
// Haunches.
cv.ellipse(360, 800, 105, 80, FUR, 1);
cv.ellipse(664, 800, 105, 80, FUR, 1);
// Cream belly patch.
cv.ellipse(512, 742, 128, 128, CREAM, 1);
// Back stripes.
cv.path(cv.arc(512, 700, 150, Math.PI * 1.15, Math.PI * 1.45), 12, STRIPE, 0.8);
cv.path(cv.arc(512, 700, 150, Math.PI * 1.55, Math.PI * 1.85), 12, STRIPE, 0.8);

// Fur texture on the body: short seeded strokes, clipped to the body ellipse.
for (let i = 0; i < 420; i++) {
  const a = rand() * Math.PI * 2, rr = Math.sqrt(rand());
  const x = 512 + Math.cos(a) * 200 * rr, y = 700 + Math.sin(a) * 180 * rr;
  // Skip the cream belly.
  if (((x - 512) ** 2) / (128 * 128) + ((y - 742) ** 2) / (128 * 128) < 0.9) continue;
  const len = 6 + rand() * 10, ang = a + Math.PI / 2 + (rand() - 0.5) * 0.6;
  const c: RGB = rand() > 0.5 ? FUR_DARK : FUR_LIGHT;
  cv.line(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len, 2.2, c, 0.35);
}

// ------------------------------------------------------------- 5. head
// Ears (behind head circle).
cv.poly([[352, 330], [392, 168], [470, 300]], FUR, 1);
cv.poly([[672, 330], [632, 168], [554, 300]], FUR, 1);
cv.poly([[376, 306], [398, 208], [448, 286]], PINK, 1);
cv.poly([[648, 306], [626, 208], [576, 286]], PINK, 1);
// Ear fur tufts removed (v1: they read as antennae).

// Head.
cv.circle(512, 440, 188, FUR, 1);
// Cream muzzle / cheeks patch.
cv.ellipse(512, 540, 138, 92, CREAM, 1);
// Forehead stripes: three short vertical strokes high on the forehead
// (v1: arcs above the eyes read as worried eyebrows).
cv.line(478, 292, 470, 332, 11, STRIPE, 0.85);
cv.line(512, 284, 512, 326, 11, STRIPE, 0.85);
cv.line(546, 292, 554, 332, 11, STRIPE, 0.85);
// Cheek stripes.
cv.line(352, 470, 392, 478, 9, STRIPE, 0.7);
cv.line(672, 470, 632, 478, 9, STRIPE, 0.7);

// Fur texture on the head.
for (let i = 0; i < 260; i++) {
  const a = rand() * Math.PI * 2, rr = Math.sqrt(rand());
  const x = 512 + Math.cos(a) * 182 * rr, y = 440 + Math.sin(a) * 182 * rr;
  if (((x - 512) ** 2) / (138 * 138) + ((y - 540) ** 2) / (92 * 92) < 0.9) continue;
  if (y > 300 && y < 500 && Math.abs(x - 512) < 130) continue; // keep eye area clean
  const len = 5 + rand() * 8, ang = a + Math.PI / 2 + (rand() - 0.5) * 0.6;
  const c: RGB = rand() > 0.5 ? FUR_DARK : FUR_LIGHT;
  cv.line(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len, 2, c, 0.3);
}

// ------------------------------------------------------------- 6. eyes — the melt factor
function eye(cx: number, cy: number): void {
  // Eye white (barely visible rim, kittens have huge irises).
  cv.ellipse(cx, cy, 46, 54, [255, 250, 240], 1);
  // Iris with darker rim.
  cv.ellipse(cx, cy, 42, 50, EYE_AMBER_DARK, 1);
  cv.ellipse(cx, cy, 36, 44, EYE_AMBER, 1);
  // Iris radial shading: darker top.
  cv.ellipse(cx, cy - 14, 36, 26, EYE_AMBER_DARK, 0.45);
  // Big round pupil (v2: slightly larger so the gaze reads soft, not googly).
  cv.ellipse(cx, cy, 17, 28, PUPIL, 1);
  // Highlights: one big, one small — the sparkle that makes eyes melt.
  cv.circle(cx - 12, cy - 18, 11, WHITE, 0.95);
  cv.circle(cx + 12, cy + 14, 5, WHITE, 0.85);
  // Upper lid line for a soft, sleepy-happy expression.
  cv.path(cv.arc(cx, cy - 6, 48, Math.PI * 1.15, Math.PI * 1.85), 5, FUR_DARK, 0.8);
}
eye(438, 428);
eye(586, 428);

// ------------------------------------------------------------- 7. nose, mouth, whiskers, blush
// Tiny pink nose: rounded triangle.
cv.poly([[492, 512], [532, 512], [512, 538]], NOSE, 1);
cv.circle(496, 514, 8, NOSE, 1);
cv.circle(528, 514, 8, NOSE, 1);
cv.circle(512, 534, 7, NOSE, 1);
// Nose shine.
cv.circle(504, 516, 3.5, [255, 210, 210], 0.9);
// Mouth: little "w" / cat smile.
cv.path(cv.arc(492, 540, 20, Math.PI * 0.1, Math.PI * 0.9), 4.5, [150, 80, 60], 0.9);
cv.path(cv.arc(532, 540, 20, Math.PI * 0.1, Math.PI * 0.9), 4.5, [150, 80, 60], 0.9);
// Chin.
cv.circle(512, 566, 10, CREAM, 1);
// Blush.
cv.softEllipse(392, 522, 30, 18, [255, 150, 140], 0.35);
cv.softEllipse(632, 522, 30, 18, [255, 150, 140], 0.35);
// Whiskers: long, thin, slightly curved.
const whisker: RGB = [255, 250, 240];
cv.path([[392, 512], [300, 500], [238, 488]], 3, whisker, 0.95);
cv.path([[392, 534], [296, 536], [232, 540]], 3, whisker, 0.95);
cv.path([[392, 556], [302, 572], [244, 592]], 3, whisker, 0.95);
cv.path([[632, 512], [724, 500], [786, 488]], 3, whisker, 0.95);
cv.path([[632, 534], [728, 536], [792, 540]], 3, whisker, 0.95);
cv.path([[632, 556], [722, 572], [780, 592]], 3, whisker, 0.95);

// ------------------------------------------------------------- 8. front paws
cv.ellipse(438, 856, 62, 52, FUR, 1);
cv.ellipse(586, 856, 62, 52, FUR, 1);
cv.ellipse(438, 872, 46, 30, CREAM, 1);
cv.ellipse(586, 872, 46, 30, CREAM, 1);
// Toe lines.
cv.line(424, 858, 424, 892, 3, FUR_DARK, 0.6);
cv.line(452, 858, 452, 892, 3, FUR_DARK, 0.6);
cv.line(572, 858, 572, 892, 3, FUR_DARK, 0.6);
cv.line(600, 858, 600, 892, 3, FUR_DARK, 0.6);

// ------------------------------------------------------------- 9. yarn ball + string (the fresh moment)
cv.softEllipse(268, 856, 96, 30, [120, 70, 30], 0.25);
// Ball.
cv.circle(268, 812, 66, YARN, 1);
cv.circle(268, 812, 66, [255, 120, 120], 0.18);
// Yarn wrap arcs.
cv.path(cv.arc(268, 812, 52, Math.PI * 0.15, Math.PI * 0.85), 5, YARN_DARK, 0.8);
// Ball highlight (v3: a soft sheen so the ball reads round, not flat).
cv.path(cv.arc(248, 792, 44, Math.PI * 1.05, Math.PI * 1.6), 7, [255, 150, 150], 0.55);
cv.path(cv.arc(268, 812, 40, Math.PI * 1.1, Math.PI * 1.8), 5, YARN_DARK, 0.8);
cv.path(cv.arc(268, 812, 58, Math.PI * 1.2, Math.PI * 1.7), 5, YARN_DARK, 0.7);
cv.path(cv.arc(268, 812, 30, Math.PI * 0.3, Math.PI * 1.0), 4, YARN_DARK, 0.7);
cv.path(cv.arc(268, 812, 62, Math.PI * 1.9, Math.PI * 2.5), 5, YARN_DARK, 0.7);
// Loose string curling from the ball to the kitten's paw (v3: endpoint now
// tucks under the left paw instead of stopping just short of it).
cv.path([[320, 846], [360, 872], [396, 862], [428, 856]], 4.5, YARN, 0.95);
cv.path([[320, 846], [360, 872], [396, 862], [428, 856]], 4.5, YARN_DARK, 0.25);

// Tiny heart floating clear of the ear (v2: redrawn as a solid filled heart;
// v1's stroked arcs came out broken and overlapped the ear).
const HEART: RGB = [255, 120, 130];
cv.circle(700, 196, 15, HEART, 1);
cv.circle(728, 196, 15, HEART, 1);
cv.poly([[688, 202], [740, 202], [714, 234]], HEART, 1);
cv.circle(706, 192, 5, [255, 180, 185], 0.9);

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(): Buffer {
  // Per-row filter: pick the filter (None/Up) with the smallest signed-byte sum.
  const raw = Buffer.alloc((W * 3 + 1) * H);
  const prev = Buffer.alloc(W * 3);
  for (let y = 0; y < H; y++) {
    const row = Buffer.from(cv.data.buffer, y * W * 3, W * 3);
    let bestF = 0, bestScore = Infinity, bestRow = row;
    for (const f of [0, 2]) {
      const out = Buffer.alloc(W * 3);
      let score = 0;
      for (let i = 0; i < W * 3; i++) {
        const v = f === 0 ? row[i] : (row[i] - prev[i] + 256) & 0xff;
        out[i] = v;
        score += Math.abs(v < 128 ? v : v - 256);
      }
      if (score < bestScore) { bestScore = score; bestF = f; bestRow = out; }
    }
    raw[y * (W * 3 + 1)] = bestF;
    bestRow.copy(raw, y * (W * 3 + 1) + 1);
    row.copy(prev);
  }
  const idat = deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? join(process.cwd(), "output");
mkdirSync(outDir, { recursive: true });
const png = encodePNG();
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
console.log(`wrote ${outPath} (${png.length} bytes, ${W}x${H})`);
