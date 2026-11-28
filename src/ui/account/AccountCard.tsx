import { useState } from 'preact/hooks';
import { account, passwordRecovery, sendPasswordReset, setNewPassword, signIn, signOut, signUp, syncNow, syncStatus } from '../../sync/account';
import { settings, updateSettings } from '../../state/store';
import { showToast } from '../../state/ui';
import { Segmented } from '../components/common';
import { Icon } from '../components/Icon';

function ago(t: number | null) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

export function AccountCard() {
  const a = account.value;
  if (a) return <SignedIn email={a.email} />;
  return <SignInForm />;
}

function SignedIn({ email }: { email: string }) {
  const st = syncStatus.value;
  const [name, setName] = useState(settings.value.displayName);
  const [busy, setBusy] = useState(false);
  const label =
    st.state === 'syncing' ? 'Syncing…' : st.state === 'offline' ? 'Offline — changes will sync when you are back online' : st.state === 'error' ? `Sync problem: ${st.error}` : st.lastSyncAt ? `Synced ${ago(st.lastSyncAt)}` : 'Ready to sync';
  return (
    <section class="card highlight" data-testid="account-card">
      <div class="row-between">
        <h3>Your account</h3>
        <span class={`sync-dot ${st.state}`} title={label} />
      </div>
      <p class="small">
        Signed in as <strong>{email}</strong>
      </p>
      <p class={`small ${st.state === 'error' ? 'warn' : 'muted'}`} data-testid="sync-status">
        {label}
      </p>
      <label class="field">
        <span class="field-label">Your name (shown on share links and images)</span>
        <input value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={() => name !== settings.value.displayName && updateSettings({ displayName: name.trim() })} />
      </label>
      <div class="row gap wrap">
        <button
          class="btn"
          disabled={st.state === 'syncing'}
          onClick={async () => {
            await syncNow();
            if (syncStatus.value.state === 'idle') showToast('Up to date');
          }}
          data-testid="sync-now"
        >
          <Icon name="undo" size={16} /> Sync now
        </button>
        <button
          class="btn ghost"
          disabled={busy}
          onClick={async () => {
            const remove = confirm('Sign out?\n\nOK = also remove your data from this device (it stays in your account)\nCancel = keep a copy here for next time');
            setBusy(true);
            await signOut(remove);
            setBusy(false);
            showToast('Signed out');
          }}
        >
          Sign out
        </button>
      </div>
      <p class="hint">Your places, spots, trips, photos, lists and costs sync to every device you sign in on. Offline areas stay on each device.</p>
    </section>
  );
}

function SignInForm() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  const submit = async (e: Event) => {
    e.preventDefault();
    setMsg(null);
    if (!navigator.onLine) return setMsg({ text: 'You need a connection to sign in.', bad: true });
    setBusy(true);
    try {
      if (mode === 'up') {
        if (password.length < 8) throw new Error('Use at least 8 characters for your password.');
        const r = await signUp(email.trim(), password, name.trim());
        setMsg({ text: r.needsConfirm ? 'Account created. Check your email and tap the confirmation link, then sign in here.' : 'Account created — you are signed in.' });
        if (r.needsConfirm) setMode('in');
      } else {
        await signIn(email.trim(), password);
      }
    } catch (err) {
      setMsg({ text: (err as Error).message, bad: true });
    }
    setBusy(false);
  };

  return (
    <section class="card highlight" data-testid="account-card">
      <h3>Sign in to sync</h3>
      <p class="small muted">Create a free account to keep your map, spots and trips on all your devices — phone, tablet and computer. Everything still works offline without one.</p>
      <Segmented value={mode} onChange={setMode} options={[{ value: 'in', label: 'Sign in' }, { value: 'up', label: 'Create account' }]} />
      <form onSubmit={submit}>
        {mode === 'up' && (
          <label class="field">
            <span class="field-label">Your name</span>
            <input value={name} autoComplete="name" onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
        )}
        <label class="field">
          <span class="field-label">Email</span>
          <input type="email" required autoComplete="email" value={email} onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)} data-testid="auth-email" />
        </label>
        <label class="field">
          <span class="field-label">Password</span>
          <input type="password" required minLength={mode === 'up' ? 8 : 1} autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={password} onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)} data-testid="auth-password" />
        </label>
        {msg && <p class={`small ${msg.bad ? 'warn' : ''}`} data-testid="auth-message">{msg.text}</p>}
        <div class="row gap wrap">
          <button class="btn primary" type="submit" disabled={busy} data-testid="auth-submit">
            {busy ? 'Please wait…' : mode === 'up' ? 'Create account' : 'Sign in'}
          </button>
          {mode === 'in' && (
            <button
              type="button"
              class="btn ghost small"
              disabled={busy || !email}
              onClick={async () => {
                try {
                  await sendPasswordReset(email.trim());
                  setMsg({ text: 'If that email has an account, a reset link is on its way.' });
                } catch (err) {
                  setMsg({ text: (err as Error).message, bad: true });
                }
              }}
            >
              Forgot password?
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

export function PasswordRecoveryModal() {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  if (!passwordRecovery.value) return null;
  return (
    <div class="modal" role="dialog" aria-label="Choose a new password">
      <form
        class="modal-card"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            if (pw.length < 8) throw new Error('Use at least 8 characters.');
            await setNewPassword(pw);
            showToast('Password updated');
          } catch (x) {
            setErr((x as Error).message);
          }
        }}
      >
        <h2>Choose a new password</h2>
        <input type="password" autoComplete="new-password" value={pw} onInput={(e) => setPw((e.currentTarget as HTMLInputElement).value)} />
        {err && <p class="small warn">{err}</p>}
        <div class="row gap">
          <button class="btn primary" type="submit">
            Save password
          </button>
          <button type="button" class="btn ghost" onClick={() => (passwordRecovery.value = false)}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
