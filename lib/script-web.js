'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { pick } = require('./script-match');
const { markedPicture } = require('./final-picture');
const { waitArgs } = require('./script-wait');
const { lineAround } = require('./page-line');
const { fieldValues, exactAction } = require('./web-page');

const LINE = /^(\s*)- (\S+?)(?: "((?:[^"\\]|\\.)*)")?(?: \[(.*)\])?(?:: (.*))?$/;
const WRITABLE = ['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider'];
const CHOICES = ['combobox', 'listbox'];
const TICKS = ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'];
const STALE = /unknown ref|stale|not found in the ref map/i;
const TAB_GONE = /^tab_gone\b/;
const MISS = /not found|no element|no match|did not match|could not find|unable to find|found 0|none match/i;
const HIDDEN = /cannot take focus|does not move focus/i;
const NOT_READY = /would not reach it|is covered by|cannot take focus|does not move focus|No option matched/i;
const PATIENCE_MS = 4000;
const TEXT_WAIT_MS = 10000;
const BLANK_PAGE = '(a blank page, about:blank: no page is open in this browser yet; web.open(URL) opens one)';
const SETTLE_MS = 2000;
const CHECK_WAIT_MS = 15000;
const CHECK_POLL_MS = 1000;
const VIEW_LIMIT = 6000;
const QUIET_MS = 400;
const EFFECTS = [
  ['url_changed', 'the page went to another address'],
  ['new_tab', 'a new tab opened'],
  ['dialog_opened', 'a dialog opened'],
  ['target_removed', 'the control is gone from the page'],
];

function hostOf(url) {
  try { return new URL(String(url)).host || undefined; } catch { return undefined; }
}

function unquote(text) {
  return text === undefined ? '' : text.replace(/\\(.)/g, '$1');
}

/** Turns the lines of a page read into controls with a role, a name and a ref. */
function parseControls(snapshot) {
  const controls = [];
  for (const line of String(snapshot ?? '').split('\n')) {
    const match = LINE.exec(line);
    if (!match) continue;
    const [, indent, role, name, attributes = '', value] = match;
    const ref = /(?:^|, )ref=(e\d+)/.exec(attributes)?.[1];
    const near = /near="((?:[^"\\]|\\.)*)"/.exec(attributes)?.[1];
    const disabled = /(?:^|, )disabled(?:,|$)/.test(attributes);
    controls.push({ role, name: unquote(name), near: unquote(near), ref: ref && '@' + ref, value, depth: indent.length, ...(disabled ? { disabled } : {}) });
  }
  return controls;
}

/**
 * Finds text in a full page read, also when it sits in a frame or spans several
 * text nodes. Returns the whole line or sentence that holds it, or the text
 * itself. Plain text wins over a control's name, so a wait for "Save" after
 * saving returns the status line "Saved at 10:42" and not the Save button.
 */
function shows(snapshot, text) {
  const line = lineAround(snapshot, text);
  if (line) return line;
  const named = parseControls(snapshot).find(control => control.name.includes(text));
  if (named) return named.name.trim();
  const quoted = Array.from(snapshot.matchAll(/"((?:[^"\\]|\\.)*)"/g), m => unquote(m[1]));
  const squeeze = value => value.replace(/\s+/g, '');
  return squeeze(quoted.join('')).includes(squeeze(text)) || snapshot.includes(text) ? text : undefined;
}

/** The text selected on the page: in the focused field, or in the document, looking into open shadow roots and same-origin frames. */
function selectedText() {
  const inField = element => {
    if (!element || typeof element.selectionStart !== 'number' || element.selectionStart === element.selectionEnd) return '';
    return String(element.value ?? '').slice(element.selectionStart, element.selectionEnd);
  };
  const read = doc => {
    let active = doc.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (active && active.tagName === 'IFRAME') {
      try { if (active.contentDocument) return read(active.contentDocument); } catch { return ''; }
    }
    const field = inField(active);
    if (field) return field;
    const selection = (active && active.getRootNode && active.getRootNode().getSelection) ? active.getRootNode().getSelection() : doc.getSelection();
    return selection ? String(selection) : '';
  };
  return read(document) || null;
}

