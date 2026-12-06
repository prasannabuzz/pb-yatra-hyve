import { useState } from 'react';
import { BadgeCheck, Check, Copy, FileCheck2, Globe2, KeyRound, Mail, Plus, Shield, Store, UserPlus, X } from 'lucide-react';
import { Avatar, Badge, Button, Card, cx, Field, Input, Modal, Notice, npr, Progress, Select, Switch, Tabs, Textarea, useToast } from '../../ds/ui';
import { AGENCY, APPROVALS, STAFF_B, SUB_AGENTS } from '../../data/business';
import { usePersona } from './BusinessApp';
import { BHead } from './Overview';

/* ================================================================== profile */

export function Profile() {
  const toast = useToast();
  const docs = [['Company registration', 'Verified'], ['PAN certificate', 'Verified'], ['Tourism licence (DoT)', 'Verified'], ['IATA / TIDS', 'Not provided']] as const;
  return (
    <>
      <BHead title="Agency profile" sub="Details YatraHyve uses on invoices and on tickets you send to customers." actions={<Button size="sm" variant="brand" onClick={() => toast({ tone: 'success', title: 'Saved (demo)', body: 'Nothing was sent.' })}>Save changes</Button>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <div className="mb-6 flex items-center gap-4"><span className="grid h-16 w-16 place-items-center rounded-2xl bg-brand-900 text-xl font-bold text-white">HT</span><div><p className="text-lg font-bold">{AGENCY.name}</p><p className="text-sm text-ink-soft">{AGENCY.id} · {AGENCY.city}</p></div><Button size="sm" className="ml-auto">Replace logo</Button></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Trading name"><Input defaultValue={AGENCY.short} /></Field>
            <Field label="Legal name"><Input defaultValue={AGENCY.name} disabled /></Field>
            <Field label="PAN" hint="Change through support"><Input defaultValue={AGENCY.pan} disabled /></Field>
            <Field label="Tourism licence"><Input defaultValue={AGENCY.licence} disabled /></Field>
            <Field label="Contact email"><Input defaultValue="hello@himaltreks.test" /></Field>
            <Field label="Phone"><Input defaultValue="01-4701234" /></Field>
            <Field label="Address" className="sm:col-span-2"><Textarea defaultValue="Chaksibari Marg, Thamel, Kathmandu 44600" /></Field>
          </div>
        </Card>
        <div className="space-y-6">
          <Card className="bg-gradient-to-br from-marigold-50 to-paper">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-marigold-800"><BadgeCheck className="h-4 w-4" />{AGENCY.tier} partner</p>
            <p className="mt-2 text-sm text-ink-soft">NPR 1.8 Cr of 2.5 Cr this year to reach Platinum (+0.5% commission on domestic flights).</p>
            <Progress className="mt-3" value={72} tone="marigold" />
          </Card>
          <Card>
            <p className="mb-3 font-bold">Verification</p>
            <ul className="space-y-2.5 text-sm">{docs.map(([d, s]) => <li key={d} className="flex items-center gap-2.5"><FileCheck2 className={cx('h-4 w-4', s === 'Verified' ? 'text-leaf-600' : 'text-ink-faint')} /><span className="flex-1">{d}</span><Badge tone={s === 'Verified' ? 'success' : 'neutral'}>{s}</Badge></li>)}</ul>
            <Button size="sm" className="mt-4 w-full"><Plus className="h-3.5 w-3.5" />Upload document</Button>
          </Card>
        </div>
      </div>
    </>
  );
}

/* ================================================================== staff */

const ROLE_INFO: Record<string, string> = { Owner: 'Everything, including wallet top-ups and staff', 'Booking agent': 'Search, book, hold and cancel. No wallet top-ups.', Accountant: 'Wallet, invoices, refunds and reports. No booking.' };
export function Staff() {
  const toast = useToast();
  const [invite, setInvite] = useState(false);
  return (
    <>
      <BHead title="Staff" sub="Each person signs in with their own account; every booking records who made it." actions={<Button size="sm" variant="brand" onClick={() => setInvite(true)}><UserPlus className="h-3.5 w-3.5" />Invite</Button>} />
      <div className="mb-6 grid gap-3 md:grid-cols-3">{Object.entries(ROLE_INFO).map(([r, d]) => <Card key={r} className="p-4"><p className="flex items-center gap-2 font-semibold"><Shield className="h-4 w-4 text-brand-600" />{r}</p><p className="mt-1 text-sm text-ink-soft">{d}</p></Card>)}</div>
      <Card pad={false}>
        <ul className="divide-y divide-line">
          {STAFF_B.map((s) => (
            <li key={s.email} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
              <Avatar name={s.name} size={36} />
              <span className="min-w-0 flex-1"><b className="block text-sm">{s.name}</b><span className="text-xs text-ink-faint">{s.email}</span></span>
              <span className="hidden text-xs text-ink-faint sm:block">Active {s.last}</span>
              {s.status === 'Invited' ? <Badge tone="warning">Invited</Badge> : null}
              <div className="w-40"><Select defaultValue={s.role} disabled={s.role === 'Owner'} onChange={() => toast({ tone: 'success', title: `Role changed for ${s.name} (demo)` })}>{Object.keys(ROLE_INFO).map((r) => <option key={r}>{r}</option>)}</Select></div>
            </li>
          ))}
        </ul>
      </Card>
      <Modal open={invite} onClose={() => setInvite(false)} title="Invite a staff member" footer={<><Button variant="ghost" onClick={() => setInvite(false)}>Cancel</Button><Button variant="brand" onClick={() => { setInvite(false); toast({ tone: 'success', title: 'Invitation prepared (demo)', body: 'No email was sent.' }); }}><Mail className="h-4 w-4" />Send invite</Button></>}>
        <div className="space-y-4"><Field label="Email"><Input type="email" placeholder="name@agency.com" /></Field><Field label="Role"><Select>{Object.keys(ROLE_INFO).filter((r) => r !== 'Owner').map((r) => <option key={r}>{r}</option>)}</Select></Field></div>
      </Modal>
    </>
  );
}

/* ================================================================== sub-agents */

export function SubAgents() {
  const toast = useToast();
  const [edit, setEdit] = useState<(typeof SUB_AGENTS)[number] | null>(null);
  return (
    <>
      <BHead title="Branches & sub-agents" sub="Give branches their own login, a slice of your credit and an extra markup. Their bookings roll up to you." actions={<Button size="sm" variant="brand" onClick={() => toast({ tone: "info", title: 'Invite form (demo)' })}><Plus className="h-3.5 w-3.5" />Add sub-agent</Button>} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SUB_AGENTS.map((s) => (
          <Card key={s.name}>
            <div className="flex items-start justify-between"><div><p className="font-bold">{s.name}</p><p className="text-sm text-ink-soft">{s.kind} · {s.city}</p></div><Badge tone={s.status === 'Active' ? 'success' : 'warning'}>{s.status}</Badge></div>
            <div className="mt-5"><div className="flex justify-between text-xs"><span className="text-ink-faint">Credit used</span><span className="font-mono">{npr(s.used)} / {npr(s.credit)}</span></div><Progress className="mt-1.5" value={s.used / s.credit * 100} tone={s.used / s.credit > 0.9 ? 'rhodo' : 'brand'} /></div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-ink-faint">Sales, 30 days</dt><dd className="font-mono font-semibold">{npr(s.gmv, { compact: true })}</dd></div><div><dt className="text-xs text-ink-faint">Their markup</dt><dd className="font-mono font-semibold">{s.markup}</dd></div></dl>
            <div className="mt-5 flex gap-2"><Button size="sm" onClick={() => setEdit(s)}>Adjust credit</Button><Button size="sm" variant="ghost">Report</Button></div>
          </Card>
        ))}
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={`Credit for ${edit?.name}`} description={`Taken from your own credit line (${npr(AGENCY.creditLimit - AGENCY.creditUsed)} available).`} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="brand" onClick={() => { setEdit(null); toast({ tone: 'success', title: 'Credit updated (demo)' }); }}>Save</Button></>}>
        {edit && <div className="grid gap-4 sm:grid-cols-2"><Field label="Credit limit (NPR)"><Input type="number" defaultValue={edit.credit} /></Field><Field label="Extra markup %"><Input defaultValue={edit.markup.replace(/[+%]/g, '')} /></Field></div>}
      </Modal>
    </>
  );
}

