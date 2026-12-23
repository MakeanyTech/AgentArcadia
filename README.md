# Agent Arcadia

A beautiful island, grown from your coding agents' work.

![A demo town at work: two new buildings go up, a failed test sets one on fire, then the tests pass, the windows light up and fireworks go off](docs/town.gif)

While Claude Code works, a small worker walks around your town:

| The agent… | In town |
|---|---|
| reads or searches files | walks to the **library** |
| writes or edits a file | builds or adds floors to that file's **building** |
| runs a command | works at the **forge** (sparks fly); any files it changed are built too |
| a command or test fails | a **fire** starts on the last building it touched |
| tests pass | the fire goes out and that work's **windows light up** |
| needs your permission | the worker **waves**, and the page and tab title say so |
| finishes | **fireworks**, and the worker heads home |

Each project is its own island. Each folder is a district with its own roof color, and each file is a building. The more work goes into a file, the taller it gets, up to 8 floors: each edit counts a little, plus the lines it changed, so a one-line fix adds a bit and a big new file starts out taller. Buildings never shrink. The town is saved, so it keeps growing day after day.

Work that leaves no file behind grows the middle of town, in six stages:

| When agents… | This grows |
|---|---|
| read, search and research | the **library**, up to a gold-domed observatory |
| run commands and tests | the **forge**, up to a tall works with three chimneys |
| finish a reply, even plain chat | the **town tree**, from a sapling to a great tree full of lanterns |

One reply counts for up to 10 reads and 10 commands, and an island counts up to 10 replies a day, so a great tree takes at least 25 days. Point at any of the three in the browser to see how far it has come. Only counts are kept, not what was read, run or said.

No two people get the same town. The first time it runs, Agent Arcadia picks a random number for you and saves it, and each project's island is made from that: its land and season (meadow, autumn, desert, snow, blossom or tropical), coastline, colors, building types and street plan. Your town looks the same every time you open it, and a teammate's town for the same project looks different. What things mean never varies: height is work on the file, roof color is the folder, lit windows are passing tests.

![The same project as six different islands: meadow, autumn, snow, blossom, desert and tropical](docs/islands.png)

## Install

