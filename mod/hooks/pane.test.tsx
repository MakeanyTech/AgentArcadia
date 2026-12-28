import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'agent-arcadia',
  component: 'Pane',
  requestId: 'agent-arcadia',
  props: {
    title: 'Agent Arcadia',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

// Starts as a PNG does, which is all the engine checks, and differs by number.
const pic = (n: number) => `iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAA${n}`

const frame = (n: number) => ({
  id: `f${n}`, png: pic(n), w: 720, h: 432, busy: false, project: 'demo', projects: ['demo'],
  stats: null, agents: [], districts: [], needsYou: false, feed: [], status: `status ${n}`, alerts: [], seq: 0,
})

test('on the desktop the last picture stays behind the new one, unchanged', async ($, on) => {
  let n = 1
  const clock = mock.clock(on)
  mock.env(on, { TERM: 'xterm-kitty' })
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(frame(n)) } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  const pictures = async (surface: 'desktop' | 'terminal') => {
    const ui = await $.ui.mount({ ...PANE, surface })
    const found = (await ui.findAll({ type: 'Image' })).map(i => i.props as any)
    await ui.unmount()
    return found
  }

  expect((await pictures('desktop')).map(p => p.source.png)).toEqual([pic(1)])

  n = 2
  await clock.advance(1300)
  const two = await pictures('desktop')
  expect(two.map(p => p.source.png)).toEqual([pic(1), pic(2)])

  n = 3
  await clock.advance(1300)
  const three = await pictures('desktop')
  expect(three.map(p => p.source.png)).toEqual([pic(2), pic(3)])

  // The app reuses a loaded picture only when alt and size match as well.
  const look = (p: any) => [p.alt, p.columns, p.rows]
  expect(look(three[0])).toEqual(look(two[1]))

  // Terminals that show pictures swap one in place, so they get one.
  expect((await pictures('terminal')).map(p => p.source.png)).toEqual([pic(3)])
})

test('the pane sums up a longer run and offers its replay', async ($, on) => {
  let recap: string | null = '2 new buildings · tests passed'
  const clock = mock.clock(on)
  const ran: string[][] = []
  mock.env(on, { TERM: 'xterm-kitty' })
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: '/node' }))
  on('process.run', (_: any, e: any) => { ran.push([...e.argv]); return { value: { exitCode: 0, stdout: '', stderr: '' } } })
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ ...frame(1), recap }) } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(JSON.stringify(await ui.findAll({ type: 'Text' }))).toContain('2 new buildings · tests passed')
  await ui.press({ key: 'replay' })
  expect(ran.at(-1)!.slice(-4)).toEqual(['open', '--island', 'demo', '--replay'])
  await ui.unmount()

  recap = null
  await clock.advance(1300)
  const later = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await later.findAll({ type: 'Button', key: 'replay' })).length).toBe(0)
  await later.unmount()
})

