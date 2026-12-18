import type { Guard, Status, StatusCategory, Transition, TransitionType, Workflow } from './types';

/*
 * Turns the response of Jira's "Bulk get workflows" API (POST /rest/api/3/workflows)
 * into the engine's Workflow type.
 *
 * DAY 2 TASK: run `npm run dump:workflows` against your demo site, look at the real JSON in
 * fixtures/, and adjust the rule keys below if Jira spells them differently. Anything this file
 * does not recognise becomes an "unknown" guard, so a wrong guess shows up as an info finding
 * rather than a false error.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface NormalizeOptions {
  /** screenId -> field ids on that screen (from the screen tabs/fields API). */
  screenFields?: Record<string, string[]>;
  /** fieldId -> display name, for readable messages. */
  fieldNames?: Record<string, string>;
  /** groupId -> group name. */
  groupNames?: Record<string, string>;
  /** roleId -> role name. */
  roleNames?: Record<string, string>;
}

const CONDITION_RESTRICT = ['system:restrict-issue-transition'];
const VALIDATOR_FIELD_REQUIRED = ['system:validate-field-value', 'system:field-required-validator'];
const ACTION_UPDATE_FIELD = ['system:update-field'];
const IGNORED_CONDITIONS = new Set<string>([]);

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

function category(raw: unknown): StatusCategory {
  const v = String(raw ?? '').toUpperCase().replace(/[\s-]/g, '_');
  if (v === 'DONE' || v === 'COMPLETE') return 'DONE';
  if (v === 'IN_PROGRESS' || v === 'INDETERMINATE') return 'IN_PROGRESS';
  return 'TODO';
}

/** Flatten a condition tree. FlowGuard treats nested groups as "all must pass", which is the common case; ANY-groups are marked unknown. */
function flattenConditions(node: Json, out: Json[], unknownOut: string[]): void {
  if (!node) return;
  const op = String(node.operation ?? 'ALL').toUpperCase();
  const rules: Json[] = node.conditions ?? [];
  const groups: Json[] = node.conditionGroups ?? [];
  if (op === 'ANY' && rules.length + groups.length > 1) {
    unknownOut.push('any-of condition group');
    return;
  }
  out.push(...rules);
  for (const g of groups) flattenConditions(g, out, unknownOut);
}

function conditionGuards(rule: Json, opts: NormalizeOptions): Guard[] {
  const key = String(rule.ruleKey ?? '');
  const p = rule.parameters ?? {};
  if (IGNORED_CONDITIONS.has(key)) return [];
  if (CONDITION_RESTRICT.includes(key)) {
    const guards: Guard[] = [];
    const groupIds = list(p.groupIds);
    const roleIds = list(p.roleIds);
    const permissions = list(p.permissionKeys);
    if (groupIds.length) guards.push({ kind: 'group', groupIds, groupNames: groupIds.map((g) => opts.groupNames?.[g] ?? g) });
    if (roleIds.length) guards.push({ kind: 'role', roleIds, roleNames: roleIds.map((r) => opts.roleNames?.[r] ?? r) });
    for (const permission of permissions) guards.push({ kind: 'permission', permission });
    if (guards.length) return guards;
  }
  return [{ kind: 'unknown', ruleKey: key || 'unnamed', role: 'condition' }];
}

function validatorGuards(rule: Json, opts: NormalizeOptions): Guard[] {
  const key = String(rule.ruleKey ?? '');
  const p = rule.parameters ?? {};
  if (VALIDATOR_FIELD_REQUIRED.includes(key)) {
    const fields = list(p.fieldsRequired ?? p.fieldIds ?? p.fieldId);
    if (fields.length && (p.ruleType === undefined || String(p.ruleType) === 'fieldRequired')) {
      return fields.map((fieldId) => ({ kind: 'requiredField', fieldId, fieldName: opts.fieldNames?.[fieldId] }));
    }
  }
  return [{ kind: 'unknown', ruleKey: key || 'unnamed', role: 'validator' }];
}

