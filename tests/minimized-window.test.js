'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { deflateSync, crc32 } = require('node:zlib');

process.env.AGENT_DESKTOP_HOME = mkdtempSync(join(tmpdir(), 'ad-minimized-'));

const { runScript } = require('../lib/script-run');
const { createBehind } = require('../lib/window-behind');

function tinyPng() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))]);
}

const FORM = { complete: true, snapshot_id: 's1', tree: { role: 'window', name: '登记', children: [
  { role: 'button', name: '保存', ref_id: '@s1:e1' }, { role: 'textfield', name: '备注', ref_id: '@s1:e2' }] } };

/**
 * agent-desktop around one window that starts minimized, as it behaves: controls read while minimized, while a click,
 * a value or a capture are refused until the window is open. `behind` stands in for the PowerShell helper.
 */
function minimizedWindow({ showState = 'restored', other = [] } = {}) {
  const state = { minimized: true, shown: [], hidden: [], foreground: 'w-9' };
  const window = () => ({ id: 'w-5', app_name: 'Shop.exe', title: '登记', visible: true, minimized: state.minimized, process_instance: 'p-5', bounds: { width: 100, height: 80 } });
  const refuseMinimized = () => {
    if (state.minimized) throw Object.assign(new Error('Target is not actionable: visible (live offscreen state is true)'), { code: 'ACTION_FAILED' });
  };
  const calls = [];
  const answers = {
    'list-windows': () => [window(), { id: 'w-9', app_name: 'Code.exe', title: '编辑器', visible: true, minimized: false, is_focused: true }, ...other],
    snapshot: words => (words.includes('--since') ? { ...FORM, snapshot_id: 's2', changes: { changed: [], added: [], removed: [] } } : FORM),
    click: () => { refuseMinimized(); return { disposition: { delivery: 'delivered_verified' } }; },
    'set-value': () => { refuseMinimized(); return { disposition: { delivery: 'delivered_verified' } }; },
    screenshot: () => {
      if (state.minimized) throw Object.assign(new Error('Cannot capture a minimized window'), { code: 'INVALID_ARGS' });
      return { data: tinyPng().toString('base64'), width: 1, height: 1, scale_factor: 1 };
    },
    ocr: () => ({ lines: [{ text: '共 3 条', bounds: { x: 0, y: 0, width: 10, height: 10 } }], matches: [] }),
    '--headed': () => { state.minimized = false; return { disposition: { delivery: 'delivered_unverified' } }; },
  };
  const call = async (binary, args) => {
    calls.push(args);
    const answer = answers[args[0]];
    if (answer === undefined) throw new Error('unexpected command: ' + args.join(' '));
    return typeof answer === 'function' ? answer(args) : answer;
  };
  const behind = {
    show: async id => {
      state.shown.push(id);
      if (showState === 'restored') state.minimized = false;
      return { state: showState, foreground_kept: true };
    },
    hide: async ids => { state.hidden.push(ids); state.minimized = true; return { windows: [] }; },
  };
  const run = (source, options) => runScript(source, { native: 'desktop', flags: ['--session', 't'], call, behind, allowFinal: true, ...options });
  return { run, state, calls };
}

test('a minimized window found by name is opened behind the others once, and minimized again at the end', async () => {
  const tools = minimizedWindow();
  const data = await tools.run(`
    await desktop.click('登记', '保存');
    await desktop.fill('登记', '备注', '已核对');
    return await desktop.read('登记', { picture: true });`);
  assert.deepEqual(tools.state.shown, ['w-5'], 'opened once for the whole script');
  assert.deepEqual(tools.state.hidden, [['w-5']], 'minimized again once, at the end');
  assert.ok(tools.state.minimized);
  assert.match(data.steps[0], /the window was minimized; it was opened behind the other windows/);
  assert.doesNotMatch(data.steps.join('\n'), /opened window/, 'the window this script opened is not a new window the click opened');
  assert.match(data.result, /共 3 条/);
  assert.equal(tools.calls.filter(args => args.includes('--headed')).length, 0, 'no step used the real mouse or keyboard');
});

test('reading the controls of a minimized window leaves it minimized', async () => {
  const tools = minimizedWindow();
  await tools.run(`return await desktop.read('登记');`);
  assert.deepEqual(tools.state.shown, []);
  assert.deepEqual(tools.state.hidden, []);
});

test('a script that fails after opening the window still minimizes it again', async () => {
  const tools = minimizedWindow();
  await assert.rejects(tools.run(`
    await desktop.click('w-5', '保存');
    throw new Error('the script stops here');`), /the script stops here/);
  assert.deepEqual(tools.state.hidden, [['w-5']]);
});

test('a window the user opened meanwhile is used as it is and not minimized at the end', async () => {
  const tools = minimizedWindow({ showState: 'open' });
  tools.state.minimized = false;
  const data = await tools.run(`await desktop.click('w-5', '保存'); return 'done';`);
  assert.deepEqual(tools.state.hidden, []);
  assert.doesNotMatch(data.steps[0], /was minimized/);
});

test('at a human pace the window is brought forward instead of opened behind', async () => {
  const tools = minimizedWindow();
  await tools.run(`await desktop.click('登记', '保存');`, { allowInput: true, startPace: 'natural' });
  assert.deepEqual(tools.state.shown, []);
  assert.deepEqual(tools.state.hidden, []);
  assert.ok(tools.calls.some(args => args[0] === '--headed' && args.includes('focus-window')));
});

test('a minimized window counts when a name matches several, and a whole title picks the one that has it', async () => {
  const tools = minimizedWindow({ other: [{ id: 'w-6', app_name: 'Shop.exe', title: '登记 副本', visible: true, minimized: false }] });
  await assert.rejects(tools.run(`await desktop.read('Shop');`), err => err.code === 'AMBIGUOUS_TARGET' && /w-5 "登记" \(minimized\), w-6 "登记 副本"/.test(err.message));
  await tools.run(`await desktop.read('登记');`);
  assert.ok(tools.calls.find(args => args[0] === 'snapshot').includes('w-5'));
});

test('the window helper gets the handle from the window id and reads its one line of JSON', async () => {
  const runs = [];
  const behind = createBehind({ run: (file, args, options, done) => {
    runs.push(args.slice(-2));
    done(null, 'noise\r\n{"state":"restored","foreground_kept":true}\r\n');
  } });
  assert.deepEqual(await behind.show('w-1115630'), { state: 'restored', foreground_kept: true });
  await behind.hide(['w-1', 'w-22']);
  assert.deepEqual(runs, [['-Show', '1115630'], ['-Hide', '1,22']]);
  assert.throws(() => behind.show('notepad'), /Not a window id/);
});
