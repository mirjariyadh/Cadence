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
  buildClientMarketplaceMessage,
  checkInboxesForNewAlerts,
  detectMarketplacePlatformFromEmail,
  getStoredAgentAutoScanEnabled,
  getStoredClientMarketplaceMessages,
  MAX_CLIENT_MARKETPLACE_MESSAGES,
  saveStoredAgentAutoScanEnabled,
  saveStoredClientMarketplaceMessages,
  type AgentPlatform,
  type AgentReadyReplyRequest,
  type ClientMarketplaceMessage,
  type EmbeddedAgentPlatform,
  type InboxNewMessageAlert,
  type OpenInboxExtractedMessage,
} from '../lib/agentInboxService';
import {
  clampAgentScanIntervalMinutes,
  clampAgentScanJitterSeconds,
  DEVICE_PREFS_UPDATED_EVENT,
  getStoredAgentAutoScanIntervalMinutes,
  getStoredAgentAutoScanJitterSeconds,
  saveStoredAgentAutoScanIntervalMinutes,
  saveStoredAgentAutoScanJitterSeconds,
} from '../lib/devicePrefsService';
import type {
  CadenceGmailImapConfig,
  CadenceGmailImapMessage,
  CadenceInboxHubPlatformStatus,
} from '../types/desktop';

export type InboxHubTab = 'client_messages' | EmbeddedAgentPlatform;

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
  platformStatuses: Record<AgentPlatform, CadenceInboxHubPlatformStatus> | null;
  hubOpen: boolean;
  activeHubTab: InboxHubTab;
  activePlatform: EmbeddedAgentPlatform;
  pendingFocusTarget: PendingHubFocusTarget | null;
  readyReplyRequest: AgentReadyReplyRequest | null;
  autoScanEnabled: boolean;
  autoScanIntervalMinutes: number;
  autoScanJitterSeconds: number;
  isBackgroundChecking: boolean;
  lastBackgroundCheckAt: string | null;
  clientMessages: ClientMarketplaceMessage[];
  unreadClientMessageCount: number;
  unreadAlerts: InboxNewMessageAlert[];
  unreadAlertCount: number;
  unreadAlertCountByPlatform: Record<AgentPlatform, number>;
  activePopupAlert: InboxNewMessageAlert | null;
  setAutoScanEnabled: (enabled: boolean) => void;
  setAutoScanIntervalMinutes: (minutes: number) => void;
  setAutoScanJitterSeconds: (seconds: number) => void;
  runBackgroundInboxCheck: () => Promise<{ newCount: number; loggedInCount: number; error?: string }>;
  ingestGmailImapMessages: (messages: CadenceGmailImapMessage[]) => void;
  markClientMessageRead: (messageId: string) => void;
  markAllClientMessagesRead: () => void;
  openInboxHub: (platform?: AgentPlatform | 'client_messages') => void;
  openAlertInInboxHub: (alert: InboxNewMessageAlert) => void;
  closeInboxHub: () => void;
  selectHubTab: (tab: InboxHubTab) => void;
  selectHubPlatform: (platform: AgentPlatform) => void;
  dismissPopupAlert: () => void;
  clearPendingFocusTarget: () => void;
  clearReadyReplyRequest: () => void;
  refreshHubStatus: () => Promise<void>;
  gmailImapConfig: CadenceGmailImapConfig | null;
  refreshGmailImapConfig: () => Promise<CadenceGmailImapConfig | null>;
  triggerReadyReplyFromOpenMessage: (extracted: OpenInboxExtractedMessage) => AgentReadyReplyRequest;
}

const AgentInboxContext = createContext<AgentInboxContextValue | null>(null);

const POPUP_AUTO_DISMISS_MS = 14000;
const READ_CLIENT_MSG_HASHES_KEY = 'cadence_read_client_msg_hashes_v1';

function getStoredReadClientHashes(): Set<string> {
  try {
    const raw = window.localStorage.getItem(READ_CLIENT_MSG_HASHES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(-400));
  } catch {
    return new Set();
  }
}

function saveStoredReadClientHashes(hashes: Set<string>): void {
  try {
    window.localStorage.setItem(
      READ_CLIENT_MSG_HASHES_KEY,
      JSON.stringify(Array.from(hashes).slice(-400))
    );
  } catch {
    // Ignore storage errors
  }
}

