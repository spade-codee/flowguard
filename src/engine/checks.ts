import {
  START,
  canReach,
  deadReason,
  describeGuard,
  doneStatusIds,
  edgesOf,
  initialStatusIds,
  reachableFrom,
  statusById,
  statusName,
} from './graph';
import type { Finding, ScanContext, ScanResult, Severity, Workflow } from './types';

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const SEVERITY_PENALTY: Record<Severity, number> = { error: 20, warning: 8, info: 2 };

/** Run every check on one workflow and return findings ranked by severity, then by live blast radius. */
export function scanWorkflow(workflow: Workflow, ctx: ScanContext = {}): ScanResult {
  const findings: Finding[] = [];
  const base = { workflowId: workflow.id, workflowName: workflow.name };
  const name = (id: string) => statusName(workflow, id);

  const edges = edgesOf(workflow);
  const starts = initialStatusIds(workflow);
  const done = doneStatusIds(workflow);
  const reachable = reachableFrom([START, ...starts], edges);
  const reachesDone = canReach(done, edges);

  // Edges that can actually be used once guards are taken into account.
  const deadById = new Map<string, string>();
  for (const t of workflow.transitions) {
    const reason = deadReason(t, ctx);
    if (reason) deadById.set(t.id, reason);
  }
  const liveEdges = edges.filter((e) => !deadById.has(e.transition.id));
  const effectivelyReachesDone = canReach(done, liveEdges);

  // 1. No Done status at all.
  if (done.length === 0) {
    findings.push({
      ...base,
      check: 'no-path-to-done',
      severity: 'error',
      title: 'Workflow has no Done status',
      evidence: 'No status in this workflow is in the Done category, so no issue can ever be finished.',
      fix: 'Add a status in the Done category, or move an existing final status into it.',
      statusIds: [],
      transitionIds: [],
    });
  }

  for (const s of workflow.statuses) {
    // 2. Unreachable statuses.
    if (!reachable.has(s.id)) {
      findings.push({
        ...base,
        check: 'unreachable-status',
        severity: 'error',
        title: `"${s.name}" can never be reached`,
        evidence: `No chain of transitions leads from the starting status to "${s.name}".`,
        fix: `Add a transition into "${s.name}", or remove the status from the workflow.`,
        statusIds: [s.id],
        transitionIds: [],
      });
      continue;
    }
    if (s.category === 'DONE' || done.length === 0) continue;

    const outgoing = edges.filter((e) => e.from === s.id);
    // 3. Dead ends.
    if (outgoing.length === 0) {
      findings.push({
        ...base,
        check: 'dead-end',
        severity: 'error',
        title: `"${s.name}" is a dead end`,
        evidence: `"${s.name}" is not a Done status and has no transitions out of it.`,
        fix: `Add a transition from "${s.name}" toward a Done status.`,
        statusIds: [s.id],
        transitionIds: [],
      });
      continue;
    }
    // 4. No path to Done on the diagram.
    if (!reachesDone.has(s.id)) {
      findings.push({
        ...base,
        check: 'no-path-to-done',
        severity: 'error',
        title: `Issues in "${s.name}" can never reach Done`,
        evidence: `Every route out of "${s.name}" leads to statuses that also never reach Done.`,
        fix: `Add a transition from "${s.name}" (or a status after it) into a Done status.`,
        statusIds: [s.id],
        transitionIds: [],
      });
      continue;
    }
    // 5. Effective trap: the diagram says yes, the guards say no.
    if (!effectivelyReachesDone.has(s.id)) {
      const blockedExits = outgoing.filter((e) => deadById.has(e.transition.id));
      const first = blockedExits[0];
      findings.push({
        ...base,
        check: 'effective-trap',
        severity: 'error',
        title: `"${s.name}" is a trap: issues get in but cannot get to Done`,
        evidence: first
          ? `The diagram has a way out, but it is blocked: "${first.transition.name}" ${deadById.get(first.transition.id)}.`
          : `Every route to Done from "${s.name}" passes through a transition nobody can run.`,
        fix: 'Add people to the group or role, or change the condition on the blocked transition.',
        statusIds: [s.id],
        transitionIds: [...new Set(blockedExits.map((e) => e.transition.id))],
      });
    }
  }

  for (const t of workflow.transitions) {
    // 6. Ghost transitions.
    const reason = deadById.get(t.id);
    if (reason) {
      findings.push({
        ...base,
        check: 'ghost-transition',
        severity: 'error',
        title: `"${t.name}" is a ghost transition: nobody can run it`,
        evidence: `It is on the diagram, but ${reason}.`,
        fix: 'Add people to the group or role, or point the condition at a group that is in use.',
        statusIds: t.from.length ? t.from : [],
        transitionIds: [t.id],
      });
    }

    // 7. Hidden requirements: a validator wants a field the transition screen does not show.
    for (const v of t.validators) {
      if (v.kind !== 'requiredField') continue;
      const onScreen = t.screenFieldIds?.includes(v.fieldId) ?? false;
      if (!onScreen) {
        const field = v.fieldName ?? v.fieldId;
        findings.push({
          ...base,
          check: 'hidden-requirement',
          severity: 'warning',
          title: `"${t.name}" fails unless ${field} is already filled in`,
          evidence: t.screenFieldIds === null
            ? `A validator requires ${field}, but the transition has no screen, so users only see an error.`
            : `A validator requires ${field}, but ${field} is not on the transition screen.`,
          fix: `Add ${field} to the transition screen for "${t.name}".`,
          statusIds: t.from,
          transitionIds: [t.id],
        });
      }
    }

    // 8. Guards FlowGuard cannot evaluate: reported honestly, never guessed.
    const unknown = [...t.conditions, ...t.validators].filter((g) => g.kind === 'unknown');
    if (unknown.length > 0) {
      findings.push({
        ...base,
        check: 'unknown-guard',
        severity: 'info',
        title: `"${t.name}" has rules FlowGuard cannot check`,
        evidence: unknown.map(describeGuard).join('; ') + '.',
        fix: 'Review these rules by hand; they usually come from a third-party app.',
        statusIds: t.from,
        transitionIds: [t.id],
      });
    }

    // 9. Resolution hygiene.
    const target = statusById(workflow, t.to);
    const entersDone = target?.category === 'DONE';
    const leavesFromDone = t.from.some((f) => statusById(workflow, f)?.category === 'DONE');
    const fromNonDone = t.type === 'GLOBAL' || t.from.some((f) => statusById(workflow, f)?.category !== 'DONE');
    if (entersDone && fromNonDone && !t.setsResolution) {
      findings.push({
        ...base,
        check: 'resolution-not-set',
        severity: 'warning',
        title: `"${t.name}" finishes issues without setting Resolution`,
        evidence: `Issues moved to "${name(t.to)}" keep an empty Resolution, so filters and reports still count them as unresolved.`,
        fix: `Add a post function that sets Resolution, or put Resolution on the "${t.name}" screen.`,
        statusIds: [t.to],
        transitionIds: [t.id],
        affectedIssues: ctx.unresolvedDoneCount,
      });
    }
    if (leavesFromDone && !entersDone && !t.clearsResolution) {
      findings.push({
        ...base,
        check: 'resolution-not-cleared',
        severity: 'warning',
        title: `"${t.name}" reopens issues but leaves them resolved`,
        evidence: `Moving out of Done keeps the old Resolution, so reopened issues are hidden from "unresolved" filters.`,
        fix: `Add a post function to "${t.name}" that clears Resolution.`,
        statusIds: [t.to],
        transitionIds: [t.id],
        // Not every issue in the target status was reopened, so never count them all.
        affectedIssues: ctx.resolvedNotDoneCount ?? 0,
      });
    }
  }

  // 10. Board blind spots.
  if (ctx.boardMappedStatusIds) {
    const mapped = new Set(ctx.boardMappedStatusIds);
    for (const s of workflow.statuses) {
      if (!mapped.has(s.id) && reachable.has(s.id)) {
        findings.push({
          ...base,
          check: 'board-blind-spot',
          severity: 'warning',
          title: `"${s.name}" is missing from the board`,
          evidence: `No board column holds "${s.name}", so issues in it disappear from the board.`,
          fix: `Map "${s.name}" to a column in the board settings.`,
          statusIds: [s.id],
          transitionIds: [],
        });
      }
    }
  }

  // 11. Two buttons with the same name from one status.
  for (const s of workflow.statuses) {
    const names = new Map<string, string[]>();
    for (const e of edges.filter((x) => x.from === s.id)) {
      const key = e.transition.name.trim().toLowerCase();
      names.set(key, [...new Set([...(names.get(key) ?? []), e.transition.id])]);
    }
    for (const ids of names.values()) {
      if (ids.length > 1) {
        const label = workflow.transitions.find((t) => t.id === ids[0])!.name;
        findings.push({
          ...base,
          check: 'duplicate-transition-name',
          severity: 'info',
          title: `Two "${label}" buttons in "${s.name}"`,
          evidence: `${ids.length} transitions named "${label}" leave "${s.name}" for different statuses.`,
          fix: 'Rename them so users can tell them apart.',
          statusIds: [s.id],
          transitionIds: ids,
        });
      }
    }
  }

  // Blast radius from live issue counts.
  const counts = ctx.issueCountsByStatus;
  if (counts) {
    for (const f of findings) {
      if (f.affectedIssues === undefined && f.statusIds.length > 0) {
        f.affectedIssues = f.statusIds.reduce((sum, id) => sum + (counts[id] ?? 0), 0);
      }
    }
  }

  findings.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (b.affectedIssues ?? 0) - (a.affectedIssues ?? 0),
  );
  const penalty = findings.reduce((sum, f) => sum + SEVERITY_PENALTY[f.severity], 0);
  return { ...base, score: Math.max(0, 100 - penalty), findings };
}
