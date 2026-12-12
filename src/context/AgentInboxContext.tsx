import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useWorkspace } from './WorkspaceContext';
import {
  AGENT_INBOX_UPDATED_EVENT,
  clearAllAgentSummaries,
  dismissAgentSummary,
  formatIncomingMessageForEmailReply,
  getStoredAgentAutoScanEnabled,
  getStoredAgentSummaries,
  markAgentSummaryRouted,
  runUnifiedAgentInboxScan,
  saveStoredAgentAutoScanEnabled,
  type AgentInboxSummary,
  type AgentPlatform,
  type AgentReadyReplyRequest,
  type OpenInboxExtractedMessage,
} from '../lib/agentInboxService';
import { getStoredGeminiApiKey } from '../lib/geminiEmailService';
import type { CadenceInboxHubPlatformStatus } from '../types/desktop';

export interface PendingHubFocusTarget {
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview?: string;
  threadKey?: string;
  threadUrl?: string;
  nonce: number;
}

interface AgentInboxContextValue {
  isDesktopHubAvailable: boolean;
  summaries: AgentInboxSummary[];
  newSummaryCount: number;
  platformStatuses: Record<AgentPlatform, CadenceInboxHubPlatformStatus> | null;
  hubOpen: boolean;
  activePlatform: AgentPlatform;
  drawerOpen: boolean;
  focusedSummaryId: string | null;
  pendingFocusTarget: PendingHubFocusTarget | null;
  readyReplyRequest: AgentReadyReplyRequest | null;
  isScanning: boolean;
  scanStatusText: string;
  scanNotice: { type: 'ok' | 'err'; text: string } | null;
  lastScannedAt: string | null;
  autoScanEnabled: boolean;
  openInboxHub: (platform?: AgentPlatform) => void;
  closeInboxHub: () => void;
  selectHubPlatform: (platform: AgentPlatform) => void;
  openAgentDrawer: (summaryId?: string | null) => void;
  closeAgentDrawer: () => void;
  clearScanNotice: () => void;
  clearPendingFocusTarget: () => void;
  clearReadyReplyRequest: () => void;
  setAutoScanEnabled: (enabled: boolean) => void;
  refreshHubStatus: () => Promise<void>;
  checkAllInboxes: (options?: { silentIfNoKey?: boolean; openDrawerOnNew?: boolean }) => Promise<void>;
  focusSummaryInHub: (summary: Pick<AgentInboxSummary, 'platform' | 'sender' | 'senderEmail' | 'subject' | 'preview' | 'threadKey' | 'threadUrl'>) => void;
  triggerReadyReply: (summary: AgentInboxSummary) => AgentReadyReplyRequest;
  triggerReadyReplyFromOpenMessage: (extracted: OpenInboxExtractedMessage) => AgentReadyReplyRequest;
  removeSummary: (summaryId: string) => void;
  clearSummaries: () => void;
}

const AgentInboxContext = createContext<AgentInboxContextValue | null>(null);

// Base 7-minute interval with +/- 45s random jitter (~6m15s to 7m45s) to avoid predictable bot patterns
const BASE_AUTO_SCAN_MS = 7 * 60 * 1000;
const AUTO_SCAN_JITTER_MS = 45 * 1000;

function computeNextAutoScanDelayMs(): number {
  const offset = Math.round((Math.random() * 2 - 1) * AUTO_SCAN_JITTER_MS);
  return BASE_AUTO_SCAN_MS + offset;
}

