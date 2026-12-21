import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';

const help = `Usage: node cli.mjs [options]

Summarize release notes from a JSON file.

Options:
  --file <path>     Read release notes from this file (default: notes.json).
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
  const notes = JSON.parse(await readFile(values.file, 'utf8'));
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
