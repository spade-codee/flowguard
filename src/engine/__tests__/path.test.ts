import { describe, expect, it } from 'vitest';
import { pathToDone } from '../path';
import { brokenContext, brokenWorkflow } from '../__fixtures__/broken-workflow';

const base = { workflow: brokenWorkflow, ctx: brokenContext, filledFieldIds: [] as string[] };

describe('pathToDone', () => {
  it('says when an issue is already done', () => {
    expect(pathToDone({ ...base, currentStatusId: '6' }).outcome).toBe('already-done');
  });

  it('finds a clear route and flags conditions on later steps', () => {
    const r = pathToDone({
      ...base,
      currentStatusId: '2',
      available: [
        { id: 't2', isAvailable: true },
        { id: 't6', isAvailable: true },
        { id: 't9', isAvailable: true },
      ],
    });
    expect(r.outcome).toBe('clear');
    expect(r.steps.map((s) => s.transitionId)).toEqual(['t2', 't8']);
    expect(r.steps[1].state).toBe('check');
    expect(r.summary).toContain('In Progress → In Review → Done');
  });

  it('explains a ghost transition when no one can finish the issue', () => {
    const r = pathToDone({ ...base, currentStatusId: '4' });
    expect(r.outcome).toBe('no-path');
    expect(r.summary).toContain('qa-leads');
  });

  it('asks for a required field that is not on the screen', () => {
    const r = pathToDone({ ...base, currentStatusId: '5', available: [{ id: 't5', isAvailable: true }] });
    expect(r.steps[0].state).toBe('needs-input');
    expect(r.steps[0].reasons[0]).toContain('Fix Version');
    expect(r.steps[0].reasons[0]).toContain('fill it in on the issue first');
  });

  it('is satisfied once the required field is filled', () => {
    const r = pathToDone({ ...base, currentStatusId: '5', filledFieldIds: ['fixVersions'], available: [{ id: 't5', isAvailable: true }] });
    expect(r.steps[0].state).toBe('ok');
    expect(r.summary).toContain('Nothing is blocking you');
  });

  it('names the condition when Jira hides the only usable route from this user', () => {
    const r = pathToDone({
      ...base,
      currentStatusId: '3',
      available: [
        { id: 't3', isAvailable: true },
        { id: 't8', isAvailable: false },
      ],
    });
    expect(r.outcome).toBe('blocked');
    expect(r.steps[0].transitionName).toBe('Close');
    expect(r.steps[0].reasons[0]).toContain('Administrators');
  });
});
