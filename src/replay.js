// "While you were away": what changed on one island since a snapshot of it, and
// how to play the events since then quickly. The browser uses this file too.

import { stagesOf } from './town.js';

// One island as it is now, on its own, so events can be applied to it later.
export function snapshot(state, name) {
  const p = state.projects[name];
  if (!p) return null;
  const sessions = Object.fromEntries(Object.entries(state.sessions).filter(([, s]) => s.project === name));
  return JSON.parse(JSON.stringify({ version: 1, seed: state.seed, projects: { [name]: p }, sessions, feed: [] }));
}

const some = (n, one, many) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

// In words, or null when nothing happened worth telling.
export function summarize(before, now) {
  if (!before || !now) return null;
  let built = 0, grew = 0, burning = now.forgeFire ? 1 : 0;
  for (const b of Object.values(now.buildings)) {
    const was = before.buildings[b.file];
    if (b.fire) burning++;
    if (b.edits && !(was && was.edits)) built++;
    else if (was && b.floors > was.floors) grew++;
  }
  const a = stagesOf(before), b = stagesOf(now), center = Object.keys(b).filter(k => b[k] > a[k]);
  const fires = now.stats.fires - before.stats.fires, greens = now.stats.greens - before.stats.greens;
  const text = [
    ...some(built, 'new building', 'new buildings'),
    ...(built ? some(grew, 'grew taller', 'grew taller') : some(grew, 'building grew taller', 'buildings grew taller')),
    ...center.map(k => (k === 'tree' && a.tree === 1 ? 'a tree was planted' : `the ${k === 'tree' ? 'town tree' : k} grew`)),
    ...(fires > 0 ? [`${fires} ${fires === 1 ? 'fire' : 'fires'}${burning ? `, ${burning} still burning` : fires === 1 ? ', now out' : ', all out'}`] : []),
    ...(greens > 0 ? ['tests passed'] : []),
  ].join(' · ');
  return text ? { built, grew, center, fires: Math.max(0, fires), burning, greens: Math.max(0, greens), text } : null;
}

const BIG_S = 10, ALL_S = 18; // the longest the big moments, and everything, may take
const isBig = e => e.ev === 'Stop' || e.ev === 'PostToolUseFailure' && e.kind === 'run' || e.ev === 'PostToolUse' && e.kind === 'run' && !!e.test && !e.unsure;
const isBuild = e => e.ev === 'Changed' || e.ev === 'PostToolUse' && (e.kind === 'write' || !!e.files);

// When to show each event, in seconds from the start. Waiting is left out, and
// what matters gets the most time however much there was.
export function plan(events) {
  const want = e => (isBig(e) ? 0.9 : isBuild(e) ? 0.45 : e.ev === 'PreToolUse' ? 0.15 : 0.03);
  let big = 0, small = 0;
  for (const e of events) if (isBig(e)) big += want(e); else small += want(e);
  const kb = Math.min(1, BIG_S / (big || 1)), ks = Math.min(1, (ALL_S - big * kb) / (small || 1));
  let t = 0.6;
  const steps = events.map(event => { const at = t; t += want(event) * (isBig(event) ? kb : ks); return { at, event }; });
  return { steps, length: t + 1.2 };
}
