// Creates demo issues and walks each one through the transitions named in scripts/seed-plan.json,
// so the numbers in your demo video are real and repeatable.
//   npm run seed
import { readFileSync } from 'node:fs';
import { jira } from './jira.mjs';

const projectKey = process.env.PROJECT_KEY ?? 'SCRUM';
const plan = JSON.parse(readFileSync('scripts/seed-plan.json', 'utf8'));
let created = 0;

for (const group of plan.groups) {
  for (let i = 1; i <= group.count; i++) {
    const issue = await jira('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: projectKey },
        issuetype: { name: plan.issueType },
        summary: `${group.summary} #${i}`,
      },
    });
    for (const name of group.path) {
      const { transitions } = await jira('GET', `/rest/api/3/issue/${issue.key}/transitions`);
      const t = transitions.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!t) {
        console.warn(`${issue.key}: no transition "${name}" available, stopping this issue here.`);
        break;
      }
      await jira('POST', `/rest/api/3/issue/${issue.key}/transitions`, { transition: { id: t.id } });
    }
    created++;
    process.stdout.write(`\rCreated ${created} issues`);
  }
}
console.log('\nDone.');
