import { parseArgs } from 'node:util';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const help = `Usage: node cli.mjs [options]

Summarize release notes from a JSON file.

Options:
  --file <path>     Read release notes inside the working folder (default: notes.json).
  --format <type>   Write text or json (default: text).
  --pending        Show only unreleased notes.
  --help           Show this help.`;

async function main() {
  const { values } = parseArgs({ options: {
    file: { type: 'string', default: 'notes.json' },
    format: { type: 'string', default: 'text' },
    pending: { type: 'boolean' },
    help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log(help);
    return;
  }
  if (!['text', 'json'].includes(values.format)) throw new Error('Expected text or json');
  const root = await realpath(process.cwd());
  const source = await realpath(resolve(root, values.file));
  const inside = relative(root, source);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error('Choose a release notes file inside the working folder');
  }
  const file = await open(source, 'r');
  let notes;
  try {
    if (!(await file.stat()).isFile()) throw new Error('Choose a regular release notes file');
    notes = JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
  const selected = notes.filter(note => !values.pending || !note.released);
  if (values.format === 'json') {
    console.log(JSON.stringify(selected, null, 2));
    return;
  }
  for (const note of selected) console.log(`[${note.released ? 'released' : 'pending'}] ${note.title}`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
