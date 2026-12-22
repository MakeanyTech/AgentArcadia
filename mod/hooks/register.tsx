import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type {} from '../types' // what this pane keeps in $.state

// The town server renders the island; this mod only shows its frames, and
// starts the server when it is down.
async function townUrl($: EngineInterface): Promise<string> {
  const port = Number(await $.env.get('AGENT_TOWN_PORT'))
  return `http://127.0.0.1:${Number.isInteger(port) && port > 0 ? port : 4917}`
}

// Runs an agent-town command, true once it worked. The program is
// beside this mod's folder. An app opened from the Dock or Start menu often
// cannot see Node on its PATH, so the town notes which Node it runs on.
async function town($: EngineInterface, ...args: string[]): Promise<boolean> {
  // This pane is part of the plugin, or on its own in the npm package's mod folder.
  let base = ''
  for (const b of [$.plugin.root, `${$.plugin.root}/..`]) if (!base && (await $.fs.exists(`${b}/bin/agent-town.js`).catch(() => false))) base = b
  const cli = `${base}/bin/agent-town.js`
  if (!base) { problem = 'The rest of Agent Town is missing. Keep the mod folder inside the Agent Town folder.'; return false }
  const user = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  const home = (await $.env.get('AGENT_TOWN_HOME')) || `${user}/.agent-town`
  const noted = (await $.fs.read(`${home}/node`).catch(() => '')).trim()
  // run.sh looks in the places version managers use. Windows has no sh.
  for (const run of [noted && [noted, cli], ['/bin/sh', `${base}/hooks/run.sh`], ['node', cli]]) {
    if (!run) continue
    const ran = await $.process.run([...run, ...args], { timeoutMs: 8000 }).catch(() => null)
    if (ran?.exitCode === 127) { problem = 'Agent Town needs Node.js 18 or newer. Install it from nodejs.org, then press the button.'; return false }
    if (ran && ran.exitCode === 0) { problem = null; return true }
  }
  problem = `Could not start the town. In a terminal, run: node "${cli}" start`
  return false
}

// Starts the town in the background, outliving this session.
async function wake($: EngineInterface): Promise<void> {
  lastStart = Date.now()
  await town($, 'start', '--background')
}

const PANE = 'agent-town'
// One fixed description: the desktop app reuses a loaded picture on a redraw
// only while its alt text and size are the same too.
const ALT = 'The town'
const BUSY_MS = 250
const IDLE_MS = 1200
const DOWN_MS = 3000
const WAKING_MS = 250

type Frame = {
  id: string
  png: string | null
  w: number
  h: number
  busy: boolean
  project: string | null
  projects: string[]
  stats: { buildings: number; lit: number; fires: number; runs: number; greens: number } | null
  agents: { sid: string; status: string; doing: string; task: string; ago: string }[]
  districts: { name: string; color: string }[]
  needsYou: boolean
  feed: { text: string; kind: string; ago: string }[]
  status: string
  alerts: { seq: number; kind: string; project: string; text: string }[]
  seq: number
}

const pick = atom({ plugin: 'agent-town', key: 'pick' } as const, null)

// The module's own values: they start over on a reload, which is fine.
let frame: Frame | null = null
let png: string | null = null
let under: string | null = null // the picture before `png`, kept behind it
let seq = -1
let down = false
let lastStart = 0
let problem: string | null = null // why the town could not be started
let lastStatus = ''
let width = 60
let looping = false
let turn = 0 // which chain of ticks is current
let lookNow = () => {} // fetches a frame at once, after a button changes the island

