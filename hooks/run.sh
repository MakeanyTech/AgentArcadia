#!/bin/sh
# Runs agent-arcadia with a Node that is new enough. Apps opened from the Dock
# often cannot see Node on their PATH, so this looks where it usually lives.
# As a hook it must stay silent and succeed, with or without Node.
cli="$(dirname "$0")/../bin/agent-arcadia.js"
home="${AGENT_ARCADIA_HOME:-$AGENT_TOWN_HOME}"
# Islands from before 0.2.0 stay in the folder they were made in (see src/paths.js).
if [ -z "$home" ]; then
  home="$HOME/.agent-arcadia"
  [ ! -e "$home" ] && [ -e "$HOME/.agent-town" ] && home="$HOME/.agent-town"
fi
new_enough() { "$1" -e 'process.exit(parseInt(process.versions.node) >= 18 ? 0 : 1)' >/dev/null 2>&1; }

# The one that worked last time, noted by the town itself.
if [ -f "$home/node" ]; then
  node="$(cat "$home/node" 2>/dev/null)"
  [ -x "$node" ] && exec "$node" "$cli" "$@"
fi
for node in "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node \
  "$HOME/.volta/bin/node" "$HOME/.local/bin/node" "$HOME/.local/node/bin/node" "$HOME/.asdf/shims/node" "$HOME/.local/share/mise/shims/node" \
  "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node "$HOME/Library/Application Support/fnm/node-versions"/*/installation/bin/node; do
  [ -x "$node" ] && new_enough "$node" && exec "$node" "$cli" "$@"
done
[ "$1" = hook ] && exit 0
echo "Agent Arcadia needs Node.js 18 or newer: https://nodejs.org" >&2
exit 127
