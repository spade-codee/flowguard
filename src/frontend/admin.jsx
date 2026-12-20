import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Text,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const APPEARANCE = { error: 'removed', warning: 'moved', info: 'default' };

const card = xcss({
  padding: 'space.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
});

function jqlLink(projectKey, statusIds) {
  if (!statusIds?.length) return null;
  const jql = `project = "${projectKey}" AND status in (${statusIds.join(',')}) ORDER BY updated DESC`;
  return `/issues/?jql=${encodeURIComponent(jql)}`;
}

function findingId(f) {
  return [f.workflowId, f.check, ...f.statusIds, ...f.transitionIds].join('|');
}

const App = () => {
  const [projects, setProjects] = useState([]);
  const [projectKey, setProjectKey] = useState(null);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke('listProjects').then(setProjects).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!projectKey) return;
    setScan(null);
    invoke('getScan', { projectKey }).then(setScan).catch((e) => setError(e.message));
  }, [projectKey]);

  const runScan = async () => {
    setBusy(true);
    setError(null);
    try {
      setScan(await invoke('scan', { projectKey }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const runSample = async () => {
    setBusy(true);
    setError(null);
    try {
      setScan(await invoke('sampleScan'));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const isSample = scan?.projectKey === 'SAMPLE';

  const suppress = async (f) => {
    const suppressed = await invoke('suppress', { projectKey, findingId: findingId(f), suppressed: true });
    setScan({ ...scan, suppressed });
  };

  const hidden = new Set(scan?.suppressed ?? []);
  const findings = (scan?.results ?? [])
    .flatMap((r) => r.findings)
    .filter((f) => !hidden.has(findingId(f)));
  const errors = findings.filter((f) => f.severity === 'error').length;
  const affected = findings.reduce((sum, f) => sum + (f.affectedIssues ?? 0), 0);

  return (
    <Stack space="space.300">
      <Heading as="h1">FlowGuard: workflow health</Heading>
      <Text>
        Checks what your people can actually do with your issues: conditions, validators, groups, roles, screens and
        boards, not just the diagram.
      </Text>

      <Inline space="space.200" alignBlock="end">
        <Box xcss={xcss({ width: '320px' })}>
          <Label labelFor="project">Project</Label>
          <Select
            id="project"
            placeholder="Choose a project"
            options={projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }))}
            onChange={(o) => setProjectKey(o?.value ?? null)}
          />
        </Box>
        <Button appearance="primary" isDisabled={!projectKey || busy} onClick={runScan}>
          {scan ? 'Rescan' : 'Scan workflows'}
        </Button>
        <Button appearance="subtle" isDisabled={busy} onClick={runSample}>
          Try the sample workflow
        </Button>
        {busy && <Spinner label="Scanning" />}
      </Inline>

      {error && (
        <SectionMessage appearance="error" title="FlowGuard hit a problem">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {scan && (
        <Stack space="space.200">
          {isSample && (
            <SectionMessage appearance="information" title="Built-in sample workflow">
              <Text>
                A deliberately broken software workflow with live issue counts, so you can see every check without
                changing your Jira. Choose a project and press Scan to check your real workflows.
              </Text>
            </SectionMessage>
          )}
          <Inline space="space.200" alignBlock="center">
            {scan.results.map((r) => (
              <Inline key={r.workflowId} space="space.050" alignBlock="center">
                <Text>{r.workflowName}</Text>
                <Badge appearance={r.score >= 80 ? 'added' : r.score >= 50 ? 'default' : 'removed'}>{`${r.score}/100`}</Badge>
              </Inline>
            ))}
          </Inline>
          <Text>
            <Strong>{`${findings.length} findings, ${errors} errors`}</Strong>
            {affected ? `, touching ${affected} open issues right now.` : '.'} Scanned {new Date(scan.scannedAt).toLocaleString()}.
          </Text>

          {findings.length === 0 && (
            <SectionMessage appearance="success" title="No problems found">
              <Text>Every status can be reached and every issue has a working route to Done.</Text>
            </SectionMessage>
          )}

          {findings.map((f) => {
            const href = isSample ? null : jqlLink(scan.projectKey, f.statusIds);
            return (
              <Box key={findingId(f)} xcss={card}>
                <Stack space="space.100">
                  <Inline space="space.100" alignBlock="center" spread="space-between">
                    <Inline space="space.100" alignBlock="center">
                      <Lozenge appearance={APPEARANCE[f.severity]} isBold>
                        {f.severity}
                      </Lozenge>
                      <Strong>{f.title}</Strong>
                    </Inline>
                    {f.affectedIssues ? <Badge appearance="important">{`${f.affectedIssues} issues`}</Badge> : null}
                  </Inline>
                  <Text>{f.evidence}</Text>
                  <Text>
                    <Strong>Fix: </Strong>
                    {f.fix}
                  </Text>
                  <Inline space="space.200" alignBlock="center">
                    <Text>{f.workflowName}</Text>
                    {href && (
                      <Link href={href} openNewTab>
                        View affected issues
                      </Link>
                    )}
                    {!isSample && (
                      <Button appearance="subtle" spacing="compact" onClick={() => suppress(f)}>
                        Mark as intended
                      </Button>
                    )}
                  </Inline>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