export function normalizeWorkflows(response: Json, opts: NormalizeOptions = {}): Workflow[] {
  const statusIndex = new Map<string, Status>();
  for (const s of response?.statuses ?? []) {
    const ref = String(s.statusReference ?? s.id);
    statusIndex.set(ref, { id: String(s.id ?? ref), name: String(s.name ?? ref), category: category(s.statusCategory) });
  }
  const resolve = (ref: unknown): string => statusIndex.get(String(ref))?.id ?? String(ref);

  return (response?.workflows ?? []).map((wf: Json): Workflow => {
    const statuses: Status[] = (wf.statuses ?? []).map((s: Json) => {
      const ref = String(s.statusReference ?? s.id);
      return statusIndex.get(ref) ?? { id: ref, name: String(s.name ?? ref), category: category(s.statusCategory) };
    });

    const transitions: Transition[] = (wf.transitions ?? []).map((t: Json): Transition => {
      const type = (String(t.type ?? 'DIRECTED').toUpperCase() as TransitionType);
      const from: string[] = (t.links ?? [])
        .map((l: Json) => l.fromStatusReference)
        .filter((r: unknown) => r !== undefined && r !== null)
        .map(resolve);

      const rawConditions: Json[] = [];
      const unknownGroups: string[] = [];
      flattenConditions(t.conditions, rawConditions, unknownGroups);
      const conditions: Guard[] = [
        ...rawConditions.flatMap((r) => conditionGuards(r, opts)),
        ...unknownGroups.map((ruleKey): Guard => ({ kind: 'unknown', ruleKey, role: 'condition' })),
      ];
      const validators: Guard[] = (t.validators ?? []).flatMap((r: Json) => validatorGuards(r, opts));

      const screenId = t.transitionScreen?.parameters?.screenId ?? t.transitionScreen?.id;
      const screenFieldIds = screenId ? opts.screenFields?.[String(screenId)] ?? [] : null;

      let setsResolution = screenFieldIds?.includes('resolution') ?? false;
      let clearsResolution = false;
      for (const a of t.actions ?? []) {
        if (!ACTION_UPDATE_FIELD.includes(String(a.ruleKey))) continue;
        const p = a.parameters ?? {};
        if (String(p.field ?? p.fieldId) !== 'resolution') continue;
        if (p.value === undefined || p.value === null || String(p.value) === '') clearsResolution = true;
        else setsResolution = true;
      }

      return {
        id: String(t.id),
        name: String(t.name ?? t.id),
        type: type === 'INITIAL' || type === 'GLOBAL' ? type : 'DIRECTED',
        from,
        to: resolve(t.toStatusReference ?? t.to),
        conditions,
        validators,
        screenFieldIds,
        setsResolution,
        clearsResolution,
      };
    });

    return { id: String(wf.id ?? wf.name), name: String(wf.name ?? wf.id), statuses, transitions };
  });
}

/** Screen ids referenced by transitions, so the loader knows which screens to fetch. */
export function screenIdsOf(response: Json): string[] {
  const ids = new Set<string>();
  for (const wf of response?.workflows ?? []) {
    for (const t of wf.transitions ?? []) {
      const id = t.transitionScreen?.parameters?.screenId ?? t.transitionScreen?.id;
      if (id) ids.add(String(id));
    }
  }
  return [...ids];
}

/** Group and role ids used in conditions, so the loader knows what to count. */
export function guardIdsOf(workflows: Workflow[]): { groupIds: string[]; roleIds: string[] } {
  const groupIds = new Set<string>();
  const roleIds = new Set<string>();
  for (const wf of workflows) {
    for (const t of wf.transitions) {
      for (const g of t.conditions) {
        if (g.kind === 'group') g.groupIds.forEach((id) => groupIds.add(id));
        if (g.kind === 'role') g.roleIds.forEach((id) => roleIds.add(id));
      }
    }
  }
  return { groupIds: [...groupIds], roleIds: [...roleIds] };
}