function modalTexts() {
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  return [...document.querySelectorAll('dialog[open], [aria-modal="true"], [role=dialog], [role=alertdialog]')].filter(shown)
    .map(el => (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 120));
}

/**
 * After a fill or type whose field the page replaced with a new one on the first input: the field that took its
 * place, marked with `key`. That is the focused field when it can be written, else the only visible one. Returns
 * whether one field was marked.
 */
function markReplacedField(key) {
  const fields = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], ' +
    'input[type=tel], [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only], [role=textbox]';
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const writable = el => Boolean(el && el.matches && el.matches(fields) && shown(el) && !el.disabled && !el.readOnly);
  const active = document.activeElement;
  const found = writable(active) ? [active] : [...document.querySelectorAll(fields)].filter(writable);
  if (found.length !== 1) return false;
  found[0].setAttribute('data-slipwing-again', key);
  return true;
}

/** True on the security check page Cloudflare shows instead of the site ("Just a moment…"); normal pages lack its settings. */
function securityCheck() {
  return typeof window._cf_chl_opt === 'object';
}

/**
 * Why the page that opened is a sign-in page, or '' when it is not: a password field on show, an address that names
 * signing in where the address asked for did not, or an open dialog that asks to sign in or scan a code. In the
 * address that is a whole path part such as /login or /wp-login.php, or a whole host label such as accounts. or
 * passport.; a word inside a longer name (/auth-guide, /docs/oauth, /account/orders) is an ordinary page. Runs in the
 * page; `asked` is the address web.open was given.
 */
function signInWall(asked) {
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  if ([...document.querySelectorAll('input[type=password]')].some(shown)) return 'password';
  const pathPart = /^(?:[a-z0-9]+[-_])?(?:log-?in|logon|sign[-_]?in|sso)(?:\.[a-z0-9]+)?$/;
  const hostLabel = /^(?:log-?in|logon|sign-?in|sso|passport|auth|oauth|accounts?)$/;
  const parts = path => path.toLowerCase().split('/').filter(Boolean);
  const labels = name => name.toLowerCase().split('.');
  let from;
  try { from = new URL(asked, location.href); } catch { from = undefined; }
  if (from) {
    const had = new Set([...labels(from.hostname), ...parts(from.pathname)]);
    if (labels(location.hostname).some(label => hostLabel.test(label) && !had.has(label))) return 'address';
    if (parts(location.pathname).some(part => pathPart.test(part) && !had.has(part))) return 'address';
  }
  const dialogs = [...document.querySelectorAll('dialog[open], [aria-modal="true"], [role=dialog], [role=alertdialog]')].filter(shown);
  if (dialogs.some(el => /\b(sign|log) ?in\b|登录|登入|扫码/i.test(el.innerText || el.getAttribute('aria-label') || ''))) return 'dialog';
  return '';
}

/** The page source of the first look after web.open: true on a security check page, else what signInWall says, or false. */
function firstLook(asked) {
  return '(() => { const securityCheck = ' + securityCheck + '; const signInWall = ' + signInWall + ';' +
    ' return securityCheck() ? true : (signInWall(' + JSON.stringify(asked) + ') || false); })()';
}

function extractTable(selector) {
  const tables = document.querySelectorAll(selector || 'table');
  if (tables.length !== 1) throw new Error('Expected one table, found ' + tables.length);
  return Array.from(tables[0].rows, row => Array.from(row.cells, cell => cell.innerText.trim()));
}

