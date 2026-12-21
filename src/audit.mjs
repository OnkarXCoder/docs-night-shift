import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const start = '<!-- docs-night-shift:help:start -->';
const end = '<!-- docs-night-shift:help:end -->';

export function readHelpBlock(readme) {
  const beginAt = readme.indexOf(start);
  const endAt = readme.indexOf(end);
  if (beginAt < 0 || endAt < beginAt || readme.lastIndexOf(start) !== beginAt || readme.lastIndexOf(end) !== endAt) {
    throw new Error('README.md must contain exactly one ordered pair of help markers');
  }
  const before = readme.slice(0, beginAt + start.length);
  const after = readme.slice(endAt);
  const block = readme.slice(before.length, endAt).replaceAll('\r\n', '\n');
  const found = /^\n```text\n([\s\S]*?)\n```\n$/.exec(block);
  if (!found) throw new Error('The README help markers must enclose one text code block');
  return { before, after, help: found[1] };
}

export function audit(target) {
  const readme = readFileSync(join(target, 'README.md'), 'utf8');
  const documented = readHelpBlock(readme).help;
  const { stdout, error, status } = spawnSync(process.execPath, ['cli.mjs', '--help'], {
    cwd: target, encoding: 'utf8', timeout: 10_000, maxBuffer: 32_768, windowsHide: true,
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP)$/i.test(name))),
  });
  if (error || status !== 0) throw new Error('The target CLI help command failed');
  const actual = stdout.replaceAll('\r\n', '\n').trimEnd();
  if (!actual || actual.includes('```') || actual.includes(start) || actual.includes(end)) throw new Error('Invalid CLI help output');
  const fingerprint = createHash('sha256').update(JSON.stringify([readme, actual])).digest('hex');
  return { readme, actual, documented, fingerprint, changes: diffHelp(documented, actual) };
}

function diffHelp(documented, actual) {
  if (documented === actual) return [];
  const oldLines = documented.split('\n');
  const newLines = actual.split('\n');
  const removed = oldLines.filter(line => !newLines.includes(line)).map(line => `- ${line}`);
  const added = newLines.filter(line => !oldLines.includes(line)).map(line => `+ ${line}`);
  return [...removed, ...added].length ? [...removed, ...added] : ['The order or repetition of help lines changed.'];
}

export function correctedReadme(readme, help) {
  const { before, after } = readHelpBlock(readme);
  const newline = readme.includes('\r\n') ? '\r\n' : '\n';
  return before + `\n\`\`\`text\n${help}\n\`\`\`\n`.replaceAll('\n', newline) + after;
}
