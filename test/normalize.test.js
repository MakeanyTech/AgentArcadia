import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalize, ownWords, isTestCommand, toolKind, findRoot, mainRepo, projectName } from '../src/normalize.js';

const rootOf = () => '/work/shop';

test('tool names map to places in town', () => {
  assert.equal(toolKind('Read'), 'read');
  assert.equal(toolKind('Grep'), 'read');
  assert.equal(toolKind('Edit'), 'write');
  assert.equal(toolKind('Write'), 'write');
  assert.equal(toolKind('Bash'), 'run');
  assert.equal(toolKind('Task'), 'delegate');
  assert.equal(toolKind('mcp__github__get_issue'), 'read');
  assert.equal(toolKind('TodoWrite'), 'other');
  assert.equal(toolKind('mcp__ccd_session__mark_chapter'), 'other', 'the desktop app keeping house');
});

test('test commands are recognized', () => {
  for (const c of ['npm test', 'npm run test -- --watch=false', 'pnpm test', 'npx vitest run', 'pytest -q', 'go test ./...', 'cargo test', 'swift test', 'xcodebuild -scheme App test', 'make test', 'cd api && npm t',
    'node --test', 'npx playwright test', 'npx cypress run', 'npx ava',
    'python -m unittest', 'python manage.py test', 'tox', 'nox',
    'mvn test', 'mvn verify', 'gradle check', 'sbt test', 'lein test',
    'rails test', 'rake test', 'composer test', './vendor/bin/pest',
    'cargo nextest run', 'flutter test', 'dart test', 'zig build test',
    'stack test', 'cabal test', 'bazel test //...', 'just test', 'task test', 'bats test/',
    'cd app && python3 -m unittest discover', 'npm ci && node --test test/example.js'])
    assert.ok(isTestCommand(c), c);
  for (const c of ['npm install', 'git status', 'ls tests/', 'cat test.txt', 'npm run build', 'git log',
    'echo node --test', 'cat tox.ini', 'mvn package', 'node --test-reporter tap', 'npx playwright install'])
    assert.ok(!isTestCommand(c), c);
});

test('write events carry the file relative to the project root', () => {
  const e = normalize({ hook_event_name: 'PostToolUse', session_id: 'abc', cwd: '/work/shop/src', tool_name: 'Write', tool_input: { file_path: '/work/shop/src/auth/reset.ts', content: 'secret stuff' }, tool_response: { type: 'create' } }, { now: 5, rootOf });
  assert.deepEqual(e, { ts: 5, ev: 'PostToolUse', sid: 'abc', project: 'shop', tool: 'Write', kind: 'write', file: 'src/auth/reset.ts', lines: 1, created: true });
});

test('file contents, commands and tool output are not kept', () => {
  const e = normalize({ hook_event_name: 'PostToolUse', session_id: 'abc', cwd: '/work/shop', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: { stdout: 'TOKEN=abc', stderr: '' } }, { rootOf });
  assert.equal(JSON.stringify(e).includes('TOKEN'), false);
  assert.equal(JSON.stringify(e).includes('npm test'), false);
  assert.equal(e.test, true);
});

test('files outside the project are filed under (outside)', () => {
  const e = normalize({ hook_event_name: 'PreToolUse', session_id: 'a', cwd: '/work/shop', tool_name: 'Edit', tool_input: { file_path: '/etc/hosts' } }, { rootOf });
  assert.equal(e.file, '(outside)/hosts');
});

test('prompts are trimmed', () => {
  const e = normalize({ hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: '/work/shop', prompt: '  add   a\n reset flow  ' + 'x'.repeat(300) }, { rootOf });
  assert.ok(e.prompt.startsWith('add a reset flow'));
  assert.equal(e.prompt.length, 120);
});

test('unknown input is ignored', () => {
  assert.equal(normalize(null), null);
  assert.equal(normalize({}), null);
  assert.equal(normalize({ hook_event_name: 5 }), null);
});

test('the project root is the nearest folder with .git', () => {
  const exists = p => p === '/work/shop/.git';
  assert.equal(findRoot('/work/shop/src/auth', exists), '/work/shop');
  assert.equal(findRoot('/tmp/scratch', () => false), '/tmp/scratch');
});

test('git worktrees build on their main repository\'s island', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'town-wt-')));
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
  try {
    const shop = path.join(tmp, 'shop'), inside = path.join(shop, '.claude/worktrees/calm-fox'), beside = path.join(tmp, 'elsewhere');
    fs.mkdirSync(shop);
    git(shop, 'init', '-q');
    git(shop, 'commit', '-q', '--allow-empty', '-m', 'first');
    git(shop, 'worktree', 'add', '-q', '-b', 'a', inside);
    git(shop, 'worktree', 'add', '-q', '-b', 'b', beside);
    const write = (cwd, file) => normalize({ hook_event_name: 'PostToolUse', session_id: 'a', cwd, tool_name: 'Write', tool_input: { file_path: file } });
    for (const cwd of [shop, inside, beside]) {
      assert.equal(projectName(cwd), 'shop');
      for (const at of [shop, inside, beside]) {
        const e = write(cwd, path.join(at, 'src/a.js'));
        assert.equal(e.project, 'shop');
        assert.equal(e.file, 'src/a.js', `${cwd} writing in ${at}`);
      }
    }
    // A bare repository's worktree takes the repository's name.
    git(tmp, 'clone', '-q', '--bare', shop, path.join(tmp, 'store.git'));
    git(path.join(tmp, 'store.git'), 'worktree', 'add', '-q', '-b', 'c', path.join(tmp, 'c'));
    assert.equal(projectName(path.join(tmp, 'c')), 'store');
    // A submodule is its own repository.
    const sub = path.join(tmp, 'sub');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../shop/.git/modules/sub\n');
    assert.equal(mainRepo(sub), sub);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('messages Claude Code writes to itself are not your words', () => {
  assert.equal(ownWords('fix <b>it</b>'), 'fix <b>it</b>');
  assert.equal(ownWords('<system-reminder>SECRET</system-reminder>\nfix it').trim(), 'fix it');
  for (const p of ['<task-notification>\n<id>1</id></task-notification>', '<ci-monitor-event x="1">a</ci-monitor-event> ', '<system-reminder>cut off'])
    assert.equal(ownWords(p), null, p);
  const say = prompt => normalize({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/work/shop', prompt }, rootOf);
  assert.deepEqual([say('<task-notification>SECRET</task-notification>')].map(e => [e.auto, e.prompt]), [[true, undefined]]);
  assert.deepEqual([say('hi')].map(e => [e.auto, e.prompt]), [[undefined, 'hi']]);
});
