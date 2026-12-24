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
  MessageSquareText,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  AGENT_PLATFORM_MAP,
  buildOpenInboxMessageFromGmailImap,
  EMBEDDED_AGENT_PLATFORM_LIST,
  extractOpenInboxMessage,
  openExternalMarketplaceUrl,
  summarizeExtractedInboxMessage,
  summarizeOpenInboxMessage,
  type EmbeddedAgentPlatform,
  type OpenInboxExtractedMessage,
  type OpenInboxSummaryResult,
} from '../lib/agentInboxService';
import type {
  CadenceGmailImapMessage,
  CadenceInboxHubAuthStatus,
  CadenceInboxHubBounds,
} from '../types/desktop';
import { ClientMessagesPane } from './ClientMessagesPane';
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
    activeHubTab,
    platformStatuses,
    gmailImapConfig,
    clientMessages,
    unreadClientMessageCount,
    unreadAlertCountByPlatform,
    isBackgroundChecking,
    lastBackgroundCheckAt,
    pendingFocusTarget,
    selectHubTab,
    closeInboxHub,
    refreshHubStatus,
    refreshGmailImapConfig,
    runBackgroundInboxCheck,
    ingestGmailImapMessages,
    markClientMessageRead,
    markAllClientMessagesRead,
    clearPendingFocusTarget,
  } = useAgentInbox();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lastBoundsRef = useRef<CadenceInboxHubBounds | null>(null);
  const autoCheckedOnOpenRef = useRef(false);
  const [authStatus, setAuthStatus] = useState<CadenceInboxHubAuthStatus | null>(null);
  const [isLaunchingExternal, setIsLaunchingExternal] = useState(false);
  const [isImportingCookies, setIsImportingCookies] = useState(false);
  const [showGmailAppPassSetup, setShowGmailAppPassSetup] = useState(false);
  const [selectedGmailImapMsg, setSelectedGmailImapMsg] =
    useState<CadenceGmailImapMessage | null>(null);

  // On-demand "Summarize Open Mail" & "Ready Reply" side panel state (per embedded email tab)
  const [summaryByPlatform, setSummaryByPlatform] = useState<
    Partial<Record<EmbeddedAgentPlatform, OpenInboxSummaryResult>>
  >({});
  const [summaryCardOpen, setSummaryCardOpen] = useState(false);
  const [isSummarizingOpen, setIsSummarizingOpen] = useState(false);
  const [isPreparingDirectReply, setIsPreparingDirectReply] = useState(false);
  const [openMailError, setOpenMailError] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);
  const [showRawOpenBody, setShowRawOpenBody] = useState(false);

  const isClientMessagesTab = activeHubTab === 'client_messages';
  const activeEmailPlatform: EmbeddedAgentPlatform =
    activeHubTab === 'zoho' ? 'zoho' : 'gmail';
  const activeSummary = !isClientMessagesTab ? summaryByPlatform[activeEmailPlatform] || null : null;

  const useNativeGmailImap =
    isDesktopHubAvailable &&
    activeHubTab === 'gmail' &&
    (Boolean(gmailImapConfig?.configured) || showGmailAppPassSetup);

  const shouldEmbedWebview =
    isDesktopHubAvailable && !isClientMessagesTab && !useNativeGmailImap;

  const gmailConnected = Boolean(
    gmailImapConfig?.configured || platformStatuses?.gmail?.loggedIn
  );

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

  // Reset transient error / raw preview toggle when switching tabs
  useEffect(() => {
    setOpenMailError(null);
    setShowRawOpenBody(false);
  }, [activeHubTab]);

  // Trigger a quiet Gmail scan once when opening Client Messages if no scan has run yet
  // (deferred briefly so opening Inbox Hub during live recording paints immediately)
  useEffect(() => {
    if (!hubOpen) {
      autoCheckedOnOpenRef.current = false;
      return;
    }
    if (
      isDesktopHubAvailable &&
      isClientMessagesTab &&
      gmailConnected &&
      !lastBackgroundCheckAt &&
      !isBackgroundChecking &&
      !autoCheckedOnOpenRef.current
    ) {
      autoCheckedOnOpenRef.current = true;
      const timerId = window.setTimeout(() => {
        void runBackgroundInboxCheck();
      }, 450);
      return () => window.clearTimeout(timerId);
    }
  }, [
    hubOpen,
    isDesktopHubAvailable,
    isClientMessagesTab,
    gmailConnected,
    lastBackgroundCheckAt,
    isBackgroundChecking,
    runBackgroundInboxCheck,
  ]);

  // Open or switch the Electron WebContentsView strictly for Gmail/Zoho webview tabs
  // (Hide WebContentsView completely for Client Messages feed and native Gmail IMAP reader)
  useEffect(() => {
    if (!hubOpen || !isDesktopHubAvailable) return;

    if (!shouldEmbedWebview) {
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
      const openedStatus = await window.cadenceDesktop?.inboxHubOpen?.({
        platform: activeEmailPlatform,
        bounds,
      });

      if (!cancelled && !openedStatus?.platforms) {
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
  }, [
    hubOpen,
    activeEmailPlatform,
    isDesktopHubAvailable,
    shouldEmbedWebview,
    measureBounds,
    refreshHubStatus,
  ]);

  // Open the exact email thread when triggered from a notification
  const handledFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !hubOpen ||
      !shouldEmbedWebview ||
      !pendingFocusTarget ||
      pendingFocusTarget.platform !== activeEmailPlatform ||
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
    activeEmailPlatform,
    shouldEmbedWebview,
    pendingFocusTarget,
    measureBounds,
    clearPendingFocusTarget,
  ]);

  // Keep native Electron WebContentsView bounds aligned on window/container resize
  useEffect(() => {
    if (!hubOpen || !shouldEmbedWebview || !window.cadenceDesktop?.inboxHubSetBounds) {
      return;
    }
    const el = viewportRef.current;
    if (!el) return;

    let pendingRafId: number | null = null;
    const pushBoundsNow = () => {
      pendingRafId = null;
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

    const schedulePushBounds = () => {
      if (pendingRafId !== null) return;
      pendingRafId = window.requestAnimationFrame(pushBoundsNow);
    };

    const observer = new ResizeObserver(schedulePushBounds);
    observer.observe(el);
    window.addEventListener('resize', schedulePushBounds);

    return () => {
      if (pendingRafId !== null) {
        window.cancelAnimationFrame(pendingRafId);
      }
      observer.disconnect();
      window.removeEventListener('resize', schedulePushBounds);
    };
  }, [hubOpen, shouldEmbedWebview, measureBounds]);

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
    if (!hubOpen || !shouldEmbedWebview || !window.cadenceDesktop?.inboxHubSetBounds) {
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
    shouldEmbedWebview,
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

  const currentMeta = AGENT_PLATFORM_MAP[activeEmailPlatform];
  const currentStatus = platformStatuses?.[activeEmailPlatform];
  const showSidePanel =
    !isClientMessagesTab &&
    summaryCardOpen &&
    (Boolean(activeSummary) || isSummarizingOpen || Boolean(openMailError));

  const clientMessagesUnreadBadge = Math.max(
    unreadClientMessageCount,
    (unreadAlertCountByPlatform.upwork || 0) + (unreadAlertCountByPlatform.fiverr || 0)
  );

  const handleNav = (action: 'back' | 'reload' | 'home' | 'open_external' | 'reset_google_auth') => {
    if (!window.cadenceDesktop?.inboxHubNavigate) return;
    void window.cadenceDesktop.inboxHubNavigate({
      platform: activeEmailPlatform,
      action,
    });
  };

  const handleStartExternalLogin = async () => {
    if (!window.cadenceDesktop?.inboxHubStartExternalLogin || isLaunchingExternal) return;
    setIsLaunchingExternal(true);
    try {
      const res = await window.cadenceDesktop.inboxHubStartExternalLogin({
        platform: activeEmailPlatform,
      });
      if (!res?.ok && res?.error) {
        setAuthStatus({
          state: 'error',
          platform: activeEmailPlatform,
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
        platform: activeEmailPlatform,
      });
      if (!res?.ok && res?.error) {
        setAuthStatus({
          state: 'error',
          platform: activeEmailPlatform,
          message: res.error,
        });
      }
    } finally {
      setIsImportingCookies(false);
    }
  };

  const handleSummarizeOpenMail = async () => {
    if (isSummarizingOpen || !isDesktopHubAvailable || isClientMessagesTab) return;
    const targetPlatform = activeEmailPlatform;
    setSummaryCardOpen(true);
    setOpenMailError(null);
    setShowRawOpenBody(false);
    setIsSummarizingOpen(true);

    try {
      let result: OpenInboxSummaryResult;
      if (useNativeGmailImap) {
        if (!selectedGmailImapMsg) {
          throw new Error(
            'Select a Gmail email from the list on the left first, then click Summarize Open Mail.'
          );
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
      delete next[activeEmailPlatform];
      return next;
    });
  };

  const handleDirectReadyReply = async () => {
    if (isPreparingDirectReply || !isDesktopHubAvailable || isClientMessagesTab) return;
    setOpenMailError(null);
    setIsPreparingDirectReply(true);
    try {
      let extracted: OpenInboxExtractedMessage;
      if (useNativeGmailImap) {
        if (!selectedGmailImapMsg) {
          throw new Error(
            'Select a Gmail email from the list on the left first, then click Ready Reply.'
          );
        }
        extracted = buildOpenInboxMessageFromGmailImap(selectedGmailImapMsg, clients, projects);
      } else {
        extracted = await extractOpenInboxMessage({
          platform: activeEmailPlatform,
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
          : 'Open a specific email thread first, then click Ready Reply.';
      setSummaryCardOpen(true);
      setOpenMailError({ message });
    } finally {
      setIsPreparingDirectReply(false);
    }
  };

  return (
    <section
      aria-label="Inbox Browser Hub"
      className="flex-1 min-h-0 w-full flex flex-col bg-white dark:bg-[#0B0F14] no-print"
    >
      {/* Docked Full-Width Top Bar: Client Messages + Email Tabs + Quick External Launchers */}
      <div className="px-4 py-2 border-b border-slate-200/80 dark:border-[#293746] bg-slate-50/95 dark:bg-[#111821] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        {/* Left: Client Messages Feed + Embedded Email Tabs + Quick External Upwork/Fiverr Launchers */}
        <div className="flex items-center flex-wrap gap-2 min-w-0">
          <div
            className="flex items-center flex-wrap gap-1 p-1 rounded-[4px] bg-slate-200/75 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
            role="tablist"
            aria-label="Inbox views"
          >
            {/* Unified Client Messages Feed Tab (Upwork & Fiverr via Gmail) */}
            <button
              type="button"
              role="tab"
              aria-selected={isClientMessagesTab}
              onClick={() => selectHubTab('client_messages')}
              className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium rounded-[4px] transition-all whitespace-nowrap ${
                isClientMessagesTab
                  ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border border-slate-300/70 dark:border-[#293746]'
                  : clientMessagesUnreadBadge > 0
                    ? 'bg-sky-500/12 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border border-sky-500/35 dark:border-[#42D5F5]/40'
                    : 'text-slate-600 dark:text-[#93A4B7] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  clientMessagesUnreadBadge > 0
                    ? 'bg-sky-500 dark:bg-[#42D5F5] animate-pulse'
                    : 'bg-emerald-500 dark:bg-[#34D399]'
                }`}
              />
              <MessageSquareText className="w-3.5 h-3.5 shrink-0 opacity-80" />
              <span>Client Messages</span>
              {clientMessagesUnreadBadge > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-[3px] text-[10.5px] font-mono tabular-nums font-bold bg-sky-600 dark:bg-[#42D5F5] text-white dark:text-[#070A10]">
                  {clientMessagesUnreadBadge}
                </span>
              )}
            </button>

            {/* Embedded Email Tabs ONLY (Gmail & Zoho Mail — Upwork/Fiverr never embedded) */}
            {EMBEDDED_AGENT_PLATFORM_LIST.map((plat) => {
              const isSelected = activeHubTab === plat.id;
              const st = platformStatuses?.[plat.id];
              const newAlertCount = unreadAlertCountByPlatform[plat.id] || 0;
              const unreadCount = Math.max(st?.unreadCount || 0, newAlertCount);
              return (
                <button
                  key={plat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => selectHubTab(plat.id as EmbeddedAgentPlatform)}
                  className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium rounded-[4px] transition-all whitespace-nowrap ${
                    isSelected
                      ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border border-slate-300/70 dark:border-[#293746]'
                      : newAlertCount > 0
                        ? 'bg-sky-500/12 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border border-sky-500/35 dark:border-[#42D5F5]/40'
                        : 'text-slate-600 dark:text-[#93A4B7] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      newAlertCount > 0
                        ? 'bg-sky-500 dark:bg-[#42D5F5] animate-pulse'
                        : st?.loggedIn
                          ? 'bg-emerald-500 dark:bg-[#34D399]'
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
                      className={`ml-0.5 px-1.5 py-0.2 rounded-[3px] text-[10.5px] font-mono tabular-nums ${
                        newAlertCount > 0
                          ? 'bg-sky-600 dark:bg-[#42D5F5] text-white dark:text-[#070A10] font-bold'
                          : 'bg-sky-500/15 text-sky-700 dark:text-[#42D5F5]'
                      }`}
                    >
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Quick External Browser Launchers for Upwork & Fiverr (never embedded in Electron) */}
          <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200/90 dark:border-[#293746]">
            <button
              type="button"
              onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.upwork.url)}
              title="Open Upwork Messages in your system desktop browser (Firefox) — never embedded in Electron"
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-lime-500/35 bg-lime-500/10 hover:bg-lime-500/18 text-[12px] font-medium text-lime-700 dark:text-lime-300 transition-colors whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-lime-500 shrink-0" />
              <span className="hidden xl:inline">Open Upwork in Browser</span>
              <span className="xl:hidden">Upwork</span>
              <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
            </button>

            <button
              type="button"
              onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.fiverr.url)}
              title="Open Fiverr Inbox in your system desktop browser (Firefox) — never embedded in Electron"
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-500/35 dark:border-[#34D399]/35 bg-emerald-500/10 dark:bg-[#34D399]/10 hover:bg-emerald-500/18 dark:hover:bg-[#34D399]/18 text-[12px] font-medium text-emerald-700 dark:text-[#34D399] transition-colors whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#34D399] shrink-0" />
              <span className="hidden xl:inline">Open Fiverr in Browser</span>
              <span className="xl:hidden">Fiverr</span>
              <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
            </button>
          </div>

          {/* Compact Browser Navigation Controls (only on embedded Gmail/Zoho webview tabs) */}
          {shouldEmbedWebview && (
            <div className="flex items-center gap-0.5 pl-1.5 border-l border-slate-200/90 dark:border-[#293746]">
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('back')}
                title="Back"
                className="p-1.5 rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#151E28] disabled:opacity-40"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('reload')}
                title="Reload tab"
                className="p-1.5 rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#151E28] disabled:opacity-40"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!isDesktopHubAvailable}
                onClick={() => handleNav('home')}
                title={`Go to ${currentMeta.label} Inbox`}
                className="p-1.5 rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#151E28] disabled:opacity-40"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Right: Primary On-Demand Email Actions + Sign-In + Close Hub */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isDesktopHubAvailable && !isClientMessagesTab && (
            <>
              <button
                type="button"
                disabled={isSummarizingOpen}
                onClick={() => void handleSummarizeOpenMail()}
                title={`Summarize the currently opened ${currentMeta.label} email thread in structured Bengali + English`}
                className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] text-[12px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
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
                className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] text-[12px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 transition-colors whitespace-nowrap"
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
                  className="h-8 px-2.5 inline-flex items-center gap-1 rounded-[4px] text-[12px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 border border-indigo-500/25 hover:bg-indigo-500/18 transition-colors whitespace-nowrap"
                >
                  <span>Show Summary</span>
                </button>
              )}

              <span className="h-5 w-px bg-slate-200 dark:bg-[#293746] hidden sm:inline-block" />

              {activeHubTab === 'gmail' && !gmailImapConfig?.configured && (
                <button
                  type="button"
                  onClick={() => setShowGmailAppPassSetup((v) => !v)}
                  title="Connect Gmail with a Google App Password so Gmail never signs out"
                  className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-[4px] border text-[12px] font-semibold transition-colors whitespace-nowrap ${
                    showGmailAppPassSetup
                      ? 'bg-sky-600 text-white border-sky-500'
                      : 'bg-amber-500/15 dark:bg-[#F5B942]/15 text-amber-800 dark:text-[#F5B942] border-amber-500/40 dark:border-[#F5B942]/40 hover:bg-amber-500/25'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>{showGmailAppPassSetup ? 'Back to Web View' : 'App Password'}</span>
                </button>
              )}

              {shouldEmbedWebview && (
                <>
                  <button
                    type="button"
                    disabled={isLaunchingExternal || isImportingCookies}
                    onClick={() => void handleStartExternalLogin()}
                    className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-[4px] border text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                      authStatus?.state === 'google_blocked'
                        ? 'bg-amber-500 text-slate-950 border-amber-400 hover:bg-amber-400 shadow-xs'
                        : 'bg-white dark:bg-[#151E28] text-slate-700 dark:text-[#D5E1EC] border-slate-300 dark:border-[#293746] hover:bg-slate-100 dark:hover:bg-[#1B2634]'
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
                    className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#151E28]"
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
            className="h-8 px-2.5 inline-flex items-center gap-1 rounded-[4px] text-[12px] font-medium text-slate-600 hover:text-slate-900 dark:text-[#D5E1EC] dark:hover:text-white hover:bg-slate-200/75 dark:hover:bg-[#151E28] transition-colors"
          >
            <X className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">Close</span>
          </button>
        </div>
      </div>

      {/* Helpful one-click banner on Gmail web view when App Password isn't connected yet */}
      {isDesktopHubAvailable &&
        activeHubTab === 'gmail' &&
        !gmailImapConfig?.configured &&
        !showGmailAppPassSetup && (
          <div className="px-4 py-2 border-b bg-blue-50/90 dark:bg-blue-950/35 border-blue-200/80 dark:border-blue-500/25 text-[12.5px] text-blue-950 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                Gmail keeps signing out? Connect a <strong>Google App Password</strong> so Gmail stays signed in permanently and detects Upwork/Fiverr email alerts reliably in the background.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowGmailAppPassSetup(true)}
              className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
            >
              Connect with App Password
            </button>
          </div>
        )}

      {/* Inline External Browser Sign-In Status Banner (above WebContentsView bounds so always visible) */}
      {shouldEmbedWebview && authStatus && authStatus.state !== 'signed_in' && (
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
                className="px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors whitespace-nowrap"
              >
                Open Chrome / Edge to Sign In
              </button>
            )}
            {authStatus.state === 'browser_open' && (
              <button
                type="button"
                disabled={isImportingCookies}
                onClick={() => void handleFinishExternalLogin()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] text-[12px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap disabled:opacity-60"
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

      {/* Full-Height Workspace: Client Messages Feed OR Native Gmail IMAP Reader OR Embedded Email Webview */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {isClientMessagesTab ? (
          <ClientMessagesPane
            messages={clientMessages}
            unreadCount={unreadClientMessageCount}
            isDesktopHubAvailable={isDesktopHubAvailable}
            isChecking={isBackgroundChecking}
            lastCheckedAt={lastBackgroundCheckAt}
            gmailConnected={gmailConnected}
            gmailImapConfigured={Boolean(gmailImapConfig?.configured)}
            onRefreshGmail={async () => {
              await runBackgroundInboxCheck();
            }}
            onMarkRead={markClientMessageRead}
            onMarkAllRead={markAllClientMessagesRead}
            onDraftReply={onReadyReply}
            onConnectGmailAppPassword={() => {
              selectHubTab('gmail');
              setShowGmailAppPassSetup(true);
            }}
            onOpenGmailTab={() => selectHubTab('gmail')}
          />
        ) : useNativeGmailImap ? (
          <Suspense
            fallback={
              <div className="flex-1 min-w-0 min-h-0 flex items-center justify-center bg-slate-100 dark:bg-[#0B0F14]">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-[#93A4B7]">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-[#42D5F5]" />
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
              onMessagesLoaded={ingestGmailImapMessages}
              onUseBrowserFallback={
                !gmailImapConfig?.configured
                  ? () => setShowGmailAppPassSetup(false)
                  : undefined
              }
            />
          </Suspense>
        ) : (
          /* Embedded Electron WebContentsView Anchor Region (strictly Gmail / Zoho Mail) */
          <div
            ref={viewportRef}
            className="flex-1 min-w-0 min-h-0 relative bg-slate-100 dark:bg-[#0B0F14] flex items-center justify-center"
          >
            {isDesktopHubAvailable ? (
              <div className="text-center px-6 py-8 max-w-md space-y-2 pointer-events-none select-none">
                <Loader2 className="w-5 h-5 animate-spin text-sky-500 dark:text-[#42D5F5] mx-auto" />
                <p className="text-sm font-medium text-slate-700 dark:text-[#F0F5FA]">
                  Loading {currentMeta.label} inside persistent session...
                </p>
                <p className="text-[12.5px] text-slate-500 dark:text-[#93A4B7]">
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
                <div className="w-11 h-11 rounded-[4px] bg-sky-500/12 border border-sky-500/25 text-sky-500 dark:text-[#42D5F5] flex items-center justify-center mx-auto">
                  <Globe className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-[#F0F5FA]">
                    Desktop App Required for Persistent Email Tabs
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-[#93A4B7] leading-relaxed">
                    In the Cadence Electron desktop app, Gmail and Zoho Mail run inside the
                    persistent{' '}
                    <span className="font-mono text-slate-800 dark:text-[#F0F5FA]">
                      persist:cadence-agent
                    </span>{' '}
                    session while Upwork and Fiverr alerts are extracted safely from Gmail
                    notifications and opened in your normal system browser.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {EMBEDDED_AGENT_PLATFORM_LIST.map((plat) => (
                    <button
                      key={plat.id}
                      type="button"
                      onClick={() => void openExternalMarketplaceUrl(plat.url)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] hover:bg-slate-50 dark:hover:bg-[#1B2634] transition-colors"
                    >
                      <span className={`w-2 h-2 rounded-full ${plat.dotClass}`} />
                      <span>{plat.label}</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.upwork.url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-[4px] border border-lime-500/35 bg-lime-500/10 text-lime-700 dark:text-lime-300 hover:bg-lime-500/18 transition-colors"
                  >
                    <span className="w-2 h-2 rounded-full bg-lime-500" />
                    <span>Open Upwork in Browser</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.fiverr.url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-[4px] border border-emerald-500/35 dark:border-[#34D399]/35 bg-emerald-500/10 dark:bg-[#34D399]/10 text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/18 transition-colors"
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-[#34D399]" />
                    <span>Open Fiverr in Browser</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Crisp, Well-Padded Right-Hand Summary Panel (outside WebContentsView bounds) */}
        {showSidePanel && (
          <aside
            aria-label="Open mail summary"
            className="w-[380px] xl:w-[430px] shrink-0 border-l border-slate-200/90 dark:border-[#293746] bg-slate-50/95 dark:bg-[#111821] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-[#293746] bg-white/80 dark:bg-[#151E28] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-[#F0F5FA] truncate">
                  Open Mail Summary
                </h3>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[11px] font-semibold shrink-0 ${currentMeta.pillClass}`}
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
                  className="p-1.5 rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#1B2634] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSummarizingOpen ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryCardOpen(false)}
                  aria-label="Collapse summary panel"
                  className="p-1.5 rounded-[4px] text-slate-500 hover:text-slate-900 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA] hover:bg-slate-200/70 dark:hover:bg-[#1B2634]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {isSummarizingOpen ? (
                <div className="py-12 text-center space-y-2.5">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-500 mx-auto" />
                  <p className="text-[14px] font-medium text-slate-800 dark:text-[#F0F5FA]">
                    Reading open {currentMeta.label} thread...
                  </p>
                  <p className="text-[12.5px] text-slate-500 dark:text-[#93A4B7]">
                    Generating structured Bengali + English key points &amp; action items
                  </p>
                </div>
              ) : openMailError ? (
                <div className="rounded-[4px] border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-3 text-[13.5px] text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{openMailError.message}</p>
                  </div>
                  {openMailError.needsApiKey && (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] bg-amber-600 hover:bg-amber-700 text-white text-[12.5px] font-semibold transition-colors"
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
                      <p className="text-[13px] font-semibold text-slate-700 dark:text-[#D5E1EC] leading-snug px-0.5">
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
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-800 dark:text-[#93A4B7] dark:hover:text-[#F0F5FA]"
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
                      <p className="mt-2 p-3 rounded-[4px] bg-white dark:bg-[#0B0F14] border border-slate-200 dark:border-[#293746] text-[12.5px] text-slate-600 dark:text-[#D5E1EC] leading-relaxed whitespace-pre-wrap max-h-56 overflow-y-auto">
                        {activeSummary.messageBody}
                      </p>
                    )}
                  </div>
                </>
              ) : null}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-200/80 dark:border-[#293746] text-[11.5px] text-slate-500 dark:text-[#93A4B7] flex items-center gap-1.5 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399] shrink-0" />
              <span>Read-only · Replies are drafted inside Email Reply and never auto-sent.</span>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
