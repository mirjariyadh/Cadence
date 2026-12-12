import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type {
  AgentPlatform,
  AgentReadyReplyRequest,
  OpenInboxExtractedMessage,
} from '../lib/agentInboxService';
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
  platformStatuses: Record<AgentPlatform, CadenceInboxHubPlatformStatus> | null;
  hubOpen: boolean;
  activePlatform: AgentPlatform;
  pendingFocusTarget: PendingHubFocusTarget | null;
  readyReplyRequest: AgentReadyReplyRequest | null;
  openInboxHub: (platform?: AgentPlatform) => void;
  closeInboxHub: () => void;
  selectHubPlatform: (platform: AgentPlatform) => void;
  clearPendingFocusTarget: () => void;
  clearReadyReplyRequest: () => void;
  refreshHubStatus: () => Promise<void>;
  triggerReadyReplyFromOpenMessage: (extracted: OpenInboxExtractedMessage) => AgentReadyReplyRequest;
}

const AgentInboxContext = createContext<AgentInboxContextValue | null>(null);

export function AgentInboxProvider({ children }: { children: React.ReactNode }) {
  const isDesktopHubAvailable = Boolean(window.cadenceDesktop?.inboxHubOpen);

  const [platformStatuses, setPlatformStatuses] = useState<Record<
    AgentPlatform,
    CadenceInboxHubPlatformStatus
  > | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [activePlatform, setActivePlatform] = useState<AgentPlatform>('gmail');
  const [pendingFocusTarget, setPendingFocusTarget] = useState<PendingHubFocusTarget | null>(null);
  const [readyReplyRequest, setReadyReplyRequest] = useState<AgentReadyReplyRequest | null>(null);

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
    if (platform) {
      setActivePlatform(platform);
    }
    setHubOpen(true);
  }, []);

  const selectHubPlatform = useCallback((platform: AgentPlatform) => {
    setActivePlatform(platform);
  }, []);

  useEffect(() => {
    if (!window.cadenceDesktop?.onOpenAgentInbox) return;
    return window.cadenceDesktop.onOpenAgentInbox(() => {
      openInboxHub();
    });
  }, [openInboxHub]);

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

  const value = useMemo<AgentInboxContextValue>(
    () => ({
      isDesktopHubAvailable,
      platformStatuses,
      hubOpen,
      activePlatform,
      pendingFocusTarget,
      readyReplyRequest,
      openInboxHub,
      closeInboxHub,
      selectHubPlatform,
      clearPendingFocusTarget: () => setPendingFocusTarget(null),
      clearReadyReplyRequest: () => setReadyReplyRequest(null),
      refreshHubStatus,
      triggerReadyReplyFromOpenMessage,
    }),
    [
      isDesktopHubAvailable,
      platformStatuses,
      hubOpen,
      activePlatform,
      pendingFocusTarget,
      readyReplyRequest,
      openInboxHub,
      closeInboxHub,
      selectHubPlatform,
      refreshHubStatus,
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
