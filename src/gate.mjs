import { spawnSync } from 'node:child_process';

export async function readQualityGate(target, env = process.env, request = fetch) {
  const project = env.SONAR_PROJECT_KEY;
  if (!project) return { status: 'unconfigured', detail: 'No SonarQube Cloud project configured' };

  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: target, encoding: 'utf8', timeout: 5_000, windowsHide: true });
  const revision = git.stdout?.trim();
  if (git.status !== 0 || !/^[a-f0-9]{40,64}$/.test(revision ?? '')) {
    return { status: 'unknown', detail: 'Target checkout has no Git revision' };
  }
  const tree = spawnSync('git', ['status', '--porcelain', '--', 'README.md', 'cli.mjs'], { cwd: target, encoding: 'utf8', timeout: 5_000, windowsHide: true });
  if (tree.status !== 0 || tree.stdout.trim()) return { status: 'unknown', detail: 'Target files differ from the committed revision' };

  const host = env.SONAR_REGION === 'us' ? 'https://sonarqube.us' : 'https://sonarcloud.io';
  const link = `${host}/dashboard?id=${encodeURIComponent(project)}`;
  const get = async (path, params) => {
    const url = new URL(path, host);
    url.search = new URLSearchParams(params);
    const headers = env.SONAR_TOKEN ? { Authorization: `Bearer ${env.SONAR_TOKEN}` } : {};
    const response = await request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`SonarQube Cloud returned HTTP ${response.status}`);
    return response.json();
  };
  try {
    const analyses = await get('/api/project_analyses/search', { project, branch: env.SONAR_BRANCH || 'main', ps: '20' });
    const analysis = analyses.analyses.find(entry => entry.revision === revision);
    if (!analysis) return { status: 'pending', revision, link, detail: 'No analysis for this revision' };
    const { projectStatus } = await get('/api/qualitygates/project_status', { analysisId: analysis.key });
    const status = { OK: 'passed', ERROR: 'failed', WARN: 'failed', NONE: 'unknown' }[projectStatus.status] ?? 'unknown';
    return { status, revision, link, detail: `Analysis ${analysis.key} returned ${projectStatus.status}` };
  } catch {
    return { status: 'unknown', revision, link, detail: 'SonarQube Cloud lookup failed' };
  }
}
