import { describe, expect, it } from 'vitest';
import { normalizeWorkflows, screenIdsOf, guardIdsOf } from '../normalize';
import { scanWorkflow } from '../checks';

// Shaped like a Bulk get workflows response. Replace with a real dump from your site on day 2.
const sample = {
  statuses: [
    { id: '10000', name: 'To Do', statusCategory: 'TODO', statusReference: '10000' },
    { id: '10001', name: 'In Progress', statusCategory: 'IN_PROGRESS', statusReference: '10001' },
    { id: '10002', name: 'Done', statusCategory: 'DONE', statusReference: '10002' },
  ],
  workflows: [
    {
      id: 'b9ff2384-d3b6-4d4e-9509-3ee19f607168',
      name: 'Sample workflow',
      statuses: [{ statusReference: '10000' }, { statusReference: '10001' }, { statusReference: '10002' }],
      transitions: [
        { id: '1', name: 'Create', type: 'INITIAL', toStatusReference: '10000', links: [] },
        { id: '11', name: 'Start', type: 'DIRECTED', toStatusReference: '10001', links: [{ fromStatusReference: '10000' }] },
        {
          id: '21',
          name: 'Finish',
          type: 'DIRECTED',
          toStatusReference: '10002',
          links: [{ fromStatusReference: '10001' }],
          conditions: {
            operation: 'ALL',
            conditions: [{ ruleKey: 'system:restrict-issue-transition', parameters: { groupIds: 'g-1' } }],
          },
          validators: [
            { ruleKey: 'system:validate-field-value', parameters: { ruleType: 'fieldRequired', fieldsRequired: 'fixVersions' } },
            { ruleKey: 'connect:some-vendor-validator', parameters: {} },
          ],
          transitionScreen: { ruleKey: 'system:transition-screen', parameters: { screenId: '3' } },
          actions: [{ ruleKey: 'system:update-field', parameters: { field: 'resolution', value: '10000' } }],
        },
        {
          id: '31',
          name: 'Reopen',
          type: 'GLOBAL',
          toStatusReference: '10000',
          links: [],
          actions: [{ ruleKey: 'system:update-field', parameters: { field: 'resolution', value: '' } }],
        },
      ],
    },
  ],
};

describe('normalizeWorkflows', () => {
  const [wf] = normalizeWorkflows(sample, {
    screenFields: { '3': ['fixVersions', 'comment'] },
    fieldNames: { fixVersions: 'Fix Version' },
    groupNames: { 'g-1': 'release-managers' },
  });

  it('maps statuses and categories', () => {
    expect(wf.statuses.map((s) => s.category)).toEqual(['TODO', 'IN_PROGRESS', 'DONE']);
  });

  it('maps transitions, guards, screens and resolution handling', () => {
    const finish = wf.transitions.find((t) => t.id === '21')!;
    expect(finish.from).toEqual(['10001']);
    expect(finish.conditions[0]).toMatchObject({ kind: 'group', groupNames: ['release-managers'] });
    expect(finish.validators[0]).toMatchObject({ kind: 'requiredField', fieldName: 'Fix Version' });
    expect(finish.validators[1]).toMatchObject({ kind: 'unknown', role: 'validator' });
    expect(finish.screenFieldIds).toEqual(['fixVersions', 'comment']);
    expect(finish.setsResolution).toBe(true);

    const reopen = wf.transitions.find((t) => t.id === '31')!;
    expect(reopen.type).toBe('GLOBAL');
    expect(reopen.clearsResolution).toBe(true);
  });

  it('lists the screens and groups the loader must fetch', () => {
    expect(screenIdsOf(sample)).toEqual(['3']);
    expect(guardIdsOf([wf]).groupIds).toEqual(['g-1']);
  });

  it('produces a workflow the engine can scan end to end', () => {
    const r = scanWorkflow(wf, { groupMemberCounts: { 'g-1': 0 } });
    expect(r.findings.some((f) => f.check === 'effective-trap')).toBe(true);
    expect(r.findings.some((f) => f.check === 'unknown-guard')).toBe(true);
  });
});
