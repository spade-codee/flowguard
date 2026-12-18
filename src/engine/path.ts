import { deadReason, describeGuard, doneStatusIds, edgesOf, statusById, statusName, type Edge } from './graph';
import type { ScanContext, Workflow } from './types';

/** What Jira says about one transition for this user and this issue (GET .../transitions?includeUnavailableTransitions=true). */
export interface JiraTransitionAvailability {
  id: string;
  isAvailable: boolean;
}

export type StepState = 'ok' | 'blocked' | 'needs-input' | 'check';

export interface PathStep {
  transitionId: string;
  transitionName: string;
  fromStatus: string;
  toStatus: string;
  state: StepState;
  reasons: string[];
}

export interface PathResult {
  outcome: 'already-done' | 'clear' | 'blocked' | 'no-path';
  summary: string;
  steps: PathStep[];
}

export interface PathInput {
  workflow: Workflow;
  currentStatusId: string;
  /** Field ids that currently hold a value on the issue. */
  filledFieldIds: string[];
  /** Jira's own view of which transitions this user can run now. Omit if unknown. */
  available?: JiraTransitionAvailability[];
  ctx?: ScanContext;
}

function shortestPath(start: string, targets: Set<string>, edges: Edge[], firstStep?: (e: Edge) => boolean): Edge[] | null {
  const prev = new Map<string, Edge>();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const node = queue.shift()!;
    if (targets.has(node) && node !== start) {
      const path: Edge[] = [];
      let cur = node;
      while (cur !== start) {
        const e = prev.get(cur)!;
        path.unshift(e);
        cur = e.from;
      }
      return path;
    }
    for (const e of edges) {
      if (e.from !== node || seen.has(e.to)) continue;
      if (node === start && firstStep && !firstStep(e)) continue;
      seen.add(e.to);
      prev.set(e.to, e);
      queue.push(e.to);
    }
  }
  return null;
}

/** Explain the shortest route from an issue's current status to Done, and what blocks each step. */
export function pathToDone(input: PathInput): PathResult {
  const { workflow, currentStatusId, filledFieldIds, available, ctx = {} } = input;
  const name = (id: string) => statusName(workflow, id);
  const current = statusById(workflow, currentStatusId);

  if (current?.category === 'DONE') {
    return { outcome: 'already-done', summary: `This issue is already in "${current.name}", a Done status.`, steps: [] };
  }

  const done = new Set(doneStatusIds(workflow));
  const allEdges = edgesOf(workflow);
  const liveEdges = allEdges.filter((e) => !deadReason(e.transition, ctx));
  const availability = new Map((available ?? []).map((a) => [a.id, a.isAvailable]));
  const usableNow = (e: Edge) => (available ? availability.get(e.transition.id) === true : true);

  // Prefer a route whose first step this user can actually take; fall back to any live route.
  const path =
    shortestPath(currentStatusId, done, liveEdges, usableNow) ?? shortestPath(currentStatusId, done, liveEdges);

  if (!path) {
    const onDiagram = shortestPath(currentStatusId, done, allEdges);
    if (onDiagram) {
      const ghost = onDiagram.find((e) => deadReason(e.transition, ctx));
      return {
        outcome: 'no-path',
        summary: `No one can finish this issue from "${name(currentStatusId)}". "${ghost!.transition.name}" is on the diagram, but ${deadReason(ghost!.transition, ctx)}. Ask a Jira admin to fix the workflow.`,
        steps: [],
      };
    }
    return {
      outcome: 'no-path',
      summary: `The workflow has no route from "${name(currentStatusId)}" to a Done status. Ask a Jira admin to add one.`,
      steps: [],
    };
  }

  const filled = new Set(filledFieldIds);
  const steps: PathStep[] = path.map((e, i) => {
    const t = e.transition;
    const reasons: string[] = [];
    let state: StepState = 'ok';

    if (i === 0 && available) {
      const status = availability.get(t.id);
      if (status !== true) {
        state = 'blocked';
        const conditions = t.conditions.map(describeGuard);
        reasons.push(
          conditions.length
            ? `You can't run this yet: ${conditions.join('; ')}.`
            : status === undefined
              ? 'Jira hides this transition from you (often a "hide from user" rule or a missing Transition Issues permission).'
              : 'Jira says a condition on this transition fails for you.',
        );
      }
    } else if (t.conditions.length > 0) {
      state = 'check';
      reasons.push(`Allowed for ${t.conditions.map(describeGuard).join('; ')}.`);
    }

    for (const v of t.validators) {
      if (v.kind !== 'requiredField' || filled.has(v.fieldId)) continue;
      const field = v.fieldName ?? v.fieldId;
      const onScreen = t.screenFieldIds?.includes(v.fieldId) ?? false;
      if (state === 'ok' || state === 'check') state = 'needs-input';
      reasons.push(
        onScreen
          ? `${field} is required; you will be asked for it when you click "${t.name}".`
          : `${field} is required but not on the transition screen: fill it in on the issue first.`,
      );
    }

    return { transitionId: t.id, transitionName: t.name, fromStatus: name(e.from), toStatus: name(e.to), state, reasons };
  });

  const blocked = steps.find((s) => s.state === 'blocked');
  const needsInput = steps.find((s) => s.state === 'needs-input');
  const route = [name(currentStatusId), ...path.map((e) => name(e.to))].join(' → ');
  if (blocked) {
    return { outcome: 'blocked', summary: `Route to Done: ${route}. Blocked at "${blocked.transitionName}": ${blocked.reasons[0]}`, steps };
  }
  if (needsInput) {
    return { outcome: 'clear', summary: `Route to Done: ${route}. Before "${needsInput.transitionName}": ${needsInput.reasons[0]}`, steps };
  }
  return { outcome: 'clear', summary: `Route to Done: ${route}. Nothing is blocking you.`, steps };
}
