// Real images in the terminal, using the inline image protocol that iTerm2
// (and WezTerm) understand. Other terminals get the block-pixel town.

export function detectGraphics(env = process.env) {
  const forced = String(env.AGENT_ARCADIA_GRAPHICS || env.AGENT_TOWN_GRAPHICS || '').toLowerCase();
  if (forced === 'iterm' || forced === 'blocks') return forced;
  // tmux and screen swallow image sequences unless specially configured.
  if (env.TMUX || /^screen/.test(env.TERM || '')) return 'blocks';
  if (env.TERM_PROGRAM === 'iTerm.app' || env.LC_TERMINAL === 'iTerm2' || env.TERM_PROGRAM === 'WezTerm') return 'iterm';
  return 'blocks';
}

// Asks the terminal how big one character cell is, in points, and its pixel scale.
// stdin must already be in raw mode.
export function queryCellSize(inp, out, timeout = 400) {
  return new Promise(resolve => {
    let buf = '';
    const done = v => { clearTimeout(timer); inp.off('data', on); resolve(v); };
    const on = d => {
      buf += d.toString();
      const m = buf.match(/ReportCellSize=([\d.]+);([\d.]+)(?:;([\d.]+))?/);
      if (m) done({ h: Number(m[1]), w: Number(m[2]), scale: m[3] ? Number(m[3]) : 1 });
    };
    const timer = setTimeout(() => done(null), timeout);
    inp.on('data', on);
    out.write('\x1b]1337;ReportCellSize\x07');
  });
}

// An image stretched over exactly cols x rows cells at the cursor.
export function inlineImage(png, cols, rows) {
  return `\x1b]1337;File=inline=1;size=${png.length};width=${cols};height=${rows};preserveAspectRatio=0;doNotMoveCursor=1:${png.toString('base64')}\x07`;
}

// Pixel size to render for an area of cols x rows cells, capped so frames stay quick.
export function imageSize(cell, cols, rows, cap = 1.2e6) {
  const c = cell || { w: 8, h: 16, scale: 2 };
  let W = Math.round(cols * c.w * c.scale), H = Math.round(rows * c.h * c.scale);
  if (W * H > cap) { const k = Math.sqrt(cap / (W * H)); W = Math.round(W * k); H = Math.round(H * k); }
  return [Math.max(16, W), Math.max(16, H)];
}
