import api, { route } from '@forge/api';
import { normalizeWorkflows, screenIdsOf, guardIdsOf, type ScanContext, type Workflow } from '../engine';

/*
 * Everything that talks to Jira lives here. Config is read "as the app" (needs admin scopes);
 * the per-issue transition list is read "as the user", because Jira filters it for that person.
 * Every call is wrapped so a missing scope or a failing endpoint degrades to "unknown" data,
 * and the engine then simply skips the checks it cannot prove.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

async function getJson(path: ReturnType<typeof route>, asUser = false): Promise<Json | null> {
  try {
    const client = asUser ? api.asUser() : api.asApp();
    const res = await client.requestJira(path, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      console.warn(`GET failed ${res.status}`, await res.text());
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn('GET threw', e);
    return null;
  }
}

async function postJson(path: ReturnType<typeof route>, body: unknown): Promise<Json | null> {
  try {
    const res = await api.asApp().requestJira(path, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn(`POST failed ${res.status}`, await res.text());
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn('POST threw', e);
    return null;
  }
}

export interface ProjectInfo {
  id: string;
  key: string;
  name: string;
  issueTypeIds: string[];
}

export async function listProjects(): Promise<{ key: string; name: string }[]> {
  const data = await getJson(route`/rest/api/3/project/search?maxResults=100&typeKey=software`);
  return (data?.values ?? []).map((p: Json) => ({ key: p.key, name: p.name }));
}

export async function getProject(projectKey: string): Promise<ProjectInfo | null> {
  const p = await getJson(route`/rest/api/3/project/${projectKey}`);
  if (!p) return null;
  return { id: String(p.id), key: p.key, name: p.name, issueTypeIds: (p.issueTypes ?? []).map((t: Json) => String(t.id)) };
}

/** Raw Bulk get workflows response for every issue type in a project (deduplicated by Jira). */
export async function getRawWorkflows(project: ProjectInfo): Promise<Json | null> {
  return postJson(route`/rest/api/3/workflows`, {
    projectAndIssueTypes: project.issueTypeIds.map((issueTypeId) => ({ projectId: project.id, issueTypeId })),
  });
}

async function getScreenFields(screenId: string): Promise<{ id: string; name: string }[]> {
  const tabs = await getJson(route`/rest/api/3/screens/${screenId}/tabs`);
  const fields: { id: string; name: string }[] = [];
  for (const tab of tabs ?? []) {
    const tabFields = await getJson(route`/rest/api/3/screens/${screenId}/tabs/${String(tab.id)}/fields`);
    for (const f of tabFields ?? []) fields.push({ id: String(f.id), name: String(f.name ?? f.id) });
  }
  return fields;
}

export async function countJql(jql: string): Promise<number | undefined> {
  const data = await postJson(route`/rest/api/3/search/approximate-count`, { jql });
  return typeof data?.count === 'number' ? data.count : undefined;
}

/** Fallback when Bulk get workflows is refused: search active workflows with their transitions. */
async function searchRawWorkflows(): Promise<Json | null> {
  const data = await getJson(route`/rest/api/3/workflows/search?expand=values.transitions&isActive=true&maxResults=50`);
  if (!data?.values) return null;
  return { statuses: data.statuses ?? [], workflows: data.values };
}

/** Load workflows for a project and normalise them into engine types. */
export async function loadWorkflows(project: ProjectInfo): Promise<Workflow[]> {
  let raw = await getRawWorkflows(project);
  if (!raw?.workflows?.length) {
    console.warn('Bulk get workflows returned nothing; falling back to workflow search');
    raw = await searchRawWorkflows();
  }
  if (!raw?.workflows?.length) return [];
  const screenFields: Record<string, string[]> = {};
  const fieldNames: Record<string, string> = {
    fixVersions: 'Fix Version',
    resolution: 'Resolution',
    assignee: 'Assignee',
    duedate: 'Due date',
  };
  const screenIds = screenIdsOf(raw);
  const screens = await Promise.all(screenIds.map((id) => getScreenFields(id)));
  screenIds.forEach((screenId, i) => {
    screenFields[screenId] = screens[i].map((f) => f.id);
    for (const f of screens[i]) fieldNames[f.id] = f.name;
  });
  return normalizeWorkflows(raw, { screenFields, fieldNames });
}

