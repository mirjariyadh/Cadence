import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Chrome,
  Download,
  ExternalLink,
  Globe,
  Home,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  AGENT_PLATFORM_LIST,
  AGENT_PLATFORM_MAP,
  buildOpenInboxMessageFromGmailImap,
  extractOpenInboxMessage,
  summarizeExtractedInboxMessage,
  summarizeOpenInboxMessage,
  type AgentPlatform,
  type OpenInboxExtractedMessage,
  type OpenInboxSummaryResult,
} from '../lib/agentInboxService';
import type {
  CadenceGmailImapMessage,
  CadenceInboxHubAuthStatus,
  CadenceInboxHubBounds,
} from '../types/desktop';
import { StructuredSummaryCard } from './StructuredSummaryCard';

const GmailImapPane = lazy(() =>
  import('./GmailImapPane').then((m) => ({ default: m.GmailImapPane }))
);

interface InboxBrowserHubModalProps {
  onReadyReply: (extracted: OpenInboxExtractedMessage) => void;
  onOpenSettings: () => void;
}

export function InboxBrowserHubModal({
  onReadyReply,
  onOpenSettings,
}: InboxBrowserHubModalProps) {
  const { clients, projects } = useWorkspace();
  const {
    isDesktopHubAvailable,
    hubOpen,
    activePlatform,
    platformStatuses,
    gmailImapConfig,
    unreadAlertCountByPlatform,
    pendingFocusTarget,
    selectHubPlatform,
    closeInboxHub,
    refreshHubStatus,
    refreshGmailImapConfig,
    clearPendingFocusTarget,
  } = useAgentInbox();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lastBoundsRef = useRef<CadenceInboxHubBounds | null>(null);
  const [authStatus, setAuthStatus] = useState<CadenceInboxHubAuthStatus | null>(null);
  const [isLaunchingExternal, setIsLaunchingExternal] = useState(false);
  const [isImportingCookies, setIsImportingCookies] = useState(false);
  const [showGmailAppPassSetup, setShowGmailAppPassSetup] = useState(false);
  const [selectedGmailImapMsg, setSelectedGmailImapMsg] =
    useState<CadenceGmailImapMessage | null>(null);

  // On-demand "Summarize Open Mail" & "Ready Reply" side panel state (per platform tab)
  const [summaryByPlatform, setSummaryByPlatform] = useState<
    Partial<Record<AgentPlatform, OpenInboxSummaryResult>>
  >({});
  const [summaryCardOpen, setSummaryCardOpen] = useState(false);
  const [isSummarizingOpen, setIsSummarizingOpen] = useState(false);
  const [isPreparingDirectReply, setIsPreparingDirectReply] = useState(false);
  const [openMailError, setOpenMailError] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);
  const [showRawOpenBody, setShowRawOpenBody] = useState(false);

  const activeSummary = summaryByPlatform[activePlatform] || null;
  const useNativeGmailImap =
    isDesktopHubAvailable &&
    activePlatform === 'gmail' &&
    (Boolean(gmailImapConfig?.configured) || showGmailAppPassSetup);

  const measureBounds = useCallback((): CadenceInboxHubBounds | null => {
    const el = viewportRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.round(rect.left));
    const y = Math.max(0, Math.round(rect.top));
    const width = Math.max(200, Math.round(rect.width));
    const height = Math.max(200, Math.round(rect.height));
    return { x, y, width, height };
  }, []);

  // Reset transient error / raw preview toggle when switching platform tabs
  useEffect(() => {
    setOpenMailError(null);
    setShowRawOpenBody(false);
  }, [activePlatform]);

  // Open or switch the Electron WebContentsView whenever hubOpen or activePlatform changes
  // (Hide WebContentsView completely when rendering the native Gmail App Password reader)
  useEffect(() => {
    if (!hubOpen || !isDesktopHubAvailable) return;

    if (useNativeGmailImap) {
      if (window.cadenceDesktop?.inboxHubClose) {
        void window.cadenceDesktop.inboxHubClose();
      }
      return;
    }

    if (!window.cadenceDesktop?.inboxHubOpen) return;

    let cancelled = false;

    const syncOpen = async () => {
      const bounds = measureBounds();
      if (!bounds || cancelled) return;
      lastBoundsRef.current = bounds;
      await window.cadenceDesktop?.inboxHubOpen?.({
        platform: activePlatform,
        bounds,
      });

      if (!cancelled) {
        void refreshHubStatus();
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      void syncOpen();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [hubOpen, activePlatform, isDesktopHubAvailable, useNativeGmailImap, measureBounds, refreshHubStatus]);

  // Open the exact chat/email thread when triggered from a notification
  const handledFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !hubOpen ||
      !isDesktopHubAvailable ||
      useNativeGmailImap ||
      !pendingFocusTarget ||
      pendingFocusTarget.platform !== activePlatform ||
      !window.cadenceDesktop?.inboxHubFocusThread
    ) {
      return;
    }
    if (handledFocusNonceRef.current === pendingFocusTarget.nonce) return;

    const target = pendingFocusTarget;
    let cancelled = false;

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      handledFocusNonceRef.current = target.nonce;
      const bounds = measureBounds() || lastBoundsRef.current || undefined;
      if (bounds) {
        lastBoundsRef.current = bounds;
      }
      void window.cadenceDesktop?.inboxHubFocusThread?.({
        platform: target.platform,
        sender: target.sender,
        senderEmail: target.senderEmail,
        subject: target.subject,
        preview: target.preview,
        threadKey: target.threadKey,
        threadUrl: target.threadUrl,
        bounds,
      });
      clearPendingFocusTarget();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    hubOpen,
    activePlatform,
    isDesktopHubAvailable,
    useNativeGmailImap,
    pendingFocusTarget,
    measureBounds,
    clearPendingFocusTarget,
  ]);

  // Keep native Electron WebContentsView bounds aligned on window/container resize
  useEffect(() => {
    if (
      !hubOpen ||
      !isDesktopHubAvailable ||
      useNativeGmailImap ||
      !window.cadenceDesktop?.inboxHubSetBounds
    ) {
      return;
    }
    const el = viewportRef.current;
    if (!el) return;

    const pushBounds = () => {
      const bounds = measureBounds();
      if (!bounds) return;
      const prev = lastBoundsRef.current;
      if (
        prev &&
        prev.x === bounds.x &&
        prev.y === bounds.y &&
        prev.width === bounds.width &&
        prev.height === bounds.height
      ) {
        return;
      }
      lastBoundsRef.current = bounds;
      void window.cadenceDesktop?.inboxHubSetBounds?.(bounds);
    };

    const observer = new ResizeObserver(() => pushBounds());
    observer.observe(el);
    window.addEventListener('resize', pushBounds);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', pushBounds);
    };
  }, [hubOpen, isDesktopHubAvailable, useNativeGmailImap, measureBounds]);

  // Listen for Google block detection and external Chrome/Edge cookie sync updates
  useEffect(() => {
    if (!isDesktopHubAvailable || !window.cadenceDesktop?.onInboxHubAuthStatus) return;
    let dismissTimer: number | null = null;

    const unsub = window.cadenceDesktop.onInboxHubAuthStatus((payload) => {
      if (dismissTimer) {
        window.clearTimeout(dismissTimer);
        dismissTimer = null;
      }

      if (payload.state === 'signed_in') {
        setAuthStatus((prev) =>
          prev && (prev.state === 'google_blocked' || prev.state === 'error') ? null : prev
        );
        void refreshHubStatus();
        return;
      }

      setAuthStatus(payload);

      if (payload.state === 'importing') {
        setIsImportingCookies(true);
      } else {
        setIsImportingCookies(false);
      }

      if (payload.state === 'imported') {
        void refreshHubStatus();
        dismissTimer = window.setTimeout(() => {
          setAuthStatus((prev) => (prev?.state === 'imported' ? null : prev));
        }, 6500);
      }
    });

    return () => {
      unsub();
      if (dismissTimer) window.clearTimeout(dismissTimer);
    };
  }, [isDesktopHubAvailable, refreshHubStatus]);

  // Re-sync native WebContentsView bounds whenever banners or the summary side panel toggle
  useEffect(() => {
    if (
      !hubOpen ||
      !isDesktopHubAvailable ||
      useNativeGmailImap ||
      !window.cadenceDesktop?.inboxHubSetBounds
    ) {
      return;
    }
    const rafId = window.requestAnimationFrame(() => {
      const bounds = measureBounds();
      if (!bounds) return;
      lastBoundsRef.current = bounds;
      window.cadenceDesktop?.inboxHubSetBounds?.(bounds);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    hubOpen,
    isDesktopHubAvailable,
    useNativeGmailImap,
    authStatus,
    summaryCardOpen,
    activeSummary,
    openMailError,
    measureBounds,
  ]);

  // Ensure native WebContentsView hides cleanly on unmount
  useEffect(() => {
    return () => {
      if (window.cadenceDesktop?.inboxHubClose) {
        void window.cadenceDesktop.inboxHubClose();
      }
    };
  }, []);

  if (!hubOpen) return null;

  const currentMeta = AGENT_PLATFORM_MAP[activePlatform];
  const currentStatus = platformStatuses?.[activePlatform];
  const showSidePanel =
    summaryCardOpen && (Boolean(activeSummary) || isSummarizingOpen || Boolean(openMailError));

  const handleNav = (action: 'back' | 'reload' | 'home' | 'open_external' | 'reset_google_auth') => {
    if (!window.cadenceDesktop?.inboxHubNavigate) return;
    void window.cadenceDesktop.inboxHubNavigate({
      platform: activePlatform,
      action,
    });
  };

  const handleStartExternalLogin = async () => {
    if (!window.cadenceDesktop?.inboxHubStartExternalLogin || isLaunchingExternal) return;
    setIsLaunchingExternal(true);
    try {
      const res = await window.cadenceDesktop.inboxHubStartExternalLogin({
        platform: activePlatform,
      });
      if (!res?.ok && res?.error) {
        setAuthStatus({
          state: 'error',
          platform: activePlatform,
          message: res.error,
        });
      }
    } finally {
      setIsLaunchingExternal(false);
    }
  };

  const handleFinishExternalLogin = async () => {
    if (!window.cadenceDesktop?.inboxHubFinishExternalLogin || isImportingCookies) return;
    setIsImportingCookies(true);
    try {
      const res = await window.cadenceDesktop.inboxHubFinishExternalLogin({
        platform: activePlatform,
      });
      if (!res?.ok && res?.error) {
        setAuthStatus({
          state: 'error',
          platform: activePlatform,
          message: res.error,
        });
      }
    } finally {
      setIsImportingCookies(false);
    }
  };

  const handleSummarizeOpenMail = async () => {
    if (isSummarizingOpen || !isDesktopHubAvailable) return;
    const targetPlatform = activePlatform;
    setSummaryCardOpen(true);
    setOpenMailError(null);
    setShowRawOpenBody(false);
    setIsSummarizingOpen(true);

    try {
      let result: OpenInboxSummaryResult;
      if (useNativeGmailImap) {
        if (!selectedGmailImapMsg) {
          throw new Error('Select a Gmail email from the list on the left first, then click Summarize Open Mail.');
        }
        const extracted = buildOpenInboxMessageFromGmailImap(
          selectedGmailImapMsg,
          clients,
          projects
        );
        result = await summarizeExtractedInboxMessage(extracted);
      } else {
        result = await summarizeOpenInboxMessage({
          platform: targetPlatform,
          clients,
          projects,
        });
      }
      setSummaryByPlatform((prev) => ({
        ...prev,
        [targetPlatform]: result,
      }));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to summarize the currently open message.';
      setOpenMailError({
        message,
        needsApiKey: /API Key/i.test(message),
      });
    } finally {
      setIsSummarizingOpen(false);
    }
  };

  const handleDismissOpenSummary = () => {
    setSummaryCardOpen(false);
    setOpenMailError(null);
    setShowRawOpenBody(false);
    setSummaryByPlatform((prev) => {
      const next = { ...prev };
      delete next[activePlatform];
      return next;
    });
  };

  const handleDirectReadyReply = async () => {
    if (isPreparingDirectReply || !isDesktopHubAvailable) return;
    setOpenMailError(null);
    setIsPreparingDirectReply(true);
    try {
      let extracted: OpenInboxExtractedMessage;
      if (useNativeGmailImap) {
        if (!selectedGmailImapMsg) {
          throw new Error('Select a Gmail email from the list on the left first, then click Ready Reply.');
        }
        extracted = buildOpenInboxMessageFromGmailImap(selectedGmailImapMsg, clients, projects);
      } else {
        extracted = await extractOpenInboxMessage({
          platform: activePlatform,
          clients,
          projects,
        });
      }
      onReadyReply(extracted);
    } catch (err) {
      if (activeSummary) {
        onReadyReply(activeSummary);
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Open a specific email or chat thread first, then click Ready Reply.';
      setSummaryCardOpen(true);
      setOpenMailError({ message });
    } finally {
      setIsPreparingDirectReply(false);
    }
  };

  return (
    <section
      aria-label="Inbox Browser Hub"
      className="flex-1 min-h-0 w-full flex flex-col bg-white dark:bg-[#0F1219] no-print"
    >
      {/* Docked Full-Width Top Bar: Platform Switcher + Summarize Open Mail + Ready Reply */}
      <div className="px-4 py-2 border-b border-slate-200/80 dark:border-white/[0.08] bg-slate-50/95 dark:bg-[#131722] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        {/* Left: 4 Quick-Launch Platform Tabs */}
        <div className="flex items-center flex-wrap gap-2 min-w-0">
          <div
            className="flex items-center flex-wrap gap-1 p-1 rounded-xl bg-slate-200/75 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.07]"
            role="tablist"
            aria-label="Inbox platforms"
          >
            {AGENT_PLATFORM_LIST.map((plat) => {
              const isSelected = activePlatform === plat.id;
              const st = platformStatuses?.[plat.id as AgentPlatform];
              const newAlertCount = unreadAlertCountByPlatform[plat.id as AgentPlatform] || 0;
              const unreadCount = Math.max(st?.unreadCount || 0, newAlertCount);
              return (
                <button
                  key={plat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => selectHubPlatform(plat.id)}
                  className={`h-8 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium rounded-lg transition-all whitespace-nowrap ${
                    isSelected
                      ? 'bg-white dark:bg-[#1B2030] text-slate-900 dark:text-slate-100 shadow-xs'
                      : newAlertCount > 0
                        ? 'bg-blue-600/12 dark:bg-blue-500/20 text-blue-700 dark:text-blue-200 ring-1 ring-blue-500/45 shadow-[0_0_12px_rgba(59,130,246,0.4)]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      newAlertCount > 0
                        ? 'bg-blue-500 animate-pulse shadow-[0_0_8px_rgba(59,130,246,0.9)]'
                        : st?.loggedIn
                          ? 'bg-emerald-500'
                          : st?.activated
                            ? plat.dotClass
                            : 'bg-slate-400/70 dark:bg-slate-600'
                    }`}
                    title={
                      newAlertCount > 0
                        ? `${newAlertCount} new message${newAlertCount === 1 ? '' : 's'}`
                        : st?.loggedIn
                          ? 'Signed in'
                          : st?.activated
                            ? 'Opened — sign in if needed'
                            : 'Not opened yet'
                    }
                  />
                  <span>{plat.label}</span>
                  {unreadCount > 0 && (
                    <span
                      className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[11px] font-mono tabular-nums ${
                        newAlertCount > 0
                          ? 'bg-blue-600 text-white shadow-[0_0_8px_rgba(59,130,246,0.85)]'
                          : 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                      }`}
                    >
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Compact Browser Navigation Controls (hidden in native Gmail App Password view) */}
          {!useNativeGmailImap && (
            <div className="flex items-center gap-0.5 pl-1 border-l border-slate-200/90 dark:border-white/[0.08]">
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('back')}
                title="Back"
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.07] disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('reload')}
                title="Reload tab"
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.07] disabled:opacity-40"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('home')}
                title={`Go to ${currentMeta.label} Inbox`}
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.07] disabled:opacity-40"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right: Primary On-Demand Actions + Sign-In + Close Hub */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isDesktopHubAvailable && (
            <>
              <button
                type="button"
                disabled={isSummarizingOpen}
                onClick={() => void handleSummarizeOpenMail()}
                title={`Summarize the currently opened ${currentMeta.label} email or chat thread in structured Bengali + English`}
                className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {isSummarizingOpen ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isSummarizingOpen ? 'Summarizing...' : 'Summarize Open Mail'}</span>
              </button>

              <button
                type="button"
                disabled={isPreparingDirectReply}
                onClick={() => void handleDirectReadyReply()}
                title="Extract the currently open message, switch to Email Reply with matched Client/Project, and draft a reply immediately"
                className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {isPreparingDirectReply ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isPreparingDirectReply ? 'Opening...' : 'Ready Reply'}</span>
              </button>

              {activeSummary && !summaryCardOpen && (
                <button
                  type="button"
                  onClick={() => setSummaryCardOpen(true)}
                  className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg text-[12px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 border border-indigo-500/25 hover:bg-indigo-500/18 transition-colors whitespace-nowrap"
                >
                  <span>Show Summary</span>
                </button>
              )}

              <span className="h-5 w-px bg-slate-200 dark:bg-white/[0.1] hidden sm:inline-block" />

              {activePlatform === 'gmail' && !gmailImapConfig?.configured && (
                <button
                  type="button"
                  onClick={() => setShowGmailAppPassSetup((v) => !v)}
                  title="Connect Gmail with a Google App Password so Gmail never signs out"
                  className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-[12px] font-semibold transition-colors whitespace-nowrap ${
                    showGmailAppPassSetup
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40 hover:bg-amber-500/25'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>{showGmailAppPassSetup ? 'Back to Web View' : 'App Password'}</span>
                </button>
              )}

              {!useNativeGmailImap && (
                <>
                  <button
                    type="button"
                    disabled={isLaunchingExternal || isImportingCookies}
                    onClick={() => void handleStartExternalLogin()}
                    className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                      authStatus?.state === 'google_blocked'
                        ? 'bg-amber-500 text-slate-950 border-amber-400 hover:bg-amber-400 shadow-xs'
                        : 'bg-white dark:bg-[#1B2030] text-slate-700 dark:text-slate-200 border-slate-300 dark:border-white/[0.1] hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Sign in via your real Chrome or Edge browser and import session cookies into persist:cadence-agent"
                  >
                    {isLaunchingExternal ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Chrome className="w-3.5 h-3.5 shrink-0 text-blue-500" />
                    )}
                    <span className="hidden xl:inline">Sign In via Chrome / Edge</span>
                    <span className="xl:hidden">Sign In</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleNav('open_external')}
                    className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08]"
                    title="Open current URL in system browser"
                    aria-label="Open current URL in system browser"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={closeInboxHub}
            title="Close Inbox Hub and return to workspace"
            aria-label="Close Inbox Browser Hub"
            className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg text-[12px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-slate-200/75 dark:hover:bg-white/[0.09] transition-colors"
          >
            <X className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">Close</span>
          </button>
        </div>
      </div>

      {/* Helpful one-click banner on Gmail web view when App Password isn't connected yet */}
      {isDesktopHubAvailable &&
        activePlatform === 'gmail' &&
        !gmailImapConfig?.configured &&
        !showGmailAppPassSetup && (
          <div className="px-4 py-2 border-b bg-blue-50/90 dark:bg-blue-950/35 border-blue-200/80 dark:border-blue-500/25 text-[12.5px] text-blue-950 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                Gmail keeps signing out? Connect a <strong>Google App Password</strong> so Gmail stays signed in permanently and checks reliably in the background.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowGmailAppPassSetup(true)}
              className="px-2.5 py-1 rounded-md text-[12px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
            >
              Connect with App Password
            </button>
          </div>
        )}

      {/* Inline External Browser Sign-In Status Banner (above WebContentsView bounds so always visible) */}
      {isDesktopHubAvailable && !useNativeGmailImap && authStatus && authStatus.state !== 'signed_in' && (
        <div
          className={`px-4 py-2 border-b text-[12.5px] flex flex-wrap items-center justify-between gap-2.5 shrink-0 ${
            authStatus.state === 'google_blocked'
              ? 'bg-amber-50 dark:bg-amber-950/45 border-amber-200 dark:border-amber-500/30 text-amber-950 dark:text-amber-200'
              : authStatus.state === 'imported'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                : authStatus.state === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-500/30 text-rose-900 dark:text-rose-200'
                  : 'bg-blue-50 dark:bg-blue-950/45 border-blue-200 dark:border-blue-500/30 text-blue-950 dark:text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {authStatus.state === 'importing' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : authStatus.state === 'imported' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : authStatus.state === 'google_blocked' || authStatus.state === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <Chrome className="w-4 h-4 shrink-0" />
            )}
            <span className="font-medium leading-snug">{authStatus.message}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {authStatus.state === 'google_blocked' && (
              <button
                type="button"
                disabled={isLaunchingExternal}
                onClick={() => void handleStartExternalLogin()}
                className="px-2.5 py-1 rounded-md text-[12px] font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors whitespace-nowrap"
              >
                Open Chrome / Edge to Sign In
              </button>
            )}
            {authStatus.state === 'browser_open' && (
              <button
                type="button"
                disabled={isImportingCookies}
                onClick={() => void handleFinishExternalLogin()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {isImportingCookies ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Import Login Now</span>
              </button>
            )}
            {authStatus.state !== 'importing' && (
              <button
                type="button"
                onClick={() => setAuthStatus(null)}
                aria-label="Dismiss banner"
                className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-Height Split Workspace: Native Gmail IMAP Reader OR Embedded Browser + Crisp Right-Hand Summary Panel */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {useNativeGmailImap ? (
          <Suspense
            fallback={
              <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center bg-slate-100 dark:bg-[#090B10]">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                  <span>Loading Gmail IMAP reader...</span>
                </div>
              </div>
            }
          >
            <GmailImapPane
              config={gmailImapConfig}
              pendingFocusTarget={pendingFocusTarget}
              onClearPendingFocusTarget={clearPendingFocusTarget}
              onConfigChanged={async () => {
                const updated = await refreshGmailImapConfig();
                await refreshHubStatus();
                if (updated?.configured) {
                  setShowGmailAppPassSetup(false);
                }
              }}
              onSelectMessage={setSelectedGmailImapMsg}
              onUseBrowserFallback={
                !gmailImapConfig?.configured
                  ? () => setShowGmailAppPassSetup(false)
                  : undefined
              }
            />
          </Suspense>
        ) : (
          /* Embedded Electron WebContentsView Anchor Region */
          <div
            ref={viewportRef}
            className="flex-1 min-w-0 min-h-0 relative bg-slate-100 dark:bg-[#090B10] flex items-center justify-center"
          >
            {isDesktopHubAvailable ? (
              <div className="text-center px-6 py-8 max-w-md space-y-2 pointer-events-none select-none">
                <Loader2 className="w-5 h-5 animate-spin text-blue-500 mx-auto" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Loading {currentMeta.label} inside persistent session...
                </p>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                  Session cookies stay saved locally in <span className="font-mono">persist:cadence-agent</span> across restarts.
                </p>
                {currentStatus?.url && (
                  <p className="text-[11.5px] font-mono text-slate-400 truncate max-w-sm mx-auto">
                    {currentStatus.url}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-center px-6 py-10 max-w-lg space-y-4">
                <div className="w-11 h-11 rounded-xl bg-blue-500/12 border border-blue-500/25 text-blue-500 flex items-center justify-center mx-auto">
                  <Globe className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Desktop App Required for Embedded Persistent Tabs
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    In the Cadence Electron desktop app, this full-screen workspace embeds live Gmail,
                    Zoho Mail, Fiverr, and Upwork tabs under the persistent{' '}
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      persist:cadence-agent
                    </span>{' '}
                    session with one-click structured Bengali + English summaries.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {AGENT_PLATFORM_LIST.map((plat) => (
                    <a
                      key={plat.id}
                      href={plat.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#151924] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <span className={`w-2 h-2 rounded-full ${plat.dotClass}`} />
                      <span>{plat.label}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Crisp, Well-Padded Right-Hand Summary Panel (outside WebContentsView bounds) */}
        {showSidePanel && (
          <aside
            aria-label="Open mail summary"
            className="w-[380px] xl:w-[430px] shrink-0 border-l border-slate-200/90 dark:border-white/[0.09] bg-slate-50/95 dark:bg-[#10141F] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] bg-white/80 dark:bg-[#141926] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Open Mail Summary
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${currentMeta.pillClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${currentMeta.dotClass}`} />
                  <span>{currentMeta.label}</span>
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={isSummarizingOpen}
                  onClick={() => void handleSummarizeOpenMail()}
                  title="Re-read and summarize the currently open thread"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSummarizingOpen ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryCardOpen(false)}
                  aria-label="Collapse summary panel"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {isSummarizingOpen ? (
                <div className="py-12 text-center space-y-2.5">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-500 mx-auto" />
                  <p className="text-[14px] font-medium text-slate-800 dark:text-slate-100">
                    Reading open {currentMeta.label} thread...
                  </p>
                  <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                    Generating structured Bengali + English key points &amp; action items
                  </p>
                </div>
              ) : openMailError ? (
                <div className="rounded-xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3 text-[13.5px] text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{openMailError.message}</p>
                  </div>
                  {openMailError.needsApiKey && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12.5px] font-semibold transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Open Settings</span>
                    </button>
                  )}
                </div>
              ) : activeSummary ? (
                <>
                  {activeSummary.subject &&
                    !/^(\(open thread\)|fiverr conversation|upwork conversation)$/i.test(
                      activeSummary.subject.trim()
                    ) && (
                      <p className="text-[13px] font-semibold text-slate-700 dark:text-slate-200 leading-snug px-0.5">
                        {activeSummary.subject}
                      </p>
                    )}

                  <StructuredSummaryCard
                    sender={activeSummary.sender}
                    senderEmail={activeSummary.senderEmail}
                    matchedClientName={activeSummary.matchedClientName}
                    matchedProjectName={activeSummary.matchedProjectName}
                    summaryText={activeSummary.summary}
                    structuredSummary={activeSummary.structuredSummary}
                    modelUsed={activeSummary.modelUsed}
                    onReadyReply={() => onReadyReply(activeSummary)}
                    onDismiss={handleDismissOpenSummary}
                  />

                  {/* Collapsible Original Extracted Text */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowRawOpenBody((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      {showRawOpenBody ? (
                        <>
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>Hide extracted thread text</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>View extracted thread text</span>
                        </>
                      )}
                    </button>
                    {showRawOpenBody && (
                      <p className="mt-2 p-3 rounded-lg bg-white dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap max-h-56 overflow-y-auto">
                        {activeSummary.messageBody}
                      </p>
                    )}
                  </div>
                </>
              ) : null}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-200/80 dark:border-white/[0.08] text-[11.5px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>Read-only · Replies are drafted inside Email Reply and never auto-sent.</span>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
