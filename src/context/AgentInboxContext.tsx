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
  clearAllAgentDrafts,
  dismissAgentDraft,
  getStoredAgentAutoScanEnabled,
  getStoredAgentDrafts,
  markAgentDraftCopied,
  runUnifiedAgentInboxScan,
  saveStoredAgentAutoScanEnabled,
  updateAgentDraftText,
  type AgentInboxDraft,
  type AgentPlatform,
} from '../lib/agentInboxService';
import {
  analyzeAndLearnUserStyle,
  getStoredGeminiApiKey,
  recordClientCopiedReply,
  recordFinalizedReplyForStyle,
} from '../lib/geminiEmailService';
import type { CadenceInboxHubPlatformStatus } from '../types/desktop';

export interface PendingHubFocusTarget {
  platform: AgentPlatform;
  sender: string;
  subject: string;
  nonce: number;
}

interface AgentInboxContextValue {
  isDesktopHubAvailable: boolean;
  drafts: AgentInboxDraft[];
  pendingDraftCount: number;
  platformStatuses: Record<AgentPlatform, CadenceInboxHubPlatformStatus> | null;
  hubOpen: boolean;
  activePlatform: AgentPlatform;
  drawerOpen: boolean;
  focusedDraftId: string | null;
  pendingFocusTarget: PendingHubFocusTarget | null;
  isScanning: boolean;
  scanStatusText: string;
  scanNotice: { type: 'ok' | 'err'; text: string } | null;
  lastScannedAt: string | null;
  autoScanEnabled: boolean;
  openInboxHub: (platform?: AgentPlatform) => void;
  closeInboxHub: () => void;
  selectHubPlatform: (platform: AgentPlatform) => void;
  openAgentDrawer: (draftId?: string | null) => void;
  closeAgentDrawer: () => void;
  clearScanNotice: () => void;
  clearPendingFocusTarget: () => void;
  setAutoScanEnabled: (enabled: boolean) => void;
  refreshHubStatus: () => Promise<void>;
  checkAllInboxes: (options?: { silentIfNoKey?: boolean; openDrawerOnNew?: boolean }) => Promise<void>;
  focusDraftInHub: (draft: AgentInboxDraft) => void;
  editDraftReply: (draftId: string, text: string) => void;
  copyDraftReply: (draft: AgentInboxDraft) => Promise<boolean>;
  removeDraft: (draftId: string) => void;
  clearDrafts: () => void;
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
  const { clients, projects, touchProjectActivity } = useWorkspace();
  const isDesktopHubAvailable = Boolean(window.cadenceDesktop?.inboxHubScanAll);

