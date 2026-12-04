/** Suppression list (4.5): addresses that never get marketing email, whatever their consent says. */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SUPPRESSION_REASON_LABELS, type SuppressionReason } from '@yatrahyve/shared';
import { ApiError, del, dt, get, post } from '../api';
import { useCms } from '../context';
import { Btn, DataTable, ErrorNote, Field, Input, Loading, Modal, Notice, PageHeader, Panel, SearchBox, Select, Tag, type Column } from '../components/ui';

interface Row {
  email: string;
  reason: SuppressionReason;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
}

const STAFF_REASONS = ['MANUAL', 'BOUNCED', 'COMPLAINT'] as const;

export function SuppressionsPage() {
  const { toast } = useCms();
  const [data, setData] = useState<{ total: number; items: Row[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    setErr(null);
    get<{ total: number; items: Row[] }>(`/marketing/suppressions?page=${page}${query ? `&q=${encodeURIComponent(query)}` : ''}`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [page, query]);
  useEffect(load, [load]);

  const remove = async (r: Row) => {
    if (!confirm(`Remove ${r.email} from the suppression list? They’ll get marketing email again if they agreed to it.`)) return;
    try {
      await del(`/marketing/suppressions/${encodeURIComponent(r.email)}`);
      toast('Removed from the suppression list');
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Couldn’t remove it', 'error');
    }
  };

  const columns: Column<Row>[] = [
    { key: 'email', label: 'Email', render: (r) => <span className="font-mono text-xs">{r.email}</span> },
    { key: 'reason', label: 'Reason', render: (r) => <Tag tone={r.reason === 'UNSUBSCRIBED' ? 'brand' : 'neutral'}>{SUPPRESSION_REASON_LABELS[r.reason]}</Tag> },
    { key: 'note', label: 'Note', render: (r) => <span className="text-xs text-ink-soft">{r.note ?? '—'}</span> },
    { key: 'when', label: 'Added', render: (r) => <span className="text-xs text-ink-soft">{dt(r.createdAt)}{r.createdByName ? ` · ${r.createdByName}` : ''}</span> },
    {
      key: 'x',
      label: '',
      render: (r) =>
        r.reason === 'UNSUBSCRIBED' ? (
          <span className="text-xs text-ink-faint">Customer’s choice</span>
        ) : (
          <Btn variant="ghost" size="sm" onClick={() => remove(r)} aria-label={`Remove ${r.email}`}>
            <Trash2 className="h-4 w-4" />
          </Btn>
        ),
    },
  ];
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;

  return (
    <div>
      <PageHeader
        title="Suppression list"
        subtitle="These addresses never get marketing email, whatever their consent says. Account and booking emails still go."
        actions={
          <Btn onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add address
          </Btn>
        }
      />
      <ErrorNote msg={err} />
      <Panel
        title={data ? `${data.total.toLocaleString('en-IN')} address${data.total === 1 ? '' : 'es'}` : 'Addresses'}
        actions={<SearchBox value={q} onChange={setQ} placeholder="Search email" onSubmit={() => (setPage(1), setQuery(q.trim()))} />}
      >
        {!data ? <Loading /> : <DataTable rows={data.items} rowKey={(r) => r.email} columns={columns} cardTitle={(r) => r.email} empty="No addresses on the list." />}
        {data && pages > 1 && (
          <div className="mt-3 flex items-center justify-end gap-2 text-sm">
            <Btn variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Btn>
            <span className="text-ink-soft">Page {page} of {pages}</span>
            <Btn variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Btn>
          </div>
        )}
      </Panel>
      <p className="mt-3 text-xs text-ink-faint">Unsubscribes are added automatically and only the customer can lift them, by opting in again from their account. Bounces and complaints aren’t read from the mail provider yet: add them here.</p>
      {adding && <AddModal onClose={() => setAdding(false)} onAdded={() => (setAdding(false), load())} />}
    </div>
  );
}

function AddModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const { toast } = useCms();
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState<(typeof STAFF_REASONS)[number]>('MANUAL');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await post('/marketing/suppressions', { email, reason, note: note || undefined });
      toast('Added to the suppression list');
      onAdded();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Couldn’t add it');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Add to the suppression list"
      footer={
        <>
          <Btn variant="secondary" onClick={onClose}>Cancel</Btn>
          <Btn onClick={() => submit()} loading={busy} disabled={!email.includes('@')}>Add</Btn>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <ErrorNote msg={err} />
        <Field label="Email address" required>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Field label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value as never)}>
            {STAFF_REASONS.map((r) => (
              <option key={r} value={r}>{SUPPRESSION_REASON_LABELS[r]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Note" hint="Optional. Who asked, or where the bounce came from." count={note.length} max={300}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        <Notice tone="info">Account and booking emails still go to this address. Only marketing email stops.</Notice>
      </form>
    </Modal>
  );
}
