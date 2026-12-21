import { existsSync, mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { acquireRun, atomicWrite, readJson, resolveShiftFolder, runLog, writeJson } from './storage.mjs';
import { morningReport } from './report.mjs';
import { runCycle } from './workflow.mjs';

const defaults = fileURLToPath(new URL('../', import.meta.url));

function numeric(value, fallback, label, min) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > 86_400) throw new Error(`Expected ${label} between ${min} and 86400 seconds`);
  return number;
}

function configuration(values, saved) {
  const config = {
    target: resolve(values.target ?? saved?.target ?? join(defaults, 'sample', 'shiplog')),
    mode: values.mode ?? saved?.mode ?? 'tirion',
    duration: numeric(values.duration, saved?.duration ?? 0, '--duration', 0),
    interval: numeric(values.interval, saved?.interval ?? 300, '--interval', 1),
    tirion: process.env.TIRION_BIN || saved?.tirion || 'tirion',
    model: process.env.TIRION_MODEL || saved?.model || '',
    provider: process.env.TIRION_PROVIDER || saved?.provider || '',
  };
  if (!['tirion', 'fixture'].includes(config.mode)) throw new Error('Use --mode tirion or --mode fixture');
  if (saved && ['target', 'mode', 'duration', 'interval'].some(key => saved[key] !== config[key])) {
    throw new Error('Use the original target, mode and timing to resume, or choose a new shift ID');
  }
  if (!existsSync(join(config.target, 'cli.mjs')) || !existsSync(join(config.target, 'README.md'))) {
    throw new Error('The target needs a cli.mjs and README.md');
  }
  return config;
}

function loadChecks(folder) {
  const checks = [];
  for (let index = 1; ; index += 1) {
    const cycle = String(index).padStart(4, '0');
    const check = readJson(join(folder, cycle, 'result.json'));
    if (!check) return checks;
    checks.push(check);
  }
}

async function shift(folder, values, id, signal) {
  const stateFile = join(folder, 'shift.json');
  const state = readJson(stateFile) ?? { id, startedAt: new Date().toISOString(), starts: [] };
  const config = configuration(values, state.configuration);
  state.configuration = config;
  const checks = loadChecks(folder);
  const render = () => atomicWrite(join(folder, 'morning-report.md'), morningReport(state, checks));
  if (state.finishedAt) {
    render();
    console.log(`Shift ${id} is complete. Open ${join(folder, 'morning-report.md')}`);
    return;
  }
  state.starts.push(new Date().toISOString());
  writeJson(stateFile, state);
  runLog(folder, state.starts.length === 1 ? 'shift.started' : 'shift.resumed', { id, mode: config.mode, duration: config.duration });
  const deadline = Date.parse(state.startedAt) + config.duration * 1000;
  const known = new Map(checks.filter(check => check.status === 'ready').map(check => [check.fingerprint, check.artifact]));
  while (!signal.aborted) {
    const next = String(checks.length + 1).padStart(4, '0');
    const cycleFolder = join(folder, next);
    const pending = existsSync(cycleFolder);
    const lastAt = Date.parse(checks.at(-1)?.finishedAt ?? state.startedAt);
    if (!pending && checks.length && !config.duration) break;
    const scheduledAt = Math.min(lastAt + config.interval * 1000, deadline);
    if (checks.length && !pending && config.duration) {
      const delay = scheduledAt - Date.now();
      if (delay > 0) await sleep(delay, undefined, { signal });
    }
    if (!pending && checks.length && lastAt >= deadline) break;

    mkdirSync(cycleFolder, { recursive: true });
    const pause = values['pause-draft'] ? async () => {
      runLog(folder, 'demo.kill-window', { cycle: next });
      await sleep(120_000, undefined, { signal });
    } : undefined;

    let outcome;
    try {
      outcome = await runCycle({ root: folder, folder: cycleFolder, cycle: next, configuration: config, known, signal, pause });
    } catch (error) {
      if (signal.aborted || !config.duration) throw error;
      outcome = { status: 'error', detail: error.message };
    }
    signal.throwIfAborted();
    const check = { ...outcome, cycle: next, finishedAt: new Date().toISOString() };
    writeJson(join(cycleFolder, 'result.json'), check);
    checks.push(check);
    if (check.status === 'ready') known.set(check.fingerprint, check.artifact);
    runLog(folder, 'cycle.finished', { cycle: next, status: check.status, detail: check.detail, gate: check.gate?.status });
    render();
  }
  signal.throwIfAborted();
  state.finishedAt = new Date().toISOString();
  writeJson(stateFile, state);
  runLog(folder, 'shift.finished', { id, checks: checks.length, elapsedSeconds: (Date.parse(state.finishedAt) - Date.parse(state.startedAt)) / 1000 });
  render();
}

export async function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    help: { type: 'boolean' }, id: { type: 'string' }, target: { type: 'string' }, mode: { type: 'string' },
    duration: { type: 'string' }, interval: { type: 'string' }, 'runs-dir': { type: 'string' }, 'pause-draft': { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: npm start -- [--id shift-name] [--target PATH] [--mode tirion|fixture] [--duration SECONDS] [--interval SECONDS] [--runs-dir PATH]');
    return;
  }
  const id = values.id ?? new Date().toISOString().replaceAll(/[:.]/g, '-');
  if (process.env.TIRION_BIN?.includes(' ') && !isAbsolute(process.env.TIRION_BIN)) throw new Error('Use an absolute executable path for TIRION_BIN');
  const folder = resolveShiftFolder(values['runs-dir'] ?? join(defaults, 'runs'), id);
  const lock = acquireRun(folder);
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    await shift(folder, values, id, stop.signal);
  } catch (error) {
    if (!stop.signal.aborted) throw error;
    runLog(folder, 'shift.interrupted', { id });
    process.exitCode = 130;
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
    lock.close();
  }
}

async function launch(args) {
  try {
    await main(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.send) {
    process.once('message', async args => {
      process.disconnect();
      await launch(args);
    });
  } else {
    await launch();
  }
}
