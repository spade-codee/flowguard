import Resolver from '@forge/resolver';
import {
  explainIssue,
  getCachedScan,
  listProjects,
  sampleScan,
  scanProject,
  setSuppressed,
  visibleFindings,
} from './service';

/* ---------- Resolvers for the admin page and the issue panel ---------- */

const resolver = new Resolver();

resolver.define('listProjects', async () => listProjects());

resolver.define('getScan', async ({ payload }) => getCachedScan(String(payload.projectKey)));

resolver.define('sampleScan', async () => sampleScan());

resolver.define('scan', async ({ payload }) => scanProject(String(payload.projectKey)));

resolver.define('suppress', async ({ payload }) =>
  setSuppressed(String(payload.projectKey), String(payload.findingId), Boolean(payload.suppressed)),
);

resolver.define('explainIssue', async ({ payload, context }) => {
  const key = String(payload?.issueKey ?? context?.extension?.issue?.key ?? '');
  if (!key) throw new Error('No issue key in context.');
  return explainIssue(key);
});

export const handler = resolver.getDefinitions();

/* ---------- Rovo actions ----------
 * Each returns short, factual text. The agent's prompt tells it to repeat these facts and add nothing.
 * Keep responses small: Rovo gives up on slow or very large action results.
 */

interface ActionPayload {
  issueKey?: string;
  projectKey?: string;
  [key: string]: unknown;
}

export async function explainIssueAction(payload: ActionPayload): Promise<string> {
  const key = String(payload.issueKey ?? '').trim().toUpperCase();
  if (!key) return 'Please give me an issue key, for example SCRUM-42.';
  try {
    const r = await explainIssue(key);
    const lines = r.steps.map(
      (s, i) => `${i + 1}. "${s.transitionName}" (${s.fromStatus} → ${s.toStatus}): ${s.state}${s.reasons.length ? ' – ' + s.reasons.join(' ') : ''}`,
    );
    return [`FACTS FROM FLOWGUARD for ${r.issueKey} (workflow "${r.workflowName}"):`, r.summary, ...lines].join('\n');
  } catch (e) {
    return `FlowGuard could not check ${key}: ${(e as Error).message}`;
  }
}

export async function auditProjectAction(payload: ActionPayload): Promise<string> {
  const key = String(payload.projectKey ?? '').trim().toUpperCase();
  if (!key) return 'Please give me a project key, for example SCRUM.';
  try {
    const scan = (await getCachedScan(key)) ?? (await scanProject(key));
    const findings = visibleFindings(scan).slice(0, 10);
    if (findings.length === 0) return `FACTS FROM FLOWGUARD: no problems found in the workflows of ${key} (scanned ${scan.scannedAt}).`;
    const lines = findings.map(
      (f, i) =>
        `${i + 1}. [${f.severity}] ${f.title}${f.affectedIssues ? ` (${f.affectedIssues} issues affected)` : ''}. Evidence: ${f.evidence} Fix: ${f.fix}`,
    );
    return [`FACTS FROM FLOWGUARD for project ${key} (scanned ${scan.scannedAt}), most serious first:`, ...lines].join('\n');
  } catch (e) {
    return `FlowGuard could not audit ${key}: ${(e as Error).message}`;
  }
}
