'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

/** The bundle's own version and the official releases each part is built on, from bundle.json. */
function bundle() {
  return JSON.parse(readFileSync(join(__dirname, '..', 'bundle.json'), 'utf8'));
}

function expected(name, info = bundle()) {
  return info.upstream[name].tag.slice(1) + '+slipwing.' + info.windowsBuild;
}

function installed(binary) {
  if (!binary) return undefined;
  try { return execFileSync(binary, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim(); } catch { return undefined; }
}

const base = part => part.tag + (part.commits_after_tag ? '+' + part.commits_after_tag : '') + ' (' + part.commit.slice(0, 8) + ')';

/**
 * What `slipwing --version` prints: the bundle version, and for each program the version it reports and
 * the official release it is built on, so a report of a problem says which build it came from.
 */
function versionReport({ nativeBinary, browserBinary } = {}) {
  const info = bundle();
  function describe(name, binary) {
    const part = info.upstream[name];
    const version = expected(name, info);
    const actual = installed(binary);
    return {
      installed: actual?.startsWith(name + ' ') ? actual.slice(name.length + 1) : actual,
      expected: version, matches: actual === name + ' ' + version,
      based_on: base(part), repository: part.repository,
    };
  }
  return {
    name: info.name, version: info.version, platform: info.platform,
    'agent-desktop': describe('agent-desktop', nativeBinary),
    'agent-browser': describe('agent-browser', browserBinary),
  };
}

module.exports = { bundle, versionReport, base, expected };