// A town that is down, on a computer whose Node is where `works` says.
const asleep = async ($: any, on: any, { env, noted, works, code = 0 }: { env: Record<string, string>; noted?: string; works?: string; code?: number }) => {
  const clock = mock.clock(on)
  const urls: string[] = [], ran: string[][] = [], read: string[] = []
  mock.env(on, env)
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('http.fetch', (_: any, e: any) => { urls.push(e.url); throw new Error('refused') })
  on('fs.exists', (_: any, e: any) => ({ value: !e.path.includes('/mod/cli/') }))
  on('fs.read', (_: any, e: any) => { read.push(e.path); if (noted === undefined) throw new Error('missing'); return { value: noted } })
  on('process.run', (_: any, e: any) => {
    ran.push(e.argv)
    if (e.argv[0] !== works) throw new Error('not found')
    return { value: { exitCode: code, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const text = JSON.stringify(await ui.findAll({ type: 'Text' }))
  await ui.unmount()
  return { urls, ran, read, text }
}

test('the pane starts the town beside it, with the Node the town noted', async ($, on) => {
  const r = await asleep($, on, { env: { HOME: '/home/sam', AGENT_ARCADIA_PORT: '5001' }, noted: '/opt/n/bin/node\n', works: '/opt/n/bin/node' })
  expect(r.urls[0]).toContain('http://127.0.0.1:5001/api/frame')
  expect(r.read).toEqual(['/home/sam/.agent-arcadia/node'])
  expect(r.ran.length).toBe(1)
  const [node, cli, ...args] = r.ran[0]!
  expect([node, ...args]).toEqual(['/opt/n/bin/node', 'start', '--background'])
  expect(cli).toMatch(/\/cli\/agent-arcadia\.js$/)
})

test('without a note it looks where Node usually lives, then on the PATH', async ($, on) => {
  const r = await asleep($, on, { env: { HOME: '/home/sam' }, works: 'node' })
  expect(r.ran.map((a: string[]) => a[0])).toEqual(['/bin/sh', 'node'])
  expect(r.ran[0]![1]).toMatch(/\/hooks\/run\.sh$/)
})

test('without Node the pane says so', async ($, on) => {
  const r = await asleep($, on, { env: { HOME: '/home/sam' }, works: '/bin/sh', code: 127 })
  expect(r.text).toContain('needs Node.js 18')
})

test('when nothing can start the town, the pane says what to do', async ($, on) => {
  const r = await asleep($, on, { env: { HOME: '/home/sam' } })
  expect(r.text).toContain('In a terminal, run')
})

test('the pane only switches islands and opens the browser', async ($, on) => {
  const clock = mock.clock(on), urls: string[] = [], ran: string[][] = []
  mock.env(on, { HOME: '/home/sam' })
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: '/n/node' }))
  on('process.run', (_, e) => { ran.push([...e.argv]); return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  on('http.fetch', (_, e) => { urls.push(e.url); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ ...frame(urls.length), projects: ['demo', 'other'] }) } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Button' })).map(b => (b.props as any).label)).toEqual(['◀', '▶', 'Open in browser'])
  await ui.press({ key: 'browser' })
  await clock.settle()
  expect(ran.at(-1)!.slice(2)).toEqual(['open', '--island', 'demo'])
  const before = urls.length
  await ui.press({ key: 'next' })
  await clock.settle()
  expect(urls.length).toBe(before + 1)
  expect(urls.at(-1)).toContain('project=other')
  await clock.advance(1300) // still one chain of requests, not two
  expect(urls.length).toBe(before + 2)
  await ui.unmount()
})

test('with the pane closed, a line above the prompt shows the town and opens it', async ($, on) => {
  const clock = mock.clock(on)
  let isPlaced = true, opened = 0
  const urls: string[] = []
  mock.env(on, {})
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => { opened++; isPlaced = true; return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: isPlaced ? [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('http.fetch', (_, e) => { urls.push(e.url); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(frame(1)) } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  expect(urls.at(-1)).not.toContain('pic=0')
  isPlaced = false
  await clock.advance(1300)
  expect(urls.at(-1)).toContain('pic=0') // closed: no drawing
  isPlaced = true

  const line = (surface: 'desktop' | 'terminal') => $.ui.mount({
    plugin: 'agent-arcadia', component: 'AbovePrompt', surface,
    props: { hasSurvey: false, isCollapsed: false, isWorking: false },
  } as any)
  const buttons = async (surface: 'desktop' | 'terminal') => {
    const ui = await line(surface), n = (await ui.findAll({ type: 'Button' })).length
    await ui.unmount()
    return n
  }
  expect(await buttons('desktop')).toBe(0) // the pane is open
  isPlaced = false
  expect(await buttons('terminal')).toBe(0)
  const ui = await line('desktop')
  expect(JSON.stringify(await ui.findAll({ type: 'Text' }))).toContain('status 1')
  const before = opened
  await ui.press({ key: 'open-town' })
  await clock.settle()
  expect(opened).toBe(before + 1)
  await ui.unmount()
  expect(await buttons('desktop')).toBe(0)
})

for (const [name, env, open, want] of [
  ['a terminal without pictures', { TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' }, 'Open in browser', 'cells'],
  // An older Orca names no protocol, so its TERM is no use here.
  ['Orca before it named one', { TERM: 'xterm-kitty', TERM_PROGRAM: 'Orca' }, 'Open full view', 'cells'],
  // Orca names the protocol its terminal speaks and tells Claude Code to send
  // pictures: the island arrives drawn for the pane, not blocks stretched to it.
  ['Orca, which takes pictures', { TERM: 'xterm-256color', TERM_PROGRAM: 'Orca', ORCA_IMAGE_PROTOCOL: 'kitty', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '1' }, 'Open full view', 'png'],
  // ...unless pictures are switched off for the session.
  ['Orca with pictures off', { TERM: 'xterm-256color', TERM_PROGRAM: 'Orca', ORCA_IMAGE_PROTOCOL: 'kitty', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '0' }, 'Open full view', 'cells'],
  // A terminal of an Orca that draws pictures, with no session launched in it:
  // the protocol is named, but nobody was told to send, so a promise of a
  // picture would leave the pane holding nothing where the island should be.
  ['an Orca terminal nothing was told for', { TERM: 'xterm-256color', TERM_PROGRAM: 'Orca', ORCA_IMAGE_PROTOCOL: 'kitty' }, 'Open full view', 'cells'],
  // ...and neither carries a picture through a multiplexer, which swallows the
  // sequences while keeping the outer terminal's name and variables.
  ['a screen inside a picturing Orca', { TERM: 'screen.xterm-256color', TERM_PROGRAM: 'Orca', ORCA_IMAGE_PROTOCOL: 'kitty', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '1' }, 'Open full view', 'cells'],
  ['a tmux inside a picturing Orca', { TERM: 'tmux-256color', TMUX: '/tmp/tmux-501/default,8123,0', TERM_PROGRAM: 'Orca', ORCA_IMAGE_PROTOCOL: 'kitty', CLAUDE_CODE_FORCE_TERMINAL_IMAGES: '1' }, 'Open full view', 'cells'],
] as const) test(`${name} gets the island as ${want === 'png' ? 'one picture' : 'colored cells'}`, async ($, on) => {
  const clock = mock.clock(on), urls: string[] = []
  mock.env(on, env)
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('http.fetch', (_, e) => {
    urls.push(e.url)
    const q = new URL(e.url).searchParams
    if (q.get('w')) return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(frame(1)) } }
    const cols = Number(q.get('cols')), rows = Number(q.get('rows'))
    const words = new Uint32Array(cols * rows * 3).map((_, i) => (i % 3 === 0 ? 0x2580 : 0x3366aa))
    const { png, w, h, ...rest } = frame(1)
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ ...rest, cols, rows, cells: (new Uint8Array(words.buffer) as any).toBase64() }) } }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const shots = (await ui.findAll({ type: 'Image' })).map(i => i.props as any)
  expect((await ui.findAll({ type: 'Raster' })).length).toBe(want === 'cells' ? 1 : 0)
  expect(shots.map(p => [p.source.png, p.columns, p.rows])).toEqual(want === 'png' ? [[pic(1), 40, 12]] : [])
  expect(urls.every(u => u.includes(want === 'cells' ? 'cols=' : 'w='))).toBe(true)
  // Every word has a color of its own: a terminal's default can be unreadable.
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => JSON.stringify(t).includes(open))).toBe(true)
  expect(texts.filter(t => !(t.props as any).color && !(t.props as any).dimColor).length).toBe(0)
  await clock.advance(1300)
  // The pane sizes what it asks for: the grid it will paint, or the island at
  // the pane's own pixel size, which is where sharpness comes from.
  expect(urls.at(-1)).toContain(want === 'cells' ? 'cols=40' : 'w=504')
  await ui.unmount()
})

test('a cloud session gets a drawing, and no buttons for a browser nobody would see', async ($, on) => {
  const clock = mock.clock(on)
  const urls: string[] = []
  let n = 1
  mock.env(on, { CLAUDE_CODE_REMOTE: 'true' })
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('http.fetch', (_: any, e: any) => { urls.push(e.url); return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ ...frame(n), png: undefined, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="1"></svg>`, recap: '2 new buildings' }) } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  const look = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const svgs = (await ui.findAll({ type: 'Svg' })).map(s => /width="(\d+)"/.exec((s.props as any).source)![1])
    const rest = [(await ui.findAll({ type: 'Image' })).length, (await ui.findAll({ type: 'Button', key: 'browser' })).length, (await ui.findAll({ type: 'Button', key: 'replay' })).length]
    const text = JSON.stringify(await ui.findAll({ type: 'Text' }))
    await ui.unmount()
    return { svgs, rest, text }
  }
  const first = await look()
  expect(first.svgs).toEqual(['1'])
  expect(first.rest).toEqual([0, 0, 0])
  expect(first.text).toContain('2 new buildings')
  expect(urls.at(-1)).toContain('svg=1')
  n = 2
  await clock.advance(1300)
  expect((await look()).svgs).toEqual(['1', '2'])
})

test('an older town that knows no drawings is replaced', async ($, on) => {
  const clock = mock.clock(on)
  let isNew = false
  mock.env(on, { CLAUDE_CODE_REMOTE: 'true' })
  on('command.register', () => ({ value: { command: 'town' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'agent-arcadia', title: 'Agent Arcadia', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: true }))
  on('fs.read', () => ({ value: '/node' }))
  on('process.run', (_: any, e: any) => { isNew = e.argv.slice(-2).join(' ') === 'start --background'; return { value: { exitCode: 0, stdout: '', stderr: '' } } })
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(isNew ? { ...frame(2), png: undefined, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"></svg>' } : frame(1)) } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  await clock.advance(1300)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Svg' })).length).toBe(1)
  await ui.unmount()
})
