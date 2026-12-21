export function morningReport(state, checks, now = new Date()) {
  const latest = checks.at(-1);
  const drafts = checks.filter(check => check.status === 'ready');
  const issues = checks.filter(check => ['changed', 'rejected', 'worker-error', 'error'].includes(check.status));
  const duration = Math.floor((Date.parse(state.finishedAt ?? now.toISOString()) - Date.parse(state.startedAt)) / 1000);
  const hours = Math.floor(duration / 3600);
  const minutes = Math.floor(duration % 3600 / 60);
  const gate = latest?.gate;
  const lines = [
    '# Morning handover', '',
    `The crew completed **${checks.length}** ${checks.length === 1 ? 'check' : 'checks'} and prepared **${drafts.length}** verified ${drafts.length === 1 ? 'draft' : 'drafts'}.`, '',
    `- Shift **${state.id}** · ${state.finishedAt ? 'Complete' : 'In progress'} · ${hours}h ${minutes}m elapsed`,
    `- First start ${state.startedAt} · Last update ${now.toISOString()}`,
    `- Worker ${state.configuration.mode === 'fixture' ? 'Deterministic fixture' : 'Tirion'}`,
    `- Process starts ${state.starts.length} · Resumes ${state.starts.length - 1}`,
    `- SonarQube Cloud ${gate?.status ?? 'unchecked'}${gate?.link ? ` ([project](${gate.link}))` : ''}`,
    '', '## Ready for review', '',
  ];
  if (drafts.length === 0) lines.push('No drafts were prepared.');
  for (const draft of drafts) {
    lines.push(`- [Proposed README](${draft.artifact}) · check ${draft.cycle}`);
    if (draft.review?.note) lines.push(`  - Reviewer: ${draft.review.note}`);
    for (const change of draft.changes) lines.push(`  - ${change.replace(/[\r\n]/g, ' ')}`);
  }
  lines.push('', '## Needs attention', '');
  const reviewErrors = drafts.filter(draft => draft.review?.error);
  if (issues.length === 0 && reviewErrors.length === 0 && gate?.status === 'passed') lines.push('No workflow errors were recorded.');
  for (const issue of issues) lines.push(`- Check ${issue.cycle} · ${issue.detail.replace(/[\r\n]/g, ' ')}`);
  for (const draft of reviewErrors) lines.push(`- Check ${draft.cycle} · Tirion reviewer: ${draft.review.error}`);
  if (gate && gate.status !== 'passed') lines.push(`- ${gate.detail}. Review the quality gate before merging a change.`);
  if (state.starts.length > 1) {
    lines.push('', '## Recovery', '');
    for (const time of state.starts.slice(1)) lines.push(`- Process restarted at ${time}. See [events.jsonl](events.jsonl) for checkpoint recovery.`);
  }
  lines.push('', '[Full shift log](events.jsonl)', '');
  return lines.join('\n');
}
