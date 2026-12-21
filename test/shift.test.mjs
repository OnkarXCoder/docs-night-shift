import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { audit, correctedReadme, readHelpBlock } from '../src/audit.mjs';
import { readQualityGate } from '../src/gate.mjs';
import { acquireRun, resolveShiftFolder } from '../src/storage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sample = join(root, 'sample', 'shiplog');
const cli = join(root, 'src', 'cli.mjs');

function temporary(t) {
  const folder = mkdtempSync(join(tmpdir(), 'docs-night-shift-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function run(file, args, cwd = root, env = {}) {
  const execution = spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', timeout: 60_000, env: {
    ...process.env, SONAR_PROJECT_KEY: '', SONAR_TOKEN: '', ...env,
  } });
  assert.equal(execution.status, 0, execution.stderr + execution.stdout);
  return execution.stdout;
}

test('the example is a working CLI and both stale claims are detected', () => {
  const releaseNotes = JSON.parse(run('cli.mjs', ['--pending', '--format', 'json'], sample));
  assert.equal(releaseNotes.length, 1);
  assert.equal(releaseNotes[0].released, false);
  assert.match(run('cli.mjs', [], sample), /\[released\]/);
  const observed = audit(sample);
  assert.equal(observed.changes.length, 3);
  assert.match(observed.changes.join('\n'), /--pending/);
  const updated = correctedReadme(observed.readme, observed.actual);
  assert.equal(readHelpBlock(updated).help, observed.actual);
  assert.equal(readHelpBlock(updated).before, readHelpBlock(observed.readme).before);
  assert.equal(readHelpBlock(updated).after, readHelpBlock(observed.readme).after);
  assert.throws(() => readHelpBlock('# Missing markers'), /exactly one/);
  assert.throws(() => readHelpBlock(`${updated}\n${updated}`), /exactly one/);
});

test('the demo skips the completed audit after a forced process stop', t => {
  const folder = temporary(t);
  const output = run(join(root, 'scripts', 'crash-demo.mjs'), ['--runs-dir', folder, '--id', 'recovery'], root, { NIGHT_SHIFT_RUNS_DIR: folder });
  assert.match(output, /Recovery passed/);
  const report = readFileSync(join(folder, 'recovery', 'morning-report.md'), 'utf8');
  assert.match(report, /Resumes 1/);
  assert.match(report, /SonarQube Cloud unconfigured/);
});

test('one shift holds its lock without blocking a different shift', t => {
  const directory = temporary(t);
  const previous = process.env.NIGHT_SHIFT_RUNS_DIR;
  process.env.NIGHT_SHIFT_RUNS_DIR = directory;
  t.after(() => {
    if (previous === undefined) delete process.env.NIGHT_SHIFT_RUNS_DIR;
    else process.env.NIGHT_SHIFT_RUNS_DIR = previous;
  });
  assert.throws(() => resolveShiftFolder(root, 'first'), /authorize a custom runs directory/);
  const folder = resolveShiftFolder(directory, 'first');
  const first = acquireRun(folder);
  try {
    assert.throws(() => acquireRun(folder), /already running/);
    const second = acquireRun(resolveShiftFolder(directory, 'second'));
    second.close();
  } finally {
    first.close();
  }
  const restarted = acquireRun(folder);
  restarted.close();
});

test('Shiplog accepts notes in the working folder and rejects external paths', t => {
  const folder = temporary(t);
  const target = join(folder, 'shiplog');
  cpSync(sample, target, { recursive: true });
  assert.match(run('cli.mjs', ['--file', join(target, 'notes.json')], target), /\[pending\]/);
  const outside = join(folder, 'outside.json');
  writeFileSync(outside, '[]');
  const attempt = spawnSync(process.execPath, ['cli.mjs', '--file', outside], { cwd: target, encoding: 'utf8' });
  assert.equal(attempt.status, 1);
  assert.match(attempt.stderr, /inside the working folder/);
});

test('a running shift polls, deduplicates drafted inputs and recovers a completed report', t => {
  const folder = temporary(t);
  const args = ['--runs-dir', folder, '--id', 'watch', '--mode', 'fixture'];
  const env = { NIGHT_SHIFT_RUNS_DIR: folder };
  run(cli, [...args, '--interval', '1', '--duration', '2'], root, env);
  const logFile = join(folder, 'watch', 'events.jsonl');
  const first = readFileSync(logFile, 'utf8');
  assert.equal(first.match(/"status":"ready"/g).length, 1);
  assert.match(first, /"status":"already-drafted"/);
  assert.match(run(cli, args, root, env), /Shift watch is complete/);
  assert.equal(readFileSync(logFile, 'utf8'), first);
});

test('an up-to-date target does not create a new draft', t => {
  const folder = temporary(t);
  const target = join(folder, 'target');
  cpSync(sample, target, { recursive: true });
  const observed = audit(target);
  writeFileSync(join(target, 'README.md'), correctedReadme(observed.readme, observed.actual));
  const output = run(cli, ['--target', target, '--runs-dir', folder, '--id', 'clean', '--mode', 'fixture'], root, { NIGHT_SHIFT_RUNS_DIR: folder });
  assert.match(output, /"status":"clean"/);
  assert.doesNotMatch(output, /draft\.received/);
});

test('the cloud gate is unknown for a target with uncommitted docs and uses the exact revision', async t => {
  const folder = temporary(t);
  cpSync(sample, folder, { recursive: true });
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: folder, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'sample');
  const revision = git('rev-parse', 'HEAD');
  const env = { SONAR_PROJECT_KEY: 'sample' };
  const respond = json => ({ ok: true, json: async () => json });
  let calls = 0;
  const request = async url => {
    calls += 1;
    if (url.pathname.includes('analyses')) return respond({ analyses: [{ key: 'another', revision: 'stale' }, { key: 'correct', revision }] });
    assert.equal(url.searchParams.get('analysisId'), 'correct');
    return respond({ projectStatus: { status: 'ERROR' } });
  };
  assert.equal((await readQualityGate(folder, env, request)).status, 'failed');
  assert.equal(calls, 2);
  assert.equal((await readQualityGate(folder, env, async () => respond({ analyses: [] }))).status, 'pending');
  assert.equal((await readQualityGate(folder, env, async () => { throw new Error('Offline'); })).status, 'unknown');
  assert.match((await readQualityGate(folder, { ...env, SONAR_GIT_BIN: 'git' }, request)).detail, /absolute path/);
  writeFileSync(join(folder, 'README.md'), 'Updated');
  assert.equal((await readQualityGate(folder, env, request)).status, 'unknown');
  assert.equal(calls, 2);
});
