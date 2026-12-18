// Saves the raw "Bulk get workflows" response for a project to fixtures/, so you can
// check the real rule keys against src/engine/normalize.ts (day 2 task).
//   npm run dump:workflows
import { writeFileSync } from 'node:fs';
import { jira } from './jira.mjs';

const projectKey = process.env.PROJECT_KEY ?? 'SCRUM';
const project = await jira('GET', `/rest/api/3/project/${projectKey}`);
const body = {
  projectAndIssueTypes: project.issueTypes.map((t) => ({ projectId: project.id, issueTypeId: t.id })),
};
const workflows = await jira('POST', '/rest/api/3/workflows', body);
const file = `fixtures/workflows-${projectKey}.json`;
writeFileSync(file, JSON.stringify(workflows, null, 2));

const ruleKeys = new Set();
for (const wf of workflows.workflows ?? []) {
  for (const t of wf.transitions ?? []) {
    const walk = (node) => {
      if (!node) return;
      (node.conditions ?? []).forEach((c) => ruleKeys.add(`condition  ${c.ruleKey}`));
      (node.conditionGroups ?? []).forEach(walk);
    };
    walk(t.conditions);
    (t.validators ?? []).forEach((v) => ruleKeys.add(`validator  ${v.ruleKey}`));
    (t.actions ?? []).forEach((a) => ruleKeys.add(`action     ${a.ruleKey}`));
  }
}
console.log(`Saved ${(workflows.workflows ?? []).length} workflow(s) to ${file}`);
console.log('Rule keys found (compare with src/engine/normalize.ts):');
[...ruleKeys].sort().forEach((k) => console.log('  ' + k));
