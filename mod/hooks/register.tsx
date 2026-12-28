import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type {} from '../types' // what this pane keeps in $.state

// The town server renders the island; this mod only shows its frames, and
// starts the server when it is down.
async function townUrl($: EngineInterface): Promise<string> {
  const port = Number((await $.env.get('AGENT_ARCADIA_PORT')) || (await $.env.get('AGENT_TOWN_PORT')))
  return `http://127.0.0.1:${Number.isInteger(port) && port > 0 ? port : 4917}`
}

// Runs an agent-arcadia command, true once it worked. The program is
// beside this mod's folder. An app opened from the Dock or Start menu often
// cannot see Node on its PATH, so the town notes which Node it runs on.
async function town($: EngineInterface, ...args: string[]): Promise<boolean> {
  // This pane is part of the plugin, or on its own in the npm package's mod folder.
  let base = ''
  for (const b of [$.plugin.root, `${$.plugin.root}/..`]) if (!base && (await $.fs.exists(`${b}/cli/agent-arcadia.js`).catch(() => false))) base = b
  const cli = `${base}/cli/agent-arcadia.js`
  if (!base) { problem = 'The rest of Agent Arcadia is missing. Keep the mod folder inside the Agent Arcadia folder.'; return false }
  const user = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  // Before 0.2.0 this was Agent Town, and islands from then stay in its folder.
  const own = (await $.env.get('AGENT_ARCADIA_HOME')) || (await $.env.get('AGENT_TOWN_HOME'))
  let noted = ''
  for (const home of own ? [own] : [`${user}/.agent-arcadia`, `${user}/.agent-town`]) noted ||= (await $.fs.read(`${home}/node`).catch(() => '')).trim()
  // run.sh looks in the places version managers use. Windows has no sh.
  for (const run of [noted && [noted, cli], ['/bin/sh', `${base}/hooks/run.sh`], ['node', cli]]) {
    if (!run) continue
    const ran = await $.process.run([...run, ...args], { timeoutMs: 8000 }).catch(() => null)
    if (ran?.exitCode === 127) { problem = 'Agent Arcadia needs Node.js 18 or newer. Install it from nodejs.org, then press the button.'; return false }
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

const PANE = 'agent-arcadia'
// One fixed description: the desktop app reuses a loaded picture on a redraw
// only while its alt text and size are the same too.
const ALT = 'The town'
const BUSY_MS = 250
const IDLE_MS = 1200
const FAR_MS = 1000 // in a cloud session, where every drawing goes over the network
const DOWN_MS = 3000
const WAKING_MS = 250

// How the island is drawn: a picture, a vector drawing where the app shows no
// pictures, or colored text cells for a terminal that cannot show either. A session can be on screen in two places at once.
type Kind = 'png' | 'svg' | 'cells'
type Frame = {
  id?: string // the drawing's, absent when none was asked for
  png?: string | null
  svg?: string | null
  cells?: string | null
  cols?: number
  rows?: number
  busy: boolean
  project: string | null
  projects: string[]
  stats: { buildings: number; lit: number; fires: number; runs: number; greens: number } | null
  agents: { sid: string; status: string; doing: string; task: string; ago: string }[]
  districts: { name: string; color: string }[]
  needsYou: boolean
  feed: { text: string; kind: string; ago: string }[]
  status: string
  recap?: string | null // what happened since the last prompt; an older town has none
  alerts: { seq: number; kind: string; project: string; text: string }[]
  seq: number
}

const pick = atom({ plugin: 'agent-arcadia', key: 'pick' } as const, null)

// The module's own values: they start over on a reload, which is fine.
let frame: Frame | null = null
let png: string | null = null
let under: string | null = null // the picture before `png`, kept behind it
let svg: string | null = null
let underSvg: string | null = null
let grid: { cells: string; columns: number; rows: number } | null = null
let kinds: Kind[] = []
let guessed = true // `kinds` is from before the pane was first drawn
let ids: { [k in Kind]?: string } = {} // the drawing it has of each kind
let size = { cols: 60, rows: 20 } // of the cells
let seq = -1
let unseen = false // the pane was closed at the last look
let down = false
let lastStart = 0
let problem: string | null = null // why the town could not be started
let lastStatus = ''
let width = 60
let looping = false
let turn = 0 // which chain of ticks is current
let lookNow = () => {} // fetches a frame at once, after a button changes the island

// Whether the session runs in the cloud, so not where the person is.
const isCloud = async ($: EngineInterface) => (await $.env.get('CLAUDE_CODE_REMOTE')) === 'true'

// Which drawing suits this place. The desktop app takes pictures, but not from
// a cloud session, and other apps never do: they all take vector drawings;
// among terminals only a few do, and the multiplexers get in the way.
async function kindFor($: EngineInterface, surface: string, isFullscreen?: boolean): Promise<Kind> {
  if (surface !== 'terminal') return surface === 'vscode' || surface === 'mobile' || (await isCloud($)) ? 'svg' : 'png'
  // A multiplexer swallows the picture sequences, and a session inside one
  // keeps the name of the terminal around it, and its variables with it.
  if (await $.env.get('TMUX') || /^screen/.test((await $.env.get('TERM')) ?? '')) return 'cells'
  const program = await $.env.get('TERM_PROGRAM')
  // Orca's terminal draws the pictures it is sent, and names the protocol it
  // draws them with. A sender asked whether it may send one reads the name the
  // terminal calls itself, and Orca calls itself Orca, not kitty, so the host
  // has to say "send them" as well. Both said: the pane takes the island whole,
  // at the size it was drawn. Either unsaid: blocks are all it can show.
  if (program === 'Orca') {
    const protocol = await $.env.get('ORCA_IMAGE_PROTOCOL')
    const told = await $.env.get('CLAUDE_CODE_FORCE_TERMINAL_IMAGES')
    return protocol && protocol !== 'none' && told && told !== '0' ? 'png' : 'cells'
  }
  if (program === 'ghostty' || (await $.env.get('TERM')) === 'xterm-kitty') return 'png'
  const [major, minor] = String((await $.env.get('TERM_PROGRAM_VERSION')) ?? '').split('.').map(Number)
  return program === 'iTerm.app' && isFullscreen && (major! > 3 || (major === 3 && minor! >= 5)) ? 'png' : 'cells'
}

const STATUS_COLOR: Record<string, string> = {
  working: '#e0a030', 'needs-you': '#e5484d', done: '#3fa36b', error: '#e5484d', idle: '#8a9599',
}
const FEED_COLOR: Record<string, string> = { fire: '#e5484d', green: '#3fa36b', done: '#3fa36b' }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'town', description: 'Show Agent Arcadia beside the chat' })
    void $.ui.open({ id: PANE, title: 'Agent Arcadia' })
    if (!looping) {
      looping = true
      kinds = [await kindFor($, e.surface ?? '')]
      const tick = async (mine: number): Promise<void> => {
        let wait = IDLE_MS
        try {
          const chosen = await read($, pick)
          const w = Math.min(1400, Math.max(360, width * 12))
          const h = Math.round(w * 0.6)
          const isSeen = (await $.ui.panes().catch(() => [])).some(p => p.id === PANE && p.isPlaced)
          unseen = !isSeen
          const ask = async (kind: Kind): Promise<Frame> => {
            const q = new URLSearchParams({ ...(kind === 'cells' ? { cols: String(size.cols), rows: String(size.rows) } : { w: String(w), h: String(h), ...(kind === 'svg' ? { svg: '1' } : {}) }), after: String(Math.max(0, seq)) })
            if (chosen) q.set('project', chosen)
            if (ids[kind]) q.set('since', ids[kind]!)
            if (!isSeen) q.set('pic', '0') // still the words, for the line above the prompt
            const res = await $.http.fetch(`${await townUrl($)}/api/frame?${q}`, { timeoutMs: 4000 })
            if (!res.ok) throw new Error(`town answered ${res.status}`)
            return JSON.parse(res.text)
          }
          const all: Frame[] = []
          for (const kind of isSeen ? kinds : kinds.slice(0, 1)) all.push(await ask(kind))
          // A town from before an update can still be running, and knows no
          // drawings. Starting this copy's town makes it take over.
          if (kinds.includes('svg') && all.some(f => f.png) && Date.now() - lastStart > 30000) await wake($)
          if (mine !== turn) return // a button changed the island meanwhile
          let isRedrawn = false
          for (const f of all) {
            if (f.id) ids[f.cols ? 'cells' : f.svg !== undefined ? 'svg' : 'png'] = f.id
            if (f.png && f.png !== png) { under = png; png = f.png }
            if (f.svg && f.svg !== svg) { underSvg = svg; svg = f.svg }
            if (f.cells) grid = { cells: f.cells, columns: f.cols!, rows: f.rows! }
            if (f.png || f.svg || f.cells) isRedrawn = true
          }
          const got = all[0]!
          // The first answer only sets the mark: old moments make no toasts.
          if (seq >= 0) for (const a of got.alerts) $.ui.toast(a.text)
          seq = got.seq
          const changed = !frame || isRedrawn || JSON.stringify({ ...got, png: null, svg: null, cells: null, id: '' }) !== JSON.stringify({ ...frame, png: null, svg: null, cells: null, id: '' }) || down
          frame = got
          down = false
          problem = null
          if (got.status !== lastStatus) { lastStatus = got.status; $.ui.status(got.status) }
          if (changed) $.ui.invalidate('ui.render')
          wait = got.busy && isSeen ? (kinds.includes('svg') ? FAR_MS : BUSY_MS) : IDLE_MS
        } catch {
          if (mine !== turn) return
          if (!down) { down = true; $.ui.status('🏝 Agent Arcadia is asleep'); lastStatus = ''; $.ui.invalidate('ui.render') }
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
    await $.ui.open({ id: PANE, title: 'Agent Arcadia', focus: true })
    $.ui.invalidate('ui.render')
    return { text: 'Agent Arcadia is open beside the chat.' }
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
      await $.ui.open({ id: PANE, title: 'Agent Arcadia' })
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
    const kind = await kindFor($, e.surface, e.viewport?.isFullscreen)
    // In a terminal the viewport is the whole window, not this pane.
    width = Math.max(30, (e.surface === 'terminal' ? e.props.bodyColumns + 2 : e.viewport?.columns) ?? 60)
    if (kind === 'cells') size = { cols: Math.min(200, width - 2), rows: Math.max(10, Math.min(30, Math.round((width - 2) * 0.32))) }
    if (!kinds.includes(kind)) {
      if (guessed) { kinds = []; seq = -1 }
      kinds.push(kind)
      lookNow()
    }
    guessed = false
    if (unseen) { unseen = false; lookNow() }
    const cols = width - 2
    const rows = Math.max(8, Math.round(cols * 0.3))
    const chosen = await read($, pick)
    const isOrca = e.surface === 'terminal' && (await $.env.get('TERM_PROGRAM')) === 'Orca'
    // Without a color a terminal uses its own, which can be black on Claude
    // Code's dark theme. A Button takes its color from the Text inside it.
    const press = (key: string, label: string, onPress: () => Promise<void>, plain?: true) => (e.surface === 'terminal'
      ? <Button key={key} plain={plain} onPress={onPress}><Text color="text">{label}</Text></Button>
      : <Button key={key} label={label} plain={plain} onPress={onPress} />)

    if (down || !frame || !(kind === 'cells' ? grid : kind === 'svg' ? svg : png)) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold color="text">🏝 Agent Arcadia</Text>
          <Text dimColor>{problem ?? (down ? 'The town is asleep. Waking it up…' : 'Looking for the town…')}</Text>
          {press('start', 'Start the town', async () => { await wake($); $.ui.invalidate('ui.render') })}
        </Box>
      )
    }

    const f = frame
    // The browser would open on the machine in the cloud, where nobody sees it.
    const hasBrowser = !(await isCloud($))
    const names = f.projects
    const at = Math.max(0, names.indexOf(f.project ?? ''))
    const go = (d: number) => async () => {
      if (!names.length) return
      await update($, pick, () => names[(at + d + names.length) % names.length])
      frame = null
      ids = {}
      $.ui.invalidate('ui.render')
      lookNow()
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1} alignItems="center">
          {names.length > 1 && press('prev', '◀', go(-1), true)}
          <Text bold color="text">🏝 {f.project ?? 'No islands yet'}</Text>
          {names.length > 1 && press('next', '▶', go(1), true)}
          {chosen
            ? press('follow', 'Follow activity', async () => { await update($, pick, () => null); $.ui.invalidate('ui.render'); lookNow() }, true)
            : names.length > 1 && <Text dimColor>following activity</Text>}
          {f.project && hasBrowser && press('browser', isOrca ? 'Open full view' : 'Open in browser', async () => { if (!(await town($, 'open', '--island', f.project!))) $.ui.toast('Could not open the browser') }, true)}
        </Box>
        {kind === 'cells' && e.surface === 'terminal'
          ? (() => { const { Raster } = $.ui.resolve(e); return <Raster key="cells" {...grid!} /> })()
          : kind === 'svg' && e.surface !== 'terminal'
          ? (() => {
            const { Svg } = $.ui.resolve(e)
            // The last drawing stays behind the new one, for the same reason as below.
            return (
              <Box>
                {underSvg && <Svg key="svg-under" source={underSvg} alt={ALT} />}
                {underSvg
                  ? <Box key="svg-over" position="absolute" top={0} left={0}><Svg key="svg" source={svg!} alt={ALT} /></Box>
                  : <Svg key="svg" source={svg!} alt={ALT} />}
              </Box>
            )
          })()
          : e.surface === 'desktop' && under
          // The desktop app builds a new, blank image for each new picture and
          // fills it a moment later. The last picture stays behind it, so that
          // moment shows the town instead of a flash.
          ? (
            <Box width={cols} height={rows}>
              <Box key="under" position="absolute" top={0} left={0}><Image key="town-under" source={{ png: under! }} columns={cols} rows={rows} alt={ALT} /></Box>
              <Box key="over" position="absolute" top={0} left={0}><Image key="town" source={{ png: png! }} columns={cols} rows={rows} alt={ALT} /></Box>
            </Box>
          )
          : <Image key="town" source={{ png: png! }} columns={cols} rows={rows} alt={ALT} />}
        {f.needsYou && <Text color="#e5484d" bold>👋 An agent is waving: it needs you</Text>}
        {f.recap && (
          <Box flexDirection="row" flexWrap="wrap" gap={1} alignItems="center">
            <Text color="text">Since your last prompt: {f.recap}</Text>
            {hasBrowser && press('replay', 'Watch replay', async () => { if (!(await town($, 'open', '--island', f.project!, '--replay'))) $.ui.toast('Could not open the browser') }, true)}
          </Box>
        )}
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
            <Text bold color="text">Agents</Text>
            {f.agents.slice(0, 5).map(a => (
              <Text key={a.sid} color="text" wrap="truncate-end">
                <Text color={STATUS_COLOR[a.status] ?? '#8a9599'}>● </Text>
                {a.doing}{a.task ? <Text dimColor> · {a.task}</Text> : ''} <Text dimColor>{a.ago}</Text>
              </Text>
            ))}
          </Box>
        )}
        {f.feed.length > 0 && (
          <Box flexDirection="column">
            <Text bold color="text">Lately</Text>
            {f.feed.map((x, i) => (
              <Text key={`f${i}`} color="text" wrap="truncate-end">
                <Text color={FEED_COLOR[x.kind] ?? 'text'}>{x.text}</Text> <Text dimColor>{x.ago}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
