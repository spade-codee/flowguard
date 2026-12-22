import type { ScanContext, Workflow } from './types';

/**
 * A deliberately broken software workflow, mirroring the one you will build on the demo site.
 *
 *   To Do → In Progress → In Review → Waiting for QA → Ready for Release → Done
 *                │              └──── Close (Administrators) ──────────────┘
 *                └→ Blocked (no way out)          Archived (nothing leads here)
 *
 * Planted bugs:
 *  - "QA passed" needs the group qa-leads, which has no members  → ghost transition + trap
 *  - "Release" requires Fix Version but has no screen             → hidden requirement
 *  - "Release" never sets Resolution                              → resolution not set
 *  - "Reopen" never clears Resolution                             → resolution not cleared
 *  - "Blocked" has no exit                                        → dead end
 *  - "Archived" has no way in                                     → unreachable
 *  - "In Review" is not on the board                              → board blind spot
 *  - two "Review" buttons in In Progress                          → duplicate name
 */
export const brokenWorkflow: Workflow = {
  id: 'wf-1',
  name: 'Broken Software Workflow',
  statuses: [
    { id: '1', name: 'To Do', category: 'TODO' },
    { id: '2', name: 'In Progress', category: 'IN_PROGRESS' },
    { id: '3', name: 'In Review', category: 'IN_PROGRESS' },
    { id: '4', name: 'Waiting for QA', category: 'IN_PROGRESS' },
    { id: '5', name: 'Ready for Release', category: 'IN_PROGRESS' },
    { id: '6', name: 'Done', category: 'DONE' },
    { id: '7', name: 'Archived', category: 'TODO' },
    { id: '8', name: 'Blocked', category: 'IN_PROGRESS' },
  ],
  transitions: [
    t('t0', 'Create', 'INITIAL', [], '1'),
    t('t1', 'Start work', 'DIRECTED', ['1'], '2'),
    t('t2', 'Review', 'DIRECTED', ['2'], '3'),
    t('t3', 'Send to QA', 'DIRECTED', ['3'], '4'),
    t('t4', 'QA passed', 'DIRECTED', ['4'], '5', {
      conditions: [{ kind: 'group', groupIds: ['g-qa'], groupNames: ['qa-leads'] }],
    }),
    t('t5', 'Release', 'DIRECTED', ['5'], '6', {
      validators: [{ kind: 'requiredField', fieldId: 'fixVersions', fieldName: 'Fix Version' }],
    }),
    t('t6', 'Block', 'DIRECTED', ['2'], '8'),
    t('t7', 'Reopen', 'DIRECTED', ['6'], '1'),
    t('t8', 'Close', 'DIRECTED', ['3'], '6', {
      conditions: [{ kind: 'role', roleIds: ['10002'], roleNames: ['Administrators'] }],
      setsResolution: true,
    }),
    t('t9', 'Review', 'DIRECTED', ['2'], '4'),
  ],
};

export const brokenContext: ScanContext = {
  groupMemberCounts: { 'g-qa': 0 },
  roleActorCounts: { '10002': 2 },
  issueCountsByStatus: { '1': 20, '2': 12, '3': 9, '4': 37, '5': 4, '8': 5 },
  unresolvedDoneCount: 212,
  resolvedNotDoneCount: 6,
  boardMappedStatusIds: ['1', '2', '4', '5', '6', '8'],
  projectKeys: ['SCRUM'],
};

function t(
  id: string,
  name: string,
  type: 'INITIAL' | 'GLOBAL' | 'DIRECTED',
  from: string[],
  to: string,
  extra: Partial<Workflow['transitions'][number]> = {},
): Workflow['transitions'][number] {
  return {
    id,
    name,
    type,
    from,
    to,
    conditions: [],
    validators: [],
    screenFieldIds: null,
    setsResolution: false,
    clearsResolution: false,
    ...extra,
  };
}
