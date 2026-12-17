import { useMemo, useState } from 'react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { CheckCircle2, ExternalLink, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { auth } from '../lib/firebase';

const CALLBACK_PATH = '/__cadence_auth_callback';

function resolveSafeCallbackUrl(raw: string | null): string | null {
  const value = (raw || '').trim();
  if (!value || value === CALLBACK_PATH) {
    return CALLBACK_PATH;
  }
  try {
    const parsed = new URL(value);
    const isLocalHost =
      parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    if (
      parsed.protocol === 'http:' &&
      isLocalHost &&
      parsed.pathname === CALLBACK_PATH
    ) {
      return parsed.toString();
    }
  } catch {
    // Reject invalid URLs
  }
  return null;
}

export function ExternalAuthBridge() {
  const params = useMemo(
    () => new URLSearchParams(window.location.search),
    []
  );
  const nonce = (params.get('nonce') || '').trim();
  const mode = params.get('mode') === 'drive' ? 'drive' : 'firebase';
  const loginHint = (params.get('loginHint') || '').trim();
  const scopes = useMemo(
    () =>
      (params.get('scopes') || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('https://')),
    [params]
  );
  const callbackUrl = useMemo(
    () => resolveSafeCallbackUrl(params.get('callbackUrl')),
    [params]
  );

  const [status, setStatus] = useState<
    'idle' | 'signing_in' | 'completing' | 'done' | 'canceled' | 'error'
  >(!nonce || !callbackUrl ? 'error' : 'idle');
  const [signedInEmail, setSignedInEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState(
    !nonce || !callbackUrl
      ? 'Invalid or expired Cadence sign-in link. Please start sign-in again from Cadence Desktop.'
      : ''
  );

  const postToDesktop = async (payload: Record<string, unknown>) => {
    if (!callbackUrl || !nonce) return false;
    const res = await fetch(callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce, ...payload }),
    });
    return res.ok;
  };

  const handleContinueWithGoogle = async () => {
    if (!nonce || !callbackUrl) return;
    setStatus('signing_in');
    setErrorMessage('');

    try {
      const provider = new GoogleAuthProvider();
      for (const scope of scopes) {
        provider.addScope(scope);
      }
      if (loginHint) {
        provider.setCustomParameters({ login_hint: loginHint });
      } else {
        provider.setCustomParameters({ prompt: 'select_account' });
      }

      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const idToken = credential?.idToken || '';
      const accessToken = credential?.accessToken || '';

      if (!idToken && !accessToken) {
        throw new Error(
          'Google sign-in completed, but no OAuth credential was returned. Please try again.'
        );
      }

      setStatus('completing');
      const delivered = await postToDesktop({
        ok: true,
        idToken,
        accessToken,
        email: result.user.email || '',
      });

      if (!delivered) {
        throw new Error(
          'Could not deliver credentials back to Cadence Desktop. Make sure Cadence is still open and try again.'
        );
      }

      setSignedInEmail(result.user.email || result.user.displayName || '');
      setStatus('done');
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          // Browser may block closing tabs not opened by script
        }
      }, 1200);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setStatus('idle');
        setErrorMessage('Sign-in popup was closed before completing. Click below to try again.');
        return;
      }
      setStatus('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete Google sign-in.'
      );
    }
  };

  const handleCancel = async () => {
    try {
      await postToDesktop({
        ok: false,
        canceled: true,
        error: 'Google sign-in was cancelled.',
      });
    } catch {
      // Ignore callback error on cancel
    }
    setStatus('canceled');
    window.setTimeout(() => {
      try {
        window.close();
      } catch {
        // Ignore
      }
    }, 500);
  };

  const purposeLabel =
    mode === 'drive'
      ? 'Google Drive Backup & Sync'
      : 'Firebase Cloud Sync';

  return (
    <div className="min-h-screen w-full bg-[#0B0F14] text-[#F0F5FA] flex items-center justify-center p-6 cadence-drafting-grid">
      <div className="relative w-full max-w-[440px] rounded-[6px] border border-[#293746] bg-[#111821] p-6 shadow-2xl">
        {/* Subtle CAD corner reticles */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 left-2 w-2.5 h-2.5 border-t border-l border-[#42D5F5]/45"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 right-2 w-2.5 h-2.5 border-t border-r border-[#42D5F5]/45"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 w-2.5 h-2.5 border-b border-l border-[#42D5F5]/45"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 right-2 w-2.5 h-2.5 border-b border-r border-[#42D5F5]/45"
        />

        <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#293746]">
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#42D5F5]">
              Cadence Desktop
            </p>
            <h1 className="mt-0.5 text-[18px] font-semibold tracking-tight text-[#F0F5FA]">
              Sign in with Google
            </h1>
          </div>
          <div className="w-9 h-9 rounded-[4px] border border-[#42D5F5]/30 bg-[#42D5F5]/10 flex items-center justify-center text-[#42D5F5] shrink-0">
            <ShieldCheck className="w-4.5 h-4.5" />
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div className="rounded-[4px] border border-[#1E293B] bg-[#080C10] px-3.5 py-2.5 text-[12px] text-[#93A4B7] flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">
              Service
            </span>
            <span className="font-medium text-[#CBD5E1]">{purposeLabel}</span>
          </div>

          {status === 'done' ? (
            <div className="rounded-[4px] border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 font-medium text-[14px]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Signed in to Cadence Desktop</span>
              </div>
              {signedInEmail && (
                <p className="text-[12.5px] font-mono text-emerald-200/90 break-all">
                  {signedInEmail}
                </p>
              )}
              <p className="text-[12.5px] text-[#93A4B7]">
                Cadence has been updated automatically. You can close this browser tab now.
              </p>
            </div>
          ) : status === 'canceled' ? (
            <div className="rounded-[4px] border border-[#293746] bg-[#151E28] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-[#CBD5E1] font-medium text-[13.5px]">
                <XCircle className="w-4 h-4 text-[#93A4B7] shrink-0" />
                <span>Sign-in cancelled</span>
              </div>
              <p className="text-[12.5px] text-[#93A4B7]">
                You can close this tab and return to Cadence Desktop.
              </p>
            </div>
          ) : (
            <>
              <p className="text-[13px] leading-relaxed text-[#93A4B7]">
                Google requires signing in through your system browser instead of an embedded desktop window. Click below to select your Google account and return to Cadence automatically.
              </p>

              {errorMessage && (
                <div className="rounded-[4px] border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-200">
                  {errorMessage}
                </div>
              )}

              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={
                    status === 'signing_in' ||
                    status === 'completing' ||
                    !nonce ||
                    !callbackUrl
                  }
                  onClick={() => void handleContinueWithGoogle()}
                  className="h-10 w-full px-4 rounded-[4px] border border-[#42D5F5] bg-[#42D5F5]/15 hover:bg-[#42D5F5]/25 disabled:opacity-50 text-[#F0F5FA] font-mono text-[12px] font-semibold uppercase tracking-[0.12em] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {status === 'signing_in' || status === 'completing' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#42D5F5]" />
                      <span>
                        {status === 'completing'
                          ? 'Returning to Cadence...'
                          : 'Waiting for Google...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <ExternalLink className="w-4 h-4 text-[#42D5F5]" />
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={status === 'completing'}
                  onClick={() => void handleCancel()}
                  className="h-9 w-full px-4 rounded-[4px] border border-[#293746] bg-transparent hover:bg-[#151E28] text-[#93A4B7] hover:text-[#F0F5FA] text-[12.5px] font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
