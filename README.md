# FlowGuard

[![CI](https://github.com/spade-codee/flowguard/actions/workflows/ci.yml/badge.svg)](https://github.com/spade-codee/flowguard/actions/workflows/ci.yml)

**A linter checks the drawing. FlowGuard checks what your real people can actually do with your real issues.**

FlowGuard is a Forge app for Jira that model-checks workflows *with their guards*: conditions, validators,
groups, project roles, transition screens and board columns. It finds the bugs a diagram-only check misses,
ranks them by how many live issues they hurt, and tells any user why their issue is stuck.

Built for Atlassian Codegeist 2026 · Category: Apps for Software Teams · Bonus: Best Agents (Rovo).

## Three surfaces, one engine

| Surface | Forge module | What it does |
| --- | --- | --- |
| Workflow health | `jira:adminPage` | Scans a project's workflows; findings ranked by blast radius, with evidence, a fix and a JQL link |
| Path to Done | `jira:issuePanel` | Shortest route from the issue's status to Done, and what blocks each step for this user |
| FlowGuard agent | `rovo:agent` + 2 actions | "Why can't I move SCRUM-42 to Done?" and "Audit project SCRUM", answered only from engine facts |

## What it detects

| Check | Severity |
| --- | --- |
| Ghost transition: its condition needs an empty or deleted group, or an empty project role | error |
| Effective trap: the diagram has a way to Done, but every route is blocked by a ghost transition | error |
| Unreachable status, dead end, no path to Done, no Done status at all | error |
| Hidden requirement: a validator needs a field that is not on the transition screen | warning |
| Resolution not set when finishing, or not cleared when reopening | warning |
| Board blind spot: a status mapped to no board column | warning |
| Rules FlowGuard cannot evaluate (third-party apps), reported honestly | info |
| Two buttons with the same name from one status | info |

The engine (`src/engine`) is pure TypeScript with no Jira or AI calls, and is covered by unit tests.
It only reports what it can prove: unknown data never becomes a finding.

## Project layout

```
manifest.yml              Forge modules, Rovo agent, actions, scopes
src/engine/               the checker: types, graph, checks, path to Done, Jira JSON normaliser, tests
src/jira/loader.ts        all Jira REST calls (as app for config, as user for transitions)
src/service.ts            shared logic for every surface; scan cache in Forge storage
src/index.ts              resolvers + Rovo action handlers
src/frontend/admin.jsx    admin page (UI Kit)
src/frontend/panel.jsx    issue panel (UI Kit)
scripts/                  local helpers: dump real workflow JSON, seed demo issues
```

## Setup on Windows

**Fast path:** one command does everything below and stops only where you type your Atlassian login:

```
cd $HOME\Desktop\FlowGuard
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

It is safe to run again; finished steps are skipped. When everything works, `powershell -ExecutionPolicy Bypass -File .\release.ps1` deploys production and opens the page where you create the installation link for judges.

The manual steps, if you prefer them:

All commands run in **PowerShell** inside this folder (`cd $HOME\Desktop\FlowGuard`).

1. **Node.js 22 LTS.** Check with `node -v`. If it is missing or older than 20, install the LTS from nodejs.org, then reopen PowerShell.
2. **Install and test the engine:**
   ```
   npm install
   npm test
   ```
   You should see 24 passing tests.
3. **Install the Forge CLI and log in:**
   ```
   npm install -g @forge/cli
   forge login
   ```
   `forge login` asks for your Atlassian email and an API token. Create the token at
   https://id.atlassian.com/manage-profile/security/api-tokens and paste it in yourself.
4. **Register the app** (this writes your real app id into `manifest.yml`):
   ```
   forge register
   forge lint
   ```
   If `forge lint` reports missing scopes, run `forge lint --fix` and commit the change.
5. **Get a demo site with Rovo.** Free developer sites do not include Rovo, so use a demo site:
   ```
   forge site provision
   ```
6. **Deploy and install:**
   ```
   forge deploy
   forge install --demo-site
   ```
   Choose **Jira** when asked. While developing, `forge tunnel` reloads your code without redeploying.

## Build the broken demo workflow (about 10 minutes)

On the demo site, in a company-managed Scrum project with key `SCRUM`:

1. Create a group **qa-leads** with no members (Admin > Groups).
2. Edit the project workflow so it has: To Do → In Progress → In Review → Waiting for QA → Ready for Release → Done,
   plus **Blocked** (from In Progress, no way out) and **Archived** (nothing leads to it).
3. Transitions: Start work, Review, Send to QA, QA passed, Release, Block, Reopen (Done → To Do), Close (In Review → Done),
   and a second **Review** from In Progress to Waiting for QA.
4. Add a condition to **QA passed**: only group `qa-leads`.
5. Add a validator to **Release**: Fix Version is required. Give Release no screen.
6. Add a condition to **Close**: only project role Administrators. Put Resolution on the Close screen.
7. On the board, leave **In Review** out of every column.

This mirrors `src/engine/sample.ts`, so the app should show the same findings as the tests and the **Try the sample workflow** button.

## Seed demo issues and capture real JSON

```
copy .env.example .env      # then edit .env with your demo site, email and API token
npm run dump:workflows      # saves fixtures/workflows-SCRUM.json and prints the rule keys Jira uses
npm run seed                # creates ~83 issues spread across the statuses
```

Compare the printed rule keys with the constants at the top of `src/engine/normalize.ts` and adjust them if Jira
spells them differently. `.env` and `fixtures/*.json` are git-ignored.

## Testing instructions for judges (fill in before submitting)

- Installation link: _to add_
- Quick look: install, open Jira settings > Apps > FlowGuard, press **Try the sample workflow**. No setup needed.
- Real data: choose a project and press **Scan**. Open any issue to see **Path to Done**.
- The Rovo agent needs a site with Rovo enabled; everything else works without it.

## License

MIT
