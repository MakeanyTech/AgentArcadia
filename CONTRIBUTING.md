# Contributing to Agent Arcadia

Thanks for wanting to help. Agent Arcadia is free and MIT licensed, and contributions of any size are welcome: a bug report, a try with an agent we haven't tested, a new test command, or a whole feature.

New here? Look for issues labeled [good first issue](https://github.com/MakeanyTech/AgentArcadia/labels/good%20first%20issue). For anything big, or anything that changes what the town means, open an issue first so we can agree on it before you spend the time.

## Set up

You need [Node](https://nodejs.org) 18 or newer. There is nothing to install and no build step.

```bash
git clone https://github.com/MakeanyTech/AgentArcadia.git
cd AgentArcadia
npm test
```

Start a town of its own to work on, so your real islands stay as they are:

```bash
export AGENT_ARCADIA_HOME=/tmp/arcadia-dev AGENT_ARCADIA_PORT=4920
node cli/agent-arcadia.js start --open
```

In a second terminal, play a sample session into it:

```bash
export AGENT_ARCADIA_HOME=/tmp/arcadia-dev AGENT_ARCADIA_PORT=4920
node cli/agent-arcadia.js demo
```

After a change in `src/`, restart the town. For one in `web/`, reload the page.

Take care with `install` from a clone: it points your agent's real settings at that folder. `uninstall` takes it out again.

## Tests

- `npm test` runs everything but the pane.
- `node --test test/style.test.js` runs one file.
- `claude plugin test mod` runs the tests of the desktop pane. You need Claude Code for it, and only if you changed `mod/`.

Please add a test for what you fix or add.

## What has to stay true

- **No dependencies.** It runs on Node alone.
- **Nothing leaves the computer.** The server listens on `127.0.0.1` only, and nothing is sent anywhere else. The one exception is [sync](docs/sync.md), which is off until someone turns it on, encrypts what it sends, and never sends prompts.
- **Only small facts are kept.** Never file contents, commands, command output or error messages, not even in a file for a moment. The README lists what is stored. If your change stores anything new, say so in the pull request.
- **The hook never gets in the way.** It prints nothing that the agent would act on, exits 0, and does not decide anything for the agent.
- **Meanings never vary.** Height is work, roof color is the folder, lit windows are passing tests, and fire is a failure. Looks may vary, meanings may not.
- **Islands never change by themselves.** See the next section.

## Changing how islands look

Everything random about an island comes from its saved seed, in `src/style.js`. The seed picks from lists such as `THEMES`, `PALETTES`, `WALLS`, `KINDS` and `PARKS`, and the pick depends on how long the list is. **Adding, removing or reordering an entry changes islands people already have**, so please open an issue before you do. Changing a color in place is fine.

The scene is drawn in two places, so check both:

- `src/gfx/iso.js`: the browser, the desktop pane (as SVG in cloud sessions), and iTerm2 and WezTerm. The browser loads it too, so it must not import anything from Node.
- `src/tui/scene.js`: the pixel blocks in other terminals. See them with `node cli/agent-arcadia.js tui --blocks`.

Put a picture from before and after in the pull request.

## Adding an agent

Each agent is a small file in `src/agents/` that says where its hooks go and what its events mean. The rest of the town only sees events in Claude Code's shape.

1. Find out what the agent tells its hooks or plugins. Save a few real payloads from a session that makes a file, edits it, and runs a test that fails and then passes.
2. Copy the closest agent. `src/agents/qwen.js` is a good start for hooks in a settings file, and `src/agents/pi.js` with `pi-plugin.js` for a plugin.
3. List it in `src/agents/index.js`, where the comment at the top explains every field.
4. Add your payloads to `cases` in `test/agents.test.js`, cut down and without anything private.
5. Add its name to the help text in `cli/agent-arcadia.js` and to the table in the README, with the version you tested.

Then try it with the real program: does the building go up, the fire start and go out, and the worker wave when you are asked for permission? Say in the pull request what you tried and what the agent doesn't tell.

## Reporting a bug

Please include:

- what you expected, and what happened, with a picture if you can see it
- the output of `agent-arcadia version` and `agent-arcadia status`
- your system, and the agent and its version

Check pictures and output for names you'd rather not share: they can show your projects, folders and prompts.

## Pull requests

- Keep each one to a single change.
- Match the code around it: small functions, plain words, and comments that say why.
- Leave the version numbers alone. They are set at release.
- Code written with a coding agent is welcome, of course. Read it and run it yourself first.

By contributing, you agree that your work is under the [MIT license](LICENSE).
