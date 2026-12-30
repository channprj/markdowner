import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const seconds = (moment) => String(Date.parse(moment) / 1000);
const WEEK_2653 = seconds('2026-12-30T12:00:00+09:00');

function fixture(t, { version, state }) {
  // The script only runs as main when its path has no symlink in it.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'markdowner-bump-')));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  for (const name of ['bump-version.mjs', 'sync-version.mjs', 'headver2.sh']) {
    write(`scripts/${name}`, fs.readFileSync(path.join(scriptDir, name)));
  }
  write('VERSION', `${version}\n`);
  write('.headver2', state);
  write('package.json', `${JSON.stringify({ version })}\n`);
  write('src-tauri/tauri.conf.json', `${JSON.stringify({ version })}\n`);
  write('src-tauri/Cargo.toml', `[package]\nname = "markdowner"\nversion = "${version}"\n`);
  write('Cargo.lock', `[[package]]\nname = "markdowner"\nversion = "${version}"\n`);
  const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
  return {
    read,
    bump: (command, now = WEEK_2653) =>
      spawnSync(process.execPath, [path.join(root, 'scripts/bump-version.mjs'), command], {
        encoding: 'utf8',
        env: { ...process.env, HEADVER2_NOW: now },
      }),
  };
}

const headver = (head, version = '') => `head=${head}\ntimezone=Asia/Seoul\nversion=${version}\n`;

test('refresh issues one version everywhere and restarts patch on Monday', (t) => {
  const { bump, read } = fixture(t, { version: '0.261119.1', state: headver(1) });
  for (const [now, expected] of [
    [WEEK_2653, '1.2653.0'],
    [seconds('2027-01-03T23:59:59+09:00'), '1.2653.1'],
    [seconds('2027-01-04T00:00:00+09:00'), '1.2701.0'],
  ]) {
    const result = bump('refresh', now);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read('VERSION'), `${expected}\n`);
    assert.equal(read('.headver2'), headver(1, expected));
    for (const name of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'Cargo.lock']) {
      assert.ok(read(name).includes(`"${expected}"`), name);
    }
  }
});

test('major raises head and keeps counting within the week', (t) => {
  const { bump, read } = fixture(t, { version: '1.2653.1', state: headver(1, '1.2653.1') });
  assert.equal(bump('major').status, 0);
  assert.equal(read('.headver2'), headver(2, '2.2653.2'));
  assert.equal(read('VERSION'), '2.2653.2\n');
});

test('a refused major leaves head and VERSION unchanged', (t) => {
  const { bump, read } = fixture(t, { version: '1.2701.0', state: headver(1, '1.2701.0') });
  assert.equal(bump('major').status, 1);
  assert.equal(read('.headver2'), headver(1, '1.2701.0'));
  assert.equal(read('VERSION'), '1.2701.0\n');
});

test('a .headver2 behind VERSION is refused', (t) => {
  for (const [version, issued] of [['3.2701.1', '2.2701.0'], ['1.2653.10', '1.2653.9'], ['1.2653.0', '1.2652.7']]) {
    const { bump, read } = fixture(t, { version, state: headver(issued[0], issued) });
    const result = bump('refresh', seconds('2027-01-05T12:00:00+09:00'));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /behind VERSION/);
    assert.equal(read('VERSION'), `${version}\n`);
    assert.equal(read('.headver2'), headver(issued[0], issued));
  }
});
