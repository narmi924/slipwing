'use strict';

const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { test } = require('node:test');
const { invoke } = require('../lib/script-call');

test('completed commands release their listeners on a shared abort signal', async () => {
  const { signal } = new AbortController();
  const existingListener = () => {};
  signal.addEventListener('abort', existingListener);

  const success = ['-e', 'console.log(JSON.stringify({ok:true,data:17}))'];
  assert.equal(await invoke(process.execPath, success, { signal }), 17);
  assert.deepEqual(getEventListeners(signal, 'abort'), [existingListener]);

  const failure = ['-e', 'console.log(JSON.stringify({ok:false,error:"fixture error"}))'];
  await assert.rejects(invoke(process.execPath, failure, { signal }), /fixture error/);
  assert.deepEqual(getEventListeners(signal, 'abort'), [existingListener]);
});

test('aborting a running command preserves the abort reason and releases the listener', async () => {
  const controller = new AbortController();
  const command = invoke(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], { signal: controller.signal });
  const reason = new Error('fixture abort');

  assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
  controller.abort(reason);

  await assert.rejects(command, error => error === reason);
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), []);
});
