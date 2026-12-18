'use strict';

const { execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const os = require('node:os');
const { expected } = require('./bundle-version');

const ISSUES = 'https://github.com/narmi924/slipwing/issues/new/choose';
const INSTALL = 'npm install -g slipwing --allow-scripts=slipwing';
const UPDATE = 'npm install -g slipwing@latest --allow-scripts=slipwing';
const REGISTRIES = ['https://registry.npmjs.org/slipwing/latest', 'https://registry.npmmirror.com/slipwing/latest'];
const PROGRAM_WAIT_MS = 10000;
const BROWSER_WAIT_MS = 45000;
const REGISTRY_WAIT_MS = 3000;
const WINDOWS_1809 = 17763;
const WINDOWS_11 = 22000;
/** agent-browser's own checks that say nothing about Slipwing: cloud providers, recording, network probes. */
const FOREIGN_CHECKS = /^(providers|recording|network|config)\./;

/** The words of each line, in the language of the system. `fix` lines say what is wrong; the command goes below them. */
const WORDS = {
  zh: {
    states: { ok: '好      ', fix: '要处理  ', note: '提示    ' },
    title: v => 'Slipwing ' + v + ' 自查',
    node: v => 'Node.js ' + v,
    nodeOld: v => 'Node.js ' + v + '：要 22.13 或更新的，去 https://nodejs.org 装',
    noSqlite: v => 'Node.js ' + v + ' 没有内置的 SQLite，后台任务（job）和盯着（watch）用不了：装 22.13 或更新的 Node.js',
    windows: (name, build, arch) => name + '（' + build + '），' + arch,
    notWindows: platform => '这台电脑是 ' + platform + '。Slipwing 只支持 Windows；macOS 和 Linux 请用官方的 agent-desktop 和 agent-browser',
    oldWindows: build => 'Windows 版本太旧（' + build + '），要 Windows 10 1809 或更新的',
    notX64: arch => '只支持 x64 的 Windows，这台是 ' + arch,
    program: (name, version, custom) => name + ' ' + version + (custom ? '（来自 ' + custom + '）' : ''),
    mismatch: (actual, wanted) => '检测到 ' + actual + '，当前安装包需要 ' + wanted,
    override: variable => '检查环境变量 ' + variable + ' 指向的程序',
    missing: (name, path) => '找不到 ' + name + '：' + path + '。重装一次；杀毒软件也可能把它隔离了',
    broken: (name, why) => name + ' 运行不了：' + why + '。重装一次；杀毒软件也可能拦了它',
    reads: '能读窗口',
    skipped: (what, name) => what + '没查：' + name + ' 不在或运行不了',
    noAccess: why => '读不了窗口：' + why,
    browser: version => '后台浏览器：Chrome ' + version + '，能打开',
    noChrome: '后台浏览器还没装好',
    oldSession: name => '后台浏览器有个旧版本留下的会话 ' + name + ' 还开着',
    agents: names => '已接上：' + names.join('、'),
    noAgents: '还没接上任何 agent',
    chromeSaved: '连过你自己的 Chrome；Chrome 重启后第一次连接会先问你允不允许',
    chromeNever: '没连过你自己的 Chrome。要用时先在 chrome://inspect/#remote-debugging 打开远程调试，再运行下面这条',
    latest: '已是最新版',
    newer: (latest, current) => '有新版本 ' + latest + '（现在是 ' + current + '）',
    unknownLatest: '查不到最新版本（联网 3 秒没有回音）',
    offline: '没查有没有新版本（--offline）',
    failed: (name, why) => name + '：查的时候出错，' + why,
    footer: '提 issue 时把这一段整段贴上：' + ISSUES,
  },
  en: {
    states: { ok: 'ok    ', fix: 'fix   ', note: 'note  ' },
    title: v => 'Slipwing ' + v + ' check',
    node: v => 'Node.js ' + v,
    nodeOld: v => 'Node.js ' + v + ': install 22.13 or later from https://nodejs.org',
    noSqlite: v => 'Node.js ' + v + ' has no built-in SQLite, so jobs and watches cannot run: install Node.js 22.13 or later',
    windows: (name, build, arch) => name + ' (' + build + '), ' + arch,
    notWindows: platform => 'This computer runs ' + platform + '. Slipwing is for Windows only; on macOS and Linux use the official agent-desktop and agent-browser',
    oldWindows: build => 'Windows is too old (' + build + '): Windows 10 1809 or later is needed',
    notX64: arch => 'Only x64 Windows is supported; this one is ' + arch,
    program: (name, version, custom) => name + ' ' + version + (custom ? ' (from ' + custom + ')' : ''),
    mismatch: (actual, wanted) => 'Found ' + actual + '. This installation requires ' + wanted,
    override: variable => 'Check the program selected by ' + variable,
    missing: (name, path) => name + ' is missing: ' + path + '. Install again; antivirus software may also have quarantined it',
    broken: (name, why) => name + ' does not run: ' + why + '. Install again; antivirus software may also have blocked it',
    reads: 'Windows can be read',
    skipped: (what, name) => what + ' not checked: ' + name + ' is missing or does not run',
    noAccess: why => 'Windows cannot be read: ' + why,
    browser: version => 'Background browser: Chrome ' + version + ', opens',
    noChrome: 'The background browser is not installed yet',
    oldSession: name => 'A background browser session left by an older version is still open: ' + name,
    agents: names => 'Connected: ' + names.join(', '),
    noAgents: 'No agent is connected yet',
    chromeSaved: 'Your own Chrome was connected before; after Chrome restarts it asks you once to allow the connection',
    chromeNever: 'Your own Chrome was never connected. To use it, turn on remote debugging at chrome://inspect/#remote-debugging, then run',
    latest: 'Up to date',
    newer: (latest, current) => 'Version ' + latest + ' is out (this is ' + current + ')',
    unknownLatest: 'Could not look up the latest version (no answer within 3 s)',
    offline: 'Did not look for a new version (--offline)',
    failed: (name, why) => name + ': the check failed, ' + why,
    footer: 'When you open an issue, paste this whole block: ' + ISSUES,
  },
};

const AGENT_NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', 'claude-desktop': { zh: 'Claude 桌面版', en: 'Claude Desktop' },
  cursor: 'Cursor', windsurf: 'Windsurf' };

