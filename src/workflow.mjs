import { join } from 'node:path';
import {
  AgentWorkflowRunner, OmegaRuntime, ToolRegistry, defineWorkflow, inputStep, outputStep, tool, toolStep,
} from '@future-agi/omega-core';
import { audit, correctedReadme } from './audit.mjs';
import { readQualityGate } from './gate.mjs';
import { atomicWrite, readJson, runLog, writeJson } from './storage.mjs';
import { draftHelp, reviewHelp } from './tirion.mjs';

const workflow = defineWorkflow({ id: 'docs-night-shift-v1', name: 'Documentation night shift', steps: [
  inputStep('start'),
  toolStep('audit', 'audit_docs'),
  toolStep('draft', 'draft_docs', { arguments: {
    actual: '{{nodes.audit.content.actual}}',
    documented: '{{nodes.audit.content.documented}}',
    fingerprint: '{{nodes.audit.content.fingerprint}}',
  } }),
  toolStep('verify', 'verify_draft', { arguments: {
    fingerprint: '{{nodes.audit.content.fingerprint}}',
    proposal: '{{nodes.draft.content.proposal}}',
    draftStatus: '{{nodes.draft.content.status}}',
    detail: '{{nodes.draft.content.detail}}',
  } }),
  outputStep('handover', { inputFrom: 'nodes.verify.content' }),
] }).workflow;

export async function runCycle({ root, folder, cycle, configuration, known, signal, pause }) {
  const checkpointFile = join(folder, 'checkpoint.json');
  const registry = new ToolRegistry();
  const { target } = configuration;
  const makeTool = (name, description, inputSchema, execute) => tool({
    name, description, inputSchema, execute,
    annotations: { idempotentHint: true },
  });

  registry.register(makeTool('audit_docs', 'Read the CLI help and compare it with the README', {}, () => {
    const { actual, documented, changes, fingerprint } = audit(target);
    runLog(root, 'audit.result', { cycle, changes, fingerprint });
    return { actual, documented, fingerprint };
  }));

  registry.register(makeTool('draft_docs', 'Hand documentation drift to the Tirion worker', {
    actual: 'string', documented: 'string', fingerprint: 'string',
  }, async ({ actual, documented, fingerprint }) => {
    if (actual === documented) return { status: 'clean', proposal: '', detail: 'CLI help matches README' };
    if (known.has(fingerprint)) return { status: 'already-drafted', proposal: '', detail: 'Reuse the draft from an earlier check' };
    if (pause) await pause();
    const receipt = join(folder, 'draft.json');
    const earlier = readJson(receipt);
    if (earlier) return earlier;
    try {
      const proposal = await draftHelp(actual, { configuration, folder, signal });
      const draft = { status: 'drafted', proposal, detail: 'Draft received' };
      writeJson(receipt, draft);
      runLog(root, 'draft.received', { cycle, worker: configuration.mode, fingerprint });
      return draft;
    } catch (error) {
      return { status: 'worker-error', proposal: '', detail: error.message };
    }
  }));

  registry.register(makeTool('verify_draft', 'Verify the draft against live help and read the SonarQube gate', {
    fingerprint: 'string', proposal: 'string', draftStatus: 'string', detail: 'string',
  }, async ({ fingerprint, proposal, draftStatus, detail }) => {
    const current = audit(target);
    const gate = await readQualityGate(target);
    const result = { fingerprint, gate, status: draftStatus, detail, changes: current.changes };
    if (current.fingerprint !== fingerprint) return { ...result, status: 'changed', detail: 'Target changed while drafting' };
    if (draftStatus === 'already-drafted') return { ...result, artifact: known.get(fingerprint) };
    if (draftStatus !== 'drafted') return result;
    const normalize = help => help.split('\n').map(line => line.trim().replace(/\s+/g, ' ')).join('\n');
    if (normalize(proposal) !== normalize(current.actual)) return { ...result, status: 'rejected', detail: 'Proposed block differs from fresh CLI output' };
    const reviewFile = join(folder, 'review.json');
    let review = readJson(reviewFile);
    if (!review && configuration.mode === 'tirion') {
      try {
        const note = await reviewHelp(current.changes, { folder, configuration, signal });
        review = { note: note.replace(/[\r\n]+/g, ' ').slice(0, 300) };
        runLog(root, 'review.received', { cycle });
      } catch (error) {
        review = { error: error.message };
        runLog(root, 'review.failed', { cycle, detail: error.message });
      }
      writeJson(reviewFile, review);
    }
    if (audit(target).fingerprint !== fingerprint) return { ...result, status: 'changed', detail: 'Target changed while reviewing' };
    atomicWrite(join(folder, 'README.proposed.md'), correctedReadme(current.readme, current.actual));
    return { ...result, status: 'ready', detail: 'Draft matches fresh CLI output', artifact: `${cycle}/README.proposed.md`, ...(review && { review }) };
  }));

  const runtime = new OmegaRuntime({ tools: registry });
  const runner = new AgentWorkflowRunner({ runtime, journal: false, onEvent(event) {
    if (event.kind === 'workflow.checkpointed') {
      writeJson(checkpointFile, { checkpoint: event.checkpoint, omegaRun: event.workflowRunId });
    } else if (event.nodeId) {
      runLog(root, event.kind, { cycle, step: event.nodeId, omegaRun: event.workflowRunId });
    }
  } });

  const saved = readJson(checkpointFile);
  const checkpoint = saved?.checkpoint ?? saved;
  let result;
  if (checkpoint) {
    runLog(root, 'cycle.resumed', { cycle, fromOmegaRun: saved.omegaRun, next: checkpoint.nextNodeIds });
    if (checkpoint.completedNodeIds.includes('handover')) return checkpoint.state.nodes.handover;
    result = await runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint, runId: saved.omegaRun });
  } else {
    result = await runner.run(workflow, { input: { cycle } });
  }
  if (result.status !== 'succeeded' || typeof result.output?.status !== 'string') {
    throw new Error(`Omega workflow ${result.status}; inspect this cycle's checkpoint and log`);
  }
  return result.output;
}
