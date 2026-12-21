import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const { values } = parseArgs({ options: {
  id: { type: 'string', default: `crash-${Date.now()}` },
  mode: { type: 'string', default: 'fixture' },
  'runs-dir': { type: 'string', default: fileURLToPath(new URL('../runs', import.meta.url)) },
} });
if (!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(values.id)) throw new Error('Invalid shift ID');
const folder = join(resolve(values['runs-dir']), values.id);
const args = ['--id', values.id, '--mode', values.mode, '--runs-dir', values['runs-dir']];

function launch(extra = [], killAtDraft = false) {
  return new Promise((resolveChild, reject) => {
    const child = spawn(process.execPath, ['--env-file-if-exists=.env', cli, ...args, ...extra], {
      stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    let interrupted = false;
    const timeout = setTimeout(() => child.kill('SIGKILL'), 540_000);
    createInterface({ input: child.stdout }).on('line', line => {
      console.log(line);
      if (killAtDraft && line.includes('"event":"demo.kill-window"')) {
        interrupted = child.kill('SIGKILL');
        console.log(`Stopped worker PID ${child.pid} during draft`);
      }
    });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timeout);
      if (killAtDraft ? interrupted && code !== 0 : code === 0) resolveChild();
      else reject(new Error(`Unexpected exit ${code} while ${killAtDraft ? 'stopping' : 'resuming'} the run`));
    });
  });
}

await launch(['--pause-draft'], true);
await launch();
const events = (await readFile(join(folder, 'events.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
assert.equal(events.filter(event => event.event === 'audit.result').length, 1);
assert.equal(events.filter(event => event.event === 'shift.resumed').length, 1);
assert.equal(events.filter(event => event.event === 'cycle.resumed').length, 1);
const killedRun = events.find(event => event.step === 'draft').omegaRun;
const recovered = events.find(event => event.event === 'cycle.resumed');
assert.equal(recovered.fromOmegaRun, killedRun);
assert.deepEqual(recovered.next, ['draft']);
assert.equal(events.find(event => event.event === 'cycle.finished')?.status, 'ready');
console.log(`Recovery passed. Omega resumed the checkpoint at draft without rerunning the audit. Report at ${join(folder, 'morning-report.md')}`);
