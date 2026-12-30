'use client';

import Link from 'next/link';
import { createClient } from '@supabase/supabase-js';
import { useEffect, useRef, useState, type FormEvent } from 'react';

const recoveryStorageKey = 'hewait-password-recovery';

function createRecoveryClient() {
  const memory = new Map<string, string>();
  const verifierKey = recoveryStorageKey + '-code-verifier';
  // Only the PKCE verifier survives the redirect. Recovery sessions stay in memory.
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: {
        flowType: 'pkce',
        storageKey: recoveryStorageKey,
        storage: {
          getItem: (key) => key === verifierKey ? window.localStorage.getItem(key) : memory.get(key) ?? null,
          setItem: (key, value) => {
            if (key === verifierKey) window.localStorage.setItem(key, value);
            else memory.set(key, value);
          },
          removeItem: (key) => {
            if (key === verifierKey) window.localStorage.removeItem(key);
            else memory.delete(key);
          },
        },
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}

export default function ResetPasswordPage() {
  const code = useRef<string | null>(null);
  const client = useRef<ReturnType<typeof createRecoveryClient> | null>(null);
  const [mode, setMode] = useState<'loading' | 'request' | 'reset' | 'done'>('loading');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const url = new URL(window.location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const callbackCode = url.searchParams.get('code');
    const callbackError = url.searchParams.has('error') || fragment.has('error');
    if (callbackCode || callbackError || fragment.has('access_token')) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    if (callbackCode) code.current = callbackCode;
    setMode(code.current ? 'reset' : 'request');
    if (callbackError || fragment.has('access_token')) {
      setMessage('تعذر استخدام الرابط. اطلب رابطًا جديدًا وافتحه في المتصفح نفسه.');
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    if (mode === 'reset' && password !== form.get('confirmation')) {
      setMessage('كلمتا المرور غير متطابقتين.');
      return;
    }
    setMessage('');
    setBusy(true);
    try {
      const auth = (client.current ??= createRecoveryClient()).auth;
      if (mode === 'request') {
        const { error } = await auth.resetPasswordForEmail(String(form.get('email')).trim(), {
          redirectTo: new URL('/reset-password', window.location.origin).href,
        });
        if (error && error.status !== 404) throw error;
        setMessage('إذا كان البريد مرتبطًا بحساب، ستصلك رسالة. افتح الرابط الجديد في المتصفح نفسه الذي طلبته منه.');
        return;
      }

      if (code.current) {
        const { data, error } = await auth.exchangeCodeForSession(code.current);
        code.current = null;
        // This client's verifier is generated exclusively by resetPasswordForEmail.
        if (error || !data.session) {
          setMode('request');
          setMessage('تعذر استخدام الرابط. اطلب رابطًا جديدًا وافتحه في المتصفح نفسه.');
          return;
        }
      }
      const { error } = await auth.updateUser({ password });
      if (error) {
        if (error.code === 'session_not_found' || error.code === 'refresh_token_not_found') {
          setMode('request');
          setMessage('انتهت جلسة الاستعادة. اطلب رابطًا جديدًا.');
        } else {
          setMessage('تعذر حفظ كلمة المرور. جرّب كلمة مرور أقوى أو حاول مجددًا.');
        }
        return;
      }
      await auth.signOut({ scope: 'local' });
      setMode('done');
      setMessage('حُفظت كلمة المرور الجديدة. يمكنك الآن تسجيل الدخول.');
    } catch {
      setMessage('تعذر إكمال الطلب الآن. حاول مجددًا.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main dir="rtl" className="mx-auto max-w-md space-y-5 px-5 py-12">
      <h1 className="text-2xl font-bold">استعادة كلمة المرور</h1>
      {(mode === 'request' || mode === 'reset') && (
        <form key={mode} onSubmit={submit} className="space-y-4">
          {mode === 'request' ? (
            <label className="block">
              البريد الإلكتروني
              <input name="email" type="email" autoComplete="email" dir="ltr" required className="custom-input" />
            </label>
          ) : (
            <>
              <label className="block">
                كلمة المرور الجديدة
                <input name="password" type="password" autoComplete="new-password" minLength={8} required className="custom-input" />
              </label>
              <label className="block">
                تأكيد كلمة المرور
                <input name="confirmation" type="password" autoComplete="new-password" minLength={8} required className="custom-input" />
              </label>
            </>
          )}
          <button type="submit" disabled={busy} className="btn-base btn-primary">
            {mode === 'request' ? 'إرسال رابط الاستعادة' : 'حفظ كلمة المرور'}
          </button>
        </form>
      )}
      <p role="status">{message}</p>
      <Link href="/" className="underline">العودة إلى الموقع</Link>
    </main>
  );
}