/** Page helpers for a script: every target is a visible name, a ref or `css:SELECTOR`. */
function createWeb({ call, step, warn, note = () => {}, flags = [], fetchPage, touch = () => {}, watching = () => false, liveTab = false,
  browser = liveTab ? { kind: 'chrome' } : { kind: 'clean' }, check = { waitMs: CHECK_WAIT_MS, pollMs: CHECK_POLL_MS } }) {
  let known, host, modalsSeen;
  const signInSaid = new Set();
  const liveTabs = new Set();
  const ab = async (args, options) => call([...(typeof flags === 'function' ? await flags() : flags), '--json', ...args], options);
  const controls = async fresh => {
    if (!known || fresh) known = parseControls((await ab(['snapshot', '-i'])).snapshot);
    return known;
  };
  const changed = () => { known = undefined; };
  /** The text of each modal dialog open on the page now: <dialog open> and shown elements marked aria-modal or role dialog. */
  const openModals = async () => {
    try {
      return (await ab(['eval', '--stdin'], { input: '(' + modalTexts + ')()' })).result ?? [];
    } catch { return []; }
  };

  async function locate(target, options) {
    if (typeof target !== 'string' || !target) throw Object.assign(new Error('Name the control: its visible name, a ref such as @e5, or css:SELECTOR.'), { code: 'INVALID_ARGS' });
    if (/^@e\d+$/.test(target)) return target;
    if (target.startsWith('css:')) return target.slice(4);
    if (options?.near !== undefined) return pick(parseControls((await ab(['snapshot', '-c'])).snapshot), target, options)?.ref;
    const cached = Boolean(known);
    return (pick(await controls(), target, options) ?? (cached ? pick(await controls(true), target, options) : undefined))?.ref;
  }

  /**
   * In the user's own Chrome the run's tab sits behind the tab they look at, and Chrome stops animation frames and
   * reports such a tab as hidden; some pages then never act on a click or Enter. While the run lasts, its tab runs as
   * if it were in front. Nothing comes to the front.
   */
  async function keepLive() {
    if (!liveTab) return;
    try {
      const kept = await ab(['tab', 'keep', 'live']);
      if (kept?.tabId) liveTabs.add(kept.tabId);
    } catch (err) {
      warn('The page could not be kept running in the background (' + err.message + '); some pages then ignore clicks.');
    }
  }

  /**
   * A site behind a security check shows a check page first. A browser the site accepts goes on to the site within a
   * few seconds; one it refuses stays on the check page however long it waits. Reading that page as the site would
   * mislead the script, so the run stops there and says which way is left. Returns the page once it is the site.
   */
  async function pastCheck(opened, first) {
    const onCheck = async () => {
      try { return (await ab(['eval', '--stdin'], { input: '(' + securityCheck + ')()' })).result === true; } catch { return false; }
    };
    if (!(first === undefined ? await onCheck() : first === true)) return opened;
    const until = Date.now() + check.waitMs;
    while (Date.now() < until) {
      await delay(check.pollMs);
      if (!await onCheck()) return { url: (await ab(['get', 'url'])).url, title: (await ab(['get', 'title'])).title };
    }
    const site = host ?? 'The site';
    throw Object.assign(liveTab
      ? new Error(site + ' shows a security check in the user\'s Chrome and has not let the page through.')
      : new Error(site + ' shows a security check to the browser the agent runs and does not let it through.'), {
      code: 'BROWSER_REFUSED',
      suggestion: liveTab
        ? 'Ask the user to pass the check in that tab, then run the script again.'
        : 'The site refuses browsers an agent runs, signed in or not. Tell the user, and do this site in their own Chrome (run --chrome).',
    });
  }

  /**
   * A page that asks to sign in gets one warning per site and run, worded for the browser the run uses: the agent should
   * tell the user what to do, never sign in for them, and not just report that the page is not signed in.
   */
  async function signInHint(asked, opened, seen) {
    const site = hostOf(opened?.url ?? asked) ?? String(asked);
    if (signInSaid.has(site)) return;
    let why = seen;
    if (why === undefined) {
      try { why = (await ab(['eval', '--stdin'], { input: '(' + signInWall + ')(' + JSON.stringify(String(asked)) + ')' })).result; } catch { return; }
    }
    if (typeof why !== 'string' || !why) return;
    signInSaid.add(site);
    const page = site + ' shows a sign-in page';
    const words = {
      clean: page + ", and the background browser has none of the user's sign-ins. Do not sign in for the user. Ask them: if they are " +
        'signed in to it in their own Chrome, run again with --chrome; otherwise they sign in once with slipwing space --login ' + asked +
        ' and you run again with --space.',
      space: page + " in the agent's own browser: the user has not signed in to it there. Do not sign in for the user; ask them to run " +
        'slipwing space --login ' + asked + ' once, then run again with --space.',
      chrome: page + " in the user's own Chrome: they are not signed in to it there. Do not sign in for the user; ask them to sign in " +
        'in that tab, then run again.',
      session: page + ' in browser session ' + (browser.name ?? '') + ', which is not signed in to it. Do not sign in for the user; ask ' +
        'them whether to use their own Chrome (--chrome) or to sign in once with slipwing space --login ' + asked + ' and use --space.',
    };
    warn(words[browser.kind] ?? words.clean);
    note('sign-in page');
  }

  /** Puts every tab this run kept running back to Chrome's normal background behaviour. */
  async function release() {
    for (const tab of liveTabs) {
      try { await ab(['tab', 'keep', 'throttled', tab]); } catch { /* The tab may be closed. */ }
    }
    liveTabs.clear();
  }

  /**
   * Some pages swap a field for a new one on the first input, which takes away what was written. Writes the text
   * again into the field that took its place.
   */
  async function writeAgain(kind, value, reply) {
    if (!reply?.receipt?.effects?.target_removed) return reply;
    const key = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const marked = (await ab(['eval', '--stdin'], { input: '(' + markReplacedField + ')(' + JSON.stringify(key) + ')' })).result;
    if (marked !== true) {
      warn('The page replaced the field after the first input; read the page and write into the new field.');
      return reply;
    }
    const selector = '[data-slipwing-again="' + key + '"]';
    let again;
    try {
      if (kind === 'type') {
        await ab(['fill', selector, '']);
        again = await ab(['type', selector, ...fieldValues(String(value))], { timeout: 120000 });
      } else {
        again = await ab(['fill', selector, ...fieldValues(String(value))]);
      }
    } finally {
      try { await ab(['eval', '--stdin'], { input: 'document.querySelector(' + JSON.stringify(selector) + ')?.removeAttribute("data-slipwing-again")' }); } catch { /* The field may be gone. */ }
    }
    changed();
    note('the page replaced the field after the first input, so the text was written into the new one');
    return again;
  }

  async function firstHit(attempts) {
    let last;
    for (const attempt of attempts) {
      try { return await attempt(); } catch (err) {
        if (!MISS.test(err.message)) throw err;
        last = err;
      }
    }
    throw last;
  }

  /**
   * A page that is still loading shows a control late, disabled or covered.
   * Keep trying for a few seconds, as a person would, before reporting it.
   */
  async function act(target, options, run, fallback) {
    const until = Date.now() + waitArgs(options?.timeout, {}, PATIENCE_MS).timeout;
    for (;;) {
      try { return await attempt(target, options, run, fallback); } catch (err) {
        if (!(err.code === 'ELEMENT_NOT_FOUND' || NOT_READY.test(err.message)) || Date.now() >= until) throw err;
        known = undefined;
        await delay(150);
      }
    }
  }

  async function attempt(target, options, run, fallback) {
    let at = await locate(target, options);
    if (!at) {
      const beside = options?.near === undefined ? '' : ' beside "' + options.near + '"';
      const missing = Object.assign(new Error('No visible control is named "' + target + '"' + beside + ' on this page.'), { code: 'ELEMENT_NOT_FOUND' });
      if (!fallback || options?.near !== undefined || options?.nth !== undefined) throw missing;
      try { return await fallback(); } catch (err) { throw MISS.test(err.message) || HIDDEN.test(err.message) ? missing : err; }
    }
    try { return await run(at); } catch (err) {
      if (!STALE.test(err.message) || !/^@e\d+$/.test(at) || at === target) throw err;
      known = undefined;
      at = await locate(target, options);
      if (!at) throw err;
      return run(at);
    }
  }

  function confirmed(label, target, reply) {
    const effects = reply?.receipt?.effects ?? {};
    if (host) touch({ host });
    for (const [key, text] of EFFECTS) if (effects[key]) note(text, { kind: key, app: 'web', ...(host ? { host } : {}) });
    if (reply?.receipt?.verified === false) warn(label + ' "' + target + '" was sent, but the page did not confirm it.');
    return reply?.receipt?.verified !== false;
  }

  const byName = (kinds, target, ...action) => () => firstHit(kinds.map(kind => () => ab(kind === 'button' || kind === 'link'
    ? ['find', 'role', kind, ...action, '--name', target, '--exact']
    : ['find', kind, ...exactAction(target, ...action)])));

  const web = {
    open: url => step('web.open', url, async () => {
      changed();
      // A session stays bound to the tab it opened; once the user closes that tab, open in a new one and bind it instead.
      const { url: at, title } = await ab(['open', String(url)], { timeout: 60000 }).catch(err => {
        if (!TAB_GONE.test(err.message)) throw err;
        return ab(['tab', 'new', String(url)], { timeout: 60000 });
      });
      host = hostOf(at ?? url);
      modalsSeen = undefined;
      if (host) touch({ host });
      // Kept running first: in the user's Chrome a check page in a tab behind theirs would not run at all.
      await keepLive();
      // One look tells both: true on a security check page, else why it is a sign-in page, or false.
      let first;
      try { first = (await ab(['eval', '--stdin'], { input: firstLook(String(url)) })).result; } catch { first = false; }
      const page = await pastCheck({ url: at, title }, first === true);
      await signInHint(String(url), page, first === true ? undefined : first);
      return page;
    }),
    read: ({ all = false } = {}) => step('web.read', all ? 'all' : '', async () => {
      const data = await ab(['snapshot', all ? '-c' : '-i']);
      if (!all) known = parseControls(data.snapshot);
      return data.origin === 'about:blank' ? BLANK_PAGE : data.snapshot;
    }),
    fill: (target, value, options) => step('web.fill', target, async () => {
      const reply = await act(target, { roles: WRITABLE, ...options }, async at => {
        if (known?.find(c => c.ref === at)?.role === 'combobox') {
          try {
            const picked = await ab(['select', at, ...fieldValues(String(value))]);
            if (picked?.receipt?.verified !== false) return picked;
          } catch (err) {
            if (/No option matched/i.test(err.message)) throw err;
          }
        }
        return ab(['fill', at, ...fieldValues(String(value))]);
      }, byName(['label', 'placeholder', 'near'], target, 'fill', String(value)));
      return confirmed('web.fill', target, await writeAgain('fill', value, reply));
    }),
    type: (target, text, options) => step('web.type', target, async () => {
      const reply = await act(target, { roles: WRITABLE, ...options }, at => ab(['type', at, ...fieldValues(String(text))], { timeout: 120000 }),
        byName(['label', 'placeholder', 'near'], target, 'type', String(text)));
      return confirmed('web.type', target, await writeAgain('type', text, reply));
    }),
    click: (target, options) => step('web.click', target, async () => {
      const modals = watching() ? modalsSeen ?? await openModals() : [];
      const reply = await act(target, options, at => ab(['click', at]),
        options?.role ? undefined : byName(['text', 'button', 'link'], target, 'click'));
      changed();
      if (watching() && (modalsSeen = await openModals()).some(text => !modals.includes(text))) note('a dialog opened on the page', { kind: 'dialog_opened', app: 'web', ...(host ? { host } : {}) });
      return confirmed('web.click', target, reply);
    }),
    select: (target, ...choices) => step('web.select', target, async () => {
      const reply = await act(target, { roles: CHOICES }, at => ab(['select', at, ...fieldValues(...choices.map(String))]),
        byName(['label'], target, 'select', ...choices.map(String)));
      changed();
      return confirmed('web.select', target, reply);
    }),
    check: (target, options) => step('web.check', target, async () => {
      const reply = await act(target, { roles: TICKS, ...options }, at => ab(['check', at]), byName(['label'], target, 'check'));
      changed();
      return confirmed('web.check', target, reply);
    }),
    uncheck: (target, options) => step('web.uncheck', target, async () => {
      const reply = await act(target, { roles: TICKS, ...options }, at => ab(['uncheck', at]), byName(['label'], target, 'uncheck'));
      changed();
      return confirmed('web.uncheck', target, reply);
    }),
    press: key => step('web.press', key, async () => {
      await ab(['press', String(key)]);
      changed();
    }),
    waitText: (text, limit) => step('web.waitText', text, async () => {
      const { timeout } = waitArgs(limit, {}, TEXT_WAIT_MS);
      const until = Date.now() + timeout;
      const texts = (Array.isArray(text) ? text : [text]).map(String);
      for (;;) {
        const { snapshot } = await ab(['snapshot', '-c']);
        const found = texts.map(one => shows(snapshot, one)).find(Boolean);
        if (found) { changed(); return found; }
        if (Date.now() >= until) throw Object.assign(new Error('The text ' + texts.map(one => '"' + one + '"').join(' or ') + ' did not appear within ' + timeout + ' ms.'), { code: 'TIMEOUT' });
        await delay(120);
      }
    }),
    waitIdle: ({ timeout: limit, quiet = QUIET_MS } = {}) => step('web.waitIdle', '', async () => {
      const { timeout } = waitArgs(limit, {}, TEXT_WAIT_MS);
      const until = Date.now() + timeout;
      let last, since = Date.now();
      for (;;) {
        const { snapshot } = await ab(['snapshot', '-c']);
        if (snapshot !== last) { last = snapshot; since = Date.now(); } else if (Date.now() - since >= quiet) { changed(); return snapshot; }
        if (Date.now() >= until) {
          changed();
          warn('web.waitIdle: the page was still changing after ' + timeout + ' ms; this is its latest read.');
          return snapshot;
        }
        await delay(120);
      }
    }),
    waitFor: (target, { timeout: limit, ...options } = {}) => step('web.waitFor', target, async () => {
      const { timeout } = waitArgs(limit, {}, TEXT_WAIT_MS);
      const until = Date.now() + timeout;
      for (;;) {
        const hit = pick(await controls(true), target, options);
        if (hit) return hit.ref;
        if (Date.now() >= until) throw Object.assign(new Error('No control named "' + target + '" appeared within ' + timeout + ' ms.'), { code: 'TIMEOUT' });
        await delay(150);
      }
    }),
    has: (target, options) => step('web.has', target, async () => {
      const until = Date.now() + SETTLE_MS;
      for (;;) {
        const hit = pick(await controls(true), target, options);
        const busy = hit?.disabled && hit.role !== 'option';
        if (!busy || Date.now() >= until) return Boolean(hit) && !busy;
        await delay(150);
      }
    }),
    text: target => step('web.text', target ?? '', async () => target === undefined
      ? (await ab(['read'])).content
      : act(target, undefined, async at => (await ab(['get', 'text', at])).text)),
    value: target => step('web.value', target, () => act(target, undefined, async at => (await ab(['get', 'value', at])).value)),
    table: selector => step('web.table', selector ?? '', async () =>
      (await ab(['eval', '--stdin'], { input: '(' + extractTable + ')(' + JSON.stringify(selector ?? null) + ')' })).result),
    eval: source => step('web.eval', '', async () => {
      changed();
      return (await ab(['eval', '--stdin'], { input: String(source) })).result;
    }),
    fetch: url => step('web.fetch', url, () => fetchPage(String(url))),
    selection: () => step('web.selection', '', async () =>
      (await ab(['eval', '--stdin'], { input: '(' + selectedText + ')()' })).result ?? null),
    sleep: ms => delay(ms),
    url: () => step('web.url', '', async () => (await ab(['get', 'url'])).url),
    title: () => step('web.title', '', async () => (await ab(['get', 'title'])).title),
    cmd: (...args) => step('web.cmd', args[0], async () => {
      changed();
      const data = await ab(args.map(String), { timeout: 120000 });
      if (data && typeof data === 'object') delete data.lifecycle;
      if (String(args[0]) === 'tab' && ['claim', 'new'].includes(String(args[1]))) await keepLive();
      return data;
    }),
  };

  /** A picture of the page with the target framed in red, for a step that was refused before it was sent. */
  async function markTarget(target) {
    const ref = await locate(target, {});
    if (!ref) return undefined;
    const box = await ab(['get', 'box', ref]);
    const width = (await ab(['eval', 'window.innerWidth'])).result;
    return markedPicture(async path => { await ab(['screenshot', path]); }, png => {
      const scale = width > 0 ? png.width / width : 1;
      return { x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale };
    });
  }

  async function scene() {
    const data = await ab(['snapshot', '-c']);
    const view = data.snapshot.length > VIEW_LIMIT ? data.snapshot.slice(0, VIEW_LIMIT) + '\n… (cut)' : data.snapshot;
    return { surface: 'web', url: data.origin, view };
  }

  return { web, markTarget, scene, release };
}

module.exports = { createWeb, parseControls, shows, signInWall };
