import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

export function acquireRun(folder) {
  mkdirSync(folder, { recursive: true });
  const lock = new DatabaseSync(join(folder, 'process.sqlite'));
  try {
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
