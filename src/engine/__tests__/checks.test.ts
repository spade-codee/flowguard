import { describe, expect, it } from 'vitest';
import { scanWorkflow } from '../checks';
import type { Workflow } from '../types';
import { brokenContext, brokenWorkflow } from '../sample';

const result = scanWorkflow(brokenWorkflow, brokenContext);
const find = (check: string, statusOrTransition?: string) =>
  result.findings.filter(
    (f) =>
      f.check === check &&
      (!statusOrTransition || f.statusIds.includes(statusOrTransition) || f.transitionIds.includes(statusOrTransition)),
  );

describe('scanWorkflow on the broken demo workflow', () => {
  it('finds the unreachable status', () => {
    expect(find('unreachable-status', '7')).toHaveLength(1);
  });

  it('finds the dead end', () => {
    expect(find('dead-end', '8')).toHaveLength(1);
  });

  it('finds the ghost transition guarded by an empty group', () => {
    const [f] = find('ghost-transition', 't4');
    expect(f.evidence).toContain('qa-leads');
  });

  it('finds the trap that only guard-aware checking can see', () => {
    const [f] = find('effective-trap', '4');
    expect(f.affectedIssues).toBe(37);
    expect(f.transitionIds).toEqual(['t4']);
  });

  it('does not report the trap as a plain graph fault', () => {
    expect(find('no-path-to-done', '4')).toHaveLength(0);
    expect(find('dead-end', '4')).toHaveLength(0);
  });

  it('finds the hidden requirement', () => {
    const [f] = find('hidden-requirement', 't5');
    expect(f.evidence).toContain('no screen');
  });

  it('finds resolution hygiene problems', () => {
    expect(find('resolution-not-set', 't5')[0].affectedIssues).toBe(212);
    expect(find('resolution-not-set', 't8')).toHaveLength(0);
    expect(find('resolution-not-cleared', 't7')).toHaveLength(1);
    expect(find('resolution-not-cleared', 't7')[0].affectedIssues).toBe(6);
  });

  it('finds the board blind spot but ignores unreachable statuses', () => {
    expect(find('board-blind-spot', '3')).toHaveLength(1);
    expect(find('board-blind-spot', '7')).toHaveLength(0);
  });

  it('finds duplicate button names', () => {
    expect(find('duplicate-transition-name', '2')).toHaveLength(1);
  });

  it('ranks errors first and larger blast radius first within a severity', () => {
    const severities = result.findings.map((f) => f.severity);
    expect(severities.indexOf('warning')).toBeGreaterThan(severities.lastIndexOf('error'));
    expect(result.findings[0].check).toBe('effective-trap');
    expect(result.score).toBeLessThan(50);
  });
});

describe('scanWorkflow edge cases', () => {
  it('treats unknown group sizes as satisfiable (no false alarms)', () => {
    const r = scanWorkflow(brokenWorkflow, { ...brokenContext, groupMemberCounts: {} });
    expect(r.findings.some((f) => f.check === 'ghost-transition')).toBe(false);
    expect(r.findings.some((f) => f.check === 'effective-trap')).toBe(false);
  });

  it('counts a deleted group as empty', () => {
    const r = scanWorkflow(brokenWorkflow, { ...brokenContext, groupMemberCounts: {}, deletedGroupIds: ['g-qa'] });
    expect(r.findings.some((f) => f.check === 'ghost-transition')).toBe(true);
  });

  it('expands global transitions from every status', () => {
    const wf: Workflow = {
      id: 'g',
      name: 'Global',
      statuses: [
        { id: 'a', name: 'Open', category: 'TODO' },
        { id: 'b', name: 'Stuck', category: 'IN_PROGRESS' },
        { id: 'c', name: 'Closed', category: 'DONE' },
      ],
      transitions: [
        { id: 'i', name: 'Create', type: 'INITIAL', from: [], to: 'a', conditions: [], validators: [], screenFieldIds: null, setsResolution: false, clearsResolution: false },
        { id: 'x', name: 'Go', type: 'DIRECTED', from: ['a'], to: 'b', conditions: [], validators: [], screenFieldIds: null, setsResolution: false, clearsResolution: false },
        { id: 'close', name: 'Close', type: 'GLOBAL', from: [], to: 'c', conditions: [], validators: [], screenFieldIds: null, setsResolution: true, clearsResolution: false },
      ],
    };
    const r = scanWorkflow(wf);
    expect(r.findings.filter((f) => f.severity === 'error')).toHaveLength(0);
    expect(r.score).toBe(100);
  });

  it('reports a workflow with no Done status', () => {
    const wf: Workflow = { ...brokenWorkflow, statuses: brokenWorkflow.statuses.map((s) => ({ ...s, category: 'TODO' as const })) };
    expect(scanWorkflow(wf).findings[0].title).toContain('no Done status');
  });
});