function computeNextAutoScanDelayMs(intervalMinutes: number, jitterSeconds: number): number {
  const baseMs = clampAgentScanIntervalMinutes(intervalMinutes) * 60 * 1000;
  const jitterMs = clampAgentScanJitterSeconds(jitterSeconds) * 1000;
  const offset = jitterMs > 0 ? Math.round((Math.random() * 2 - 1) * jitterMs) : 0;
  return Math.max(60_000, baseMs + offset);
}

function toTimestampMs(ts?: string): number {
  if (!ts) return 0;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function mergeClientMessageLists(
  existing: ClientMarketplaceMessage[],
  incoming: ClientMarketplaceMessage[],
  readHashes: Set<string>
): ClientMarketplaceMessage[] {
  const byHash = new Map<string, ClientMarketplaceMessage>();

  for (const item of existing) {
    byHash.set(item.threadHash, {
      ...item,
      isUnread: readHashes.has(item.threadHash) ? false : item.isUnread,
    });
  }

  for (const fresh of incoming) {
    const prev = byHash.get(fresh.threadHash);
    const locallyRead = readHashes.has(fresh.threadHash);
    if (!prev) {
      byHash.set(fresh.threadHash, {
        ...fresh,
        isUnread: locallyRead ? false : fresh.isUnread,
      });
    } else {
      byHash.set(fresh.threadHash, {
        ...prev,
        ...fresh,
        // Respect both Gmail's current unread state and local mark-read actions
        isUnread: locallyRead ? false : fresh.isUnread,
        directThreadUrl:
          fresh.directThreadUrl.length > prev.directThreadUrl.length
            ? fresh.directThreadUrl
            : prev.directThreadUrl,
        messageBody:
          fresh.messageBody.length >= prev.messageBody.length
            ? fresh.messageBody
            : prev.messageBody,
      });
    }
  }

  const merged = Array.from(byHash.values());
  merged.sort((a, b) => {
    if (a.isUnread !== b.isUnread) return a.isUnread ? -1 : 1;
    const diff = toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp);
    if (diff !== 0) return diff;
    return b.timestamp.localeCompare(a.timestamp);
  });

  return merged.slice(0, MAX_CLIENT_MARKETPLACE_MESSAGES);
}

