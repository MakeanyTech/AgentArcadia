// A small GIF writer: one palette for the whole clip, and each frame holds
// only the pixels that changed.

const key = (r, g, b) => (r >> 2) << 12 | (g >> 2) << 6 | b >> 2;

// Median cut over the colors of some sample frames.
function makePalette(samples, size) {
  const count = new Map();
  for (const px of samples) for (let i = 0; i < px.length; i += 3) { const k = key(px[i], px[i + 1], px[i + 2]); count.set(k, (count.get(k) || 0) + 1); }
  // Rare colors matter too (fire, windows), so common ones do not count in full.
  const all = [...count].map(([k, n]) => [k >> 12 & 63, k >> 6 & 63, k & 63, Math.sqrt(n)]);
  const box = list => {
    const span = [0, 1, 2].map(c => { let lo = 63, hi = 0; for (const q of list) { if (q[c] < lo) lo = q[c]; if (q[c] > hi) hi = q[c]; } return hi - lo; });
    const c = span.indexOf(Math.max(...span)), n = list.reduce((s, q) => s + q[3], 0);
    return { list, c, n, score: span[c] * Math.sqrt(n) };
  };
  const boxes = [box(all)];
  while (boxes.length < size) {
    boxes.sort((a, b) => b.score - a.score);
    const { list, c, n, score } = boxes[0];
    if (!score) break;
    list.sort((a, b) => a[c] - b[c]);
    let at = 0, sum = 0;
    while (at < list.length - 1 && sum + list[at][3] < n / 2) sum += list[at++][3];
    at = Math.max(1, at);
    boxes.splice(0, 1, box(list.slice(0, at)), box(list.slice(at)));
  }
  return boxes.map(({ list, n }) => [0, 1, 2].map(c => Math.round(list.reduce((s, q) => s + q[c] * q[3], 0) / n * 255 / 63)));
}

function lzw(px, bits) {
  const out = [], clear = 1 << bits;
  let buf = 0, have = 0, size, next, table;
  const put = code => { buf |= code << have; have += size; while (have >= 8) { out.push(buf & 255); buf >>>= 8; have -= 8; } };
  const reset = () => { table = new Map(); next = clear + 2; size = bits + 1; };
  reset(); put(clear);
  let cur = px[0];
  for (let i = 1; i < px.length; i++) {
    const k = cur << 8 | px[i], hit = table.get(k);
    if (hit !== undefined) { cur = hit; continue; }
    put(cur);
    if (next === 4096) { put(clear); reset(); }
    else { if (next === 1 << size) size++; table.set(k, next++); }
    cur = px[i];
  }
  put(cur); put(clear + 1);
  if (have) out.push(buf & 255);
  const parts = [Buffer.from([bits])];
  for (let i = 0; i < out.length; i += 255) { const p = out.slice(i, i + 255); parts.push(Buffer.from([p.length, ...p])); }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

// `frames` are RGB pixels, `delay` is in hundredths of a second.
export function encodeGIF(w, h, frames, delay, samples = 16) {
  const step = Math.max(1, Math.floor(frames.length / samples));
  const colors = makePalette(frames.filter((_, i) => i % step === 0), 255), CLEAR = 255;
  const table = Buffer.alloc(768);
  colors.forEach((c, i) => table.set(c, i * 3));
  const near = new Map();
  const nearest = (r, g, b) => {
    const k = key(r, g, b);
    let at = near.get(k);
    if (at === undefined) {
      let best = Infinity;
      colors.forEach((c, i) => { const d = 2 * (c[0] - r) ** 2 + 4 * (c[1] - g) ** 2 + 3 * (c[2] - b) ** 2; if (d < best) { best = d; at = i; } });
      near.set(k, at);
    }
    return at;
  };
  const u16 = n => [n & 255, n >> 8];
  const parts = [Buffer.from('GIF89a'), Buffer.from([...u16(w), ...u16(h), 0xf7, 0, 0]), table, Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])];
  let shown = null;
  for (const px of frames) {
    const now = new Uint8Array(w * h);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let i = 0; i < now.length; i++) {
      now[i] = nearest(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]);
      if (shown && shown[i] === now[i]) continue;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) x0 = y0 = x1 = y1 = 0;
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1, cut = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) { const i = (y + y0) * w + x + x0; cut[y * fw + x] = shown && shown[i] === now[i] ? CLEAR : now[i]; }
    parts.push(Buffer.from([0x21, 0xf9, 4, 5, ...u16(delay), CLEAR, 0, 0x2c, ...u16(x0), ...u16(y0), ...u16(fw), ...u16(fh), 0]), lzw(cut, 8));
    shown = now;
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
