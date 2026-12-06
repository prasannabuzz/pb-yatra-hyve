/**
 * Staff (5.7, `b2b.users.manage`): the agency's own user accounts. Add someone with a role and a temporary password
 * shown once, change roles, disable or re-enable, and issue a new temporary password. The agency always keeps an
 * active Agency Admin, and nobody changes their own access here.
 */
import { useCallback, useEffect, useState } from 'react';
import type { AgencyStaffList, AgencyStaffMember, AgencyStaffRole } from '@yatrahyve/shared';
import { dt, get, message, post, put } from '../api';
import { Btn, ErrorNote, Field, Input, Loading, Note, Panel, Select, Tag } from '../ui';
import { TemporaryPassword } from './SubAgents';

import { tt } from '../i18n';
const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

function AddForm({ roles, onDone, onCancel }: { roles: AgencyStaffList['roles']; onDone: (email: string, password: string) => void; onCancel: () => void }) {
  const [f, setF] = useState({ fullName: '', email: '', phone: '', role: 'AGENCY_BOOKER' as AgencyStaffRole });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3 rounded-xl border border-line p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const bad: Record<string, string> = {};
        if (f.fullName.trim().length < 2) bad.fullName = 'Enter their full name';
        if (!emailOk(f.email)) bad.email = 'Enter a valid email address';
        if (f.phone.trim() && !/^[0-9+\-\s]{6,20}$/.test(f.phone.trim())) bad.phone = 'Enter a valid phone number';
        setErrors(bad);
        if (Object.keys(bad).length) return;
        setBusy(true);
        setErr(null);
        try {
          const r = await post<{ member: AgencyStaffMember; temporaryPassword: string }>('/staff', { fullName: f.fullName.trim(), email: f.email.trim(), phone: f.phone.trim() || null, role: f.role });
          onDone(r.member.email, r.temporaryPassword);
        } catch (e2) {
          setErr(message(e2));
        }
        setBusy(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tt('Full name')} required error={errors.fullName}>
          {(p) => <Input {...p} autoComplete="off" value={f.fullName} maxLength={120} onChange={(e) => setF({ ...f, fullName: e.target.value })} />}
        </Field>
        <Field label={tt('Email')} required error={errors.email} hint={tt('They sign in with this')}>
          {(p) => <Input {...p} type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
        </Field>
        <Field label={tt('Phone')} error={errors.phone}>
          {(p) => <Input {...p} type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}
        </Field>
      </div>
      <fieldset>
        <legend className="text-sm font-semibold text-ink">{tt('Role')}</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {roles.map((r) => (
            <label key={r.code} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
              <input type="radio" name="role" className="mt-0.5" checked={f.role === r.code} onChange={() => setF({ ...f, role: r.code })} />
              <span>
                <span className="block font-semibold text-ink">{r.name}</span>
                <span className="block text-xs text-ink-soft">{r.help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <ErrorNote msg={err} />
      <div className="flex gap-2">
        <Btn type="submit" loading={busy}>
          {tt('Add and create password')}
        </Btn>
        <Btn type="button" variant="secondary" onClick={onCancel}>
          {tt('Cancel')}
        </Btn>
      </div>
    </form>
  );
}

function Row({ m, roles, onChanged, onPassword }: { m: AgencyStaffMember; roles: AgencyStaffList['roles']; onChanged: (text: string) => void; onPassword: (email: string, password: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const current = (m.roles.find((r) => roles.some((x) => x.code === r.code))?.code ?? '') as AgencyStaffRole | '';
  // Pick, then save: a keyboard user moving through the list must not change the role on every step.
  const [role, setRole] = useState<AgencyStaffRole | ''>(current);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(message(e));
    }
    setBusy(null);
  };
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
          {m.fullName}
          {m.you && <Tag tone="brand">{tt('You')}</Tag>}
          {!m.isActive && <Tag tone="neutral">{tt('Disabled')}</Tag>}
          {m.lockedUntil && <Tag tone="warning">{tt('Locked')}</Tag>}
        </p>
        {m.you && <p className="text-sm text-ink-soft">{m.roles.map((r) => r.name).join(', ')}</p>}
      </div>
      <p className="break-all text-xs text-ink-soft">
        {m.email}
        {m.phone ? tt(' · {0}', m.phone) : ''} · {m.lastLoginAt ? tt('Last signed in {0}', dt(m.lastLoginAt)) : tt('Not signed in yet')}
      </p>
      {!m.you && (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={tt('Role for {0}', m.fullName)} value={role} disabled={!!busy} className="h-9 w-full sm:w-64" onChange={(e) => setRole(e.target.value as AgencyStaffRole)}>
            {!current && <option value="">{tt('Choose a role')}</option>}
            {roles.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </Select>
          {role && role !== current && (
            <Btn
              size="sm"
              loading={busy === 'role'}
              onClick={() =>
                run('role', async () => {
                  await put(`/staff/${m.id}/role`, { role });
                  onChanged(`${m.fullName} is now ${roles.find((r) => r.code === role)?.name ?? role}.`);
                })
              }
            >
              {tt('Save role')}
            </Btn>
          )}
          {m.isActive && (
            <Btn
              size="sm"
              variant="secondary"
              loading={busy === 'reset'}
              onClick={() =>
                run('reset', async () => {
                  const r = await post<{ member: AgencyStaffMember; temporaryPassword: string }>(`/staff/${m.id}/reset-password`);
                  onPassword(r.member.email, r.temporaryPassword);
                })
              }
            >
              {tt('New password')}
            </Btn>
          )}
          <Btn
            size="sm"
            variant={m.isActive ? 'ghost' : 'secondary'}
            loading={busy === 'active'}
            onClick={() =>
              run('active', async () => {
                await post(`/staff/${m.id}/${m.isActive ? 'disable' : 'enable'}`);
                onChanged(m.isActive ? `${m.fullName} can no longer sign in and was signed out.` : `${m.fullName} can sign in again.`);
              })
            }
          >
            {m.isActive ? tt('Disable') : tt('Enable')}
          </Btn>
        </div>
      )}
      <ErrorNote msg={err} />
    </li>
  );
}

export function StaffPage() {
  const [v, setV] = useState<AgencyStaffList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [password, setPassword] = useState<{ email: string; password: string; title: string } | null>(null);
  const load = useCallback(
    () =>
      get<AgencyStaffList>('/staff')
        .then(setV)
        .catch((e) => setErr(message(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const changed = (text: string) => {
    setNotice(text);
    setPassword(null);
    void load();
  };
  const active = v?.staff.filter((s) => s.isActive).length ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{tt('Staff')}</h1>
          <p className="mt-1 max-w-3xl text-sm text-ink-soft">{tt('Everyone who signs in for your agency. What they can do depends on their role. Changes apply straight away.')}</p>
        </div>
        {!adding && <Btn onClick={() => (setAdding(true), setNotice(null), setPassword(null))}>{tt('Add staff member')}</Btn>}
      </div>
      <div aria-live="polite" className="space-y-3">
        {notice && <Note tone="success">{notice}</Note>}
        {password && <TemporaryPassword email={password.email} password={password.password} title={password.title} onClose={() => setPassword(null)} />}
      </div>
      <ErrorNote msg={err} />
      {!v ? (
        !err && <Loading rows={4} />
      ) : (
        <>
          {adding && (
            <AddForm
              roles={v.roles}
              onCancel={() => setAdding(false)}
              onDone={(email, pw) => {
                setAdding(false);
                setNotice(null);
                setPassword({ email, password: pw, title: tt('Account created for {0}', email) });
                void load();
              }}
            />
          )}
          <Panel title={tt('{0} account{1}', v.staff.length, v.staff.length === 1 ? '' : 's')} subtitle={tt('{0} active', active)}>
            <ul className="divide-y divide-line">
              {v.staff.map((m) => (
                <Row key={`${m.id}:${m.roles.map((r) => r.code).join()}`} m={m} roles={v.roles} onChanged={changed} onPassword={(email, pw) => (setNotice(null), setPassword({ email, password: pw, title: tt('New password for {0}', email) }))} />
              ))}
            </ul>
          </Panel>
          <Panel title={tt('Roles')}>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              {v.roles.map((r) => (
                <div key={r.code}>
                  <dt className="font-semibold text-ink">{r.name}</dt>
                  <dd className="text-ink-soft">{r.help}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </>
      )}
    </div>
  );
}