export function AgentInboxProvider({ children }: { children: React.ReactNode }) {
  const { clients, projects } = useWorkspace();
  const isDesktopHubAvailable = Boolean(window.cadenceDesktop?.inboxHubScanAll);

  const [summaries, setSummaries] = useState<AgentInboxSummary[]>(() => getStoredAgentSummaries());
  const [platformStatuses, setPlatformStatuses] = useState<Record<
    AgentPlatform,
    CadenceInboxHubPlatformStatus
  > | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [activePlatform, setActivePlatform] = useState<AgentPlatform>('gmail');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focusedSummaryId, setFocusedSummaryId] = useState<string | null>(null);
  const [pendingFocusTarget, setPendingFocusTarget] = useState<PendingHubFocusTarget | null>(null);
  const [readyReplyRequest, setReadyReplyRequest] = useState<AgentReadyReplyRequest | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [scanNotice, setScanNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [autoScanEnabled, setAutoScanEnabledState] = useState<boolean>(() =>
    getStoredAgentAutoScanEnabled()
  );

  const clientsRef = useRef(clients);
  const projectsRef = useRef(projects);
  const isScanningRef = useRef(false);

  useEffect(() => {
    clientsRef.current = clients;
  }, [clients]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const refreshSummariesFromStorage = useCallback(() => {
    setSummaries(getStoredAgentSummaries());
    setAutoScanEnabledState(getStoredAgentAutoScanEnabled());
  }, []);

  useEffect(() => {
    window.addEventListener(AGENT_INBOX_UPDATED_EVENT, refreshSummariesFromStorage);
    window.addEventListener('storage', refreshSummariesFromStorage);
    return () => {
      window.removeEventListener(AGENT_INBOX_UPDATED_EVENT, refreshSummariesFromStorage);
      window.removeEventListener('storage', refreshSummariesFromStorage);
    };
  }, [refreshSummariesFromStorage]);

  const refreshHubStatus = useCallback(async () => {
    if (!window.cadenceDesktop?.inboxHubGetStatus) return;
    try {
      const status = await window.cadenceDesktop.inboxHubGetStatus();
      if (status?.platforms) {
        setPlatformStatuses(status.platforms);
      }
    } catch {
      // Non-critical status refresh
    }
  }, []);

  useEffect(() => {
    if (isDesktopHubAvailable) {
      void refreshHubStatus();
    }
  }, [isDesktopHubAvailable, refreshHubStatus]);

  const closeInboxHub = useCallback(() => {
    setHubOpen(false);
    setPendingFocusTarget(null);
    if (window.cadenceDesktop?.inboxHubClose) {
      void window.cadenceDesktop.inboxHubClose();
    }
  }, []);

  const openInboxHub = useCallback((platform?: AgentPlatform) => {
    setDrawerOpen(false);
    if (platform) {
      setActivePlatform(platform);
    }
    setHubOpen(true);
  }, []);

  const selectHubPlatform = useCallback((platform: AgentPlatform) => {
    setActivePlatform(platform);
  }, []);

  const openAgentDrawer = useCallback((summaryId?: string | null) => {
    // Always close the native WebContentsView first so it never renders over the drawer
    setHubOpen(false);
    setPendingFocusTarget(null);
    if (window.cadenceDesktop?.inboxHubClose) {
      void window.cadenceDesktop.inboxHubClose();
    }
    setFocusedSummaryId(summaryId || null);
    setDrawerOpen(true);
  }, []);

  const closeAgentDrawer = useCallback(() => {
    setDrawerOpen(false);
    setFocusedSummaryId(null);
  }, []);

  // Open Agent Inbox drawer directly when user clicks a Windows desktop notification
  useEffect(() => {
    if (!window.cadenceDesktop?.onOpenAgentInbox) return;
    return window.cadenceDesktop.onOpenAgentInbox((payload) => {
      openAgentDrawer(payload?.summaryId || payload?.draftId || null);
    });
  }, [openAgentDrawer]);

  const setAutoScanEnabled = useCallback((enabled: boolean) => {
    setAutoScanEnabledState(enabled);
    saveStoredAgentAutoScanEnabled(enabled);
  }, []);

  const checkAllInboxes = useCallback(
    async (options?: { silentIfNoKey?: boolean; openDrawerOnNew?: boolean }) => {
      if (isScanningRef.current) return;

      if (!window.cadenceDesktop?.inboxHubScanAll) {
        if (!options?.silentIfNoKey) {
          setScanNotice({
            type: 'err',
            text: 'Inbox scanning requires the Cadence desktop app (persistent browser session).',
          });
        }
        return;
      }

      if (!getStoredGeminiApiKey()) {
        if (!options?.silentIfNoKey) {
          setScanNotice({
            type: 'err',
            text: 'Add your Google AI Studio API Key in Settings & Backup to summarize incoming messages.',
          });
        }
        return;
      }

      isScanningRef.current = true;
      setIsScanning(true);
      setScanNotice(null);
      setScanStatusText('Checking logged-in inboxes...');

      try {
        const result = await runUnifiedAgentInboxScan({
          clients: clientsRef.current,
          projects: projectsRef.current,
          onProgress: (text) => setScanStatusText(text),
        });

        setSummaries(getStoredAgentSummaries());
        if (result.statuses) {
          setPlatformStatuses(result.statuses);
        }
        setLastScannedAt(new Date().toISOString());

        if (result.scannedPlatformCount === 0) {
          setScanNotice({
            type: 'ok',
            text: 'No inbox tabs signed in yet. Open Inbox Hub to sign into Gmail, Zoho Mail, Fiverr, or Upwork once.',
          });
        } else if (result.loggedInPlatformCount === 0) {
          setScanNotice({
            type: 'ok',
            text: 'Sign into at least one service inside Inbox Hub so Cadence can summarize unread client messages.',
          });
        } else if (result.newSummariesCreated > 0) {
          setScanNotice({
            type: 'ok',
            text: `Summarized ${result.newSummariesCreated} new client message${result.newSummariesCreated === 1 ? '' : 's'} across ${result.loggedInPlatformCount} logged-in inbox${result.loggedInPlatformCount === 1 ? '' : 'es'}.`,
          });
          if (options?.openDrawerOnNew) {
            openAgentDrawer();
          }
        } else {
          const promoNote =
            result.skippedPromotional > 0
              ? ` (${result.skippedPromotional} promotional/automated skipped)`
              : '';
          setScanNotice({
            type: 'ok',
            text: `Checked ${result.loggedInPlatformCount} logged-in inbox${result.loggedInPlatformCount === 1 ? '' : 'es'} — no new client messages${promoNote}.`,
          });
        }
      } catch (err) {
        setScanNotice({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to scan inboxes right now.',
        });
      } finally {
        isScanningRef.current = false;
        setIsScanning(false);
        setScanStatusText('');
      }
    },
    [openAgentDrawer]
  );

  // Optional 7-minute background check with slight random jitter (+/- 45s)
  useEffect(() => {
    if (!autoScanEnabled || !isDesktopHubAvailable) return;
    let cancelled = false;
    let timeoutId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = computeNextAutoScanDelayMs();
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        void checkAllInboxes({ silentIfNoKey: true }).finally(() => {
          scheduleNext();
        });
      }, delay);
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [autoScanEnabled, isDesktopHubAvailable, checkAllInboxes]);

  const focusSummaryInHub = useCallback(
    (
      summary: Pick<
        AgentInboxSummary,
        'platform' | 'sender' | 'senderEmail' | 'subject' | 'preview' | 'threadKey' | 'threadUrl'
      >
    ) => {
      setDrawerOpen(false);
      setFocusedSummaryId(null);
      setActivePlatform(summary.platform);
      setPendingFocusTarget({
        platform: summary.platform,
        sender: summary.sender,
        senderEmail: summary.senderEmail,
        subject: summary.subject,
        preview: summary.preview,
        threadKey: summary.threadKey,
        threadUrl: summary.threadUrl,
        nonce: Date.now(),
      });
      setHubOpen(true);
    },
    []
  );

  const triggerReadyReply = useCallback((summary: AgentInboxSummary): AgentReadyReplyRequest => {
    const nextSummaries = markAgentSummaryRouted(summary.id);
    setSummaries(nextSummaries);
    setDrawerOpen(false);
    setFocusedSummaryId(null);
    setHubOpen(false);
    if (window.cadenceDesktop?.inboxHubClose) {
      void window.cadenceDesktop.inboxHubClose();
    }

    const request: AgentReadyReplyRequest = {
      summaryId: summary.id,
      platform: summary.platform,
      sender: summary.sender,
      senderEmail: summary.senderEmail,
      subject: summary.subject,
      incomingMessage: formatIncomingMessageForEmailReply(summary),
      preview: summary.preview,
      threadKey: summary.threadKey,
      threadUrl: summary.threadUrl,
      matchedClientId: summary.matchedClientId,
      matchedClientName: summary.matchedClientName,
      matchedProjectId: summary.matchedProjectId,
      matchedProjectName: summary.matchedProjectName,
      nonce: Date.now(),
    };
    setReadyReplyRequest(request);
    return request;
  }, []);

  const triggerReadyReplyFromOpenMessage = useCallback(
    (extracted: OpenInboxExtractedMessage): AgentReadyReplyRequest => {
      setDrawerOpen(false);
      setFocusedSummaryId(null);
      setHubOpen(false);
      setPendingFocusTarget(null);
      if (window.cadenceDesktop?.inboxHubClose) {
        void window.cadenceDesktop.inboxHubClose();
      }

      const request: AgentReadyReplyRequest = {
        summaryId: `open_${Date.now()}`,
        platform: extracted.platform,
        sender: extracted.sender,
        senderEmail: extracted.senderEmail,
        subject: extracted.subject,
        incomingMessage: extracted.incomingMessage,
        preview: extracted.preview,
        threadKey: extracted.threadKey,
        threadUrl: extracted.threadUrl,
        matchedClientId: extracted.matchedClientId,
        matchedClientName: extracted.matchedClientName,
        matchedProjectId: extracted.matchedProjectId,
        matchedProjectName: extracted.matchedProjectName,
        nonce: Date.now(),
      };
      setReadyReplyRequest(request);
      return request;
    },
    []
  );

  const removeSummary = useCallback((summaryId: string) => {
    const next = dismissAgentSummary(summaryId);
    setSummaries(next);
  }, []);

  const clearSummaries = useCallback(() => {
    const next = clearAllAgentSummaries();
    setSummaries(next);
  }, []);

  const newSummaryCount = useMemo(
    () => summaries.filter((s) => s.status === 'new').length,
    [summaries]
  );

  const value = useMemo<AgentInboxContextValue>(
    () => ({
      isDesktopHubAvailable,
      summaries,
      newSummaryCount,
      platformStatuses,
      hubOpen,
      activePlatform,
      drawerOpen,
      focusedSummaryId,
      pendingFocusTarget,
      readyReplyRequest,
      isScanning,
      scanStatusText,
      scanNotice,
      lastScannedAt,
      autoScanEnabled,
      openInboxHub,
      closeInboxHub,
      selectHubPlatform,
      openAgentDrawer,
      closeAgentDrawer,
      clearScanNotice: () => setScanNotice(null),
      clearPendingFocusTarget: () => setPendingFocusTarget(null),
      clearReadyReplyRequest: () => setReadyReplyRequest(null),
      setAutoScanEnabled,
      refreshHubStatus,
      checkAllInboxes,
      focusSummaryInHub,
      triggerReadyReply,
      triggerReadyReplyFromOpenMessage,
      removeSummary,
      clearSummaries,
    }),
    [
      isDesktopHubAvailable,
      summaries,
      newSummaryCount,
      platformStatuses,
      hubOpen,
      activePlatform,
      drawerOpen,
      focusedSummaryId,
      pendingFocusTarget,
      readyReplyRequest,
      isScanning,
      scanStatusText,
      scanNotice,
      lastScannedAt,
      autoScanEnabled,
      openInboxHub,
      closeInboxHub,
      selectHubPlatform,
      openAgentDrawer,
      closeAgentDrawer,
      setAutoScanEnabled,
      refreshHubStatus,
      checkAllInboxes,
      focusSummaryInHub,
      triggerReadyReply,
      triggerReadyReplyFromOpenMessage,
      removeSummary,
      clearSummaries,
    ]
  );

  return <AgentInboxContext.Provider value={value}>{children}</AgentInboxContext.Provider>;
}

export function useAgentInbox(): AgentInboxContextValue {
  const ctx = useContext(AgentInboxContext);
  if (!ctx) {
    throw new Error('useAgentInbox must be used inside AgentInboxProvider');
  }
  return ctx;
}
