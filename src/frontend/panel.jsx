import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const STEP = {
  ok: { appearance: 'success', label: 'ready' },
  check: { appearance: 'default', label: 'restricted' },
  'needs-input': { appearance: 'moved', label: 'needs a field' },
  blocked: { appearance: 'removed', label: 'blocked' },
};

const OUTCOME = {
  'already-done': { appearance: 'success', title: 'Already done' },
  clear: { appearance: 'information', title: 'Path to Done' },
  blocked: { appearance: 'warning', title: 'Blocked' },
  'no-path': { appearance: 'error', title: 'No way to Done' },
};

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!issueKey) return;
    setLoading(true);
    setError(null);
    try {
      setResult(await invoke('explainIssue', { issueKey }));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [issueKey]);

  if (!issueKey || (loading && !result)) return <Spinner label="Checking the route to Done" />;
  if (error) {
    return (
      <SectionMessage appearance="error" title="FlowGuard could not check this issue">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!result) return null;

  const outcome = OUTCOME[result.outcome];
  return (
    <Stack space="space.200">
      <SectionMessage appearance={outcome.appearance} title={outcome.title}>
        <Text>{result.summary}</Text>
      </SectionMessage>
      {result.steps.map((s, i) => (
        <Stack key={s.transitionId + i} space="space.050">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance={STEP[s.state].appearance}>{STEP[s.state].label}</Lozenge>
            <Strong>{s.transitionName}</Strong>
            <Text>{`${s.fromStatus} → ${s.toStatus}`}</Text>
          </Inline>
          {s.reasons.map((r) => (
            <Text key={r}>{r}</Text>
          ))}
        </Stack>
      ))}
      <Inline>
        <Button appearance="subtle" spacing="compact" onClick={load} isDisabled={loading}>
          {loading ? 'Checking…' : 'Check again'}
        </Button>
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
