'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const wsl = require('../lib/wsl');

const linux = { platform: 'linux', env: {}, release: () => '6.6.87.2-microsoft-standard-WSL2' };

test('inside WSL every command goes to the Windows Slipwing except the ones that set up WSL itself', () => {
  assert.equal(wsl.handsOff(['run', '--file', 'task.js'], linux), true);
  assert.equal(wsl.handsOff(['mcp'], linux), true);
  assert.equal(wsl.handsOff(['--version'], linux), true);
  assert.equal(wsl.handsOff(['doctor'], linux), true, 'the check looks at the Windows install that does the work');
  assert.equal(wsl.handsOff(['skill', '--install'], linux), false, 'the skill goes into the WSL home');
  assert.equal(wsl.handsOff(['setup'], linux), false);
});

test('Windows, plain Linux and macOS run the command themselves', () => {
  assert.equal(wsl.handsOff(['run'], { platform: 'win32', env: { WSL_DISTRO_NAME: 'Ubuntu' } }), false);
  assert.equal(wsl.handsOff(['run'], { platform: 'linux', env: {}, release: () => '6.8.0-49-generic' }), false);
  assert.equal(wsl.handsOff(['run'], { platform: 'darwin', env: {} }), false);
  assert.equal(wsl.inWsl({ platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' }, release: () => '' }), true);
});

test('the Windows node.exe is found on the Windows part of the WSL PATH', () => {
  const env = { PATH: '/usr/local/bin:/usr/bin:/mnt/c/Windows/system32:/mnt/c/Program Files/nodejs' };
  const node = wsl.windowsNode({ env, exists: path => path === '/mnt/c/Program Files/nodejs/node.exe' });
  assert.equal(node, '/mnt/c/Program Files/nodejs/node.exe');
  assert.equal(wsl.windowsNode({ env: { PATH: '/usr/bin:/home/me/.nvm/bin' }, exists: () => true }), undefined,
    'a Linux node is never taken for the Windows one');
});

test('existing absolute Linux paths become Windows paths and everything else stays as typed', () => {
  const files = new Set(['/home/me/task.js', '/mnt/d/shots/after.png']);
  const toWindows = path => path.startsWith('/mnt/d/') ? 'D:\\' + path.slice(7).replaceAll('/', '\\') :
    '\\\\wsl.localhost\\Ubuntu' + path.replaceAll('/', '\\');
  const args = wsl.translateArgs(
    ['run', '--file', '/home/me/task.js', '--after=/mnt/d/shots/after.png', '/', '/not/there', 'a/b', '--value', 'hi'],
    { toWindows, exists: path => files.has(path) });
  assert.deepEqual(args, ['run', '--file', '\\\\wsl.localhost\\Ubuntu\\home\\me\\task.js', '--after=D:\\shots\\after.png',
    '/', '/not/there', 'a/b', '--value', 'hi']);
});

test('Slipwing and agent variables set in WSL reach the Windows process once', () => {
  const env = wsl.sharedEnv({ WSLENV: 'USERPROFILE/p:SLIPWING_MODE', SLIPWING_MODE: 'watch', AGENT_BROWSER_SESSION: 'a', HOME: '/home/me' });
  assert.deepEqual(env.WSLENV.split(':').sort(), ['AGENT_BROWSER_SESSION', 'SLIPWING_MODE', 'USERPROFILE/p']);
});