/* ================================================================== settings */

export function Settings() {
  const toast = useToast();
  const [tab, setTab] = useState<'pricing' | 'storefront' | 'api' | 'notify'>('pricing');
  const [reveal, setReveal] = useState(false);
  const save = () => toast({ tone: 'success', title: 'Saved (demo)', body: 'Nothing was sent.' });
  return (
    <>
      <BHead title="Settings" />
      <Card pad={false}>
        <Tabs className="px-3" value={tab} onChange={setTab} items={[{ value: 'pricing', label: 'Your pricing' }, { value: 'storefront', label: 'Storefront' }, { value: 'api', label: 'Developers' }, { value: 'notify', label: 'Notifications' }]} />
        <div className="p-5">
          {tab === 'pricing' && (
            <div className="max-w-2xl space-y-4">
              <p className="text-sm text-ink-soft">Default markup added on top of your net rate. The customer sees one price; markup is never itemised on their ticket.</p>
              {[['Domestic flights', '2.0'], ['International flights', '1.5'], ['Bus', '5'], ['Hotels', '8'], ['eSIM', '10'], ['Tours', '6']].map(([p, v]) => <div key={p} className="flex items-center gap-4"><span className="flex-1 text-sm font-medium">{p}</span><div className="w-28"><Input defaultValue={v} className="text-right" /></div><span className="text-sm text-ink-faint">%</span></div>)}
              <Button variant="brand" onClick={save}>Save pricing</Button>
            </div>
          )}
          {tab === 'storefront' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <Notice tone="success" title="Live at himaltreks.yatrahyve.test">Approved by YatraHyve operations on 2 Nov.</Notice>
                <Field label="Your domain" hint="Point a CNAME to storefronts.yatrahyve.test, then verify"><div className="flex gap-2"><Input defaultValue="book.himaltreks.test" /><Button>Verify</Button></div></Field>
                <Field label="Brand colour"><div className="flex gap-2">{['#0f5257', '#b4441c', '#1d4ed8', '#7c3aed'].map((c, i) => <button key={c} aria-label={c} className={cx('h-9 w-9 rounded-lg ring-offset-2', i === 0 && 'ring-2 ring-ink')} style={{ background: c }} />)}</div></Field>
                <Field label="Products on your storefront"><div className="flex flex-wrap gap-2">{['Flights', 'Bus', 'Hotels', 'Tours', 'eSIM'].map((p) => <Badge key={p} tone="brand"><Check className="h-3 w-3" />{p}</Badge>)}</div></Field>
                <Button variant="brand" onClick={save}>Submit changes for review</Button>
              </div>
              <div className="overflow-hidden rounded-2xl ring-1 ring-line"><div className="flex items-center gap-2 bg-[#0f5257] px-4 py-3 text-white"><Store className="h-4 w-4" /><b>Himal Treks</b><span className="ml-auto text-xs opacity-70">Flights · Bus · Hotels</span></div><div className="space-y-3 bg-paper p-5"><p className="font-display text-2xl">Fly anywhere in Nepal</p><div className="h-10 rounded-lg bg-white ring-1 ring-line" /><div className="h-10 w-32 rounded-lg bg-[#0f5257]" /><p className="text-[11px] text-ink-faint">Booking platform: YatraHyve</p></div></div>
            </div>
          )}
          {tab === 'api' && (
            <div className="max-w-2xl space-y-5">
              <p className="text-sm text-ink-soft">Book through the YatraHyve API from your own system. Requests are billed to this wallet.</p>
              {[['Sandbox key', 'yh_test_4f9c••••••••a21b', 'Sandbox'], ['Production key', 'yh_live_••••••••••••7d02', 'Live']].map(([l, k, t]) => <div key={l} className="flex flex-wrap items-center gap-3 rounded-xl p-4 ring-1 ring-line"><KeyRound className="h-4 w-4 text-ink-faint" /><span className="flex-1"><b className="block text-sm">{l}</b><span className="font-mono text-xs text-ink-soft">{reveal && t === 'Sandbox' ? 'yh_test_4f9c8a7e2d1b0c9fa21b' : k}</span></span><Badge tone={t === 'Live' ? 'success' : 'info'}>{t}</Badge>{t === 'Sandbox' && <Button size="xs" variant="ghost" onClick={() => setReveal(!reveal)}>{reveal ? 'Hide' : 'Reveal'}</Button>}<Button size="xs" onClick={() => toast({ tone: "info", title: 'Copied (demo key)' })}><Copy className="h-3 w-3" /></Button></div>)}
              <Field label="Webhook URL" hint="Signed with HMAC-SHA256; booking.issued, booking.cancelled, refund.credited"><Input defaultValue="https://api.himaltreks.test/hooks/yatrahyve" /></Field>
              <div className="flex gap-2"><Button onClick={() => toast({ tone: 'success', title: 'Test event queued (demo)', body: 'No request was sent.' })}><Globe2 className="h-4 w-4" />Send test event</Button><Button variant="ghost" onClick={() => toast({ tone: "info", title: 'Rotate needs a second owner (demo)' })}>Rotate keys</Button></div>
            </div>
          )}
          {tab === 'notify' && (
            <div className="max-w-xl divide-y divide-line">
              {[['Booking issued', true], ['Hold about to expire', true], ['Wallet below threshold', true], ['Refund credited', true], ['Monthly invoice', true], ['Product news from YatraHyve', false]].map(([l, on]) => <div key={String(l)} className="flex items-center justify-between py-3.5 text-sm"><span>{l}</span><Toggle on={Boolean(on)} label={String(l)} /></div>)}
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

/* ================================================================== approvals (company persona) */

export function Approvals() {
  const { persona } = usePersona();
  const toast = useToast();
  const [list, setList] = useState(APPROVALS);
  const [decline, setDecline] = useState<string | null>(null);
  const act = (id: string, ok: boolean) => { setList((l) => l.filter((a) => a.id !== id)); toast({ tone: ok ? 'success' : 'info', title: ok ? `${id} approved (demo)` : `${id} declined (demo)`, body: ok ? 'The traveller can now pay.' : 'The booking would be cancelled and seats released.' }); };
  return (
    <>
      <BHead title="Approvals" sub="Out-of-policy trips wait here: department head first, then company admin." />
      {persona !== 'company' && <Notice tone="info" className="mb-6">Approvals belong to company accounts. Switch persona from the masthead to see the company view.</Notice>}
      {list.length === 0 ? <Card className="py-16 text-center"><Check className="mx-auto h-10 w-10 text-leaf-600" /><p className="mt-3 font-semibold">All caught up</p></Card> : (
        <div className="space-y-4">
          {list.map((a) => (
            <Card key={a.id}>
              <div className="flex flex-wrap items-start gap-4">
                <Avatar name={a.traveller} size={40} />
                <div className="min-w-[200px] flex-1">
                  <p className="font-bold">{a.traveller} <span className="font-normal text-ink-faint">· {a.dept}</span></p>
                  <p className="text-sm">{a.trip}</p>
                  <p className="mt-2 inline-flex rounded-lg bg-marigold-50 px-2 py-1 text-xs font-medium text-marigold-800">{a.policy}</p>
                  <p className="mt-2 text-sm text-ink-soft">“{a.reason}”</p>
                </div>
                <div className="text-right"><p className="font-mono text-lg font-bold">{npr(a.cost)}</p><p className="text-xs text-ink-faint">{a.level} level · waiting {a.age}</p></div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                <ol className="mr-auto flex items-center gap-2 text-xs">{['Department', 'Company'].map((l, i) => <li key={l} className={cx('flex items-center gap-1 rounded-full px-2 py-0.5', l === a.level ? 'bg-brand-50 font-semibold text-brand-800' : i === 0 ? 'text-leaf-700' : 'text-ink-faint')}>{l === a.level ? '●' : i === 0 ? <Check className="h-3 w-3" /> : '○'}{l}</li>)}</ol>
                <Button size="sm" variant="ghost" className="text-rhodo-600" onClick={() => setDecline(a.id)}><X className="h-4 w-4" />Decline</Button>
                <Button size="sm" variant="brand" onClick={() => act(a.id, true)}><Check className="h-4 w-4" />Approve</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!decline} onClose={() => setDecline(null)} title="Decline trip" description="Declining cancels the held booking. The traveller is told why." footer={<><Button variant="ghost" onClick={() => setDecline(null)}>Back</Button><Button variant="danger" onClick={() => { act(decline!, false); setDecline(null); }}>Decline & cancel</Button></>}>
        <Textarea placeholder="Reason" />
      </Modal>
    </>
  );
}

function Toggle({ on, label }: { on: boolean; label: string }) {
  const [v, setV] = useState(on);
  return <Switch checked={v} onChange={setV} label={label} />;
}
