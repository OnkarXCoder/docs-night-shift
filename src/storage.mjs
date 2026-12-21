import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const defaultRunsDirectory = fileURLToPath(new URL('../runs', import.meta.url));

export function atomicWrite(file, data) {
  const pending = `${file}.${randomUUID()}.tmp`;
  writeFileSync(pending, data, { flush: true });
  renameSync(pending, file);
}

export function writeJson(file, data) {
  atomicWrite(file, `${JSON.stringify(data, null, 2)}\n`);
}

export function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

export function resolveShiftFolder(directory, id) {
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(id)) throw new Error('Use letters, digits, dashes or underscores for the shift ID');
  const configured = resolve(process.env.NIGHT_SHIFT_RUNS_DIR || defaultRunsDirectory);
  if (directory !== undefined && resolve(directory) !== configured) {
    throw new Error('Set NIGHT_SHIFT_RUNS_DIR to authorize a custom runs directory');
  }
  const root = realpathSync(configured);
  if (!statSync(root).isDirectory()) throw new Error('The runs location must be an existing directory');
  const folder = resolve(root, id);
  if (dirname(folder) !== root) throw new Error('The shift must be inside the runs directory');
  const existing = lstatSync(folder, { throwIfNoEntry: false });
  if (existing && !existing.isDirectory()) throw new Error('The shift location must be a directory');
  return folder;
}

export function acquireRun(folder) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'process.sqlite');
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new Error('The shift lock must be a regular file');
  const lock = new DatabaseSync(':memory:');
  try {
    lock.prepare('ATTACH DATABASE ? AS shift_lock').run(file);
    lock.exec('BEGIN IMMEDIATE');
  } catch (error) {
    lock.close();
    if (error.errcode === 5) throw new Error('This shift is already running in another process', { cause: error });
    throw error;
  }
  return lock;
}

export function runLog(folder, event, data = {}) {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), event, ...data });
  appendFileSync(join(folder, 'events.jsonl'), line + '\n', { flush: true });
  console.log(line);
}
