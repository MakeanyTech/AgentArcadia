// Plays a scripted agent session into a running town, so you can see it
// without wiring up hooks. Uses a made-up project, not your real files.
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function demoScript(project = 'demo-shop') {
  const cwd = `/tmp/${project}`;
  const sid = `demo-${Math.random().toString(36).slice(2, 8)}`;
  const ev = (hook_event_name, extra = {}, wait = 700) => ({ wait, raw: { hook_event_name, session_id: sid, cwd, ...extra } });
  const tool = (phase, tool_name, tool_input, extra) => ev(phase, { tool_name, tool_input, ...extra });
  const read = f => [tool('PreToolUse', 'Read', { file_path: `${cwd}/${f}` }), tool('PostToolUse', 'Read', { file_path: `${cwd}/${f}` })];
  // Only the number of lines matters to the town.
  const edit = (f, name = 'Edit', lines = name === 'Write' ? 90 : 25) => [tool('PreToolUse', name, { file_path: `${cwd}/${f}` }), tool('PostToolUse', name, { file_path: `${cwd}/${f}`, [name === 'Write' ? 'content' : 'new_string']: Array.from({ length: lines }, (_, i) => `${i}\n`).join('') }, { tool_response: { type: name === 'Write' ? 'create' : 'update' } })];
  const bash = (command, ok) => [tool('PreToolUse', 'Bash', { command }), ok ? tool('PostToolUse', 'Bash', { command }) : ev('PostToolUseFailure', { tool_name: 'Bash', tool_input: { command }, error: 'Exit code 1\n2 tests failed' })];
  return [
    ev('SessionStart', { source: 'startup' }, 400),
    ev('UserPromptSubmit', { prompt: 'add a password reset flow' }, 900),
    ...read('src/auth/session.ts'), ...read('src/auth/user.ts'), ...read('src/api/routes.ts'),
    ...edit('src/auth/reset_password.ts', 'Write'),
    ...edit('src/auth/reset_password.ts'), ...edit('src/auth/reset_password.ts'),
    ...edit('src/api/routes.ts'), ...edit('src/api/routes.ts'),
    ...edit('src/ui/ResetForm.tsx', 'Write'), ...edit('src/ui/ResetForm.tsx'),
    ...bash('npm test', false),
    ...read('src/auth/reset_password.ts'),
    ...edit('src/auth/reset_password.ts'), ...edit('src/auth/reset_password.ts'),
    ...bash('npm test', true),
    ...edit('README.md'),
    ev('Stop', {}, 2500),
    ev('UserPromptSubmit', { prompt: 'run the users table migration' }, 900),
    ...bash('npm run migrate', true).slice(0, 1),
    ev('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }, 3000),
    ...bash('npm run migrate', true).slice(1),
    ...edit('db/migrations/014_users.sql', 'Write'),
    ...bash('npm test', true),
    ev('Stop', {}, 1500),
  ];
}

export async function runDemo(send, { project, speed = 1 } = {}) {
  for (const step of demoScript(project)) {
    await sleep(step.wait / speed);
    await send(step.raw);
  }
}