const STATUS_COLOR: Record<string, string> = {
  working: '#e0a030', 'needs-you': '#e5484d', done: '#3fa36b', error: '#e5484d', idle: '#8a9599',
}
const FEED_COLOR: Record<string, string> = { fire: '#e5484d', green: '#3fa36b', done: '#3fa36b' }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'town', description: 'Show Agent Town beside the chat' })
    void $.ui.open({ id: PANE, title: 'Agent Town' })
    if (!looping) {
      looping = true
      const tick = async (mine: number): Promise<void> => {
        let wait = IDLE_MS
        try {
          const chosen = await read($, pick)
          const w = Math.min(1400, Math.max(360, width * 12))
          const h = Math.round(w * 0.6)
          const q = new URLSearchParams({ w: String(w), h: String(h), after: String(Math.max(0, seq)) })
          if (chosen) q.set('project', chosen)
          if (frame) q.set('since', frame.id)
          const res = await $.http.fetch(`${await townUrl($)}/api/frame?${q}`, { timeoutMs: 4000 })
          if (!res.ok) throw new Error(`town answered ${res.status}`)
          if (mine !== turn) return // a button changed the island meanwhile
          const got: Frame = JSON.parse(res.text)
          if (got.png && got.png !== png) { under = png; png = got.png }
          // The first answer only sets the mark: old moments make no toasts.
          if (seq >= 0) for (const a of got.alerts) $.ui.toast(a.text)
          seq = got.seq
          const changed = !frame || got.png !== null || JSON.stringify({ ...got, png: null, id: '' }) !== JSON.stringify({ ...frame, png: null, id: '' }) || down
          frame = got
          down = false
          problem = null
          if (got.status !== lastStatus) { lastStatus = got.status; $.ui.status(got.status) }
          if (changed) $.ui.invalidate('ui.render')
          wait = got.busy ? BUSY_MS : IDLE_MS
        } catch {
          if (mine !== turn) return
          if (!down) { down = true; $.ui.status('🏝 Agent Town is asleep'); lastStatus = ''; $.ui.invalidate('ui.render') }
          if (Date.now() - lastStart > 30000) {
            const before = problem
            await wake($)
            if (problem !== before) $.ui.invalidate('ui.render')
          }
          // Just started: it answers within a moment, so look again soon.
          wait = !problem && Date.now() - lastStart < 5000 ? WAKING_MS : DOWN_MS
        }
        if (mine === turn) $.clock.after(wait, () => { if (mine === turn) void tick(mine) })
      }
      lookNow = () => { void tick(++turn) }
      lookNow()
    }
    return next(e)
  })

  on('command.run', { command: 'town' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Agent Town', focus: true })
    $.ui.invalidate('ui.render')
    return { text: 'Agent Town is open beside the chat.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const closed = await next(e)
    $.ui.invalidate('ui.render') // the line above the prompt takes over
    return closed
  })

  // With the pane closed, one line above the prompt keeps the town in sight.
  // A terminal already has it under the prompt, from $.ui.status.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface === 'terminal' || e.props.hasSurvey || down || !frame) return next(e)
    if ((await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const open = async () => {
      await $.ui.open({ id: PANE, title: 'Agent Town' })
      $.ui.invalidate('ui.render')
    }
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        {frame.needsYou ? <Text color="#e5484d" bold>{frame.status}</Text> : <Text dimColor>{frame.status}</Text>}
        <Button key="open-town" label="Open town" plain onPress={open} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Image } = $.ui.resolve(e)
    width = Math.max(30, e.viewport?.columns ?? 60)
    const cols = width - 2
    const rows = Math.max(8, Math.round(cols * 0.3))
    const chosen = await read($, pick)

    if (down || !frame || !png) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold>🏝 Agent Town</Text>
          <Text dimColor>{problem ?? (down ? 'The town is asleep. Waking it up…' : 'Looking for the town…')}</Text>
          <Button label="Start the town" onPress={async () => { await wake($); $.ui.invalidate('ui.render') }} />
        </Box>
      )
    }

    const f = frame
    const names = f.projects
    const at = Math.max(0, names.indexOf(f.project ?? ''))
    const go = (d: number) => async () => {
      if (!names.length) return
      await update($, pick, () => names[(at + d + names.length) % names.length])
      frame = null
      $.ui.invalidate('ui.render')
      lookNow()
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          {names.length > 1 && <Button key="prev" label="◀" plain onPress={go(-1)} />}
          <Text bold>🏝 {f.project ?? 'No islands yet'}</Text>
          {names.length > 1 && <Button key="next" label="▶" plain onPress={go(1)} />}
          {chosen
            ? <Button key="follow" label="Follow activity" plain onPress={async () => { await update($, pick, () => null); $.ui.invalidate('ui.render'); lookNow() }} />
            : names.length > 1 && <Text dimColor>following activity</Text>}
          {f.project && <Button key="browser" label="Open in browser" plain onPress={async () => { if (!(await town($, 'open', '--island', f.project!))) $.ui.toast('Could not open the browser') }} />}
        </Box>
        {e.surface === 'desktop' && under
          // The desktop app builds a new, blank image for each new picture and
          // fills it a moment later. The last picture stays behind it, so that
          // moment shows the town instead of a flash.
          ? (
            <Box width={cols} height={rows}>
              <Box key="under" position="absolute" top={0} left={0}><Image key="town-under" source={{ png: under }} columns={cols} rows={rows} alt={ALT} /></Box>
              <Box key="over" position="absolute" top={0} left={0}><Image key="town" source={{ png }} columns={cols} rows={rows} alt={ALT} /></Box>
            </Box>
          )
          : <Image key="town" source={{ png }} columns={cols} rows={rows} alt={ALT} />}
        {f.needsYou && <Text color="#e5484d" bold>👋 An agent is waving: it needs you</Text>}
        {!f.project && <Text dimColor>Start a Claude Code session in any project: its island appears here as the agent works.</Text>}
        {f.stats && (
          <Text dimColor>
            {f.stats.buildings} buildings · {f.stats.lit} lit · {f.stats.runs} runs{f.stats.fires ? ` · 🔥 ${f.stats.fires}` : ''}
          </Text>
        )}
        {f.districts.length > 0 && (
          <Box flexDirection="row" flexWrap="wrap" gap={2}>
            {f.districts.map(d => <Text key={d.name} color={d.color}>● {d.name}</Text>)}
          </Box>
        )}
        {f.agents.length > 0 && (
          <Box flexDirection="column">
            <Text bold>Agents</Text>
            {f.agents.slice(0, 5).map(a => (
              <Text key={a.sid} wrap="truncate-end">
                <Text color={STATUS_COLOR[a.status] ?? '#8a9599'}>● </Text>
                {a.doing}{a.task ? <Text dimColor> · {a.task}</Text> : ''} <Text dimColor>{a.ago}</Text>
              </Text>
            ))}
          </Box>
        )}
        {f.feed.length > 0 && (
          <Box flexDirection="column">
            <Text bold>Lately</Text>
            {f.feed.map((x, i) => (
              <Text key={`f${i}`} wrap="truncate-end">
                <Text color={FEED_COLOR[x.kind]}>{x.text}</Text> <Text dimColor>{x.ago}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
