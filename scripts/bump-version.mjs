#!/usr/bin/env node
// Issue the next version ({head}.{yearweek}.{patch}) through scripts/headver2.sh,
// write it to the repo-root VERSION file and propagate it into package.json /
// tauri.conf.json / Cargo.toml / Cargo.lock via syncVersion(). By default this
// only touches files; pass --push to also commit those files and push to main.
// Building and publishing remain explicit local steps through the release:*
// scripts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { syncVersion } from './sync-version.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const versionFile = path.join(projectRoot, 'VERSION');
const headverFile = path.join(projectRoot, '.headver2');

function usage() {
  console.log(`Usage:
  pnpm bump refresh          Issue the next version; patch restarts at 0 every
                             ISO week (e.g. 1.2653.1 -> 1.2701.0)
  pnpm bump major            Raise head in .headver2 by one, then issue the next
                             version (e.g. 1.2653.1 -> 2.2653.2)

Options:
  --push                     After bumping, commit the version files and push to
                             main (must be on main). This does not build or
                             publish; run pnpm release:build and
                             pnpm release:publish separately.`);
}

// Versions order by head, then yearweek, then patch, as integers.
function isLower(version, other) {
  const [a, b] = [version, other].map((value) => value.split('.').map(Number));
  const i = a.findIndex((part, index) => part !== b[index]);
  return i !== -1 && a[i] < b[i];
}

// A refused bump must not leave a raised head behind for a later refresh.
function issueVersion(command, current) {
  if (command !== 'refresh' && command !== 'major') {
    throw new Error(`unknown command "${command}" — expected "refresh" or "major"`);
  }
  const state = fs.readFileSync(headverFile, 'utf8');
  // A .headver2 left behind by a commit or merge would issue a version that
  // sorts below the released one, and installed apps would never be offered it.
  const issued = state.match(/^version=(.+)$/m)?.[1];
  if (issued && isLower(issued, current)) {
    throw new Error(`.headver2 is at ${issued}, behind VERSION ${current}; correct head= and version= in .headver2 first`);
  }
  if (command === 'major') {
    fs.writeFileSync(headverFile, state.replace(/^head=(\d+)$/m, (_, head) => `head=${Number(head) + 1}`));
  }
  try {
    return execFileSync('sh', ['scripts/headver2.sh', 'bump'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    if (command === 'major') fs.writeFileSync(headverFile, state);
    throw err;
  }
}

// Files the version system owns; committed together so a release commit is
// self-contained before the local build and publish steps run.
const versionedFiles = [
  '.headver2',
  'VERSION',
  'package.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'Cargo.lock',
];

function git(args, { capture = false } = {}) {
  return execFileSync('git', args, {
    cwd: projectRoot,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
}

function currentBranch() {
  return git(['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).trim();
}

function bumpVersion(command, { push = false } = {}) {
  // Fail fast before touching files if --push can't proceed from here.
  if (push) {
    const branch = currentBranch();
    if (branch !== 'main') {
      throw new Error(`--push requires the "main" branch; on "${branch}"`);
    }
  }

  const current = fs.readFileSync(versionFile, 'utf8').trim();
  const next = issueVersion(command, current);
  fs.writeFileSync(versionFile, `${next}\n`);
  console.log(`VERSION ${current} -> ${next}`);
  syncVersion();

  if (push) {
    git(['commit', '-m', `chore(release): bump version to ${next}`, '--', ...versionedFiles]);
    git(['push', 'origin', 'main']);
    console.log(`Pushed v${next} to main.`);
    console.log('Next: pnpm release:build && pnpm release:publish');
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    usage();
    process.exit(0);
  }
  const push = args.includes('--push');
  const command = args.find((arg) => !arg.startsWith('-'));
  if (!command) {
    usage();
    process.exit(1);
  }
  try {
    bumpVersion(command, { push });
  } catch (err) {
    console.error(`error: ${err.message}`);
    usage();
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
