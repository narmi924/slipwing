'use strict';

const { execFile } = require('node:child_process');
const { join } = require('node:path');

const SCRIPT = join(__dirname, 'window-behind.ps1');
const WAIT_MS = 15000;

/** The window handle in a window id from list-windows: `w-` and the handle in decimal. */
const handle = id => {
  const match = /^w-(\d+)$/.exec(String(id));
  if (!match) throw Object.assign(new Error('Not a window id: ' + id), { code: 'INVALID_ARGS' });
  return match[1];
};

/**
 * Opening a minimized window behind the others and minimizing it again, without activating any window. agent-desktop's
 * own restore activates the window and its minimize activates the next one, so this goes through user32 directly.
 * Each call starts PowerShell once, about 1.4 s.
 */
function createBehind({ run = execFile } = {}) {
  const helper = args => new Promise((resolve, reject) => {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args],
      { windowsHide: true, timeout: WAIT_MS, encoding: 'utf8' }, (err, out) => {
        if (err) return reject(err);
        try { resolve(JSON.parse(String(out).trim().split(/\r?\n/).pop())); } catch { reject(new Error('The window helper gave no answer.')); }
      });
  });
  return {
    show: id => helper(['-Show', handle(id)]),
    hide: ids => helper(['-Hide', ids.map(handle).join(',')]),
  };
}

module.exports = { createBehind };
