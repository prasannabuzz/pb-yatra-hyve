/**
 * Email campaigns in the CMS (4.5). Marketing writes the email; someone with approval rights approves it; publishing
 * sends it, once, to customers who agreed to marketing email and aren't on the suppression list.
 */
import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { CAMPAIGN_AUDIENCE_LABELS, CAMPAIGN_AUDIENCES, type CampaignAudience, type CampaignSendView } from '@yatrahyve/shared';
import { ApiError, dt, get, post } from '../api';
import { LinkInput, TextField } from './fields';
import { Btn, Field, Modal, Notice, Panel, SectionHeading, Select, cx } from './ui';

type Data = Record<string, any>;

export const NEW_CAMPAIGN: Data = { subject: '', body: '', ctaLabel: '', ctaUrl: '', audience: 'ALL' };

function AudienceCount({ audience }: { audience: CampaignAudience }) {
  const [n, setN] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    setN(undefined);
    get<{ count: number }>(`/campaigns/audience?audience=${audience}`)
      .then((r) => setN(r.count))
      .catch(() => setN(null));
  }, [audience]);
  if (n === undefined) return <span className="text-ink-faint">Counting…</span>;
  if (n === null) return <span className="text-ink-faint">Couldn’t count the audience.</span>;
  return (
    <span>
      Right now this reaches <strong className="tabular-nums text-ink">{n.toLocaleString('en-IN')}</strong> customer{n === 1 ? '' : 's'}. The list is fixed when the campaign is sent.
    </span>
  );
}

export function CampaignForm({ data, set, disabled, sent }: { data: Data; set: (p: Data) => void; disabled?: boolean; sent?: boolean }) {
  const [preview, setPreview] = useState<{ subject: string; html: string | null; text: string; enabled: boolean } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    setPreviewErr(null);
    try {
      setPreview(await post('/campaigns/preview', { data }));
    } catch (e) {
      setPreviewErr(e instanceof ApiError ? e.message : 'Couldn’t build the preview');
    } finally {
      setBusy(false);
    }
  };
  const audience = (data.audience ?? 'ALL') as CampaignAudience;
  return (
    <div className="space-y-6">
      {sent && <Notice tone="info">This campaign has been sent, so it can’t be changed. Duplicate it to send something similar.</Notice>}
      <div className="space-y-4">
        <SectionHeading title="Email" hint="Plain text. Line breaks are kept and links become clickable. Every email starts with “Namaste <name>,” and ends with the sign-off and an unsubscribe link." />
        <TextField label="Subject line" required value={data.subject} onChange={(v) => set({ subject: v })} max={150} disabled={disabled} />
        <TextField label="Message" required multiline value={data.body} onChange={(v) => set({ body: v })} max={5000} disabled={disabled} hint="Give the facts a customer needs: what the offer is, when it ends, and any conditions. Don’t promise prices that depend on availability." />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Button text" value={data.ctaLabel} onChange={(v) => set({ ctaLabel: v })} max={40} placeholder="Find out more" disabled={disabled} />
          <LinkInput label="Button link" value={data.ctaUrl ?? ''} onChange={(v) => set({ ctaUrl: v })} disabled={disabled} />
        </div>
      </div>
      <div className="space-y-3">
        <SectionHeading title="Who gets it" hint="Only customers who agreed to marketing emails, whose account is active and whose address isn’t on the suppression list." />
        <Field label="Audience" required>
          <Select value={audience} onChange={(e) => set({ audience: e.target.value })} disabled={disabled}>
            {CAMPAIGN_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {CAMPAIGN_AUDIENCE_LABELS[a]}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-sm text-ink-soft">
          <AudienceCount audience={audience} />
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Btn variant="secondary" onClick={open} disabled={busy}>
          <Mail className="h-4 w-4" /> {busy ? 'Building preview…' : 'Preview email'}
        </Btn>
        {previewErr && <span className="text-sm text-rhodo-700">{previewErr}</span>}
      </div>
      <Notice tone="warning">Publishing a campaign sends it. It needs approval first, and it can only be sent once. Unpublishing or archiving it stops any emails not yet sent.</Notice>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview ? `Subject: ${preview.subject}` : ''} wide>
        {preview && (
          <div className="space-y-3">
            {!preview.enabled && <Notice tone="danger">The marketing email template is switched off in Operations, so nothing would be sent.</Notice>}
            {preview.html ? <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="h-[60vh] w-full rounded-xl border border-line bg-white" /> : <pre className="whitespace-pre-wrap text-sm">{preview.text}</pre>}
            <p className="text-xs text-ink-faint">Shown with a sample name. Each customer gets their own unsubscribe link.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

const STATUS: Record<CampaignSendView['status'], string> = { PREPARING: 'Preparing the list', SENDING: 'Sending', DONE: 'Finished', CANCELLED: 'Stopped' };

/** How the send went. Counts only; addresses stay in Operations. */
export function CampaignSendPanel({ entryId }: { entryId: string }) {
  const [s, setS] = useState<CampaignSendView | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      get<{ send: CampaignSendView | null }>(`/entries/${entryId}/campaign`)
        .then((r) => {
          if (stop) return;
          setS(r.send);
          // Keep the numbers moving while it sends.
          if (r.send && (r.send.status === 'PREPARING' || r.send.status === 'SENDING' || r.send.pending > 0)) timer = setTimeout(load, 10000);
        })
        .catch(() => !stop && setS(null));
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [entryId]);
  if (s === undefined) return null;
  if (s === null)
    return (
      <Panel title="Sending">
        <p className="text-sm text-ink-soft">Not sent yet. Once it’s approved, publishing it sends it (or schedule it to send later).</p>
      </Panel>
    );
  const done = s.sent + s.failed + s.skipped;
  const total = s.recipients ?? 0;
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : s.status === 'PREPARING' ? 0 : 100;
  const cell = (label: string, n: number, tone?: string) => (
    <div>
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className={cx('text-lg font-extrabold tabular-nums', tone ?? 'text-ink')}>{n.toLocaleString('en-IN')}</dd>
    </div>
  );
  return (
    <Panel title="Sending" subtitle={`${STATUS[s.status]}${s.createdByName ? ` · sent by ${s.createdByName}` : ''}`}>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        {cell('Recipients', total)}
        {cell('Waiting', s.pending)}
        {cell('Sent', s.sent)}
        {cell('Failed', s.failed, s.failed ? 'text-rhodo-700' : undefined)}
        {cell('Skipped', s.skipped)}
        {cell('Unsubscribed', s.unsubscribed)}
      </dl>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Campaign progress">
        <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-3 text-xs text-ink-faint">
        Started {dt(s.startedAt)}
        {s.finishedAt && ` · finished ${dt(s.finishedAt)}`}
        {s.cancelledAt && ` · stopped ${dt(s.cancelledAt)}`}. Skipped means the customer unsubscribed, was suppressed or closed their account before their email went. Failed emails are retried before they count here.
      </p>
    </Panel>
  );
}
