import type { Guard, ScanContext, Status, Transition, Workflow } from './types';

/** A concrete edge between two statuses, after expanding global transitions. */
export interface Edge {
  from: string;
  to: string;
  transition: Transition;
}

export const START = '__start__';

/** Expand transitions into concrete edges. GLOBAL transitions leave every status except their target. */
export function edgesOf(workflow: Workflow): Edge[] {
  const edges: Edge[] = [];
  for (const t of workflow.transitions) {
    if (t.type === 'INITIAL') {
      edges.push({ from: START, to: t.to, transition: t });
    } else if (t.type === 'GLOBAL' || t.from.length === 0) {
      for (const s of workflow.statuses) {
        if (s.id !== t.to) edges.push({ from: s.id, to: t.to, transition: t });
      }
    } else {
      for (const f of t.from) edges.push({ from: f, to: t.to, transition: t });
    }
  }
  return edges;
}

export function initialStatusIds(workflow: Workflow): string[] {
  const initial = workflow.transitions.filter((t) => t.type === 'INITIAL').map((t) => t.to);
  if (initial.length > 0) return [...new Set(initial)];
  return workflow.statuses.length > 0 ? [workflow.statuses[0].id] : [];
}

/** Breadth-first reachability from a set of start nodes. */
export function reachableFrom(starts: string[], edges: Edge[]): Set<string> {
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  const seen = new Set<string>(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const next of out.get(node) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/** Statuses from which at least one of the targets can be reached (reverse reachability). */
export function canReach(targets: string[], edges: Edge[]): Set<string> {
  const reversed = edges.map((e) => ({ ...e, from: e.to, to: e.from }));
  return reachableFrom(targets, reversed);
}

export function doneStatusIds(workflow: Workflow): string[] {
  return workflow.statuses.filter((s) => s.category === 'DONE').map((s) => s.id);
}

export function statusName(workflow: Workflow, id: string): string {
  return workflow.statuses.find((s) => s.id === id)?.name ?? id;
}

export function statusById(workflow: Workflow, id: string): Status | undefined {
  return workflow.statuses.find((s) => s.id === id);
}

/**
 * Why a condition can never pass, or null if it might pass.
 * Unknown data never counts as "impossible": FlowGuard only reports what it can prove.
 */
export function impossibleConditionReason(guard: Guard, ctx: ScanContext): string | null {
  if (guard.kind === 'group') {
    const counts = ctx.groupMemberCounts ?? {};
    const deleted = new Set(ctx.deletedGroupIds ?? []);
    const allDead = guard.groupIds.every((g) => deleted.has(g) || counts[g] === 0);
    if (guard.groupIds.length > 0 && allDead) {
      const names = guard.groupNames?.length ? guard.groupNames.join(', ') : guard.groupIds.join(', ');
      return `only members of ${names} may run it, and ${guard.groupIds.length > 1 ? 'those groups have' : 'that group has'} no members`;
    }
  }
  if (guard.kind === 'role') {
    const counts = ctx.roleActorCounts ?? {};
    const allEmpty = guard.roleIds.every((r) => counts[r] === 0);
    if (guard.roleIds.length > 0 && allEmpty) {
      const names = guard.roleNames?.length ? guard.roleNames.join(', ') : guard.roleIds.join(', ');
      return `only people in the project role ${names} may run it, and nobody is in that role`;
    }
  }
  return null;
}

/** A transition is "dead" when one of its conditions (all must pass) can never pass. */
export function deadReason(t: Transition, ctx: ScanContext): string | null {
  for (const g of t.conditions) {
    const reason = impossibleConditionReason(g, ctx);
    if (reason) return reason;
  }
  return null;
}

export function describeGuard(g: Guard): string {
  switch (g.kind) {
    case 'group':
      return `only members of ${(g.groupNames?.length ? g.groupNames : g.groupIds).join(' or ')}`;
    case 'role':
      return `only the project role ${(g.roleNames?.length ? g.roleNames : g.roleIds).join(' or ')}`;
    case 'permission':
      return `only people with the "${g.permission}" permission`;
    case 'requiredField':
      return `${g.fieldName ?? g.fieldId} must be filled in`;
    case 'unknown':
      return `a ${g.role} FlowGuard cannot evaluate (${g.ruleKey})`;
  }
}
