'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWeb } = require('../lib/script-web');

/**
 * A page that shows a security check for the first `checks` reads, then the site. Infinity keeps it on the check.
 * Answers the commands web.open sends and records them.
 */
function checkedPage(checks, { liveTab = false } = {}) {
  const calls = [];
  let left = checks;
  const call = async args => {
    const words = args.slice(args.indexOf('--json') + 1);
    calls.push(words.join(' '));
    if (words[0] === 'open') return { url: 'https://hackathons.example/', title: 'Just a moment...' };
    if (words[0] === 'eval') return { result: left-- > 0 };
    if (words.join(' ') === 'get url') return { url: 'https://hackathons.example/home' };
    if (words.join(' ') === 'get title') return { title: 'Hackathons' };
    if (words[0] === 'tab') return { tabId: 't1' };
    throw new Error('unexpected command: ' + words.join(' '));
  };
  const { web } = createWeb({ call, step: (label, target, run) => run(), warn: () => {}, liveTab, check: { waitMs: 200, pollMs: 5 } });
  return { web, calls };
}

test('a page that is the site at once costs one look and returns what open saw', async () => {
  const { web, calls } = checkedPage(0);
  assert.deepEqual(await web.open('https://hackathons.example/'), { url: 'https://hackathons.example/', title: 'Just a moment...' });
  assert.deepEqual(calls, ['open https://hackathons.example/', 'eval --stdin']);
});

test('a check the site lets the browser through goes on and returns the site', async () => {
  const { web, calls } = checkedPage(2);
  assert.deepEqual(await web.open('https://hackathons.example/'), { url: 'https://hackathons.example/home', title: 'Hackathons' });
  assert.equal(calls.filter(c => c.startsWith('eval')).length, 4, 'three looks at the check, then one at the site for a sign-in page');
});

test('a check that never lets the browser through stops the run and points to the user\'s Chrome', async () => {
  const { web } = checkedPage(Infinity);
  await assert.rejects(web.open('https://hackathons.example/'), err => {
    assert.equal(err.code, 'BROWSER_REFUSED');
    assert.match(err.message, /^hackathons\.example shows a security check to the browser the agent runs/);
    assert.match(err.suggestion, /run --chrome/);
    return true;
  });
});

test('in the user\'s Chrome a check that stays asks the user to pass it there', async () => {
  const { web, calls } = checkedPage(Infinity, { liveTab: true });
  await assert.rejects(web.open('https://hackathons.example/'), err => {
    assert.equal(err.code, 'BROWSER_REFUSED');
    assert.match(err.message, /in the user's Chrome/);
    assert.match(err.suggestion, /Ask the user to pass the check in that tab/);
    return true;
  });
  assert.deepEqual(calls.slice(0, 3), ['open https://hackathons.example/', 'tab keep live', 'eval --stdin']);
});

test('a page that cannot be looked at is taken as the site', async () => {
  const calls = [];
  const call = async args => {
    const words = args.slice(args.indexOf('--json') + 1);
    calls.push(words[0]);
    if (words[0] === 'open') return { url: 'https://a.example/', title: 'A' };
    throw new Error('eval is not allowed here');
  };
  const { web } = createWeb({ call, step: (label, target, run) => run(), warn: () => {} });
  assert.deepEqual(await web.open('https://a.example/'), { url: 'https://a.example/', title: 'A' });
});
