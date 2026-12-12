import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Chrome,
  Download,
  ExternalLink,
  FolderKanban,
  Globe,
  Home,
  Inbox,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  AGENT_PLATFORM_LIST,
  AGENT_PLATFORM_MAP,
  extractOpenInboxMessage,
  summarizeOpenInboxMessage,
  type AgentPlatform,
  type OpenInboxExtractedMessage,
  type OpenInboxSummaryResult,
} from '../lib/agentInboxService';
import type { CadenceInboxHubAuthStatus, CadenceInboxHubBounds } from '../types/desktop';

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
    newSummaryCount,
    pendingFocusTarget,
    isScanning,
    scanStatusText,
    selectHubPlatform,
    closeInboxHub,
    openAgentDrawer,
    checkAllInboxes,
    refreshHubStatus,
    clearPendingFocusTarget,
  } = useAgentInbox();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lastBoundsRef = useRef<CadenceInboxHubBounds | null>(null);
  const [authStatus, setAuthStatus] = useState<CadenceInboxHubAuthStatus | null>(null);
  const [isLaunchingExternal, setIsLaunchingExternal] = useState(false);
  const [isImportingCookies, setIsImportingCookies] = useState(false);

  // On-demand "Summarize Open Mail" & "Ready Reply" side card state (per platform tab)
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
  useEffect(() => {
    if (!hubOpen || !isDesktopHubAvailable || !window.cadenceDesktop?.inboxHubOpen) return;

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
  }, [hubOpen, activePlatform, isDesktopHubAvailable, measureBounds, refreshHubStatus]);

  // Open the exact chat/email thread when triggered from Agent Inbox ("Open Thread")
  const handledFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !hubOpen ||
      !isDesktopHubAvailable ||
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
    pendingFocusTarget,
    measureBounds,
    clearPendingFocusTarget,
  ]);

  // Keep native Electron WebContentsView bounds aligned on window/container resize
  useEffect(() => {
    if (!hubOpen || !isDesktopHubAvailable || !window.cadenceDesktop?.inboxHubSetBounds) return;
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
  }, [hubOpen, isDesktopHubAvailable, measureBounds]);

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

  // Re-sync native WebContentsView bounds whenever banners or the summary side card toggle
  useEffect(() => {
    if (!hubOpen || !isDesktopHubAvailable || !window.cadenceDesktop?.inboxHubSetBounds) return;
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

  // Close on Escape
  useEffect(() => {
    if (!hubOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeInboxHub();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hubOpen, closeInboxHub]);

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
      const result = await summarizeOpenInboxMessage({
        platform: targetPlatform,
        clients,
        projects,
      });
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

  const handleDirectReadyReply = async () => {
    if (isPreparingDirectReply || !isDesktopHubAvailable) return;
    setOpenMailError(null);
    setIsPreparingDirectReply(true);
    try {
      // Always read the live currently open thread so we never hand off a stale email
      const extracted = await extractOpenInboxMessage({
        platform: activePlatform,
        clients,
        projects,
      });
      onReadyReply(extracted);
    } catch (err) {
      // Fallback to already-summarized thread for this tab if live read failed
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
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/75 backdrop-blur-[2px] p-3 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inbox-hub-modal-title"
    >
      <div className="flex-1 min-h-0 w-full max-w-[1480px] mx-auto flex flex-col rounded-2xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0F1219] shadow-2xl overflow-hidden">
        {/* Top Header + Quick-Launch Platform Tabs */}
        <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#131722] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-blue-600/12 border border-blue-500/25 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="inbox-hub-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight"
              >
                Inbox Browser Hub
              </h2>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                Persistent session (<span className="font-mono">persist:cadence-agent</span>) · Sign in once per service
              </p>
            </div>
          </div>

          {/* 4 Unified Quick-Launch Platform Tabs */}
          <div
            className="flex items-center flex-wrap gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.07]"
            role="tablist"
            aria-label="Inbox platforms"
          >
            {AGENT_PLATFORM_LIST.map((plat) => {
              const isSelected = activePlatform === plat.id;
              const st = platformStatuses?.[plat.id as AgentPlatform];
              const unreadCount = st?.unreadCount || 0;
              return (
                <button
                  key={plat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => selectHubPlatform(plat.id)}
                  className={`h-8 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-white dark:bg-[#1B2030] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      st?.loggedIn
                        ? 'bg-emerald-500'
                        : st?.activated
                          ? plat.dotClass
                          : 'bg-slate-400/70 dark:bg-slate-600'
                    }`}
                    title={
                      st?.loggedIn
                        ? 'Signed in'
                        : st?.activated
                          ? 'Opened — sign in if needed'
                          : 'Not opened yet'
                    }
                  />
                  <span>{plat.label}</span>
                  {unreadCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-md text-[11px] font-mono tabular-nums bg-blue-600/15 text-blue-700 dark:text-blue-300">
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void checkAllInboxes()}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {isScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isScanning ? 'Scanning...' : 'Check All Inboxes'}</span>
            </button>

            <button
              type="button"
              onClick={() => openAgentDrawer()}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#1B2030] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-white/[0.1] rounded-lg transition-colors whitespace-nowrap"
            >
              <Inbox className="w-3.5 h-3.5 shrink-0" />
              <span>Agent Inbox</span>
              {newSummaryCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-md text-[11px] font-mono tabular-nums bg-blue-600 text-white">
                  {newSummaryCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={closeInboxHub}
              aria-label="Close Inbox Browser Hub"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Context-Aware Action Bar: Navigation + Summarize Open Mail + Ready Reply + Sign-In */}
        <div className="px-4 py-1.5 border-b border-slate-200/70 dark:border-white/[0.07] bg-white dark:bg-[#10141D] flex flex-wrap items-center justify-between gap-2.5 text-[12px] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              disabled={!isDesktopHubAvailable}
              onClick={() => handleNav('back')}
              title="Back"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!isDesktopHubAvailable}
              onClick={() => handleNav('reload')}
              title="Reload tab"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!isDesktopHubAvailable}
              onClick={() => handleNav('home')}
              title={`Go to ${currentMeta.label} Inbox`}
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40"
            >
              <Home className="w-3.5 h-3.5" />
            </button>

            <span className="ml-1 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.07] font-mono text-[11.5px] text-slate-600 dark:text-slate-300 truncate max-w-[260px] xl:max-w-[340px]">
              {currentStatus?.url || currentMeta.url}
            </span>

            {isScanning && scanStatusText && (
              <span className="ml-2 text-blue-600 dark:text-blue-400 font-medium truncate">
                {scanStatusText}
              </span>
            )}
          </div>

          {/* Primary On-Demand Open-Thread Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isDesktopHubAvailable && (
              <div className="inline-flex items-center gap-1.5 pr-2 border-r border-slate-200 dark:border-white/[0.08]">
                <button
                  type="button"
                  disabled={isSummarizingOpen}
                  onClick={() => void handleSummarizeOpenMail()}
                  title={`Read the currently opened ${currentMeta.label} email/chat thread and generate an instant Bengali + English summary`}
                  className="h-7 px-3 inline-flex items-center gap-1.5 rounded-md text-[12px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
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
                  className="h-7 px-3 inline-flex items-center gap-1.5 rounded-md text-[12px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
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
                    className="h-7 px-2 inline-flex items-center gap-1 rounded-md text-[11.5px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 border border-indigo-500/25 hover:bg-indigo-500/18 transition-colors whitespace-nowrap"
                    title="Show last generated Bengali + English summary for this tab"
                  >
                    <span>Show Summary</span>
                  </button>
                )}
              </div>
            )}

            {isDesktopHubAvailable && (
              <>
                <button
                  type="button"
                  disabled={isLaunchingExternal || isImportingCookies}
                  onClick={() => void handleStartExternalLogin()}
                  className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-md border font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                    authStatus?.state === 'google_blocked'
                      ? 'bg-amber-500 text-slate-950 border-amber-400 hover:bg-amber-400 shadow-xs'
                      : 'bg-blue-600/10 text-blue-700 dark:text-blue-300 border-blue-500/30 hover:bg-blue-600/18'
                  }`}
                  title="Opens your real Chrome or Edge browser to sign in without Google security blocks, then automatically imports your session into Cadence"
                >
                  {isLaunchingExternal ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Chrome className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden lg:inline">Sign In via Chrome / Edge</span>
                  <span className="lg:hidden">Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNav('open_external')}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                  title="Open current URL in system browser"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Inline External Browser Sign-In Status Banner (above WebContentsView bounds so always visible) */}
        {isDesktopHubAvailable && authStatus && authStatus.state !== 'signed_in' && (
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

        {/* Split Body: Embedded Electron WebContentsView (left) + Collapsible Open Mail Summary Side Card (right) */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Embedded Electron WebContentsView Anchor Region */}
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
                  Your sign-in cookies are stored locally in <span className="font-mono">persist:cadence-agent</span> across restarts.
                </p>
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
                    In the Cadence Electron desktop app, this viewport embeds live Gmail, Zoho Mail,
                    Fiverr, and Upwork tabs under the persistent{' '}
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      persist:cadence-agent
                    </span>{' '}
                    session so you sign in once and summarize open or unread threads safely.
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

          {/* Collapsible Instant Bengali + English Mixed Summary Side Card (outside WebContentsView bounds) */}
          {showSidePanel && (
            <aside
              aria-label="Open mail summary"
              className="w-[340px] lg:w-[375px] shrink-0 border-l border-slate-200/90 dark:border-white/[0.09] bg-slate-50/95 dark:bg-[#121622] flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Open Mail Summary
                  </h3>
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
                    aria-label="Collapse summary card"
                    className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
                {isSummarizingOpen ? (
                  <div className="py-10 text-center space-y-2.5">
                    <Loader2 className="w-5 h-5 animate-spin text-indigo-500 mx-auto" />
                    <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200">
                      Reading open {currentMeta.label} thread...
                    </p>
                    <p className="text-[12px] text-slate-500 dark:text-slate-400">
                      Generating 2–3 line Bengali + English summary
                    </p>
                  </div>
                ) : openMailError ? (
                  <div className="rounded-xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3.5 space-y-2.5 text-[12.5px] text-amber-900 dark:text-amber-200">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">{openMailError.message}</p>
                    </div>
                    {openMailError.needsApiKey && (
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-semibold transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Open Settings</span>
                      </button>
                    )}
                  </div>
                ) : activeSummary ? (
                  <>
                    {/* Sender, Source Pill & Matched Workspace Tags */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${currentMeta.pillClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${currentMeta.dotClass}`} />
                          <span>{currentMeta.label}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 ml-auto">
                          {activeSummary.modelUsed}
                        </span>
                      </div>

                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                          {activeSummary.sender}
                        </p>
                        {activeSummary.senderEmail && (
                          <p className="text-[11.5px] text-slate-400 truncate">
                            {activeSummary.senderEmail}
                          </p>
                        )}
                        <p className="mt-1 text-[12.5px] font-medium text-slate-700 dark:text-slate-300 leading-snug">
                          {activeSummary.subject}
                        </p>
                      </div>

                      {(activeSummary.matchedClientName || activeSummary.matchedProjectName) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                          {activeSummary.matchedClientName && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/75 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200">
                              <User className="w-3 h-3 text-slate-400" />
                              <span>{activeSummary.matchedClientName}</span>
                            </span>
                          )}
                          {activeSummary.matchedProjectName && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/25">
                              <FolderKanban className="w-3 h-3 text-blue-500 dark:text-blue-400" />
                              <span>{activeSummary.matchedProjectName}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Instant Bengali + English Mixed Summary Box */}
                    <div className="rounded-xl border border-indigo-500/25 bg-indigo-50/70 dark:bg-indigo-500/[0.08] p-3.5 space-y-1.5">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                        Bengali + English Summary
                      </span>
                      <p className="text-[13.5px] leading-relaxed text-slate-900 dark:text-slate-100 whitespace-pre-line">
                        {activeSummary.summary}
                      </p>
                    </div>

                    {/* One-Click "Ready Reply" Handoff Button */}
                    <button
                      type="button"
                      onClick={() => onReadyReply(activeSummary)}
                      className="w-full h-9 px-3.5 inline-flex items-center justify-center gap-2 rounded-lg text-[13px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                    >
                      <Mail className="w-4 h-4 shrink-0" />
                      <span>Ready Reply</span>
                    </button>

                    {/* Optional Collapsible Raw Extracted Text Preview */}
                    <div className="pt-1 border-t border-slate-200/80 dark:border-white/[0.07]">
                      <button
                        type="button"
                        onClick={() => setShowRawOpenBody((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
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
                        <p className="mt-2 p-2.5 rounded-lg bg-white dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.07] text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto">
                          {activeSummary.messageBody}
                        </p>
                      )}
                    </div>
                  </>
                ) : null}
              </div>

              <div className="px-4 py-2 border-t border-slate-200/80 dark:border-white/[0.08] text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Read-only · Replies are drafted inside Email Reply and never auto-sent.</span>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