  const [drafts, setDrafts] = useState<AgentInboxDraft[]>(() => getStoredAgentDrafts());
  const [platformStatuses, setPlatformStatuses] = useState<Record<
    AgentPlatform,
    CadenceInboxHubPlatformStatus
  > | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [activePlatform, setActivePlatform] = useState<AgentPlatform>('gmail');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focusedDraftId, setFocusedDraftId] = useState<string | null>(null);
  const [pendingFocusTarget, setPendingFocusTarget] = useState<PendingHubFocusTarget | null>(null);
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
  const styleLearningInFlightRef = useRef(false);

  useEffect(() => {
    clientsRef.current = clients;
  }, [clients]);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const refreshDraftsFromStorage = useCallback(() => {
    setDrafts(getStoredAgentDrafts());
    setAutoScanEnabledState(getStoredAgentAutoScanEnabled());
  }, []);

  useEffect(() => {
    window.addEventListener(AGENT_INBOX_UPDATED_EVENT, refreshDraftsFromStorage);
    window.addEventListener('storage', refreshDraftsFromStorage);
    return () => {
      window.removeEventListener(AGENT_INBOX_UPDATED_EVENT, refreshDraftsFromStorage);
      window.removeEventListener('storage', refreshDraftsFromStorage);
    };
  }, [refreshDraftsFromStorage]);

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

  const openAgentDrawer = useCallback((draftId?: string | null) => {
    // Always close the native WebContentsView first so it never renders over the drawer
    setHubOpen(false);
    setPendingFocusTarget(null);
    if (window.cadenceDesktop?.inboxHubClose) {
      void window.cadenceDesktop.inboxHubClose();
    }
    setFocusedDraftId(draftId || null);
    setDrawerOpen(true);
  }, []);

  const closeAgentDrawer = useCallback(() => {
    setDrawerOpen(false);
    setFocusedDraftId(null);
  }, []);

  // Open Agent Inbox drawer directly when user clicks a Windows desktop notification
  useEffect(() => {
    if (!window.cadenceDesktop?.onOpenAgentInbox) return;
    return window.cadenceDesktop.onOpenAgentInbox((payload) => {
      openAgentDrawer(payload?.draftId || null);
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
            text: 'Add your Google AI Studio API Key in Settings & Backup to draft replies.',
          });
        }
        return;
      }

      isScanningRef.current = true;
      setIsScanning(true);
      setScanNotice(null);
      setScanStatusText('Checking logged-in inboxes...');

      try {
        const summary = await runUnifiedAgentInboxScan({
          clients: clientsRef.current,
          projects: projectsRef.current,
          onProgress: (text) => setScanStatusText(text),
        });

        setDrafts(getStoredAgentDrafts());
        if (summary.statuses) {
          setPlatformStatuses(summary.statuses);
        }
        setLastScannedAt(new Date().toISOString());

        if (summary.scannedPlatformCount === 0) {
          setScanNotice({
            type: 'ok',
            text: 'No inbox tabs signed in yet. Open Inbox Hub to sign into Gmail, Zoho Mail, Fiverr, Upwork, or WhatsApp once.',
          });
        } else if (summary.loggedInPlatformCount === 0) {
          setScanNotice({
            type: 'ok',
            text: 'Sign into at least one service inside Inbox Hub so Cadence can read unread threads.',
          });
        } else if (summary.newDraftsCreated > 0) {
          setScanNotice({
            type: 'ok',
            text: `Prepared ${summary.newDraftsCreated} new reply draft${summary.newDraftsCreated === 1 ? '' : 's'} across ${summary.loggedInPlatformCount} logged-in inbox${summary.loggedInPlatformCount === 1 ? '' : 'es'}.`,
          });
          if (options?.openDrawerOnNew) {
            openAgentDrawer();
          }
        } else {
          setScanNotice({
            type: 'ok',
            text: `Checked ${summary.loggedInPlatformCount} logged-in inbox${summary.loggedInPlatformCount === 1 ? '' : 'es'} — no new unread messages to draft.`,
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

  const focusDraftInHub = useCallback((draft: AgentInboxDraft) => {
    setDrawerOpen(false);
    setFocusedDraftId(null);
    setActivePlatform(draft.platform);
    setPendingFocusTarget({
      platform: draft.platform,
      sender: draft.sender,
      subject: draft.subject,
      nonce: Date.now(),
    });
    setHubOpen(true);
  }, []);

  const editDraftReply = useCallback((draftId: string, text: string) => {
    const next = updateAgentDraftText(draftId, text);
    setDrafts(next);
  }, []);

  const copyDraftReply = useCallback(
    async (draft: AgentInboxDraft): Promise<boolean> => {
      const text = draft.replyDraft.trim();
      if (!text) return false;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          return false;
        }
      }

      const next = markAgentDraftCopied(draft.id);
      setDrafts(next);

      // Feed copied replies back into per-client continuity memory & style profile
      if (draft.matchedClientId) {
        recordClientCopiedReply({
          clientId: draft.matchedClientId,
          projectName: draft.matchedProjectName,
          text,
        });
      }
      if (draft.matchedProjectId) {
        touchProjectActivity(draft.matchedProjectId);
      }

      const isChat =
        draft.platform === 'fiverr' ||
        draft.platform === 'upwork' ||
        draft.platform === 'whatsapp';
      const { profile, shouldAutoLearn } = recordFinalizedReplyForStyle({
        text,
        chatMode: isChat,
        wasEdited: draft.updatedAt !== draft.detectedAt,
      });

      if (shouldAutoLearn && !styleLearningInFlightRef.current && getStoredGeminiApiKey()) {
        styleLearningInFlightRef.current = true;
        void analyzeAndLearnUserStyle(profile)
          .catch(() => {
            // Silent background style update
          })
          .finally(() => {
            styleLearningInFlightRef.current = false;
          });
      }

      return true;
    },
    [touchProjectActivity]
  );

  const removeDraft = useCallback((draftId: string) => {
    const next = dismissAgentDraft(draftId);
    setDrafts(next);
  }, []);

  const clearDrafts = useCallback(() => {
    const next = clearAllAgentDrafts();
    setDrafts(next);
  }, []);

  const pendingDraftCount = useMemo(
    () => drafts.filter((d) => d.status === 'pending').length,
    [drafts]
  );

  const value = useMemo<AgentInboxContextValue>(
    () => ({
      isDesktopHubAvailable,
      drafts,
      pendingDraftCount,
      platformStatuses,
      hubOpen,
      activePlatform,
      drawerOpen,
      focusedDraftId,
      pendingFocusTarget,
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
      setAutoScanEnabled,
      refreshHubStatus,
      checkAllInboxes,
      focusDraftInHub,
      editDraftReply,
      copyDraftReply,
      removeDraft,
      clearDrafts,
    }),
    [
      isDesktopHubAvailable,
      drafts,
      pendingDraftCount,
      platformStatuses,
      hubOpen,
      activePlatform,
      drawerOpen,
      focusedDraftId,
      pendingFocusTarget,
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
      focusDraftInHub,
      editDraftReply,
      copyDraftReply,
      removeDraft,
      clearDrafts,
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
