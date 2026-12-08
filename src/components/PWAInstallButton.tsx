import { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onActionComplete?: () => void;
}

export function PWAInstallButton({ onActionComplete }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Suppress button when already running as an installed standalone PWA or desktop app
  if (isInstalled || window.cadenceDesktop?.isDesktop) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      onActionComplete?.();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="w-full min-h-[36px] flex items-center gap-2.5 px-2.5 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors whitespace-nowrap"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 dark:bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3
                id="pwa-install-guide-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {isIOS ? 'Install Cadence on iPhone / iPad' : 'Install Cadence as an App'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-lg"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-[12.5px] text-slate-600 dark:text-slate-300 leading-[1.55]">
              {isIOS ? (
                <ol className="list-decimal pl-4 space-y-2">
                  <li>
                    Tap the <strong className="text-slate-900 dark:text-slate-100">Share</strong>{' '}
                    button in the Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      Add to Home Screen
                    </strong>
                    .
                  </li>
                  <li>
                    Tap <strong className="text-slate-900 dark:text-slate-100">Add</strong> to
                    launch Cadence as a standalone app.
                  </li>
                </ol>
              ) : (
                <ol className="list-decimal pl-4 space-y-2">
                  <li>
                    Open Cadence directly in{' '}
                    <strong className="text-slate-900 dark:text-slate-100">Chrome</strong> or{' '}
                    <strong className="text-slate-900 dark:text-slate-100">Microsoft Edge</strong>{' '}
                    (outside an embedded preview).
                  </li>
                  <li>
                    Click the{' '}
                    <strong className="text-slate-900 dark:text-slate-100">Install Cadence</strong>{' '}
                    icon in the right side of the address bar, or open the browser menu and select{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      Cast, save, and share → Install page as app
                    </strong>
                    .
                  </li>
                  <li>
                    Cadence will appear as its own clickable desktop app icon and work offline.
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-2 w-full min-h-[38px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 no-print inline-flex items-center gap-2 rounded-lg bg-amber-600 text-white px-3 py-1.5 text-[12.5px] font-medium shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline mode — saving locally</span>
    </div>
  );
}