function language(env = process.env) {
  const wanted = env.SLIPWING_LANG ?? Intl.DateTimeFormat().resolvedOptions().locale;
  return /^zh/i.test(String(wanted)) ? 'zh' : 'en';
}

/** Paths with the user's home folder written as ~, so a pasted report does not carry the user name. */
function hideHome(text, home = os.homedir()) {
  if (!home) return text;
  let out = String(text);
  for (const form of [home.replace(/\\/g, '\\\\'), home, home.replace(/\\/g, '/')]) {
    let at;
    while ((at = out.toLowerCase().indexOf(form.toLowerCase())) >= 0) out = out.slice(0, at) + '~' + out.slice(at + form.length);
  }
  return out;
}

function newer(a, b) {
  const parts = v => String(v).split(/[.+-]/).slice(0, 3).map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

function hasSqlite() {
  const warn = process.emitWarning;
  process.emitWarning = () => {};
  try { require('node:sqlite'); return true; } catch { return false; } finally { process.emitWarning = warn; }
}

/** Runs a program and gives its output; never throws. */
function runProgram(binary, args, timeout = PROGRAM_WAIT_MS) {
  return new Promise(resolve => {
    execFile(binary, args, { encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  });
}

async function latestVersion(registries = REGISTRIES, wait = REGISTRY_WAIT_MS) {
  const ask = async url => {
    const reply = await fetch(url, { signal: AbortSignal.timeout(wait), headers: { accept: 'application/json' } });
    if (!reply.ok) throw new Error('HTTP ' + reply.status);
    const { version } = await reply.json();
    if (!version) throw new Error('no version');
    return version;
  };
  try { return await Promise.any(registries.map(ask)); } catch { return undefined; }
}

const json = text => { try { return JSON.parse(text); } catch { return undefined; } };

/**
 * The checks of `slipwing doctor`. Every probe comes in through `tools`, so a test can stand in for the computer.
 * Each check returns {id, state: ok | fix | note, text, fix?}; none throws, and each has its own time limit.
 */
function checks(tools, w) {
  const { node, platform, release, arch, desktop, browser, run, exists, agents, savedRoute, latest, current, offline } = tools;

  const program = async (id, name, place) => {
    if (!place?.path || !exists(place.path)) return { id, state: 'fix', text: w.missing(name, place?.path ?? '?'), fix: INSTALL };
    const { error, stdout } = await run(place.path, ['--version']);
    const version = stdout.trim().split(/\s+/).pop();
    if (error || !version) return { id, state: 'fix', text: w.broken(name, (error?.code ?? error?.message ?? 'no output').toString()), fix: INSTALL };
    const wanted = name + ' ' + expected(name);
    if (stdout.trim() !== wanted) {
      return { id, state: 'fix', text: w.mismatch(stdout.trim(), wanted), fix: place.custom ? w.override(place.custom) : INSTALL };
    }
    return { id, state: 'ok', text: w.program(name, version, place.custom) };
  };

  return [
    ['node', async () => {
      const [major, minor] = node.version.split('.').map(Number);
      if (major < 22 || (major === 22 && minor < 13)) return { state: 'fix', text: w.nodeOld(node.version), fix: 'https://nodejs.org' };
      if (!node.sqlite()) return { state: 'fix', text: w.noSqlite(node.version), fix: 'https://nodejs.org' };
      return { state: 'ok', text: w.node(node.version) };
    }],
    ['windows', async () => {
      if (platform !== 'win32') return { state: 'fix', text: w.notWindows(platform) };
      const build = Number(String(release).split('.')[2]);
      if (build < WINDOWS_1809) return { state: 'fix', text: w.oldWindows(release) };
      if (arch !== 'x64') return { state: 'fix', text: w.notX64(arch) };
      return { state: 'ok', text: w.windows(build >= WINDOWS_11 ? 'Windows 11' : 'Windows 10', build, arch) };
    }],
    ['agent-desktop', () => program('agent-desktop', 'agent-desktop', desktop)],
    ['agent-browser', () => program('agent-browser', 'agent-browser', browser)],
    ['read-windows', async () => {
      if (!desktop?.path || !exists(desktop.path)) return { state: 'note', text: w.skipped(w.reads, 'agent-desktop') };
      const status = json((await run(desktop.path, ['status'])).stdout);
      const access = status?.data?.permissions?.accessibility;
      const privacy = status?.data?.state_root_privacy;
      if (!status?.ok) return { state: 'fix', text: w.noAccess(status?.error?.message ?? 'status') };
      if (access?.state !== 'granted') return { state: 'fix', text: w.noAccess(access?.reason ?? access?.state ?? 'accessibility') };
      if (privacy && privacy.ok === false) return { state: 'fix', text: w.noAccess(privacy.reason ?? privacy.message ?? 'state folder') };
      const taskbar = json((await run(desktop.path, ['snapshot', '--surface', 'taskbar', '--compact', '-i'])).stdout);
      if (!taskbar?.ok) return { state: 'fix', text: w.noAccess(taskbar?.error?.message ?? 'taskbar') };
      return { state: 'ok', text: w.reads };
    }],
    ['background-browser', async () => {
      if (!browser?.path || !exists(browser.path)) return { state: 'note', text: w.skipped(w.browser('').replace(/[:：].*$/, ''), 'agent-browser') };
      const report = json((await run(browser.path, ['doctor', '--offline', '--json'], BROWSER_WAIT_MS)).stdout);
      if (!report?.checks) return { state: 'fix', text: w.noChrome, fix: 'slipwing browser install' };
      const chrome = report.checks.find(c => c.id === 'chrome.installed');
      if (chrome?.status !== 'pass') return { state: 'fix', text: w.noChrome, fix: 'slipwing browser install' };
      const lines = [];
      for (const c of report.checks) {
        if (!['fail', 'warn'].includes(c.status) || FOREIGN_CHECKS.test(c.id) || c.id === 'chrome.installed') continue;
        const session = /^daemon\.session\.(.+)$/.exec(c.id);
        lines.push(session && /version mismatch/i.test(c.message)
          ? { state: 'fix', text: w.oldSession(session[1]), fix: 'slipwing browser --session ' + session[1] + ' close' }
          : { state: c.status === 'fail' ? 'fix' : 'note', text: 'agent-browser: ' + c.message, ...(c.fix ? { fix: String(c.fix).replace(/^agent-browser\b/, 'slipwing browser') } : {}) });
      }
      const launched = report.checks.find(c => c.id === 'launch.elapsed');
      const version = String(chrome.message).split(' ')[0];
      return [{ state: launched && launched.status !== 'pass' ? 'fix' : 'ok', text: w.browser(version) }, ...lines];
    }],
    ['agents', async () => {
      const on = (await agents()).filter(a => a.connected).map(a => {
        const name = AGENT_NAMES[a.agent] ?? a.agent;
        return typeof name === 'object' ? name[w === WORDS.zh ? 'zh' : 'en'] : name;
      });
      return on.length ? { state: 'ok', text: w.agents(on) } : { state: 'fix', text: w.noAgents, fix: 'slipwing setup' };
    }],
    ['chrome', async () => (savedRoute() ? { state: 'note', text: w.chromeSaved } : { state: 'note', text: w.chromeNever, fix: 'slipwing connect' })],
    ['update', async () => {
      if (offline) return { state: 'note', text: w.offline };
      const version = await latest();
      if (!version) return { state: 'note', text: w.unknownLatest };
      return newer(version, current) ? { state: 'fix', text: w.newer(version, current), fix: UPDATE } : { state: 'ok', text: w.latest };
    }],
  ];
}

const withLimit = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('no answer within ' + Math.round(ms / 1000) + ' s')), ms).unref())]);