Agent Arcadia needs [Node](https://nodejs.org) 18 or newer. It has no other dependencies. There are two ways to get it, and both share the same town.

### As a Claude Code plugin

```bash
claude plugin install agent-arcadia --marketplace MakeanyTech/AgentArcadia
```

Start a new Claude Code session, or restart the Claude desktop app. In the desktop app the town opens in a pane next to your chat and starts by itself. In a terminal session, type `/town`.

### With npm

This also gives you the `agent-arcadia` command, for the terminal view and the status line.

```bash
npm install -g agent-arcadia
```

```bash
agent-arcadia install --pane
```

`install` adds hooks to `~/.claude/settings.json`. Before each change it saves a timestamped backup next to it (`settings.json.agent-arcadia-backup-…`), and it leaves your other settings and hooks alone. Leave out `--pane` if you don't use the desktop app. Use `--settings <file>` to target a different settings file.

Having both is fine: each event counts once. After an update, a newer copy takes over from an older town that is still running, and your islands stay as they are.

## Update

The plugin (then restart the Claude desktop app, or start a new session):

```bash
claude plugin update agent-arcadia@agent-arcadia
```

To have Claude Code do this by itself, run `/plugin` in a terminal session, open **Marketplaces**, choose `agent-arcadia` and turn on auto-update.

The npm package:

```bash
npm update -g agent-arcadia
```

### From Agent Town

Agent Arcadia was called Agent Town before 0.2.0. Your islands carry over, and stay in `~/.agent-town/`. Old settings keep working too.

- **The plugin:** `claude plugin marketplace remove agent-town`, which takes the old plugin with it, then install as above.
- **The npm package:** install as above, then `agent-arcadia install --pane --statusline`, which replaces the old hooks, then `npm uninstall -g agent-town`.

## Look at the town

- **In the browser:** `agent-arcadia start --open`, or **Open in browser** in the pane. Two fingers move the island, a pinch zooms, and **Whole island** shows it all. When you come back after a few minutes, it replays what your agents did meanwhile in up to 20 seconds; **Skip** goes straight to now.
- **Beside the chat, in the Claude desktop app:** the picture follows the work, and the arrows switch islands. If you close the pane, a one-line town stays above the prompt, with **Open town** to bring it back (or type `/town`). After a longer run, the pane sums up what happened since your last prompt, and **Watch replay** plays it in the browser.
- **In [Orca](https://github.com/stablyai/orca):** the pane shows the island as a picture, as sharp as in the browser, and **Open full view** opens the big one beside the chat. An Orca from before it drew pictures gets colored blocks.
- **In the terminal:** `agent-arcadia tui`, which suits a split pane or a spare tab.
- **In Claude Code's status line:** `agent-arcadia install --statusline` adds a line like `🏝 my-app · 14 buildings · at the forge · 🔥 1`. If you already have a status line, it is left alone.

To see a town grow without doing any work, play the sample session with `agent-arcadia demo` while the town is running. `agent-arcadia status` shows whether the town is running and whether the npm hooks are installed. If the town isn't running, events are queued and picked up the next time it starts.

In the terminal view, ←/→ switch islands, `b` toggles the bell and `q` quits. iTerm2 and WezTerm show the same picture as the browser; other terminals, and tmux, get a pixel-block version (force either with `--images` or `--blocks`). The bell rings when an agent needs you, and the window title shows how many are waiting.

## Remove it

The plugin:

```bash
claude plugin uninstall agent-arcadia
```

The npm package:

```bash
agent-arcadia uninstall && npm uninstall -g agent-arcadia
```

Your islands stay in `~/.agent-arcadia/` until you delete that folder (`~/.agent-town/` if you started before 0.2.0).

## Privacy and safety

- The server listens only on `127.0.0.1`. Nothing is sent anywhere else.
- The town stores only what it draws: the project folder name, file paths relative to the project, a random number that decides how your town looks, the tool name, how many lines changed, whether a command looked like a test, the first 120 characters of your prompt, and timestamps. It does not store file contents, commands, command output or error messages, also not while events wait for the town to start. After a command, the hook asks git which files changed while it ran and by how many lines (it counts the lines itself in files git doesn't track). Only names, times and counts are passed on.
- The hook prints nothing and always exits 0, so it can't block or change what the agent does. Tool events run asynchronously. The end-of-turn events (Stop, SessionEnd) run in the foreground, take at most about 400 ms, and are skipped if the town isn't running.
- Data lives in `~/.agent-arcadia/` (override with `AGENT_ARCADIA_HOME`). The port is 4917 (override with `AGENT_ARCADIA_PORT`).

## Layout

```
bin/agent-arcadia.js   CLI: start, install, uninstall, demo, status, hook
src/normalize.js    hook payload → small town event (drops contents and output)
src/town.js         pure reducer: events → town (placement, fires, lights, sessions)
src/changes.js      which files a shell command changed
src/style.js        what varies between towns: everything random comes from the island's seed
src/server.js       local HTTP + server-sent events, serves web/
src/store.js        state.json, events.jsonl, offline inbox
src/away.js         each island as you last saw it (seen.json), and what happened since
src/open.js         opens the page, in Orca's own browser when inside Orca
src/replay.js       sums that up in words, and times its events for a short replay
src/install.js      add or remove hooks and the status line in a settings file
src/tui/            terminal town: block pixels, frame layout, app loop, image protocol
src/gfx/            isometric scene (shared with the browser), anti-aliased rasterizer, PNG encoder
src/statusline.js   one-line town for the Claude Code status bar
web/                the page: sidebar, camera, and a canvas for the shared scene
mod/                Claude desktop mod: the town in a pane beside the chat
hooks/              the plugin's hooks, and run.sh, which finds Node
.claude-plugin/     makes this repo a plugin, and a marketplace people install it from
test/               node --test
```

## Working on it

Run it from a clone with `node bin/agent-arcadia.js` in place of `agent-arcadia`. Tests: `npm test`, and `claude plugin test mod` for the pane.

For a release, set the same version in `package.json`, `.claude-plugin/plugin.json` and `mod/.claude-plugin/plugin.json` (a test checks they match), push, then `npm publish`.
