import { CommandSubagentRunner, createShellSubagentProfile, LocalSandbox } from '@future-agi/omega-core';
import { fileURLToPath } from 'node:url';

const instructions = fileURLToPath(new URL('worker-instructions.txt', import.meta.url));

export async function draftHelp(actual, { folder, configuration, signal }) {
  if (configuration.mode === 'fixture') return actual;
  const text = await runTirion({
    folder, configuration, signal, role: 'tirion-docs',
    prompt: `Write the replacement for a README's CLI help block. Return the following CLI output exactly as plain text, preserving every line and all spaces.\n\n${actual}`,
    maxTokens: '1800',
  });
  return /^```(?:text|plaintext)?\n([\s\S]*?)\n```$/.exec(text)?.[1] ?? text;
}

export async function reviewHelp(changes, context) {
  return runTirion({
    ...context, role: 'tirion-review', maxTokens: '140',
    prompt: `Explain the documentation changes below in one short sentence suitable for a developer handover. State only what changed.\n${changes.join('\n')}`,
  });
}

async function runTirion({ folder, configuration, signal, role, prompt, maxTokens }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => (
    /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TIRION_HOME|TIRION_OFFLINE|LLAMACPP_BASE_URL)$/i.test(key)
  )));
  const args = [
    '--prompt-json', JSON.stringify([{ type: 'text', text: prompt }]), '--mode', 'ask', '--in-process',
    '--ephemeral', '--format', 'result-json', '--quiet',
    '--prompt-permission-mode', 'fail-on-ask', '--allow-network=deny', '--deny-tool', '*',
    '--no-subagents', '--no-memory-auto-save', '--shell-sandbox', 'required',
    '--instructions-file', instructions, '--max-model-requests', '2', '--max-output-tokens', maxTokens, '--timeout', '240',
  ];
  if (configuration.provider) env.TIRION_BUILD_PROVIDER_PROFILE = configuration.provider;
  if (configuration.model) env.TIRION_BUILD_BASE_MODEL = configuration.model;

  const runner = new CommandSubagentRunner();
  const result = await runner.run({
    task: role,
    stdin: '',
    profile: createShellSubagentProfile({ id: role, command: configuration.tirion, args, cwd: folder, env }),
    sandbox: new LocalSandbox({ mode: 'local', root: folder, inheritEnv: false }),
    traceValueFree: true,
    timeoutMs: 250_000,
    signal,
  });
  if (result.status !== 'succeeded') {
    const diagnostic = /no provider|credential|auth/i.test(result.stderr) ? ' (check model authentication)' : '';
    throw new Error(`Tirion ${result.status}, exit ${result.exitCode}${diagnostic}`);
  }
  const answer = JSON.parse(result.stdout);
  if (answer.outcome?.status !== 'completed' || typeof answer.final_text !== 'string') throw new Error('Tirion returned no completed draft');
  return answer.final_text.replaceAll('\r\n', '\n').trimEnd();
}
