import kvs from '@forge/kvs';
import { pathToDone, sampleContext, sampleWorkflow, scanWorkflow, type Finding, type PathResult, type ScanResult } from './engine';
import {
  getAvailableTransitions,
  getIssue,
  getProject,
  isFilled,
  listProjects,
  loadContext,
  loadWorkflows,
} from './jira/loader';

/*
 * Shared by the admin page, the issue panel and the Rovo actions, so all three
 * surfaces always say the same thing about the same workflow.
 */

export interface ProjectScan {
  projectKey: string;
  projectName: string;
  scannedAt: string;
  results: ScanResult[];
  suppressed: string[];
}

const scanKey = (projectKey: string) => `scan:${projectKey}`;
const suppressKey = (projectKey: string) => `suppressed:${projectKey}`;

/** Stable id for a finding, so "mark as intended" survives a rescan. */
export function findingId(f: Finding): string {
  return [f.workflowId, f.check, ...f.statusIds, ...f.transitionIds].join('|');
}

export { listProjects };

export async function scanProject(projectKey: string): Promise<ProjectScan> {
  const project = await getProject(projectKey);
  if (!project) throw new Error(`Project ${projectKey} not found, or FlowGuard cannot read it.`);
  const workflows = await loadWorkflows(project);
  if (workflows.length === 0) {
    throw new Error(
      `Could not read the workflows of ${projectKey}. FlowGuard needs Jira admin access: check that the app was installed by a Jira admin and that forge lint reports no missing scopes.`,
    );
  }
  const ctx = await loadContext(project, workflows);
  const suppressed = ((await kvs.get<string[]>(suppressKey(projectKey))) ?? []) as string[];
  const results = workflows.map((wf) => scanWorkflow(wf, ctx));
  const scan: ProjectScan = {
    projectKey: project.key,
    projectName: project.name,
    scannedAt: new Date().toISOString(),
    results,
    suppressed,
  };
  await kvs.set(scanKey(projectKey), scan);
  return scan;
}

/** Scan of the built-in broken workflow, so anyone can see FlowGuard work before setting anything up. */
export function sampleScan(): ProjectScan {
  return {
    projectKey: 'SAMPLE',
    projectName: 'Built-in sample workflow',
    scannedAt: new Date().toISOString(),
    results: [scanWorkflow(sampleWorkflow, sampleContext)],
    suppressed: [],
  };
}

export async function getCachedScan(projectKey: string): Promise<ProjectScan | null> {
  return ((await kvs.get<ProjectScan>(scanKey(projectKey))) ?? null) as ProjectScan | null;
}

export async function setSuppressed(projectKey: string, id: string, suppressed: boolean): Promise<string[]> {
  const current = new Set(((await kvs.get<string[]>(suppressKey(projectKey))) ?? []) as string[]);
  if (suppressed) current.add(id);
  else current.delete(id);
  const list = [...current];
  await kvs.set(suppressKey(projectKey), list);
  return list;
}

/** Visible findings across all workflows of a project, most severe and most costly first. */
export function visibleFindings(scan: ProjectScan): (Finding & { id: string })[] {
  const hidden = new Set(scan.suppressed);
  return scan.results
    .flatMap((r) => r.findings.map((f) => ({ ...f, id: findingId(f) })))
    .filter((f) => !hidden.has(f.id));
}

export interface IssueExplanation extends PathResult {
  issueKey: string;
  workflowName: string;
}

export async function explainIssue(issueKey: string): Promise<IssueExplanation> {
  const first = await getIssue(issueKey, []);
  if (!first) throw new Error(`Issue ${issueKey} not found, or you cannot see it.`);

  const project = await getProject(first.projectKey);
  if (!project) throw new Error(`Cannot read project ${first.projectKey}.`);
  const scoped = { ...project, issueTypeIds: [first.issueTypeId] };
  const loaded = await loadWorkflows(scoped);
  // The search fallback can return several workflows: use the one that contains this issue's status.
  const workflow = loaded.find((w) => w.statuses.some((s) => s.id === first.statusId)) ?? loaded[0];
  if (!workflow) throw new Error('Could not load the workflow for this issue. Check that FlowGuard has admin scopes.');

  // Fetch only the fields that validators on this workflow care about.
  const requiredFields = [
    ...new Set(
      workflow.transitions.flatMap((t) => t.validators.flatMap((v) => (v.kind === 'requiredField' ? [v.fieldId] : []))),
    ),
  ];
  const issue = requiredFields.length ? (await getIssue(issueKey, requiredFields)) ?? first : first;
  const filledFieldIds = requiredFields.filter((f) => isFilled(issue.fields[f]));

  const ctx = await loadContext(scoped, [workflow], { live: false });
  const available = await getAvailableTransitions(issueKey);
  const result = pathToDone({ workflow, currentStatusId: issue.statusId, filledFieldIds, available, ctx });
  return { ...result, issueKey, workflowName: workflow.name };
}
