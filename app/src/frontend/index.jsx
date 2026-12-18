// LeaveCover issue panel (UI Kit). The core loop runs fully here,
// no Rovo required: seed a demo workspace, plan, review and
// deselect, execute exactly the approved subset, read the receipt.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Checkbox, Heading, Inline, Link, Lozenge, SectionMessage,
  Spinner, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const isoPlus = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const BAND = {
  critical: { appearance: 'removed', label: 'Critical' },
  high: { appearance: 'moved', label: 'High risk' },
  watch: { appearance: 'inprogress', label: 'Watch' },
};

const App = () => {
  const [start, setStart] = useState(isoPlus(7));
  const [end, setEnd] = useState(isoPlus(14));
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const leaveWindow = { start, end };

  useEffect(() => {
    invoke('getStatus')
      .then(setStatus)
      .catch(() => setStatus({ covers: [], latest: null }));
  }, []);

  const run = async (fn, extra = {}) => {
    setBusy(true);
    try {
      const out = await invoke(fn, { window: leaveWindow, ...extra });
      setResult(out);
      if (out?.plan) setSelected(new Set(out.plan.map((r) => r.key)));
      if (out?.rows) {
        invoke('getStatus').then(setStatus).catch(() => {});
      }
    } catch (e) {
      setResult({ error: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key, checked) => {
    setSelected((prev) => {
      const next = new Set(prev ?? []);
      if (checked) next.add(key); else next.delete(key);
      return next;
    });
  };

  const planRows = result?.plan ?? [];
  const approvedCount = selected ? planRows.filter((r) => selected.has(r.key)).length : 0;

  return (
    <Stack space="space.150">
      <Heading size="medium">LeaveCover</Heading>
      <Text>
        Finds your open issues that cannot wait until you return, ranks
        them by handover risk, and creates assigned cover tasks plus a
        Confluence handover page. You approve the list first. Running
        it twice creates no duplicates.
      </Text>

      {status?.covers?.length > 0 && (
        <SectionMessage appearance="success" title="This issue already has cover">
          {status.covers.map((c) => (
            <Text key={c.key}>
              {c.key}: {c.summary} Owner {c.assignee ?? 'unassigned'},
              due {c.dueDate ?? 'no date'}, status {c.status ?? 'unknown'}.
            </Text>
          ))}
        </SectionMessage>
      )}
      {status?.latest && (
        <Text>
          Latest receipt {status.latest.receiptKey} for leave
          {' '}{status.latest.window.start} to {status.latest.window.end}:
          {' '}{status.latest.rows} cover tasks,
          read-back {status.latest.verified ? 'verified' : 'not verified'}.
          {status.latest.pageUrl && (
            <> <Link href={status.latest.pageUrl}>Open handover page</Link></>
          )}
        </Text>
      )}

      <Textfield label="Leave starts (YYYY-MM-DD)" value={start} onChange={(e) => setStart(e.target.value)} />
      <Textfield label="Back on (YYYY-MM-DD)" value={end} onChange={(e) => setEnd(e.target.value)} />
      <Inline space="space.100">
        <Button isDisabled={busy} onClick={() => run('seedDemo')}>
          Load demo workspace (18 issues)
        </Button>
        <Button isDisabled={busy} onClick={() => run('planCover')}>Plan cover</Button>
      </Inline>
      {busy && (
        <Inline space="space.100">
          <Spinner />
          <Text>Working. Planning reads your open issues and sampled team activity.</Text>
        </Inline>
      )}
      {result?.error && (
        <SectionMessage appearance="error" title="LeaveCover could not finish">
          <Text>{result.error}</Text>
        </SectionMessage>
      )}
      {result?.total && (
        <SectionMessage appearance="success" title="Demo workspace ready">
          <Text>
            {result.total} issues in {result.project}
            {' '}({result.created.length} created, {result.existing.length} refreshed).
            Now run Plan cover.
          </Text>
        </SectionMessage>
      )}

      {result?.plan && (
        <Stack space="space.100">
          <Text>
            Scanned {result.scanned} open issues
            {result.scanTruncated ? ' (scan capped at 100, more may exist)' : ''},
            sampled {result.teammatesSampled} teammates.
            {' '}{planRows.length} need cover. Uncheck anything you do not
            want covered, then execute the approved {approvedCount}.
          </Text>
          {planRows.length === 0 && (
            <SectionMessage appearance="success" title="Nothing needs cover">
              <Text>No open issue crosses the risk threshold for this window.</Text>
            </SectionMessage>
          )}
          {planRows.map((r) => (
            <Stack key={r.key} space="space.050">
              <Inline space="space.100">
                <Lozenge appearance={BAND[r.band]?.appearance ?? 'default'}>
                  {BAND[r.band]?.label ?? r.band} {r.score}/100
                </Lozenge>
                <Text>{r.key} {r.summary}</Text>
              </Inline>
              <Text>{r.reasons.join('; ')}.</Text>
              <Text>
                Cover owner: {r.suggestedCoverOwner
                  ? `${r.suggestedCoverOwner.displayName} (familiarity ${r.suggestedCoverOwner.familiarity}, sampled open load ${r.suggestedCoverOwner.openLoad})`
                  : 'none found in sampled team data, cover task stays unassigned'}.
                {' '}Cover due {r.coverDueDate}.
              </Text>
              <Checkbox
                label={`Cover ${r.key}`}
                isChecked={selected?.has(r.key) ?? true}
                onChange={(e) => toggle(r.key, e.target.checked)}
              />
            </Stack>
          ))}
          {planRows.length > 0 && (
            <Button
              appearance="primary"
              isDisabled={busy || approvedCount === 0}
              onClick={() => run('executeCover', { selectedKeys: [...(selected ?? [])] })}
            >
              Execute cover for approved {approvedCount}
            </Button>
          )}
        </Stack>
      )}

      {result?.rows && (
        <Stack space="space.100">
          <SectionMessage
            appearance={result.verified ? 'success' : 'warning'}
            title={result.verified ? 'Handover verified by read-back' : 'Handover created, read-back incomplete'}
          >
            <Text>
              Receipt {result.receiptKey}. Approved {result.approved} of
              {' '}{result.planned} planned. Read-back found
              {' '}{result.readBack.length} cover tasks in Jira.
            </Text>
          </SectionMessage>
          {result.page && (
            <Text>
              Handover page: {result.page.title} (Confluence id {result.page.id})
              {result.page.url && <> <Link href={result.page.url}>Open page</Link></>}
            </Text>
          )}
          {result.pageError && <Text>Handover page failed: {result.pageError}</Text>}
          {result.storageError && <Text>Receipt storage failed: {result.storageError}</Text>}
          {result.rows.map((r) => (
            <Text key={r.key}>
              {r.key}: {r.action} {r.cover ?? ''}, due {r.dueDate},
              owner {r.coverOwnerName ?? 'unassigned'}
              {r.error ? `. ${r.error}` : ''}
            </Text>
          ))}
          <Text>Execute again to prove it: every row reports already-covered.</Text>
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
