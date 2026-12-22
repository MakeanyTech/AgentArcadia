// Turns a picture into text cells for a terminal that cannot show pictures.
// Each cell is one block character in two colors, whichever comes closest to
// the 4x8 pixels it stands for.
export const CELL_W = 4, CELL_H = 8;
const N = CELL_W * CELL_H;

// Every shape to choose from, as the pixels its text color covers. Only block
// elements: nearly every font has them, and they are always one column wide.
const shape = (ch, on) => ({ code: ch.codePointAt(0), on: Uint8Array.from({ length: N }, (_, i) => (on(i % CELL_W, Math.floor(i / CELL_W)) ? 1 : 0)) });
const SHAPES = [
  ...['▁', '▂', '▃', '▄', '▅', '▆', '▇'].map((ch, i) => shape(ch, (x, y) => y >= CELL_H - 1 - i)),
  ...['▎', '▌', '▊'].map((ch, i) => shape(ch, x => x <= i)),
  shape('▘', (x, y) => x < 2 && y < 4), shape('▝', (x, y) => x > 1 && y < 4),
  shape('▖', (x, y) => x < 2 && y > 3), shape('▗', (x, y) => x > 1 && y > 3),
  shape('▚', (x, y) => (x < 2) === (y < 4)),
];
const FULL = 0x20;

const MAX_PAIRS = 1000; // of colors; a terminal pane paints up to 1024 at once

// `px` is RGB, `cols * CELL_W` by `rows * CELL_H`. Returns three numbers a cell:
// character, text color, background.
export function fitCells(px, cols, rows) {
  const count = cols * rows, W = cols * CELL_W, fit = new Float64Array(count * 6), code = new Uint16Array(count);
  const r = new Float64Array(N), g = new Float64Array(N), b = new Float64Array(N);
  for (let c = 0; c < count; c++) {
    const top = (Math.floor(c / cols) * CELL_H * W + (c % cols) * CELL_W) * 3;
    let R = 0, G = 0, B = 0, sq = 0;
    for (let i = 0; i < N; i++) {
      const o = top + ((i >> 2) * W + (i & 3)) * 3, x = px[o], y = px[o + 1], z = px[o + 2];
      r[i] = x; g[i] = y; b[i] = z; R += x; G += y; B += z; sq += x * x + y * y + z * z;
    }
    // The best split leaves the least difference inside each part, which is the
    // one whose parts' averages explain the most.
    const whole = (R * R + G * G + B * B) / N;
    let best = whole + 1200, pick = null, n = N, x = R, y = G, z = B;
    if (sq > best) for (const s of SHAPES) {
      let k = 0, u = 0, v = 0, w = 0;
      for (let i = 0; i < N; i++) if (s.on[i]) { k++; u += r[i]; v += g[i]; w += b[i]; }
      const score = (u * u + v * v + w * w) / k + ((R - u) ** 2 + (G - v) ** 2 + (B - w) ** 2) / (N - k);
      if (score > best) { best = score; pick = s; n = k; x = u; y = v; z = w; }
    }
    code[c] = pick ? pick.code : FULL;
    const m = pick ? N - n : N, rest = pick ? [R - x, G - y, B - z] : [R, G, B];
    fit.set([x / n, y / n, z / n, rest[0] / m, rest[1] / m, rest[2] / m], c * 6);
  }
  // Round the colors just enough to have few pairs.
  for (let step = 6; ; step *= 1.15) {
    const out = new Uint32Array(count * 3), pairs = new Set();
    const near = v => Math.min(255, Math.round(Math.round(v / step) * step));
    for (let c = 0; c < count; c++) {
      const at = c * 6, fg = near(fit[at]) << 16 | near(fit[at + 1]) << 8 | near(fit[at + 2]), bg = near(fit[at + 3]) << 16 | near(fit[at + 4]) << 8 | near(fit[at + 5]);
      out[c * 3] = fg === bg ? FULL : code[c]; out[c * 3 + 1] = fg; out[c * 3 + 2] = bg;
      pairs.add(fg * 0x1000000 + bg);
    }
    if (pairs.size <= MAX_PAIRS || step > 60) return out;
  }
}