/** Gather the live context the guard-aware checks need. */
export async function loadContext(project: ProjectInfo, workflows: Workflow[], opts: { live?: boolean } = {}): Promise<ScanContext> {
  const live = opts.live ?? true;
  const { groupIds, roleIds } = guardIdsOf(workflows);
  const ctx: ScanContext = { groupMemberCounts: {}, deletedGroupIds: [], roleActorCounts: {}, issueCountsByStatus: {}, projectKeys: [project.key] };

  await Promise.all(
    groupIds.map(async (groupId) => {
      try {
        const res = await api.asApp().requestJira(route`/rest/api/3/group/member?groupId=${groupId}&maxResults=1`, {
          headers: { Accept: 'application/json' },
        });
        if (res.status === 404) ctx.deletedGroupIds!.push(groupId);
        else if (res.ok) ctx.groupMemberCounts![groupId] = (await res.json()).total ?? 0;
      } catch (e) {
        console.warn('group lookup failed', groupId, e);
      }
    }),
  );

  await Promise.all(
    roleIds.map(async (roleId) => {
      const role = await getJson(route`/rest/api/3/project/${project.key}/role/${roleId}`);
      if (role) ctx.roleActorCounts![roleId] = (role.actors ?? []).length;
    }),
  );

  // The issue panel only needs guard data; skip the slower live counts there.
  if (!live) return ctx;

  const statusIds = new Set(workflows.flatMap((w) => w.statuses.map((s) => s.id)));
  const ids = [...statusIds];
  const [counts, unresolvedDone, resolvedNotDone] = await Promise.all([
    Promise.all(ids.map((statusId) => countJql(`project = "${project.key}" AND status = ${statusId}`))),
    countJql(`project = "${project.key}" AND statusCategory = Done AND resolution IS EMPTY`),
    countJql(`project = "${project.key}" AND statusCategory != Done AND resolution IS NOT EMPTY`),
  ]);
  ids.forEach((statusId, i) => {
    if (counts[i] !== undefined) ctx.issueCountsByStatus![statusId] = counts[i]!;
  });
  ctx.unresolvedDoneCount = unresolvedDone;
  ctx.resolvedNotDoneCount = resolvedNotDone;

  // Board columns (Jira Software). If there are no boards, the board check is skipped.
  const boards = await getJson(route`/rest/agile/1.0/board?projectKeyOrId=${project.key}`);
  if (boards?.values?.length) {
    const mapped = new Set<string>();
    const configs = await Promise.all(
      boards.values.map((b: Json) => getJson(route`/rest/agile/1.0/board/${String(b.id)}/configuration`)),
    );
    for (const config of configs) {
      for (const col of config?.columnConfig?.columns ?? []) {
        for (const s of col.statuses ?? []) mapped.add(String(s.id));
      }
    }
    ctx.boardMappedStatusIds = [...mapped];
  }
  return ctx;
}

export interface IssueSnapshot {
  key: string;
  statusId: string;
  issueTypeId: string;
  projectId: string;
  projectKey: string;
  fields: Record<string, unknown>;
}

export async function getIssue(issueKey: string, extraFields: string[]): Promise<IssueSnapshot | null> {
  const fields = ['status', 'issuetype', 'project', ...extraFields].join(',');
  const issue = await getJson(route`/rest/api/3/issue/${issueKey}?fields=${fields}`, true);
  if (!issue) return null;
  return {
    key: issue.key,
    statusId: String(issue.fields.status.id),
    issueTypeId: String(issue.fields.issuetype.id),
    projectId: String(issue.fields.project.id),
    projectKey: String(issue.fields.project.key),
    fields: issue.fields,
  };
}

/** Jira's own answer to "which transitions can this user run on this issue right now". */
export async function getAvailableTransitions(issueKey: string): Promise<{ id: string; isAvailable: boolean }[] | undefined> {
  const data = await getJson(route`/rest/api/3/issue/${issueKey}/transitions?includeUnavailableTransitions=true`, true);
  if (!data) return undefined;
  return (data.transitions ?? []).map((t: Json) => ({ id: String(t.id), isAvailable: t.isAvailable !== false }));
}

export function isFilled(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}
