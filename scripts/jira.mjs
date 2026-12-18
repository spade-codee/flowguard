// Tiny Jira REST helper for local scripts. Reads JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN from .env.
// These scripts run on your computer with your own API token; the Forge app never uses them.
const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN) {
  console.error('Missing JIRA_SITE, JIRA_EMAIL or JIRA_API_TOKEN. Copy .env.example to .env and fill it in.');
  process.exit(1);
}
const base = `https://${JIRA_SITE.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
const auth = 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');

export async function jira(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