/** Runs every check at once and gives the lines in a fixed order. */
async function diagnose(tools, lang = 'en') {
  const w = WORDS[lang] ?? WORDS.en;
  const results = await Promise.all(checks(tools, w).map(async ([id, check]) => {
    try {
      const got = await withLimit(Promise.resolve().then(check), BROWSER_WAIT_MS + 5000);
      return (Array.isArray(got) ? got : [got]).map(line => ({ id, ...line }));
    } catch (err) {
      return [{ id, state: 'fix', text: w.failed(id, err?.message ?? String(err)) }];
    }
  }));
  const home = tools.home ?? os.homedir();
  const lines = results.flat().map(line => ({ ...line, text: hideHome(line.text, home), ...(line.fix ? { fix: hideHome(line.fix, home) } : {}) }));
  return { version: tools.current, ok: !lines.some(line => line.state === 'fix'), checks: lines };
}

function render(report, lang = 'en') {
  const w = WORDS[lang] ?? WORDS.en;
  const pad = ' '.repeat(8);
  const out = [w.title(report.version), ''];
  for (const line of report.checks) {
    out.push(w.states[line.state] + line.text);
    if (line.fix) out.push(pad + line.fix);
  }
  out.push('', w.footer);
  return out.join('\n');
}

/** The probes of this computer. `desktop` and `browser` are {path, custom}: custom names the variable that set the path. */
function computer({ desktop, browser, current, offline, agents, savedRoute }) {
  return {
    node: { version: process.versions.node, sqlite: hasSqlite },
    platform: process.platform, release: os.release(), arch: process.arch,
    desktop, browser, run: runProgram, exists: existsSync, agents, savedRoute, latest: () => latestVersion(), current, offline, home: os.homedir(),
  };
}

module.exports = { diagnose, render, computer, language, hideHome, newer, latestVersion, WORDS };