export function AgentInboxProvider({ children }: { children: React.ReactNode }) {
  const { clients, projects } = useWorkspace();
  const isDesktopHubAvailable = Boolean(window.cadenceDesktop?.inboxHubOpen);

  const [platformStatuses, setPlatformStatuses] = useState<Record<
    AgentPlatform,
    CadenceInboxHubPlatformStatus
  > | null>(null);
  const [gmailImapConfig, setGmailImapConfig] = useState<CadenceGmailImapConfig | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [activeHubTab, setActiveHubTab] = useState<InboxHubTab>('client_messages');
  const [activePlatform, setActivePlatform] = useState<EmbeddedAgentPlatform>('gmail');
  const [pendingFocusTarget, setPendingFocusTarget] = useState<PendingHubFocusTarget | null>(null);
  const [readyReplyRequest, setReadyReplyRequest] = useState<AgentReadyReplyRequest | null>(null);
  const [autoScanEnabled, setAutoScanEnabledState] = useState<boolean>(() =>
    getStoredAgentAutoScanEnabled()
  );
  const [autoScanIntervalMinutes, setAutoScanIntervalMinutesState] = useState<number>(() =>
    getStoredAgentAutoScanIntervalMinutes()
  );
  const [autoScanJitterSeconds, setAutoScanJitterSecondsState] = useState<number>(() =>
    getStoredAgentAutoScanJitterSeconds()
  );
  const [isBackgroundChecking, setIsBackgroundChecking] = useState(false);
  const [lastBackgroundCheckAt, setLastBackgroundCheckAt] = useState<string | null>(null);
  const [clientMessages, setClientMessages] = useState<ClientMarketplaceMessage[]>(() => {
    const readHashes = getStoredReadClientHashes();
    return getStoredClientMarketplaceMessages().map((m) =>
      readHashes.has(m.threadHash) ? { ...m, isUnread: false } : m
    );
  });
  const [unreadAlerts, setUnreadAlerts] = useState<InboxNewMessageAlert[]>([]);
  const [activePopupAlert, setActivePopupAlert] = useState<InboxNewMessageAlert | null>(null);

  const clientsRef = useRef(clients);
  const projectsRef = useRef(projects);
  const hubOpenRef = useRef(hubOpen);
  const activeHubTabRef = useRef(activeHubTab);
  const activePlatformRef = useRef(activePlatform);
  const unreadAlertsRef = useRef(unreadAlerts);
  const clientMessagesRef = useRef(clientMessages);
  const readClientHashesRef = useRef<Set<string>>(getStoredReadClientHashes());
  const isCheckingRef = useRef(false);

  useEffect(() => {
    clientsRef.current = clients;
  }, [clients]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    hubOpenRef.current = hubOpen;
  }, [hubOpen]);

  useEffect(() => {
    activeHubTabRef.current = activeHubTab;
  }, [activeHubTab]);

  useEffect(() => {
    activePlatformRef.current = activePlatform;
  }, [activePlatform]);

  useEffect(() => {
    unreadAlertsRef.current = unreadAlerts;
  }, [unreadAlerts]);

  useEffect(() => {
    clientMessagesRef.current = clientMessages;
  }, [clientMessages]);

  // Keep autoScanEnabled, scan interval & jitter synced across events/storage
  useEffect(() => {
    const sync = () => {
      setAutoScanEnabledState(getStoredAgentAutoScanEnabled());
      setAutoScanIntervalMinutesState(getStoredAgentAutoScanIntervalMinutes());
      setAutoScanJitterSecondsState(getStoredAgentAutoScanJitterSeconds());
    };
    window.addEventListener(AGENT_INBOX_UPDATED_EVENT, sync);
    window.addEventListener(DEVICE_PREFS_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AGENT_INBOX_UPDATED_EVENT, sync);
      window.removeEventListener(DEVICE_PREFS_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Auto-hide the floating in-app toast after 14s (Inbox Hub glowing badge stays lit until read)
  useEffect(() => {
    if (!activePopupAlert) return;
    const timer = window.setTimeout(() => {
      setActivePopupAlert((curr) => (curr?.id === activePopupAlert.id ? null : curr));
    }, POPUP_AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [activePopupAlert]);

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

  const refreshGmailImapConfig = useCallback(async () => {
    if (!window.cadenceDesktop?.gmailImapGetConfig) return null;
    try {
      const cfg = await window.cadenceDesktop.gmailImapGetConfig();
      setGmailImapConfig(cfg);
      return cfg;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (isDesktopHubAvailable) {
      void refreshHubStatus();
      void refreshGmailImapConfig();
    }
  }, [isDesktopHubAvailable, refreshHubStatus, refreshGmailImapConfig]);

  const clearAlertsForPlatform = useCallback((platform: AgentPlatform) => {
    setUnreadAlerts((prev) => prev.filter((item) => item.platform !== platform));
    setActivePopupAlert((curr) => (curr?.platform === platform ? null : curr));
  }, []);

  const persistClientMessagesAsync = useCallback((next: ClientMarketplaceMessage[]) => {
    clientMessagesRef.current = next;
    window.setTimeout(() => {
      saveStoredClientMarketplaceMessages(next);
    }, 0);
  }, []);

  const mergeIncomingClientMessages = useCallback(
    (incoming: ClientMarketplaceMessage[]) => {
      if (!incoming || incoming.length === 0) return;
      const next = mergeClientMessageLists(
        clientMessagesRef.current,
        incoming,
        readClientHashesRef.current
      );
      setClientMessages(next);
      persistClientMessagesAsync(next);
    },
    [persistClientMessagesAsync]
  );

  const ingestGmailImapMessages = useCallback(
    (messages: CadenceGmailImapMessage[]) => {
      if (!Array.isArray(messages) || messages.length === 0) return;
      const detected: ClientMarketplaceMessage[] = [];
      for (const m of messages) {
        if (!detectMarketplacePlatformFromEmail(m)) continue;
        const built = buildClientMarketplaceMessage(
          {
            platform: 'gmail',
            sender: m.sender,
            senderEmail: m.senderEmail,
            subject: m.subject,
            preview: m.preview,
            bodyText: m.bodyText || m.preview,
            threadKey: `imap_uid_${m.uid}`,
            threadUrl: m.threadUrl,
            marketplaceUrl: m.marketplaceUrl,
            timestamp: m.date,
            isUnread: m.isUnread,
            gmailUid: m.uid,
          },
          clientsRef.current,
          projectsRef.current
        );
        if (built) detected.push(built);
      }
      if (detected.length > 0) {
        mergeIncomingClientMessages(detected);
      }
    },
    [mergeIncomingClientMessages]
  );

  const markClientMessageRead = useCallback(
    (messageId: string) => {
      const target = clientMessagesRef.current.find(
        (m) => m.id === messageId || m.threadHash === messageId
      );
      const hash = target?.threadHash || messageId;
      readClientHashesRef.current.add(hash);
      saveStoredReadClientHashes(readClientHashesRef.current);

      const next = clientMessagesRef.current.map((m) =>
        m.id === messageId || m.threadHash === hash ? { ...m, isUnread: false } : m
      );
      setClientMessages(next);
      persistClientMessagesAsync(next);

      setUnreadAlerts((prev) => prev.filter((a) => a.threadHash !== hash));
      setActivePopupAlert((curr) => (curr?.threadHash === hash ? null : curr));
    },
    [persistClientMessagesAsync]
  );

  const markAllClientMessagesRead = useCallback(() => {
    for (const m of clientMessagesRef.current) {
      readClientHashesRef.current.add(m.threadHash);
    }
    saveStoredReadClientHashes(readClientHashesRef.current);

    const next = clientMessagesRef.current.map((m) => ({ ...m, isUnread: false }));
    setClientMessages(next);
    persistClientMessagesAsync(next);

    setUnreadAlerts((prev) => prev.filter((a) => a.platform !== 'upwork' && a.platform !== 'fiverr'));
    setActivePopupAlert((curr) =>
      curr && (curr.platform === 'upwork' || curr.platform === 'fiverr') ? null : curr
    );
  }, [persistClientMessagesAsync]);

  const setAutoScanEnabled = useCallback((enabled: boolean) => {
    setAutoScanEnabledState(enabled);
    saveStoredAgentAutoScanEnabled(enabled);
  }, []);

  const setAutoScanIntervalMinutes = useCallback((minutes: number) => {
    const safe = clampAgentScanIntervalMinutes(minutes);
    setAutoScanIntervalMinutesState(safe);
    saveStoredAgentAutoScanIntervalMinutes(safe);
  }, []);

  const setAutoScanJitterSeconds = useCallback((seconds: number) => {
    const safe = clampAgentScanJitterSeconds(seconds);
    setAutoScanJitterSecondsState(safe);
    saveStoredAgentAutoScanJitterSeconds(safe);
  }, []);

  const runBackgroundInboxCheck = useCallback(async () => {
    if (isCheckingRef.current) {
      return { newCount: 0, loggedInCount: 0 };
    }
    if (!window.cadenceDesktop?.inboxHubScanAll) {
      return {
        newCount: 0,
        loggedInCount: 0,
        error: 'Background inbox check requires the Cadence desktop app.',
      };
    }

    isCheckingRef.current = true;
    setIsBackgroundChecking(true);
    try {
      const res = await checkInboxesForNewAlerts({
        clients: clientsRef.current,
        projects: projectsRef.current,
      });

      if (res.statuses) {
        setPlatformStatuses(res.statuses);
      }
      if (res.clientMessages && res.clientMessages.length > 0) {
        mergeIncomingClientMessages(res.clientMessages);
      }
      setLastBackgroundCheckAt(new Date().toISOString());

      if (res.newAlerts.length > 0) {
        // Ignore popup toast only if the user is actively looking at that exact tab inside Inbox Hub
        const relevantAlerts = res.newAlerts.filter((alert) => {
          if (!hubOpenRef.current) return true;
          if (
            (alert.platform === 'upwork' || alert.platform === 'fiverr') &&
            activeHubTabRef.current === 'client_messages'
          ) {
            return false;
          }
          return activeHubTabRef.current !== alert.platform;
        });
        if (relevantAlerts.length > 0) {
          setUnreadAlerts((prev) => {
            const seenHashes = new Set(prev.map((p) => p.threadHash));
            const uniqueNew = relevantAlerts.filter((a) => !seenHashes.has(a.threadHash));
            return [...uniqueNew, ...prev].slice(0, 40);
          });
          setActivePopupAlert(relevantAlerts[0]);
        }
      }

      return {
        newCount: res.newAlerts.length,
        loggedInCount: res.loggedInPlatformCount,
      };
    } catch (err) {
      return {
        newCount: 0,
        loggedInCount: 0,
        error: err instanceof Error ? err.message : 'Could not check inboxes.',
      };
    } finally {
      isCheckingRef.current = false;
      setIsBackgroundChecking(false);
    }
  }, [mergeIncomingClientMessages]);

  // Background check every 5–10 minutes (user-configurable) with random jitter when enabled
  // Strictly checks Gmail & Zoho Mail only (never Upwork/Fiverr directly)
  useEffect(() => {
    if (!autoScanEnabled || !isDesktopHubAvailable) return;
    let cancelled = false;
    let timeoutId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = computeNextAutoScanDelayMs(autoScanIntervalMinutes, autoScanJitterSeconds);
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        void runBackgroundInboxCheck().finally(() => {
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
  }, [
    autoScanEnabled,
    autoScanIntervalMinutes,
    autoScanJitterSeconds,
    isDesktopHubAvailable,
    runBackgroundInboxCheck,
  ]);

  const closeInboxHub = useCallback(() => {
    setHubOpen(false);
    setPendingFocusTarget(null);
    if (window.cadenceDesktop?.inboxHubClose) {
      void window.cadenceDesktop.inboxHubClose();
    }
  }, []);

  const selectHubTab = useCallback(
    (tab: InboxHubTab) => {
      setActiveHubTab(tab);
      if (tab === 'gmail' || tab === 'zoho') {
        setActivePlatform(tab);
        clearAlertsForPlatform(tab);
      } else {
        // Dismiss marketplace popup toast when opening Client Messages feed
        setActivePopupAlert((curr) =>
          curr && (curr.platform === 'upwork' || curr.platform === 'fiverr') ? null : curr
        );
      }
    },
    [clearAlertsForPlatform]
  );

  const selectHubPlatform = useCallback(
    (platform: AgentPlatform) => {
      if (platform === 'upwork' || platform === 'fiverr') {
        selectHubTab('client_messages');
        return;
      }
      selectHubTab(platform);
    },
    [selectHubTab]
  );

  const openInboxHub = useCallback(
    (platform?: AgentPlatform | 'client_messages') => {
      let targetTab: InboxHubTab;
      if (platform === 'client_messages' || platform === 'upwork' || platform === 'fiverr') {
        targetTab = 'client_messages';
      } else if (platform === 'gmail' || platform === 'zoho') {
        targetTab = platform;
      } else {
        const firstAlert = unreadAlertsRef.current[0];
        const hasUnreadClientMsgs = clientMessagesRef.current.some((m) => m.isUnread);
        if (
          hasUnreadClientMsgs ||
          firstAlert?.platform === 'upwork' ||
          firstAlert?.platform === 'fiverr'
        ) {
          targetTab = 'client_messages';
        } else if (firstAlert?.platform === 'gmail' || firstAlert?.platform === 'zoho') {
          targetTab = firstAlert.platform;
        } else {
          targetTab = activeHubTabRef.current;
        }
      }

      setActiveHubTab(targetTab);
      if (targetTab === 'gmail' || targetTab === 'zoho') {
        setActivePlatform(targetTab);
        clearAlertsForPlatform(targetTab);
      } else {
        setActivePopupAlert((curr) =>
          curr && (curr.platform === 'upwork' || curr.platform === 'fiverr') ? null : curr
        );
      }
      setHubOpen(true);
    },
    [clearAlertsForPlatform]
  );

  const openAlertInInboxHub = useCallback(
    (alert: InboxNewMessageAlert) => {
      if (alert.platform === 'upwork' || alert.platform === 'fiverr') {
        setActiveHubTab('client_messages');
        setHubOpen(true);
        setActivePopupAlert((curr) => (curr?.id === alert.id ? null : curr));
        return;
      }
      setActiveHubTab(alert.platform);
      setActivePlatform(alert.platform);
      setPendingFocusTarget({
        platform: alert.platform,
        sender: alert.sender,
        senderEmail: alert.senderEmail,
        subject: alert.subject,
        preview: alert.preview,
        threadKey: alert.threadKey,
        threadUrl: alert.threadUrl,
        nonce: Date.now(),
      });
      setHubOpen(true);
      clearAlertsForPlatform(alert.platform);
    },
    [clearAlertsForPlatform]
  );

  // Clicking a Windows desktop notification opens Inbox Hub directly to that tab/feed
  useEffect(() => {
    if (!window.cadenceDesktop?.onOpenAgentInbox) return;
    return window.cadenceDesktop.onOpenAgentInbox((payload) => {
      const targetPlatform = payload?.platform as AgentPlatform | undefined;
      if (targetPlatform) {
        const matchingAlert = unreadAlertsRef.current.find((a) => a.platform === targetPlatform);
        if (matchingAlert) {
          openAlertInInboxHub(matchingAlert);
          return;
        }
      }
      openInboxHub(targetPlatform);
    });
  }, [openInboxHub, openAlertInInboxHub]);

  const triggerReadyReplyFromOpenMessage = useCallback(
    (extracted: OpenInboxExtractedMessage): AgentReadyReplyRequest => {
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

  const unreadClientMessageCount = useMemo(
    () => clientMessages.filter((m) => m.isUnread).length,
    [clientMessages]
  );

  const unreadAlertCountByPlatform = useMemo<Record<AgentPlatform, number>>(() => {
    const hashesByPlatform: Record<AgentPlatform, Set<string>> = {
      gmail: new Set(),
      zoho: new Set(),
      fiverr: new Set(),
      upwork: new Set(),
    };
    for (const alert of unreadAlerts) {
      if (hashesByPlatform[alert.platform]) {
        hashesByPlatform[alert.platform].add(alert.threadHash);
      }
    }
    for (const msg of clientMessages) {
      if (msg.isUnread && hashesByPlatform[msg.platform]) {
        hashesByPlatform[msg.platform].add(msg.threadHash);
      }
    }
    return {
      gmail: hashesByPlatform.gmail.size,
      zoho: hashesByPlatform.zoho.size,
      fiverr: hashesByPlatform.fiverr.size,
      upwork: hashesByPlatform.upwork.size,
    };
  }, [unreadAlerts, clientMessages]);

  const unreadAlertCount = useMemo(() => {
    const uniqueHashes = new Set<string>();
    for (const alert of unreadAlerts) {
      uniqueHashes.add(alert.threadHash);
    }
    for (const msg of clientMessages) {
      if (msg.isUnread) {
        uniqueHashes.add(msg.threadHash);
      }
    }
    return uniqueHashes.size;
  }, [unreadAlerts, clientMessages]);

  const value = useMemo<AgentInboxContextValue>(
    () => ({
      isDesktopHubAvailable,
      platformStatuses,
      hubOpen,
      activeHubTab,
      activePlatform,
      pendingFocusTarget,
      readyReplyRequest,
      autoScanEnabled,
      autoScanIntervalMinutes,
      autoScanJitterSeconds,
      isBackgroundChecking,
      lastBackgroundCheckAt,
      clientMessages,
      unreadClientMessageCount,
      unreadAlerts,
      unreadAlertCount,
      unreadAlertCountByPlatform,
      activePopupAlert,
      setAutoScanEnabled,
      setAutoScanIntervalMinutes,
      setAutoScanJitterSeconds,
      runBackgroundInboxCheck,
      ingestGmailImapMessages,
      markClientMessageRead,
      markAllClientMessagesRead,
      openInboxHub,
      openAlertInInboxHub,
      closeInboxHub,
      selectHubTab,
      selectHubPlatform,
      dismissPopupAlert: () => setActivePopupAlert(null),
      clearPendingFocusTarget: () => setPendingFocusTarget(null),
      clearReadyReplyRequest: () => setReadyReplyRequest(null),
      refreshHubStatus,
      gmailImapConfig,
      refreshGmailImapConfig,
      triggerReadyReplyFromOpenMessage,
    }),
    [
      isDesktopHubAvailable,
      platformStatuses,
      hubOpen,
      activeHubTab,
      activePlatform,
      pendingFocusTarget,
      readyReplyRequest,
      autoScanEnabled,
      autoScanIntervalMinutes,
      autoScanJitterSeconds,
      isBackgroundChecking,
      lastBackgroundCheckAt,
      clientMessages,
      unreadClientMessageCount,
      unreadAlerts,
      unreadAlertCount,
      unreadAlertCountByPlatform,
      activePopupAlert,
      setAutoScanEnabled,
      setAutoScanIntervalMinutes,
      setAutoScanJitterSeconds,
      runBackgroundInboxCheck,
      ingestGmailImapMessages,
      markClientMessageRead,
      markAllClientMessagesRead,
      openInboxHub,
      openAlertInInboxHub,
      closeInboxHub,
      selectHubTab,
      selectHubPlatform,
      refreshHubStatus,
      gmailImapConfig,
      refreshGmailImapConfig,
      triggerReadyReplyFromOpenMessage,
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
