import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ErrorMessage,
  Form,
  FormFooter,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  User,
  useForm,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const MAX_EVIDENCE_ROWS = 5;

const cardStyles = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.small',
  padding: 'space.150',
});

const CONFIDENCE_APPEARANCE = { high: 'danger', medium: 'warning', low: 'information' };

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function excerpt(text, max = 180) {
  const t = String(text ?? '').trim();
  if (!t) return 'No rationale recorded.';
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function EvidenceLinks({ evidence }) {
  if (!evidence || evidence.length === 0) return null;
  return (
    <Inline space="space.150" shouldWrap>
      <Text>Evidence:</Text>
      {evidence.map((e) => (
        <Link key={e.url} href={e.url} openNewTab>
          {e.label}
        </Link>
      ))}
    </Inline>
  );
}

function DecisionDetails({ decision }) {
  const stale = decision.status === 'active' && decision.reviewBy && decision.reviewBy <= new Date().toISOString().slice(0, 10);
  return (
    <Stack space="space.075">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={decision.status === 'active' ? 'success' : 'default'}>{decision.status}</Lozenge>
        {stale && <Lozenge appearance="warning" isBold>review due</Lozenge>}
        <Text>
          {decision.owner.displayName}, {formatDate(decision.createdAt)}
        </Text>
      </Inline>
      {stale && (
        <Text>
          {`This decision was set for review by ${decision.reviewBy}. Confirm it still holds with ${decision.owner.displayName}.`}
        </Text>
      )}
      {decision.reviewWhen && !stale && <Text>{`Revisit when: ${decision.reviewWhen}`}</Text>}
      <Text>{excerpt(decision.rationale)}</Text>
      {decision.alternatives?.length > 0 && (
        <Stack space="space.025">
          <Text weight="medium">Rejected alternatives</Text>
          {decision.alternatives.map((a) => (
            <Text key={a.option}>
              {a.reason ? `${a.option} — ${a.reason}` : a.option}
            </Text>
          ))}
        </Stack>
      )}
      {decision.guards?.length > 0 && <Text>{`Guards: ${decision.guards.join(', ')}`}</Text>}
      <EvidenceLinks evidence={decision.evidence} />
    </Stack>
  );
}

function ConflictCard({ entry, onSupersede }) {
  const { decision, verdict } = entry;
  return (
    <SectionMessage appearance="warning" title={`${decision.id}: ${decision.title}`}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={CONFIDENCE_APPEARANCE[verdict.confidence] ?? 'information'} isBold>
            {`${verdict.confidence} confidence`}
          </Lozenge>
          {verdict.matchedOn === 'path' && (
            <Lozenge appearance="danger" isBold>guarded file</Lozenge>
          )}
          {verdict.matchedOn === 'rejected-alternative' && (
            <Lozenge appearance="warning" isBold>rejected option</Lozenge>
          )}
          <Text>Possible conflict</Text>
        </Inline>
        <Text>{verdict.explanation}</Text>
        <DecisionDetails decision={decision} />
        <Text>
          Talk to {decision.owner.displayName} before proceeding. If the change is intended, supersede this decision with a reason.
        </Text>
        <Inline>
          <Button appearance="warning" onClick={() => onSupersede(decision)}>
            Supersede
          </Button>
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

function ContextCard({ entry, onSupersede }) {
  const { decision } = entry;
  return (
    <Box xcss={cardStyles}>
      <Stack space="space.100">
        <Heading size="xsmall">{`${decision.id}: ${decision.title}`}</Heading>
        <DecisionDetails decision={decision} />
        <Inline>
          <Button appearance="subtle" onClick={() => onSupersede(decision)}>
            Supersede
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
}

function RecordForm({ scope, accountId, issue, onDone, onCancel }) {
  // Prefill from the issue so recording a decision is a review-and-save, not
  // a blank form. Everything stays editable before saving.
  const prefillTitle = issue && !issue.isMock ? issue.summary || '' : '';
  const prefillRationale =
    issue && !issue.isMock && issue.description ? `${issue.description}\n\n(Add: why was this decided?)` : '';
  const { handleSubmit, register, getFieldId, formState } = useForm({
    defaultValues: { scope, title: prefillTitle, rationale: prefillRationale },
  });
  const [rows, setRows] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async (values) => {
    setBusy(true);
    setError('');
    const evidence = [];
    for (let i = 1; i <= rows; i += 1) {
      if (values[`evidence${i}Url`]) evidence.push({ url: values[`evidence${i}Url`], label: values[`evidence${i}Label`] });
    }
    const res = await invoke('recordDecision', {
      title: values.title,
      scope: values.scope,
      rationale: values.rationale,
      ownerName: values.ownerName,
      keywords: values.keywords,
      alternatives: values.alternatives,
      guards: values.guards,
      reviewWhen: values.reviewWhen,
      reviewBy: values.reviewBy,
      evidence,
    });
    setBusy(false);
    if (res?.ok) onDone(res.message, values.scope);
    else setError(res?.error ?? 'Could not record the decision.');
  };

  const { errors } = formState;
  const evidenceRows = [];
  for (let i = 1; i <= rows; i += 1) {
    evidenceRows.push(
      <Inline key={i} space="space.100" alignBlock="end" shouldWrap>
        <Stack>
          <Label labelFor={getFieldId(`evidence${i}Url`)}>Evidence URL</Label>
          <Textfield {...register(`evidence${i}Url`)} placeholder="https://" />
        </Stack>
        <Stack>
          <Label labelFor={getFieldId(`evidence${i}Label`)}>Label</Label>
          <Textfield {...register(`evidence${i}Label`)} placeholder="INC-17 outage" />
        </Stack>
      </Inline>,
    );
  }

  return (
    <Box xcss={cardStyles}>
      <Form onSubmit={handleSubmit(onSubmit)}>
        <Stack space="space.100">
          <Heading size="small">Record a decision</Heading>
          <Label labelFor={getFieldId('title')}>Title</Label>
          <Textfield {...register('title', { required: true })} placeholder="Keep 3 retries on checkout" />
          {errors.title && <ErrorMessage>A title is required.</ErrorMessage>}
          <Label labelFor={getFieldId('scope')}>Scope</Label>
          <Textfield {...register('scope', { required: true })} placeholder="payments/checkout" />
          {errors.scope && <ErrorMessage>A scope is required.</ErrorMessage>}
          <Label labelFor={getFieldId('rationale')}>Rationale</Label>
          <TextArea {...register('rationale', { required: true })} placeholder="Why was this decided?" />
          {errors.rationale && <ErrorMessage>A rationale is required.</ErrorMessage>}
          <Label>Owner</Label>
          <User accountId={accountId} />
          <Label labelFor={getFieldId('ownerName')}>Owner name (shown in warnings)</Label>
          <Textfield {...register('ownerName')} placeholder="Maria Chen" />
          <Label labelFor={getFieldId('keywords')}>Keywords (comma separated)</Label>
          <Textfield {...register('keywords')} placeholder="checkout, retry, circuit breaker" />
          <Label labelFor={getFieldId('alternatives')}>Rejected alternatives (one per line: option — why rejected)</Label>
          <TextArea {...register('alternatives')} placeholder={'Circuit breaker alone — did not cover gateway blips\nQueue and retry — adds stale-order risk'} />
          <Label labelFor={getFieldId('guards')}>Guards: files or names this decision protects (one per line)</Label>
          <TextArea {...register('guards')} placeholder={'src/payments/retry/**\nRetryPolicy'} />
          <Label labelFor={getFieldId('reviewWhen')}>Revisit when (optional condition)</Label>
          <Textfield {...register('reviewWhen')} placeholder="after the Q3 audit, or when traffic exceeds 5k req/s" />
          <Label labelFor={getFieldId('reviewBy')}>Review by (optional date, YYYY-MM-DD)</Label>
          <Textfield {...register('reviewBy')} placeholder="2026-09-30" />
          {evidenceRows}
          {rows < MAX_EVIDENCE_ROWS && (
            <Inline>
              <Button appearance="subtle" onClick={() => setRows(rows + 1)}>
                Add another link
              </Button>
            </Inline>
          )}
          {error && <ErrorMessage>{error}</ErrorMessage>}
        </Stack>
        <FormFooter>
          <Button appearance="subtle" onClick={onCancel}>
            Cancel
          </Button>
          <Button appearance="primary" type="submit" isDisabled={busy}>
            {busy ? 'Saving…' : 'Save decision'}
          </Button>
        </FormFooter>
      </Form>
    </Box>
  );
}

function SupersedeForm({ decision, onDone, onCancel }) {
  const { handleSubmit, register, getFieldId, formState } = useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onSubmit = async (values) => {
    setBusy(true);
    setError('');
    const res = await invoke('supersedeDecision', {
      decisionId: decision.id,
      newTitle: values.newTitle,
      newRationale: values.newRationale,
      reason: values.reason,
      ownerName: values.ownerName,
      alternatives: values.alternatives,
      reviewWhen: values.reviewWhen,
      reviewBy: values.reviewBy,
    });
    setBusy(false);
    if (res?.ok) onDone(res.message);
    else setError(res?.error ?? 'Could not supersede the decision.');
  };

  const { errors } = formState;
  return (
    <Box xcss={cardStyles}>
      <Form onSubmit={handleSubmit(onSubmit)}>
        <Stack space="space.100">
          <Heading size="small">{`Supersede ${decision.id}`}</Heading>
          <Text>{`'${decision.title}' will be marked superseded and kept as history.`}</Text>
          <Label labelFor={getFieldId('newTitle')}>New decision title</Label>
          <Textfield {...register('newTitle', { required: true })} placeholder="0 retries on checkout, rely on circuit breaker" />
          {errors.newTitle && <ErrorMessage>A title is required.</ErrorMessage>}
          <Label labelFor={getFieldId('newRationale')}>New rationale</Label>
          <TextArea {...register('newRationale', { required: true })} />
          {errors.newRationale && <ErrorMessage>A rationale is required.</ErrorMessage>}
          <Label labelFor={getFieldId('reason')}>Reason for superseding</Label>
          <TextArea {...register('reason', { required: true })} placeholder="Retry storm postmortem" />
          {errors.reason && <ErrorMessage>A reason is required.</ErrorMessage>}
          <Label labelFor={getFieldId('alternatives')}>Rejected alternatives (one per line: option — why rejected)</Label>
          <TextArea {...register('alternatives')} />
          <Label labelFor={getFieldId('reviewWhen')}>Revisit when (optional condition)</Label>
          <Textfield {...register('reviewWhen')} />
          <Label labelFor={getFieldId('reviewBy')}>Review by (optional date, YYYY-MM-DD)</Label>
          <Textfield {...register('reviewBy')} placeholder="2026-09-30" />
          <Label labelFor={getFieldId('ownerName')}>Your name (owner of the new decision)</Label>
          <Textfield {...register('ownerName')} />
          {error && <ErrorMessage>{error}</ErrorMessage>}
        </Stack>
        <FormFooter>
          <Button appearance="subtle" onClick={onCancel}>
            Cancel
          </Button>
          <Button appearance="warning" type="submit" isDisabled={busy}>
            {busy ? 'Saving…' : 'Supersede decision'}
          </Button>
        </FormFooter>
      </Form>
    </Box>
  );
}

function App() {
  const [issue, setIssue] = useState(null);
  const [scopeInput, setScopeInput] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [showRecord, setShowRecord] = useState(false);
  const [superseding, setSuperseding] = useState(null);

  const runCheck = useCallback(async (scope) => {
    setLoading(true);
    const res = await invoke('checkConflictsForIssue', { scope });
    if (res?.ok) {
      setResult(res);
      setError('');
    } else {
      setError(res?.error ?? 'Could not check decisions.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    (async () => {
      const ctx = await invoke('getIssueContext');
      if (!ctx?.ok) {
        setError(ctx?.error ?? 'Could not read the issue.');
        setLoading(false);
        return;
      }
      setIssue(ctx);
      setScopeInput(ctx.scope);
      await runCheck(ctx.scope);
    })();
  }, [runCheck]);

  const activeScope = result?.scope || scopeInput;

  const afterChange = async (message, scope) => {
    setFlash(message);
    setShowRecord(false);
    setSuperseding(null);
    if (scope) setScopeInput(scope);
    await runCheck(scope || activeScope);
  };

  if (!issue && loading) return <Spinner label="Loading decisions" />;

  return (
    <Stack space="space.200">
      {issue?.isMock && (
        <SectionMessage appearance="information" title="Preview context">
          <Text>Not on a Jira issue, so a sample issue is shown.</Text>
        </SectionMessage>
      )}
      {issue?.error && (
        <SectionMessage appearance="error" title="Could not read this issue">
          <Text>{issue.error}</Text>
        </SectionMessage>
      )}
      {flash && (
        <SectionMessage appearance="success" title="Done">
          <Text>{flash}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="small">Active decisions for this scope</Heading>
        <Inline space="space.100" alignBlock="end">
          <Stack>
            <Label labelFor="hindsight-scope">Scope</Label>
            <Textfield
              id="hindsight-scope"
              value={scopeInput}
              placeholder="payments/checkout"
              onChange={(e) => setScopeInput(e.target.value)}
            />
          </Stack>
          <Button onClick={() => runCheck(scopeInput)}>Check scope</Button>
        </Inline>
        {issue?.components?.length > 0 && <Text>{`Issue components: ${issue.components.join(', ')}`}</Text>}
      </Stack>

      {loading && <Spinner label="Checking decisions" />}

      {!loading && result && !result.hasDecisions && (
        <SectionMessage appearance="information" title="No decisions on file for this scope.">
          <Text>{result.scope ? `Nothing is recorded for '${result.scope}', so there is nothing to conflict with.` : result.message}</Text>
        </SectionMessage>
      )}

      {!loading && result?.hasDecisions && (
        <Stack space="space.150">
          <Text>{result.message}</Text>
          {result.conflicts.map((entry) => (
            <ConflictCard key={entry.decision.id} entry={entry} onSupersede={setSuperseding} />
          ))}
          {result.others.length > 0 && (
            <Stack space="space.100">
              <Heading size="xsmall">{result.conflicts.length > 0 ? 'Other active decisions (context)' : 'Active decisions (context)'}</Heading>
              {result.others.map((entry) => (
                <ContextCard key={entry.decision.id} entry={entry} onSupersede={setSuperseding} />
              ))}
            </Stack>
          )}
        </Stack>
      )}

      {superseding && (
        <SupersedeForm decision={superseding} onDone={(m) => afterChange(m)} onCancel={() => setSuperseding(null)} />
      )}

      {showRecord ? (
        <RecordForm
          scope={scopeInput}
          accountId={issue?.accountId ?? ''}
          issue={issue}
          onDone={afterChange}
          onCancel={() => setShowRecord(false)}
        />
      ) : (
        <Inline>
          <Button appearance="primary" onClick={() => setShowRecord(true)}>
            Record a decision
          </Button>
        </Inline>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
