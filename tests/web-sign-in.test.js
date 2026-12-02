'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWeb, signInWall } = require('../lib/script-web');

/** A page web.open lands on: the first look answers `seen` (true on a security check, else the sign-in reason or false). */
function landing(seen, browser) {
  const calls = [], warnings = [];
  const call = async (args, options = {}) => {
    const words = args.slice(args.indexOf('--json') + 1);
    calls.push(words.join(' '));
    if (words[0] === 'open') return { url: 'https://github.com/login?return_to=%2Fsettings%2Fprofile', title: 'Sign in to GitHub' };
    if (words[0] === 'eval') return { result: options.input.includes('const securityCheck = ') ? seen : false };
    if (words.join(' ') === 'get url') return { url: 'https://github.com/login' };
    if (words.join(' ') === 'get title') return { title: 'Sign in' };
    if (words[0] === 'tab') return { tabId: 't1' };
    throw new Error('unexpected command: ' + words.join(' '));
  };
  const { web } = createWeb({ call, step: (label, target, run) => run(), warn: text => warnings.push(text), ...(browser ? { browser } : {}),
    liveTab: browser?.kind === 'chrome', check: { waitMs: 100, pollMs: 5 } });
  return { web, calls, warnings };
}

test('a sign-in page in the clean background browser says how to get the user\'s sign-in, once per site, in the same one look', async () => {
  const page = landing('address');
  await page.web.open('https://github.com/settings/profile');
  await page.web.open('https://github.com/settings/emails');
  assert.equal(page.warnings.length, 1, 'one warning per site and run');
  assert.match(page.warnings[0], /^github\.com shows a sign-in page, and the background browser has none of the user's sign-ins/);
  assert.match(page.warnings[0], /run again with --chrome/);
  assert.match(page.warnings[0], /slipwing space --login https:\/\/github\.com\/settings\/profile/);
  assert.match(page.warnings[0], /Do not sign in for the user/);
  assert.deepEqual(page.calls.slice(0, 2), ['open https://github.com/settings/profile', 'eval --stdin'], 'no look beyond the one open already had');
});

test('the words follow the browser the run uses', async () => {
  const space = landing('password', { kind: 'space' });
  await space.web.open('https://creator.example.com/');
  assert.match(space.warnings[0], /in the agent's own browser.*slipwing space --login https:\/\/creator\.example\.com\//);
  const chrome = landing('dialog', { kind: 'chrome' });
  await chrome.web.open('https://creator.example.com/');
  assert.match(chrome.warnings[0], /in the user's own Chrome: they are not signed in to it there.*sign in in that tab/);
  const session = landing('address', { kind: 'session', name: 'shop' });
  await session.web.open('https://creator.example.com/');
  assert.match(session.warnings[0], /in browser session shop/);
});

test('a page that is not a sign-in page says nothing', async () => {
  const page = landing(false);
  await page.web.open('https://example.com/');
  assert.deepEqual(page.warnings, []);
});

test('after a security check lets the browser through, the site is looked at for a sign-in page once more', async () => {
  const page = landing(true);
  await page.web.open('https://github.com/settings/profile');
  assert.deepEqual(page.warnings, []);
  assert.equal(page.calls.filter(c => c.startsWith('eval')).length, 3);
});

/** Runs signInWall against a stand-in page: `at` is where the browser is, `fields` and `dialogs` what shows on it. */
function inPage(asked, { at, password = false, hiddenPassword = false, dialogs = [] }) {
  const box = shown => ({ getBoundingClientRect: () => (shown ? { width: 100, height: 20 } : { width: 0, height: 0 }) });
  const saved = { document: global.document, location: global.location, getComputedStyle: global.getComputedStyle };
  global.location = new URL(at);
  global.getComputedStyle = () => ({ visibility: 'visible' });
  global.document = { querySelectorAll: selector => (selector.includes('password')
    ? [...(password ? [box(true)] : []), ...(hiddenPassword ? [box(false)] : [])]
    : dialogs.map(text => ({ ...box(true), innerText: text, getAttribute: () => null }))) };
  try { return signInWall(asked); } finally { Object.assign(global, saved); }
}

test('a sign-in page is a password field on show, a move to a sign-in address, or a dialog that asks to sign in', () => {
  assert.equal(inPage('https://github.com/settings/profile', { at: 'https://github.com/login?return_to=x' }), 'address');
  assert.equal(inPage('https://mail.example.com/', { at: 'https://accounts.example.com/v3/signin' }), 'address');
  assert.equal(inPage('https://creator.xiaohongshu.com/', { at: 'https://creator.xiaohongshu.com/login' }), 'address');
  assert.equal(inPage('https://app.example.com/', { at: 'https://login.example.net/oauth2/authorize' }), 'address');
  assert.equal(inPage('https://forum.example/admin', { at: 'https://forum.example/wp-login.php?redirect_to=x' }), 'address');
  assert.equal(inPage('https://shop.example/orders', { at: 'https://shop.example/Account/SignIn' }), 'address');
  assert.equal(inPage('https://example.com/', { at: 'https://example.com/', password: true }), 'password');
  assert.equal(inPage('https://www.example.cn/', { at: 'https://www.example.cn/', dialogs: ['扫码登录 手机号登录'] }), 'dialog');
  assert.equal(inPage('https://shop.example/', { at: 'https://shop.example/', dialogs: ['Log in to continue'] }), 'dialog');
});

test('ordinary pages are not taken for sign-in pages', () => {
  assert.equal(inPage('https://example.com', { at: 'https://example.com/' }), '');
  assert.equal(inPage('https://github.com', { at: 'https://github.com/' }), '');
  assert.equal(inPage('https://example.com/login', { at: 'https://example.com/login' }), '', 'a sign-in address that was asked for is the page the script wanted');
  assert.equal(inPage('https://blog.example/', { at: 'https://blog.example/authors/wang' }), '', 'authors is not auth');
  assert.equal(inPage('https://example.com/auth-guide', { at: 'https://www.example.com/auth-guide' }), '', 'a guide about auth, moved to www');
  assert.equal(inPage('https://docs.example.com/docs/oauth', { at: 'https://docs.example.com/en/docs/oauth' }), '', 'a page about OAuth, moved under a language');
  assert.equal(inPage('https://docs.example.com/docs/sso', { at: 'https://docs.example.com/en/docs/sso' }), '', 'the address asked for already named sso');
  assert.equal(inPage('https://shop.example/', { at: 'https://shop.example/account/orders' }), '', 'an account page that opened is signed in');
  assert.equal(inPage('https://blog.example/posts/passport-renewal', { at: 'https://www.blog.example/posts/passport-renewal' }), '', 'passport inside a title');
  assert.equal(inPage('https://auth.example.com/docs', { at: 'https://auth.example.com/en/docs' }), '', 'the host asked for already named auth');
  assert.equal(inPage('https://blog.example/', { at: 'https://blog.example/', hiddenPassword: true }), '');
  assert.equal(inPage('https://shop.example/', { at: 'https://shop.example/', dialogs: ['A design in progress', 'Cookies: accept all'] }), '');
});
