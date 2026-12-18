'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { diagnose, render, hideHome, newer } = require('../lib/doctor');
const { expected } = require('../lib/bundle-version');

const HOME = 'C:\\Users\\Wang Lei';
const DESKTOP = HOME + '\\AppData\\Roaming\\npm\\node_modules\\slipwing\\bin\\agent-desktop-win32-x64.exe';
const BROWSER = HOME + '\\AppData\\Roaming\\npm\\node_modules\\slipwing\\browser\\bin\\agent-browser-win32-x64.exe';

const STATUS = { ok: true, data: { permissions: { accessibility: { state: 'granted' } }, state_root_privacy: { ok: true } } };
const BROWSER_REPORT = { checks: [
  { id: 'chrome.installed', status: 'pass', message: '154.0.8037.57 at ' + HOME + '\\.agent-browser\\browsers\\chrome.exe' },
  { id: 'providers.browserless', status: 'info', message: 'BROWSERLESS_API_KEY not set' },
  { id: 'launch.elapsed', status: 'pass', message: 'Headless launch in 1.45s' },
] };

/** A computer where everything Slipwing needs is in place; `change` replaces any probe. */
function computer(change = {}) {
  const answers = {
    [DESKTOP + ' --version']: { stdout: 'agent-desktop ' + expected('agent-desktop') + '\n' },
    [DESKTOP + ' status']: { stdout: JSON.stringify(STATUS) },
    [DESKTOP + ' snapshot --surface taskbar --compact -i']: { stdout: JSON.stringify({ ok: true }) },
    [BROWSER + ' --version']: { stdout: 'agent-browser ' + expected('agent-browser') + '\n' },
    [BROWSER + ' doctor --offline --json']: { stdout: JSON.stringify(BROWSER_REPORT) },
    ...change.answers,
  };
  return {
    node: { version: '24.22.1', sqlite: () => true }, platform: 'win32', release: '10.0.26200', arch: 'x64',
    desktop: { path: DESKTOP }, browser: { path: BROWSER }, home: HOME,
    run: async (binary, args) => answers[binary + ' ' + args.join(' ')] ?? { error: new Error('unexpected ' + args.join(' ')), stdout: '' },
    exists: path => path === DESKTOP || path === BROWSER,
    agents: () => [{ agent: 'claude-code', connected: true }, { agent: 'claude-desktop', connected: true }, { agent: 'cursor', connected: false }],
    savedRoute: () => undefined,
    latest: async () => '0.5.0', current: '0.5.0', offline: false,
    ...change,
  };
}

const states = report => Object.fromEntries(report.checks.map(line => [line.id, line.state]));

test('a computer with everything in place gets only good lines and a note about the user\'s own Chrome', async () => {
  const report = await diagnose(computer(), 'zh');
  assert.equal(report.ok, true);
  assert.deepEqual(states(report), { node: 'ok', windows: 'ok', 'agent-desktop': 'ok', 'agent-browser': 'ok', 'read-windows': 'ok',
    'background-browser': 'ok', agents: 'ok', chrome: 'note', update: 'ok' });
  const text = render(report, 'zh');
  assert.match(text, /^Slipwing 0\.5\.0 自查/);
  assert.match(text, /好 {6}已接上：Claude Code、Claude 桌面版/);
  assert.match(text, /提示 {4}没连过你自己的 Chrome.*\n {8}slipwing connect/);
  assert.match(text, /issues\/new\/choose$/);
});

test('a Node.js that is too old, or has no SQLite, says which Node.js to install', async () => {
  let report = await diagnose(computer({ node: { version: '20.11.0', sqlite: () => false } }), 'en');
  assert.equal(report.checks[0].state, 'fix');
  assert.match(report.checks[0].text, /Node\.js 20\.11\.0: install 22\.13 or later/);
  report = await diagnose(computer({ node: { version: '22.12.0', sqlite: () => true } }), 'en');
  assert.match(report.checks[0].text, /Node.js 22.12.0: install 22.13 or later/);
  report = await diagnose(computer({ node: { version: '22.13.0', sqlite: () => true } }), 'en');
  assert.equal(report.checks[0].state, 'ok');
  report = await diagnose(computer({ node: { version: '24.1.0', sqlite: () => false } }), 'en');
  assert.match(report.checks[0].text, /no built-in SQLite, so jobs and watches cannot run/);
  assert.equal(report.ok, false);
});

