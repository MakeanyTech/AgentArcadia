# Agent Arcadia

A beautiful island, grown from your coding agents' work.

![A demo town at work: two new buildings go up, a failed test sets one on fire, then the tests pass, the windows light up and fireworks go off](docs/town.gif)

While Claude Code, or [another coding agent](#with-other-agents), works, a small worker walks around your town:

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

#### In cloud sessions

A plugin installed on your computer is not there in a cloud session. Add it to your claude.ai account instead: open [Plugins](https://claude.ai/customize/plugins), add the marketplace `MakeanyTech/AgentArcadia`, turn on Agent Arcadia, and start a new cloud session.

The town runs on the session's machine in the cloud, so it is not the one on your computer, and it goes away with that machine. The pane shows it as a drawing, where a very big island has fewer details. There is no **Open in browser** there.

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

### With Codex

Install the npm package as above, then:

```bash
agent-arcadia install --agent codex
```

This adds hooks to `~/.codex/hooks.json` (or `$CODEX_HOME`), with the same backup. Codex skips new hooks until you approve them: start `codex` in a terminal, type `/hooks` and trust Agent Arcadia's. In the ChatGPT desktop app, do it in **Settings**, **Hooks**, **User config**; the terminal and the app share the hooks and the approval. Then run `agent-arcadia start --open`, or `agent-arcadia tui`, to see the town. Claude Code and Codex share it, so both can work on the same island.

It needs a Codex with background hooks; it was tested with 0.174, in the terminal and in the desktop app. Approvals that Codex reviews by itself don't make the worker wave. The pane and the status line are for Claude Code only. With `codex exec`, a command that ends in the last moment before Codex exits can be missed.

### With OpenCode

Install the npm package as above, then:

```bash
agent-arcadia install --agent opencode
```

This adds one small plugin, `~/.config/opencode/plugins/agent-arcadia.js` (or under `$XDG_CONFIG_HOME`). Restart OpenCode if it is open, then see the town as with Codex. It works with OpenCode 2, and with 1.18.29 or newer; it was tested with 2.6.7 and 1.19.6. Work done by subagents counts as their parent's.

OpenCode 1 fetches its own plugin package from npm the first time it runs, and waits for that when you have any plugin, so on a slow connection its first start can take a minute.

### With other agents

Install the npm package as above, then name the agent, and restart it if it is open:

```bash
agent-arcadia install --agent gemini
```

| Agent | Name | Where it is added | Tested with |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `copilot` | `~/.copilot/hooks/agent-arcadia.json` | 1.0.129 |
| Gemini CLI | `gemini` | `~/.gemini/settings.json` | 0.74.1 |
| Qwen Code | `qwen` | `~/.qwen/settings.json` | 0.31.0 |
| Kimi Code | `kimi` | `~/.kimi-code/config.toml` | 2.11.0 |
| Pi | `pi` | `~/.pi/agent/extensions/agent-arcadia.js` | 1.11.0 |
| Cline (terminal) | `cline` | `~/.cline/plugins/agent-arcadia.js` | 3.0.77 |
| Kilo | `kilo` | `~/.config/kilo/plugins/agent-arcadia.js` | 7.11.3 |
| Crush | `crush` | `~/.config/crush/crush.json` | 1.1.0 |
| Goose | `goose` | `~/.agents/plugins/agent-arcadia/` | 1.64.0 |
| Grok Build | `grok` | `~/.grok/hooks/agent-arcadia.json` | 1.0.116 |
| Droid | `droid` | `~/.factory/settings.json` | 1.41.0 |
| Amp | `amp` | `~/.config/amp/plugins/agent-arcadia.js` | not yet |
| Antigravity | `antigravity` | `~/.gemini/config/hooks.json` | not yet |

Amp and Antigravity do nothing without an account of theirs, so those two are written from their published source or documentation, and have not been run against the real program. If one of them leaves the town empty, please open an issue.

Files that held settings of yours are backed up first. A settings file with comments in it is left alone, as they would be lost. All agents share one town. What some of them don't tell:

- **When it waits for you:** Goose, Cline, Amp and Antigravity don't say, so their workers just stand at their work. Pi never asks.
- **When you stop it:** Copilot, Gemini, Goose and Droid don't say, so the worker seems busy until your next prompt, or for 10 minutes (30 during a command).
- **A command that fails:** Droid says nothing. Its session file does, so the fire starts at its next step.
- **Your prompt:** Crush doesn't pass it on, so its tasks have no name.

[Aider](https://aider.chat) can't be added: it only has a notification for when it is done.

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

To see a town grow without doing any work, play the sample session with `agent-arcadia demo` while the town is running. `agent-arcadia status` shows whether the town is running, and for which agents it is installed. If the town isn't running, events are queued and picked up the next time it starts.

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

This removes it from every other agent too. To remove it from only one, use `agent-arcadia uninstall --agent codex`, or another name.

Your islands stay in `~/.agent-arcadia/` until you delete that folder (`~/.agent-town/` if you started before 0.2.0).

## Privacy and safety

- The server listens only on `127.0.0.1`. Nothing is sent anywhere else, unless you turn on [sync](docs/sync.md), an experiment that shares one town between your machines and cloud sessions. It sends events encrypted, and never your prompts.
- The town stores only what it draws: the project folder name, file paths relative to the project, a random number that decides how your town looks, the tool name, how many lines changed, whether a command looked like a test, the first 120 characters of your prompt, and timestamps. It does not store file contents, commands, command output or error messages, also not while events wait for the town to start. After a command, the hook asks git which files changed while it ran and by how many lines (it counts the lines itself in files git doesn't track). While an agent's session is open, the town also asks git what changed in the project and all its worktrees, so work counts however it was done: about once a minute, every 5 minutes once the session has been quiet for 10, and no longer after 3 quiet hours. What you change yourself during that time counts too, as git can't tell who did it. Files that git ignores don't count, and neither do more than 60 files changed at once in one checkout, which is an unpack or a reformat rather than work. Only names, times and counts are passed on.
- Codex doesn't tell hooks whether a command worked, so for Codex the hook also looks up the command's exit code and duration in Codex's own session file. Nothing else from that file is used. If they aren't there, the town shows neither a fire nor a pass.
- Claude Code doesn't tell hooks when you stop it. While a worker seems busy, the town looks at the end of Claude Code's own session file for that, and takes only the time.
- For Droid, the hook looks in Droid's session file for commands that failed, and takes their exit codes and durations.
- In OpenCode, the plugin takes only names, counts, exit codes and your prompt from what it sees, plus the command, which the hook uses to tell a test and drops. It never changes or holds up what OpenCode does.
- The other agents pass their hooks more than the town needs, such as whole files and command output. The hook takes the same few facts from that and drops the rest. Between the start and end of a command it keeps the time it started, in a file whose name is a hash.
- The hook prints nothing and always exits 0, so it can't block or change what the agent does. Tool events run asynchronously. The end-of-turn events (Stop, SessionEnd) run in the foreground, take at most about 400 ms, and are skipped if the town isn't running.
- Data lives in `~/.agent-arcadia/` (override with `AGENT_ARCADIA_HOME`). The port is 4917 (override with `AGENT_ARCADIA_PORT`).

## Layout

```
cli/agent-arcadia.js   CLI: start, install, uninstall, demo, status, hook
src/normalize.js    hook payload → small town event (drops contents and output)
src/town.js         pure reducer: events → town (placement, fires, lights, sessions)
src/changes.js      which files a shell command changed
src/sweep.js        files that changed in any other way, in every worktree of a project
src/agents/         other agents: where their hooks or plugin go, and their events → Claude Code's shape
src/style.js        what varies between towns: everything random comes from the island's seed
src/server.js       local HTTP + server-sent events, serves web/
src/store.js        state.json, events.jsonl, offline inbox
src/away.js         each island as you last saw it (seen.json), and what happened since
src/sync.js         optional: one town for several machines, through src/relay.js (docs/sync.md)
src/open.js         opens the page, in Orca's own browser when inside Orca
src/replay.js       sums that up in words, and times its events for a short replay
src/install.js      add or remove hooks and the status line in a settings file
src/tui/            terminal town: block pixels, frame layout, app loop, image protocol
src/gfx/            isometric scene (shared with the browser), anti-aliased rasterizer, PNG encoder, SVG writer
src/statusline.js   one-line town for the Claude Code status bar
web/                the page: sidebar, camera, and a canvas for the shared scene
mod/                Claude desktop mod: the town in a pane beside the chat
hooks/              the plugin's hooks, and run.sh, which finds Node
.claude-plugin/     makes this repo a plugin, and a marketplace people install it from
test/               node --test
```

## Working on it

Contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, what has to stay true, and how to add an agent.

Run it from a clone with `node cli/agent-arcadia.js` in place of `agent-arcadia`. Tests: `npm test`, and `claude plugin test mod` for the pane.

For a release, set the same version in `package.json`, `.claude-plugin/plugin.json` and `mod/.claude-plugin/plugin.json` (a test checks they match), push, then `npm publish`.
