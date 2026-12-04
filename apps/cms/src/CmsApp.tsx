import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Lock, ShieldCheck } from 'lucide-react';
import { Logo } from '@yatrahyve/ui';
import { ApiError, get, post, type CmsUser } from './api';
import { CmsProvider, useCms } from './context';
import { Shell } from './components/Shell';
import { Btn, ErrorNote } from './components/ui';
import { DashboardPage } from './pages/Dashboard';
import { EntryEditorPage } from './pages/EntryEditor';
import { EntryListPage, PageBySlug } from './pages/EntryList';
import { FooterPage, HomepagePage, NavigationPage } from './pages/Singletons';
import { MediaPage } from './pages/Media';
import { SeoPage } from './pages/Seo';
import { SuppressionsPage } from './pages/Marketing';
import { AccountPage, ActivityPage, SettingsPage, UsersPage } from './pages/Admin';
import { PreviewPage, SearchPage } from './pages/Preview';

function Login({ onDone }: { onDone: (u: CmsUser) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onDone((await post<{ user: CmsUser }>('/auth/login', { email, password })).user);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };
  const input = 'mt-1.5 h-11 w-full rounded-xl border border-line-strong px-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';
  return (
    <div className="grid min-h-screen bg-brand-950 lg:grid-cols-[1fr_480px]">
      <div className="relative hidden overflow-hidden lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_25%,rgba(244,180,60,0.28),transparent_45%),radial-gradient(circle_at_20%_85%,rgba(19,138,133,0.4),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <Logo light suffix={<span className="ml-1 text-xs font-bold uppercase tracking-[0.2em] text-marigold-300">Content studio</span>} />
          <div className="max-w-md">
            <p className="text-3xl font-extrabold leading-tight">Tell Nepal where to fly next.</p>
            <p className="mt-3 text-brand-200">Manage the YatraHyve homepage, destinations, travel stories, campaigns and pages — draft, review and publish without a developer.</p>
          </div>
          <p className="text-xs text-brand-300">For YatraHyve marketing and content staff. Booking operations live in the Operations console.</p>
        </div>
      </div>
      <div className="flex items-center justify-center bg-white px-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <div className="lg:hidden">
            <Logo />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">Sign in to the CMS</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ink-soft">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Every change is recorded.
            </p>
          </div>
          <label className="block text-sm font-semibold text-ink-soft">
            Work email
            <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="block text-sm font-semibold text-ink-soft">
            Password
            <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <ErrorNote msg={err} />
          <Btn type="submit" loading={busy} className="h-11 w-full">
            <Lock className="h-4 w-4" /> Sign in
          </Btn>
        </form>
      </div>
    </div>
  );
}

/** First sign-in with a password an administrator chose (or after a reset): pick your own before anything else. */
function ChoosePassword({ user, onDone, onLogout }: { user: CmsUser; onDone: (u: CmsUser) => void; onLogout: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = !!again && next !== again;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) return setErr('The new passwords don’t match');
    setBusy(true);
    setErr(null);
    try {
      await post('/auth/password', { currentPassword: cur, newPassword: next });
      onDone((await get<{ user: CmsUser }>('/auth/me')).user);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Couldn’t change the password');
    } finally {
      setBusy(false);
    }
  };
  const input = 'mt-1.5 h-11 w-full rounded-xl border border-line-strong px-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-100';
  return (
    <main className="flex min-h-screen items-center justify-center bg-cloud px-4 py-10">
      <form onSubmit={submit} className="w-full max-w-md space-y-5 rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-8" aria-labelledby="choose-password-title">
        <Logo className="h-8" />
        <div>
          <h1 id="choose-password-title" className="text-xl font-extrabold text-ink">Choose your own password</h1>
          <p className="mt-1 text-sm text-ink-soft">Welcome, {user.fullName}. An administrator set your current password, so replace it before you continue.</p>
        </div>
        <label className="block text-sm font-semibold text-ink-soft">
          Current (temporary) password
          <input className={input} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        </label>
        <label className="block text-sm font-semibold text-ink-soft">
          New password
          <input className={input} type="password" autoComplete="new-password" minLength={12} value={next} onChange={(e) => setNext(e.target.value)} required aria-describedby="pw-hint" />
          <span id="pw-hint" className="mt-1 block text-xs font-normal text-ink-faint">At least 12 characters, different from the temporary one.</span>
        </label>
        <label className="block text-sm font-semibold text-ink-soft">
          New password again
          <input className={input} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required aria-invalid={mismatch} />
          {mismatch && <span className="mt-1 block text-xs font-normal text-rhodo-700">Doesn’t match the new password.</span>}
        </label>
        <ErrorNote msg={err} />
        <Btn type="submit" loading={busy} className="h-11 w-full" disabled={!cur || next.length < 12 || next !== again}>
          <ShieldCheck className="h-4 w-4" /> Save and continue
        </Btn>
        <button type="button" onClick={onLogout} className="w-full text-center text-sm font-semibold text-ink-soft hover:text-ink">Sign out</button>
      </form>
    </main>
  );
}

function Guard({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return ok ? <>{children}</> : <ErrorNote msg="You don’t have access to this section. Ask a Super Admin if you need it." />;
}

function AppRoutes() {
  const { area, cap } = useCms();
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/homepage" element={<Guard ok={area('homepage')}><HomepagePage /></Guard>} />
        <Route path="/content/:type" element={<EntryListPage />} />
        <Route path="/content/:type/:id" element={<EntryEditorPage />} />
        <Route path="/pages/:slug" element={<PageBySlug />} />
        <Route path="/media" element={<MediaPage />} />
        <Route path="/navigation" element={<Guard ok={area('navigation')}><NavigationPage /></Guard>} />
        <Route path="/footer" element={<Guard ok={area('footer')}><FooterPage /></Guard>} />
        <Route path="/marketing/suppressions" element={<Guard ok={area('promotions') || cap('approve')}><SuppressionsPage /></Guard>} />
        <Route path="/seo" element={<Guard ok={area('seo')}><SeoPage /></Guard>} />
        <Route path="/users" element={<Guard ok={cap('users')}><UsersPage /></Guard>} />
        <Route path="/activity" element={<Guard ok={cap('activity')}><ActivityPage /></Guard>} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/preview" element={<PreviewPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}

export function CmsApp() {
  const [user, setUser] = useState<CmsUser | null | undefined>(undefined);
  useEffect(() => {
    get<{ user: CmsUser }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => setUser(null));
    const on = () => setUser(null);
    window.addEventListener('cms:unauthorized', on);
    return () => window.removeEventListener('cms:unauthorized', on);
  }, []);
  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setUser(null);
  }, []);
  if (user === undefined) return null;
  if (!user) return <Login onDone={setUser} />;
  if (user.mustChangePassword) return <ChoosePassword user={user} onDone={setUser} onLogout={logout} />;
  return (
    <CmsProvider user={user} logout={logout}>
      <AppRoutes />
    </CmsProvider>
  );
}