test('a missing program is a line to fix with the command that installs it again, and the other lines still come', async () => {
  const report = await diagnose(computer({ exists: path => path === BROWSER }), 'en');
  const line = report.checks.find(l => l.id === 'agent-desktop');
  assert.equal(line.state, 'fix');
  assert.equal(line.fix, 'npm install -g slipwing --allow-scripts=slipwing');
  assert.match(line.text, /~\\AppData\\Roaming/);
  assert.equal(states(report)['read-windows'], 'note', 'what depends on the missing program is skipped, not failed twice');
  assert.equal(states(report)['agent-browser'], 'ok');
  assert.equal(states(report).agents, 'ok');
});

test('an older fork or a swapped executable fails even when it still runs', async () => {
  const report = await diagnose(computer({
    browser: { path: BROWSER, custom: 'AGENT_BROWSER_BIN' },
    answers: {
      [BROWSER + ' --version']: { stdout: 'agent-browser 0.45.0+slipwing.0.3.0\n' },
      [DESKTOP + ' --version']: { stdout: 'agent-browser ' + expected('agent-desktop') + '\n' },
    },
  }), 'zh');
  assert.equal(report.ok, false);
  assert.equal(states(report)['agent-desktop'], 'fix');
  const line = report.checks.find(l => l.id === 'agent-browser');
  assert.equal(line.state, 'fix');
  assert.ok(line.text.includes(expected('agent-browser')));
  assert.match(line.fix, /AGENT_BROWSER_BIN/);
});

test('no connected agent points to slipwing setup', async () => {
  const report = await diagnose(computer({ agents: () => [{ agent: 'codex', connected: false }] }), 'en');
  const line = report.checks.find(l => l.id === 'agents');
  assert.deepEqual([line.state, line.fix], ['fix', 'slipwing setup']);
});

test('a check that throws becomes its own line and the rest of the list still comes', async () => {
  const report = await diagnose(computer({ agents: () => { throw new Error('settings file unreadable'); } }), 'en');
  const line = report.checks.find(l => l.id === 'agents');
  assert.equal(line.state, 'fix');
  assert.match(line.text, /settings file unreadable/);
  assert.equal(report.checks.length, 9);
});

test('a background browser session left by an older version is a line to fix with the slipwing command that closes it', async () => {
  const stale = { checks: [...BROWSER_REPORT.checks, { id: 'daemon.session.agent-desktop-background', status: 'warn',
    message: 'Session agent-desktop-background (pid 25416) (version mismatch with CLI 0.45.0)', fix: 'agent-browser --session agent-desktop-background close' }] };
  const report = await diagnose(computer({ answers: { [BROWSER + ' doctor --offline --json']: { stdout: JSON.stringify(stale) } } }), 'en');
  const line = report.checks.find(l => l.state === 'fix');
  assert.equal(line.fix, 'slipwing browser --session agent-desktop-background close');
  assert.ok(!report.checks.some(l => /BROWSERLESS/.test(l.text)), 'checks about cloud providers are left out');
});

test('a newer version on npm is a line to fix; no answer or --offline is only a note', async () => {
  let report = await diagnose(computer({ current: '0.4.0' }), 'en');
  assert.deepEqual(report.checks.find(l => l.id === 'update').fix, 'npm install -g slipwing@latest --allow-scripts=slipwing');
  report = await diagnose(computer({ latest: async () => undefined }), 'en');
  assert.equal(states(report).update, 'note');
  report = await diagnose(computer({ offline: true, latest: () => assert.fail('offline asks no registry') }), 'en');
  assert.equal(states(report).update, 'note');
});

test('another system or an old Windows is said plainly', async () => {
  let report = await diagnose(computer({ platform: 'darwin' }), 'en');
  assert.match(report.checks.find(l => l.id === 'windows').text, /official agent-desktop and agent-browser/);
  report = await diagnose(computer({ release: '10.0.17134' }), 'en');
  assert.equal(states(report).windows, 'fix');
});

test('the home folder is written as ~ in every form a path takes, and versions compare by number', () => {
  assert.equal(hideHome('at C:\\Users\\Wang Lei\\x and c:/users/wang lei/y and C:\\\\Users\\\\Wang Lei\\\\z', HOME), 'at ~\\x and ~/y and ~\\\\z');
  assert.equal(newer('0.10.0', '0.9.3'), true);
  assert.equal(newer('0.5.0', '0.5.0'), false);
  assert.equal(newer('0.4.9', '0.5.0'), false);
});

test('no line of the report carries the user name', async () => {
  const report = await diagnose(computer({ exists: () => false }), 'zh');
  assert.ok(!render(report, 'zh').includes('Wang Lei'));
});
