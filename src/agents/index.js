// The coding agents the town can listen to besides Claude Code. Each has:
//   label      its name, for people
//   dir        its settings folder, which is there when it is in use
//   file       where its hooks are set up
//   next       what is left to do after setting them up
//   translate  one of its hook payloads → a list of payloads as Claude Code sends them
// When it takes hooks in a settings file:
//   events     the hook events to ask for
//   entry      an event's hook as that file wants it; if missing, as Claude Code does
//   timeout    without `entry`: seconds an event's hook may take
//   under      the key in the file that holds the hooks, if not `hooks`
//   own        the file is all ours; this is what it holds besides the hooks
//   manifest   another file that has to be there
//   hidden     a file whose hooks would hide ours
//   toml       the file is TOML, not JSON
// When it takes a plugin of its own:
//   plugin     what to put in the file
import { amp } from './amp.js';
import { antigravity } from './antigravity.js';
import { cline } from './cline.js';
import { codex } from './codex.js';
import { copilot } from './copilot.js';
import { crush } from './crush.js';
import { droid } from './droid.js';
import { gemini } from './gemini.js';
import { goose } from './goose.js';
import { grok } from './grok.js';
import { kimi } from './kimi.js';
import { kilo, opencode } from './opencode.js';
import { pi } from './pi.js';
import { qwen } from './qwen.js';

export const AGENTS = { codex, opencode, copilot, gemini, qwen, kimi, pi, cline, kilo, crush, goose, grok, droid, amp, antigravity };
export const agentOf = name => (Object.hasOwn(AGENTS, name) ? AGENTS[name] : null);
