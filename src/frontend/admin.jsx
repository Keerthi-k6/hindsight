import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Button,
  DynamicTable,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const head = {
  cells: [
    { key: 'id', content: 'ID', isSortable: true },
    { key: 'title', content: 'Title', isSortable: true },
    { key: 'scope', content: 'Scope', isSortable: true },
    { key: 'status', content: 'Status', isSortable: true },
    { key: 'review', content: 'Review', isSortable: true },
    { key: 'owner', content: 'Owner', isSortable: true },
    { key: 'created', content: 'Created', isSortable: true },
  ],
};

function formatDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

function isStale(d) {
  return d.status === 'active' && d.reviewBy && d.reviewBy <= new Date().toISOString().slice(0, 10);
}

function toRow(d) {
  const stale = isStale(d);
  return {
    key: d.id,
    cells: [
      { key: `${d.id}-id`, content: d.id },
      { key: `${d.id}-title`, content: d.supersededBy ? `${d.title} (superseded by ${d.supersededBy})` : d.title },
      { key: `${d.id}-scope`, content: d.scope },
      {
        key: `${d.id}-status`,
        content: <Lozenge appearance={d.status === 'active' ? 'success' : 'default'}>{d.status}</Lozenge>,
      },
      {
        key: `${d.id}-review`,
        content: stale ? (
          <Lozenge appearance="warning" isBold>{`review due ${d.reviewBy}`}</Lozenge>
        ) : (
          d.reviewWhen || d.reviewBy || ''
        ),
      },
      { key: `${d.id}-owner`, content: d.owner?.displayName ?? '' },
      { key: `${d.id}-created`, content: formatDate(d.createdAt) },
    ],
  };
}

function App() {
  const [decisions, setDecisions] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await invoke('getAllDecisions');
    if (res?.ok) setDecisions(res.decisions);
    else setNotice({ appearance: 'error', text: res?.error ?? 'Could not load decisions.' });
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const seed = async () => {
    setSeeding(true);
    const res = await invoke('seedDemoData');
    setSeeding(false);
    setNotice(
      res?.ok
        ? { appearance: 'success', text: res.message }
        : { appearance: 'error', text: res?.error ?? 'Seeding failed.' },
    );
    await load();
  };

  const reset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    setResetting(true);
    const res = await invoke('resetDemoData');
    setResetting(false);
    setNotice(
      res?.ok
        ? { appearance: 'success', text: res.message }
        : { appearance: 'error', text: res?.error ?? 'Reset failed.' },
    );
    await load();
  };

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return decisions
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.scope.toLowerCase().includes(q))
      .map(toRow);
  }, [decisions, search]);

  return (
    <Stack space="space.200">
      <Text>Every decision recorded on this site, including superseded history.</Text>
      {notice && (
        <SectionMessage appearance={notice.appearance} title={notice.appearance === 'success' ? 'Done' : 'Something went wrong'}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      )}
      <Inline space="space.200" alignBlock="end" shouldWrap>
        <Stack>
          <Label labelFor="hindsight-search">Search by title or scope</Label>
          <Textfield id="hindsight-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="checkout" />
        </Stack>
        <Button onClick={seed} isDisabled={seeding}>
          {seeding ? 'Seeding…' : 'Seed demo data'}
        </Button>
        <Button appearance={confirmReset ? 'danger' : 'subtle'} onClick={reset} isDisabled={resetting}>
          {resetting ? 'Resetting…' : confirmReset ? 'Click again to erase ALL decisions' : 'Reset demo data'}
        </Button>
        {confirmReset && (
          <Button appearance="subtle" onClick={() => setConfirmReset(false)}>
            Cancel
          </Button>
        )}
        <Button appearance="subtle" onClick={load}>
          Refresh
        </Button>
      </Inline>
      {loading ? (
        <Spinner label="Loading decisions" />
      ) : (
        <DynamicTable
          caption="All decisions"
          head={head}
          rows={rows}
          rowsPerPage={20}
          defaultSortKey="id"
          emptyView="No decisions on file."
        />
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
