# Sync (experimental)

One town for all your machines: work in a cloud session, or on a second computer, builds the same islands as work here. It is off unless you turn it on.

## Try it on one machine

Start a relay, the place where towns meet:

```bash
node cli/agent-arcadia.js relay
```

In a second terminal, share your town. This restarts it, keeps a copy of `state.json` next to it, and prints a secret code:

```bash
node cli/agent-arcadia.js sync start --relay http://127.0.0.1:4918
```

In a third, be another machine, with a folder and port of its own and the code from before:

```bash
export AGENT_ARCADIA_HOME=/tmp/arcadia-cloud AGENT_ARCADIA_PORT=4920 AGENT_ARCADIA_SYNC=<code>
node cli/agent-arcadia.js start --open
```

`node cli/agent-arcadia.js demo` in either one now plays in both.

## With real machines

The relay needs an `https://` address that both can reach. [deploy/relay](../deploy/relay/README.md) sets one up on a small server.

- **Another computer:** `agent-arcadia sync join <code>`. Its islands join the town. For an island both have, each building gets the taller of the two.
- **A cloud session:** the plugin has to be in the session, the environment must allow the relay's host, and `AGENT_ARCADIA_SYNC` must hold the code. The first hook starts the town.

`agent-arcadia sync` shows how it is going, and `agent-arcadia sync stop` turns it off here and keeps the islands.

## How it works

A town is what you get by applying events in order. The relay keeps one numbered list of events, and every town applies that list, so all have the same town. Your own work shows at once, before it has a number. Without a connection it waits in `sync.json` and is sent later.

- `src/sync.js`: the town's side
- `src/relay.js`: the relay

## Privacy

- Events are encrypted on your machine (AES-256-GCM). The key is in the code, which the relay never gets. The relay sees how many entries there are, how big, when, and from which address.
- Prompts are not sent at all. Your other machines show "New task on another machine".
- Whoever has the code can see and change your town. In a cloud environment, everyone who can use that environment can read it, so use one of your own.

## Not solved yet

- An island is named after the project's folder. A clone in a folder of another name is another island.
- If you pull a commit within a minute or so of when a cloud session made it, while an agent is at work here, it can count twice.
- The relay's list only grows, up to 256 MB per town.
- There are no accounts. Anyone who can reach a relay can keep a town on it, up to the limits it was started with.
- You can not yet erase your town from a relay yourself. Whoever runs it can.
- All machines should run the same version. A change in what events do would make their towns differ.
- A new code is the only way to shut out someone who has the old one.
