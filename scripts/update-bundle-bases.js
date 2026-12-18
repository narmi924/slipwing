#!/usr/bin/env node
'use strict';
// Records in bundle.json which official commits the two programs are built on, after a fork merged an official update.
// Usage: node scripts/update-bundle-bases.js [--check] [--desktop-repo PATH] [--browser-repo PATH] [--remote upstream]
// Run from the packaging checkout after fetching upstream and resolving both merges.
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : fallback; };
const repo = resolve(__dirname, '..');
const desktopRepo = resolve(option('--desktop-repo', join(repo, '..', 'agent-desktop')));
const browserRepo = resolve(option('--browser-repo', join(repo, '..', 'agent-browser')));
const remote = option('--remote', 'upstream');

function base(fork) {
  const git = (...words) => execFileSync('git', ['-C', fork, ...words], { encoding: 'utf8' }).trim();
  const ref = remote + '/main';
  if (git('ls-files', '-u')) throw new Error(fork + ' has unresolved conflicts.');
  const parents = [git('rev-parse', 'HEAD')];
  const merge = git('rev-parse', '--git-path', 'MERGE_HEAD');
  if (existsSync(resolve(fork, merge))) parents.push(git('rev-parse', 'MERGE_HEAD'));
  for (const required of [ref, 'personal']) {
    const commit = git('rev-parse', required);
    if (!parents.some(parent => git('merge-base', parent, commit) === commit)) {
      throw new Error(fork + ': the checkout does not contain ' + required + '.');
    }
  }
  const tag = git('describe', '--tags', '--abbrev=0', ref);
  return { tag, commits_after_tag: Number(git('rev-list', '--count', tag + '..' + ref)), commit: git('rev-parse', ref) };
}

const file = join(repo, 'bundle.json');
const bundle = JSON.parse(readFileSync(file, 'utf8'));
for (const [name, fork] of [['agent-desktop', desktopRepo], ['agent-browser', browserRepo]]) {
  const current = base(fork);
  if (args.includes('--check') && Object.entries(current).some(([key, value]) => bundle.upstream[name][key] !== value)) {
    throw new Error(name + ': bundle.json does not match the fetched official main. Update the base before packing.');
  }
  Object.assign(bundle.upstream[name], current);
}
if (!args.includes('--check')) {
  writeFileSync(file, JSON.stringify(bundle, null, 2) + '\n');
  console.log(JSON.stringify(bundle.upstream, null, 2));
}
