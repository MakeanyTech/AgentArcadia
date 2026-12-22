// Turns pixels and text into terminal output, redrawing only changed rows.

export const DEFAULT = -1;

export function colorMode(env = process.env) {
  if (/^(truecolor|24bit)$/i.test(env.COLORTERM || '')) return 'true';
  if (/^(iTerm\.app|WezTerm|ghostty|vscode|Hyper|Tabby)$/i.test(env.TERM_PROGRAM || '')) return 'true';
  if (/kitty|ghostty|wezterm|alacritty|foot/i.test(env.TERM || '')) return 'true';
  return '256';
}

function to256(c) {
  const r = c >> 16 & 255, g = c >> 8 & 255, b = c & 255;
  const q = v => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  const lvl = [0, 95, 135, 175, 215, 255];
  const ci = 16 + 36 * q(r) + 6 * q(g) + q(b);
  const cd = (lvl[q(r)] - r) ** 2 + (lvl[q(g)] - g) ** 2 + (lvl[q(b)] - b) ** 2;
  const avg = (r + g + b) / 3, gi = Math.max(0, Math.min(23, Math.round((avg - 8) / 10)));
  const gv = 8 + gi * 10, gd = (gv - r) ** 2 + (gv - g) ** 2 + (gv - b) ** 2;
  return gd < cd ? 232 + gi : ci;
}

const code = (c, mode, fg) => mode === 'true'
  ? `\x1b[${fg ? 38 : 48};2;${c >> 16 & 255};${c >> 8 & 255};${c & 255}m`
  : `\x1b[${fg ? 38 : 48};5;${to256(c)}m`;

export class Grid {
  constructor(cols, rows) {
    this.cols = Math.max(1, cols); this.rows = Math.max(1, rows);
    const n = this.cols * this.rows;
    this.ch = new Array(n).fill(' ');
    this.fg = new Int32Array(n).fill(DEFAULT);
    this.bg = new Int32Array(n).fill(DEFAULT);
    this.bold = new Uint8Array(n);
    this.used = new Uint8Array(n);
  }
  put(col, row, ch, fg = DEFAULT, bg, bold = 0) {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return;
    const i = row * this.cols + col;
    this.ch[i] = ch; this.fg[i] = fg; this.bold[i] = bold; this.used[i] = 1;
    if (bg !== undefined) this.bg[i] = bg;
  }
  fill(col, row, w, h, bg) {
    for (let r = row; r < row + h; r++) for (let c = col; c < col + w; c++) this.put(c, r, ' ', DEFAULT, bg);
  }
  // Writes text, clipped to maxW cells. Returns the number of cells used.
  text(col, row, str, { fg = DEFAULT, bg, bold = 0, maxW = Infinity } = {}) {
    let n = 0;
    for (const ch of String(str)) {
      if (n >= maxW) break;
      this.put(col + n, row, ch, fg, bg, bold);
      n++;
    }
    return n;
  }
  // Draws a pixel canvas at (col, row), two pixels per cell.
  blit(cv, col0, row0) {
    const rows = Math.floor(cv.h / 2);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cv.w; c++) {
      const top = cv.buf[(2 * r) * cv.w + c], bot = cv.buf[(2 * r + 1) * cv.w + c];
      if (top === bot) this.put(col0 + c, row0 + r, ' ', DEFAULT, top);
      else this.put(col0 + c, row0 + r, '▀', top, bot);
    }
  }
}

// One row, columns c0 up to (not including) c1.
export function serializeRange(grid, mode, r, c0 = 0, c1 = grid.cols) {
  let s = '', fg = -2, bg = -2, bold = 0;
  for (let c = c0; c < c1; c++) {
    const i = r * grid.cols + c, ch = grid.ch[i];
    if (grid.bg[i] !== bg) { bg = grid.bg[i]; s += bg === DEFAULT ? '\x1b[49m' : code(bg, mode, false); }
    if (ch !== ' ' && grid.fg[i] !== fg) { fg = grid.fg[i]; s += fg === DEFAULT ? '\x1b[39m' : code(fg, mode, true); }
    if (grid.bold[i] !== bold) { bold = grid.bold[i]; s += bold ? '\x1b[1m' : '\x1b[22m'; }
    s += ch;
  }
  return s + '\x1b[0m';
}

export function serialize(grid, mode = 'true') {
  const out = [];
  for (let r = 0; r < grid.rows; r++) out.push(serializeRange(grid, mode, r));
  return out;
}

// Only the cells that were written, each run placed with a cursor move.
// Used to draw labels on top of an image without touching the rest.
export function serializeRuns(grid, mode, row0 = 0, col0 = 0) {
  let s = '';
  for (let r = 0; r < grid.rows; r++) {
    let c = 0;
    while (c < grid.cols) {
      if (!grid.used[r * grid.cols + c]) { c++; continue; }
      let e = c;
      while (e < grid.cols && grid.used[r * grid.cols + e]) e++;
      s += `\x1b[${row0 + r + 1};${col0 + c + 1}H` + serializeRange(grid, mode, r, c, e);
      c = e;
    }
  }
  return s;
}

export class Screen {
  constructor(out) { this.out = out; this.prev = []; }
  draw(lines) {
    let s = '';
    for (let r = 0; r < lines.length; r++) if (lines[r] !== this.prev[r]) s += `\x1b[${r + 1};1H${lines[r]}`;
    this.prev = lines;
    // Synchronized update, so terminals that support it never show half a frame.
    if (s) this.out.write(`\x1b[?2026h${s}\x1b[?2026l`);
  }
  reset() { this.prev = []; this.segs = new Map(); this.out.write('\x1b[0m\x1b[2J'); }
  // Like draw, for pieces of rows: [{ key, row, col, str }]. Returns the output instead of writing it.
  diffSegments(segs) {
    this.segs ||= new Map();
    let s = '';
    for (const g of segs) if (this.segs.get(g.key) !== g.str) { this.segs.set(g.key, g.str); s += `\x1b[${g.row + 1};${g.col + 1}H${g.str}`; }
    return s;
  }
}
