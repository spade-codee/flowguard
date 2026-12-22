// FlowGuard engine: core types.
// The engine is pure and deterministic. It never calls Jira and never calls an LLM.
// Loaders turn Jira's JSON into these types; the engine turns these into findings.

export type StatusCategory = 'TODO' | 'IN_PROGRESS' | 'DONE';

export interface Status {
  id: string;
  name: string;
  category: StatusCategory;
}

/** A guard is anything that can stop a transition from being run or from succeeding. */
export type Guard =
  // Condition: only members of at least one of these groups may run the transition.
  | { kind: 'group'; groupIds: string[]; groupNames?: string[] }
  // Condition: only people in at least one of these project roles may run it.
  | { kind: 'role'; roleIds: string[]; roleNames?: string[] }
  // Condition: only people with this project permission may run it.
  | { kind: 'permission'; permission: string }
  // Validator: the field must have a value when the transition runs.
  | { kind: 'requiredField'; fieldId: string; fieldName?: string }
  // Anything we cannot evaluate (third-party apps, scripts). Reported, never guessed.
  | { kind: 'unknown'; ruleKey: string; role: 'condition' | 'validator' };

export type TransitionType = 'INITIAL' | 'GLOBAL' | 'DIRECTED';

export interface Transition {
  id: string;
  name: string;
  type: TransitionType;
  /** Source status ids. Empty for INITIAL and for GLOBAL ("from any status"). */
  from: string[];
  to: string;
  conditions: Guard[];
  validators: Guard[];
  /** Field ids on the transition screen; null means the transition has no screen. */
  screenFieldIds: string[] | null;
  /** True if a post function sets Resolution, or Resolution is on the screen. */
  setsResolution: boolean;
  /** True if a post function clears Resolution. */
  clearsResolution: boolean;
}

export interface Workflow {
  id: string;
  name: string;
  statuses: Status[];
  transitions: Transition[];
}

/**
 * Live context gathered from Jira. Every field is optional so the engine still
 * works (with fewer checks) when a call fails or a scope is missing.
 */
export interface ScanContext {
  /** groupId -> member count. A group missing from this map is treated as unknown. */
  groupMemberCounts?: Record<string, number>;
  /** Group ids that no longer exist. */
  deletedGroupIds?: string[];
  /** roleId -> number of actors in that role, summed over the projects using the workflow. */
  roleActorCounts?: Record<string, number>;
  /** statusId -> open issues currently in that status (across projects using the workflow). */
  issueCountsByStatus?: Record<string, number>;
  /** Issues in a Done-category status with no resolution. */
  unresolvedDoneCount?: number;
  /** Issues outside Done that still carry a resolution (reopened without clearing it). */
  resolvedNotDoneCount?: number;
  /** Status ids mapped to a column on at least one board of the projects using the workflow. undefined = no board data. */
  boardMappedStatusIds?: string[];
  /** Project keys using this workflow, for display. */
  projectKeys?: string[];
}

export type Severity = 'error' | 'warning' | 'info';

export type CheckId =
  | 'unreachable-status'
  | 'dead-end'
  | 'no-path-to-done'
  | 'ghost-transition'
  | 'effective-trap'
  | 'hidden-requirement'
  | 'unknown-guard'
  | 'resolution-not-set'
  | 'resolution-not-cleared'
  | 'board-blind-spot'
  | 'duplicate-transition-name';

export interface Finding {
  check: CheckId;
  severity: Severity;
  workflowId: string;
  workflowName: string;
  title: string;
  /** Plain-English evidence: the exact rule, group, field or path. */
  evidence: string;
  /** One-line suggested fix. */
  fix: string;
  statusIds: string[];
  transitionIds: string[];
  /** Open issues affected right now (sum over statusIds), when known. */
  affectedIssues?: number;
}

export interface ScanResult {
  workflowId: string;
  workflowName: string;
  /** 0..100. 100 means no findings. */
  score: number;
  findings: Finding[];
}
