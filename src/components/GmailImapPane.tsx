import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  CheckCheck,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Inbox,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PendingHubFocusTarget } from '../context/AgentInboxContext';
import type {
  CadenceGmailImapAttachment,
  CadenceGmailImapConfig,
  CadenceGmailImapMessage,
} from '../types/desktop';

interface GmailImapPaneProps {
  config: CadenceGmailImapConfig | null;
  pendingFocusTarget: PendingHubFocusTarget | null;
  onClearPendingFocusTarget: () => void;
  onConfigChanged: () => Promise<void>;
  onSelectMessage: (msg: CadenceGmailImapMessage | null) => void;
  onMessagesLoaded?: (messages: CadenceGmailImapMessage[]) => void;
  onUseBrowserFallback?: () => void;
}

function formatMessageTime(isoOrText: string): string {
  if (!isoOrText) return '';
  const d = new Date(isoOrText);
  if (Number.isNaN(d.getTime())) return isoOrText.slice(0, 16);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatFullDateTime(isoOrText: string): string {
  if (!isoOrText) return '';
  const d = new Date(isoOrText);
  if (Number.isNaN(d.getTime())) return isoOrText;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function isSafeGmailExternalUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'mail.google.com';
  } catch {
    return false;
  }
}

function formatFileSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe === 0) return '—';
  if (safe < 1024) return `${safe} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function getFileExtension(filename: string): string {
  const m = String(filename || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/);
  return m ? m[1] : '';
}

function isPreviewableAttachment(att: CadenceGmailImapAttachment): boolean {
  const type = String(att.contentType || '').toLowerCase();
  const ext = getFileExtension(att.filename);
  if (type === 'application/pdf' || ext === 'pdf') return true;
  if (
    type === 'image/png' ||
    type === 'image/jpeg' ||
    type === 'image/jpg' ||
    type === 'image/gif' ||
    type === 'image/webp' ||
    type === 'image/bmp'
  ) {
    return true;
  }
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext);
}

function isPdfAttachment(att: { contentType?: string; filename: string }): boolean {
  const type = String(att.contentType || '').toLowerCase();
  return type === 'application/pdf' || getFileExtension(att.filename) === 'pdf';
}

interface AttachmentVisualMeta {
  label: string;
  badgeClass: string;
  Icon: React.ComponentType<{ className?: string }>;
}

function getAttachmentVisualMeta(att: CadenceGmailImapAttachment): AttachmentVisualMeta {
  const ext = getFileExtension(att.filename);
  const type = String(att.contentType || '').toLowerCase();

  if (type === 'application/pdf' || ext === 'pdf') {
    return {
      label: 'PDF',
      badgeClass:
        'bg-rose-500/12 text-rose-600 dark:text-rose-300 border-rose-500/30 dark:border-rose-400/30',
      Icon: FileText,
    };
  }
  if (
    type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff'].includes(ext)
  ) {
    return {
      label: 'IMG',
      badgeClass:
        'bg-sky-500/12 text-sky-700 dark:text-[#42D5F5] border-sky-500/30 dark:border-[#42D5F5]/35',
      Icon: ImageIcon,
    };
  }
  if (
    ['dwg', 'dxf', 'rvt', 'rfa', 'ifc', 'nwd', 'nwc', 'skp', '3dm', 'step', 'stp'].includes(ext) ||
    type.includes('acad') ||
    type.includes('dwg') ||
    type.includes('dxf')
  ) {
    return {
      label: ext === 'rvt' || ext === 'rfa' ? 'BIM' : 'CAD/DWG',
      badgeClass:
        'bg-amber-500/12 text-amber-700 dark:text-[#F5B942] border-amber-500/30 dark:border-[#F5B942]/35',
      Icon: Box,
    };
  }
  if (
    ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) ||
    type.includes('zip') ||
    type.includes('compressed') ||
    type.includes('archive')
  ) {
    return {
      label: 'ZIP',
      badgeClass:
        'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 dark:border-indigo-400/30',
      Icon: FileArchive,
    };
  }
  if (['xls', 'xlsx', 'csv'].includes(ext) || type.includes('spreadsheet') || type.includes('excel')) {
    return {
      label: 'XLS',
      badgeClass:
        'bg-emerald-500/12 text-emerald-700 dark:text-[#34D399] border-emerald-500/30 dark:border-[#34D399]/35',
      Icon: FileSpreadsheet,
    };
  }
  if (
    ['doc', 'docx', 'rtf', 'txt', 'odt'].includes(ext) ||
    type.includes('wordprocessing') ||
    type === 'application/msword' ||
    type === 'text/plain'
  ) {
    return {
      label: 'DOC',
      badgeClass:
        'bg-cyan-500/10 text-cyan-700 dark:text-[#42D5F5] border-cyan-500/25 dark:border-[#42D5F5]/25',
      Icon: FileText,
    };
  }
  return {
    label: ext ? ext.toUpperCase().slice(0, 5) : 'FILE',
    badgeClass:
      'bg-slate-200/70 dark:bg-[#1B2634] text-slate-600 dark:text-slate-300 border-slate-300 dark:border-[#293746]',
    Icon: File,
  };
}

function base64ToBlobUrl(base64: string, contentType: string): string {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: contentType || 'application/octet-stream' });
  return URL.createObjectURL(blob);
}

function buildSandboxedEmailSrcDoc(bodyHtml: string): string {
  const csp =
    "default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; font-src https: data:;";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<base target="_blank" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #1e293b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    overflow-wrap: break-word;
    word-wrap: break-word;
  }
  body {
    padding: 20px 24px;
  }
  a {
    color: #0284c7;
    overflow-wrap: anywhere;
  }
  img {
    max-width: 100%;
    height: auto;
  }
  table {
    max-width: 100%;
    border-collapse: collapse;
  }
  pre, code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  blockquote {
    margin: 12px 0;
    padding-left: 12px;
    border-left: 3px solid #cbd5e1;
    color: #475569;
  }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

interface AttachmentPreviewState {
  uid: number;
  attachment: CadenceGmailImapAttachment;
  loading: boolean;
  error: string | null;
  blobUrl: string | null;
  contentType: string;
}

interface SavedAttachmentToast {
  id: number;
  title: string;
  subtitle: string;
  filePath: string;
  isBatch: boolean;
  warning?: string;
}

interface GmailMessageRowProps {
  msg: CadenceGmailImapMessage;
  isSelected: boolean;
  onSelect: (uid: number) => void;
}

const GmailMessageRow = memo(function GmailMessageRow({
  msg,
  isSelected,
  onSelect,
}: GmailMessageRowProps) {
  const attachmentCount =
    typeof msg.attachmentCount === 'number'
      ? msg.attachmentCount
      : Array.isArray(msg.attachments)
        ? msg.attachments.length
        : msg.hasAttachments
          ? 1
          : 0;
  const hasAttachments = Boolean(msg.hasAttachments || attachmentCount > 0);

  return (
    <button
      type="button"
      onClick={() => onSelect(msg.uid)}
      className={`w-full text-left px-3.5 py-3 transition-colors ${
        isSelected
          ? 'bg-sky-50/90 dark:bg-[#151E28] border-l-2 border-l-sky-600 dark:border-l-[#42D5F5]'
          : 'hover:bg-slate-100/90 dark:hover:bg-[#151E28]/65'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {msg.isUnread && (
            <span
              className="w-2 h-2 rounded-full bg-sky-500 dark:bg-[#42D5F5] shrink-0"
              aria-label="Unread"
            />
          )}
          <span
            className={`text-[13px] truncate ${
              msg.isUnread
                ? 'font-semibold text-slate-900 dark:text-slate-100'
                : 'font-medium text-slate-700 dark:text-slate-300'
            }`}
          >
            {msg.sender}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasAttachments && (
            <span
              className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-[4px] border border-sky-500/30 dark:border-[#42D5F5]/30 bg-sky-500/10 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] font-mono text-[10px] leading-none tabular-nums"
              title={`${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'}`}
              aria-label={`${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'}`}
            >
              <Paperclip className="w-2.5 h-2.5 shrink-0" />
              {attachmentCount > 1 && <span>{attachmentCount}</span>}
            </span>
          )}
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            {formatMessageTime(msg.date)}
          </span>
        </div>
      </div>
      <p
        className={`mt-0.5 text-[12.5px] truncate ${
          msg.isUnread
            ? 'font-semibold text-slate-800 dark:text-slate-100'
            : 'text-slate-600 dark:text-slate-300'
        }`}
      >
        {msg.subject}
      </p>
      {msg.preview && (
        <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
          {msg.preview}
        </p>
      )}
    </button>
  );
});

export function GmailImapPane({
  config,
  pendingFocusTarget,
  onClearPendingFocusTarget,
  onConfigChanged,
  onSelectMessage,
  onMessagesLoaded,
  onUseBrowserFallback,
}: GmailImapPaneProps) {
  // Setup form state (used when App Password is not yet connected)
  const [emailInput, setEmailInput] = useState(config?.email || '');
  const [appPasswordInput, setAppPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Connected inbox state
  const [messages, setMessages] = useState<CadenceGmailImapMessage[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [fullMessageByUid, setFullMessageByUid] = useState<
    Record<number, CadenceGmailImapMessage>
  >({});
  const [loadingFullUid, setLoadingFullUid] = useState<number | null>(null);
  const [markingReadUid, setMarkingReadUid] = useState<number | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  // Reading pane view mode ('html' when rich bodyHtml is available, 'text' for plain view)
  const [bodyViewMode, setBodyViewMode] = useState<'html' | 'text'>('html');

  // Attachment preview, download, and confirmation toast state
  const [downloadingPartKey, setDownloadingPartKey] = useState<string | null>(null);
  const [downloadingAllUid, setDownloadingAllUid] = useState<number | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<AttachmentPreviewState | null>(null);
  const [savedToast, setSavedToast] = useState<SavedAttachmentToast | null>(null);

  const selectedUidRef = useRef<number | null>(null);
  selectedUidRef.current = selectedUid;
  const fullMessageByUidRef = useRef<Record<number, CadenceGmailImapMessage>>({});
  fullMessageByUidRef.current = fullMessageByUid;
  const activePreviewBlobUrlRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const isConfigured = Boolean(config?.configured);

  const revokeActivePreviewBlob = useCallback(() => {
    if (activePreviewBlobUrlRef.current) {
      URL.revokeObjectURL(activePreviewBlobUrlRef.current);
      activePreviewBlobUrlRef.current = null;
    }
  }, []);

  const showSavedToast = useCallback((toast: Omit<SavedAttachmentToast, 'id'>) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastSeqRef.current += 1;
    const id = toastSeqRef.current;
    setSavedToast({ ...toast, id });
    toastTimerRef.current = window.setTimeout(() => {
      setSavedToast((curr) => (curr?.id === id ? null : curr));
      toastTimerRef.current = null;
    }, 9000);
  }, []);

  useEffect(() => {
    return () => {
      revokeActivePreviewBlob();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [revokeActivePreviewBlob]);

  useEffect(() => {
    setAttachmentError(null);
    setBodyViewMode('html');
  }, [selectedUid]);

  // Close inline preview modal on Escape
  useEffect(() => {
    if (!previewState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        revokeActivePreviewBlob();
        setPreviewState(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewState, revokeActivePreviewBlob]);

  const loadInboxList = useCallback(
    async (mode: 'all' | 'unread' = filterMode) => {
      if (!window.cadenceDesktop?.gmailImapListMessages) return;
      setLoadingList(true);
      setListError(null);
      try {
        const res = await window.cadenceDesktop.gmailImapListMessages({
          limit: 30,
          unreadOnly: mode === 'unread',
        });
        if (!res.ok) {
          setListError(res.error || 'Could not load Gmail inbox.');
          return;
        }
        const loadedMessages = res.messages || [];
        setMessages(loadedMessages);
        setUnreadCount(res.unreadCount || 0);
        onMessagesLoaded?.(loadedMessages);

        if (loadedMessages.length > 0) {
          const stillPresent = loadedMessages.some((m) => m.uid === selectedUidRef.current);
          if (!stillPresent) {
            setSelectedUid(loadedMessages[0].uid);
          }
        } else {
          setSelectedUid(null);
        }
      } catch (err) {
        setListError(err instanceof Error ? err.message : 'Could not load Gmail inbox.');
      } finally {
        setLoadingList(false);
      }
    },
    [filterMode, onMessagesLoaded]
  );

  // Load Gmail messages whenever configured or filter switches
  useEffect(() => {
    if (!isConfigured) {
      setMessages([]);
      setSelectedUid(null);
      onSelectMessage(null);
      return;
    }
    void loadInboxList(filterMode);
  }, [isConfigured, filterMode, loadInboxList, onSelectMessage]);

  // Auto-select focused thread when user clicks a desktop/in-app notification for Gmail
  useEffect(() => {
    if (!isConfigured || !pendingFocusTarget || pendingFocusTarget.platform !== 'gmail') return;
    if (messages.length === 0) return;

    const uidMatch = pendingFocusTarget.threadKey?.match(/^imap_uid_(\d+)$/);
    const targetUid = uidMatch ? Number(uidMatch[1]) : 0;
    const match =
      (targetUid > 0 && messages.find((m) => m.uid === targetUid)) ||
      messages.find(
        (m) =>
          pendingFocusTarget.subject &&
          m.subject.toLowerCase() === pendingFocusTarget.subject.toLowerCase()
      ) ||
      messages.find(
        (m) =>
          pendingFocusTarget.sender &&
          m.sender.toLowerCase().includes(pendingFocusTarget.sender.toLowerCase())
      );

    if (match) {
      setSelectedUid(match.uid);
    }
    onClearPendingFocusTarget();
  }, [isConfigured, pendingFocusTarget, messages, onClearPendingFocusTarget]);

  const selectedSummaryMsg = useMemo(
    () => messages.find((m) => m.uid === selectedUid) || null,
    [messages, selectedUid]
  );

  const selectedFullMsg = useMemo(() => {
    if (!selectedUid) return null;
    return fullMessageByUid[selectedUid] || selectedSummaryMsg;
  }, [selectedUid, fullMessageByUid, selectedSummaryMsg]);

  const hasHtmlBody = Boolean(selectedFullMsg?.bodyHtml && selectedFullMsg.bodyHtml.trim());
  const showHtmlView = hasHtmlBody && bodyViewMode === 'html';
  const sandboxedSrcDoc = useMemo(() => {
    if (!selectedFullMsg?.bodyHtml || !showHtmlView) return '';
    return buildSandboxedEmailSrcDoc(selectedFullMsg.bodyHtml);
  }, [selectedFullMsg?.bodyHtml, showHtmlView]);

  const headerAttachmentCount = selectedFullMsg
    ? typeof selectedFullMsg.attachmentCount === 'number'
      ? selectedFullMsg.attachmentCount
      : Array.isArray(selectedFullMsg.attachments)
        ? selectedFullMsg.attachments.length
        : selectedFullMsg.hasAttachments
          ? 1
          : 0
    : 0;
  const headerHasAttachments = Boolean(
    selectedFullMsg && (selectedFullMsg.hasAttachments || headerAttachmentCount > 0)
  );

  // Fetch full decoded body (up to 256 KB) when an email is opened
  useEffect(() => {
    if (!isConfigured || !selectedUid) {
      onSelectMessage(null);
      return;
    }

    const cached = fullMessageByUidRef.current[selectedUid];
    if (cached) {
      onSelectMessage(cached);
      return;
    }

    if (selectedSummaryMsg) {
      onSelectMessage(selectedSummaryMsg);
    }

    if (!window.cadenceDesktop?.gmailImapGetMessage) return;
    let cancelled = false;
    setLoadingFullUid(selectedUid);

    void window.cadenceDesktop
      .gmailImapGetMessage(selectedUid)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.message) {
          setFullMessageByUid((prev) => ({ ...prev, [selectedUid]: res.message! }));
          onSelectMessage(res.message);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFullUid((curr) => (curr === selectedUid ? null : curr));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isConfigured, selectedUid, selectedSummaryMsg, onSelectMessage]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.cadenceDesktop?.gmailImapSaveConfig) return;
    setSetupError(null);
    setSavingConfig(true);
    try {
      const res = await window.cadenceDesktop.gmailImapSaveConfig({
        email: emailInput.trim(),
        appPassword: appPasswordInput.trim(),
      });
      if (!res.ok) {
        setSetupError(res.error || 'Could not verify Gmail App Password.');
        return;
      }
      setAppPasswordInput('');
      await onConfigChanged();
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'Could not save Gmail App Password.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.cadenceDesktop?.gmailImapClearConfig) return;
    setDisconnecting(true);
    try {
      await window.cadenceDesktop.gmailImapClearConfig();
      setMessages([]);
      setSelectedUid(null);
      setFullMessageByUid({});
      onSelectMessage(null);
      await onConfigChanged();
    } finally {
      setDisconnecting(false);
    }
  };

  const handleMarkAsRead = async (uid: number) => {
    if (!window.cadenceDesktop?.gmailImapMarkRead) return;
    setMarkingReadUid(uid);
    try {
      const res = await window.cadenceDesktop.gmailImapMarkRead(uid);
      if (res.ok) {
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, isUnread: false } : m))
        );
        setFullMessageByUid((prev) =>
          prev[uid] ? { ...prev, [uid]: { ...prev[uid], isUnread: false } } : prev
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } finally {
      setMarkingReadUid(null);
    }
  };

  const handleClosePreview = useCallback(() => {
    revokeActivePreviewBlob();
    setPreviewState(null);
  }, [revokeActivePreviewBlob]);

  const handlePreviewAttachment = useCallback(
    async (uid: number, attachment: CadenceGmailImapAttachment) => {
      if (!window.cadenceDesktop?.gmailImapGetAttachmentPreview) {
        setAttachmentError('Inline attachment preview is available inside the Cadence desktop app.');
        return;
      }
      setAttachmentError(null);
      revokeActivePreviewBlob();
      setPreviewState({
        uid,
        attachment,
        loading: true,
        error: null,
        blobUrl: null,
        contentType: attachment.contentType,
      });

      try {
        const res = await window.cadenceDesktop.gmailImapGetAttachmentPreview({
          uid,
          partId: attachment.partId,
        });
        if (!res.ok || !res.dataBase64) {
          setPreviewState((curr) =>
            curr && curr.uid === uid && curr.attachment.partId === attachment.partId
              ? {
                  ...curr,
                  loading: false,
                  error: res.error || 'Could not load attachment preview.',
                }
              : curr
          );
          return;
        }
        const effectiveType = res.contentType || attachment.contentType || 'application/octet-stream';
        const blobUrl = base64ToBlobUrl(res.dataBase64, effectiveType);
        activePreviewBlobUrlRef.current = blobUrl;
        setPreviewState((curr) => {
          if (!curr || curr.uid !== uid || curr.attachment.partId !== attachment.partId) {
            URL.revokeObjectURL(blobUrl);
            if (activePreviewBlobUrlRef.current === blobUrl) {
              activePreviewBlobUrlRef.current = null;
            }
            return curr;
          }
          return {
            ...curr,
            loading: false,
            error: null,
            blobUrl,
            contentType: effectiveType,
          };
        });
      } catch (err) {
        setPreviewState((curr) =>
          curr && curr.uid === uid && curr.attachment.partId === attachment.partId
            ? {
                ...curr,
                loading: false,
                error: err instanceof Error ? err.message : 'Could not load attachment preview.',
              }
            : curr
        );
      }
    },
    [revokeActivePreviewBlob]
  );

  const handleDownloadAttachment = useCallback(
    async (uid: number, attachment: CadenceGmailImapAttachment) => {
      if (!window.cadenceDesktop?.gmailImapDownloadAttachment) {
        setAttachmentError('Direct disk download is available inside the Cadence desktop app.');
        return;
      }
      const key = `${uid}_${attachment.partId}`;
      setAttachmentError(null);
      setDownloadingPartKey(key);
      try {
        const res = await window.cadenceDesktop.gmailImapDownloadAttachment({
          uid,
          partId: attachment.partId,
        });
        if (res.canceled) return;
        if (!res.ok || !res.filePath) {
          setAttachmentError(res.error || 'Could not download attachment.');
          return;
        }
        showSavedToast({
          title: 'Saved',
          subtitle: res.filename || attachment.filename,
          filePath: res.filePath,
          isBatch: false,
        });
      } catch (err) {
        setAttachmentError(err instanceof Error ? err.message : 'Could not download attachment.');
      } finally {
        setDownloadingPartKey((curr) => (curr === key ? null : curr));
      }
    },
    [showSavedToast]
  );

  const handleDownloadAllAttachments = useCallback(
    async (uid: number, attachments: CadenceGmailImapAttachment[]) => {
      if (!window.cadenceDesktop?.gmailImapDownloadAllAttachments || attachments.length === 0) {
        setAttachmentError('Direct disk download is available inside the Cadence desktop app.');
        return;
      }
      setAttachmentError(null);
      setDownloadingAllUid(uid);
      try {
        const res = await window.cadenceDesktop.gmailImapDownloadAllAttachments({
          uid,
          partIds: attachments.map((a) => a.partId),
        });
        if (res.canceled) return;
        if (!res.ok || !res.files || res.files.length === 0) {
          setAttachmentError(res.error || 'Could not download attachments.');
          return;
        }
        showSavedToast({
          title: 'Saved',
          subtitle: `${res.files.length} ${res.files.length === 1 ? 'file' : 'files'} saved to Downloads`,
          filePath: res.files[0].filePath,
          isBatch: res.files.length > 1,
          warning: res.warning,
        });
      } catch (err) {
        setAttachmentError(err instanceof Error ? err.message : 'Could not download attachments.');
      } finally {
        setDownloadingAllUid((curr) => (curr === uid ? null : curr));
      }
    },
    [showSavedToast]
  );

  const handleOpenSavedFile = useCallback(async (filePath: string) => {
    if (!window.cadenceDesktop?.openSavedAttachment) return;
    const res = await window.cadenceDesktop.openSavedAttachment(filePath);
    if (!res.ok) {
      setAttachmentError(res.error || 'Could not open saved file.');
    }
  }, []);

  const handleShowSavedInFolder = useCallback(async (filePath: string) => {
    if (!window.cadenceDesktop?.showSavedAttachmentInFolder) return;
    const res = await window.cadenceDesktop.showSavedAttachmentInFolder(filePath);
    if (!res.ok) {
      setAttachmentError(res.error || 'Could not show file in folder.');
    }
  }, []);

  // Setup View (not configured yet)
  if (!isConfigured) {
    return (
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#0B0D12] flex items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#131722] shadow-sm p-6 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-red-500/12 border border-red-500/25 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Connect Gmail with a Google App Password
              </h3>
              <p className="text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Uses Gmail IMAP over TLS so Cadence <strong className="text-slate-800 dark:text-slate-200">never signs out</strong>, checks for new client emails in the background, and works with 1-click Bengali + English summaries and Ready Reply.
              </p>
            </div>
          </div>

          <ol className="rounded-xl bg-slate-50 dark:bg-[#0D1018] border border-slate-200/80 dark:border-white/[0.07] p-3.5 space-y-1.5 text-[12.5px] text-slate-600 dark:text-slate-300 list-decimal list-inside">
            <li>Make sure <strong>2-Step Verification</strong> is turned on in your Google Account.</li>
            <li>
              Open{' '}
              <a
                href="https://myaccount.google.com/apppasswords"
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 dark:text-blue-400 font-medium underline underline-offset-2"
              >
                myaccount.google.com/apppasswords
              </a>{' '}
              and create an App Password named <strong>Cadence</strong>.
            </li>
            <li>Paste your Gmail address and the 16-character App Password below.</li>
          </ol>

          <form onSubmit={(e) => void handleSaveConfig(e)} className="space-y-3.5">
            <div>
              <label
                htmlFor="gmail-imap-email"
                className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Gmail Address
              </label>
              <input
                id="gmail-imap-email"
                type="email"
                required
                placeholder="yourname@gmail.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0D1018] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-600"
              />
            </div>

            <div>
              <label
                htmlFor="gmail-imap-password"
                className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                16-Character Google App Password
              </label>
              <div className="relative">
                <input
                  id="gmail-imap-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  placeholder="xxxx xxxx xxxx xxxx"
                  value={appPasswordInput}
                  onChange={(e) => setAppPasswordInput(e.target.value)}
                  className="w-full pl-3 pr-10 py-2 text-sm font-mono bg-white dark:bg-[#0D1018] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide App Password' : 'Show App Password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {setupError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{setupError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="submit"
                disabled={savingConfig}
                className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13px] font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60 transition-colors"
              >
                {savingConfig ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                <span>{savingConfig ? 'Verifying with Gmail...' : 'Verify & Connect Gmail'}</span>
              </button>

              {onUseBrowserFallback && (
                <button
                  type="button"
                  onClick={onUseBrowserFallback}
                  className="h-9 px-3 rounded-lg text-[12.5px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Use Web Browser Instead
                </button>
              )}
            </div>
          </form>

          <div className="flex items-center gap-2 text-[11.5px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200/80 dark:border-white/[0.07]">
            <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>
              Encrypted locally on this PC via OS credential protection — never synced to JSON or Google Drive backups.
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Connected Native Gmail Inbox + Reader View
  return (
    <div className="relative flex-1 min-w-0 min-h-0 flex overflow-hidden bg-white dark:bg-[#0B0F14]">
      {/* Left Column: Gmail Message List */}
      <div className="w-[320px] xl:w-[360px] shrink-0 border-r border-slate-200/90 dark:border-[#293746] flex flex-col min-h-0 bg-slate-50/70 dark:bg-[#111821]">
        {/* Account & Filter Header */}
        <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-[#293746] space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="Connected via App Password" />
              <span className="text-[12.5px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                {config?.email || 'Gmail'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={loadingList}
                onClick={() => void loadInboxList(filterMode)}
                title="Refresh Gmail inbox"
                className="p-1.5 rounded-[4px] border border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-[#42D5F5] hover:bg-slate-200/70 dark:hover:bg-[#151E28] dark:hover:border-[#293746] disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                title="Disconnect Gmail App Password"
                className="p-1.5 rounded-[4px] border border-transparent text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-[#151E28] dark:hover:border-[#293746] disabled:opacity-50 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-[4px] bg-slate-200/70 dark:bg-[#0B0F14] border border-slate-200 dark:border-[#293746]">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`flex-1 h-7 rounded-[3px] text-[12px] font-medium transition-colors ${
                filterMode === 'all'
                  ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-[#293746] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
              }`}
            >
              Inbox
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unread')}
              className={`flex-1 h-7 rounded-[3px] text-[12px] font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                filterMode === 'unread'
                  ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-[#293746] shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
              }`}
            >
              <span>Unread</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono tabular-nums leading-none bg-sky-600 dark:bg-[#42D5F5]/18 text-white dark:text-[#42D5F5] border border-transparent dark:border-[#42D5F5]/35">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Message List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-[#293746]/70">
          {listError ? (
            <div className="p-4 text-[12.5px] text-rose-600 dark:text-rose-400 space-y-2">
              <p className="font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Could not load Gmail</span>
              </p>
              <p className="leading-relaxed">{listError}</p>
              <button
                type="button"
                onClick={() => void loadInboxList(filterMode)}
                className="px-2.5 py-1 rounded-[4px] bg-rose-600 text-white text-[12px] font-medium hover:bg-rose-700"
              >
                Retry
              </button>
            </div>
          ) : loadingList && messages.length === 0 ? (
            <div className="py-16 text-center space-y-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-sky-500 dark:text-[#42D5F5] mx-auto" />
              <p className="text-[12.5px]">Loading Gmail inbox...</p>
            </div>
          ) : messages.length === 0 ? (
            <div className="py-16 px-4 text-center space-y-2 text-slate-500 dark:text-slate-400">
              <Inbox className="w-6 h-6 mx-auto opacity-50" />
              <p className="text-[13px] font-medium text-slate-700 dark:text-slate-300">
                {filterMode === 'unread' ? 'No unread emails' : 'Inbox is empty'}
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <GmailMessageRow
                key={msg.uid}
                msg={msg}
                isSelected={msg.uid === selectedUid}
                onSelect={setSelectedUid}
              />
            ))
          )}
        </div>
      </div>

      {/* Center Column: Selected Email Reader */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-[#0B0F14]">
        {selectedFullMsg ? (
          <>
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-[#293746] space-y-2 shrink-0 bg-slate-50/40 dark:bg-[#111821]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-[16px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {selectedFullMsg.subject}
                </h2>
                <div className="flex items-center gap-2 shrink-0">
                  {hasHtmlBody && (
                    <div
                      role="group"
                      aria-label="Email view format"
                      className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-200/70 dark:bg-[#0B0F14] border border-slate-300 dark:border-[#293746]"
                    >
                      <button
                        type="button"
                        onClick={() => setBodyViewMode('html')}
                        className={`h-7 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors ${
                          bodyViewMode === 'html'
                            ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#42D5F5] border border-slate-200/80 dark:border-[#42D5F5]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
                        }`}
                      >
                        HTML
                      </button>
                      <button
                        type="button"
                        onClick={() => setBodyViewMode('text')}
                        className={`h-7 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors ${
                          bodyViewMode === 'text'
                            ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#42D5F5] border border-slate-200/80 dark:border-[#42D5F5]/35'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
                        }`}
                      >
                        Plain
                      </button>
                    </div>
                  )}
                  {selectedFullMsg.isUnread && (
                    <button
                      type="button"
                      disabled={markingReadUid === selectedFullMsg.uid}
                      onClick={() => void handleMarkAsRead(selectedFullMsg.uid)}
                      className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] text-[12px] font-medium border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:border-[#42D5F5]/45 disabled:opacity-50 transition-colors"
                    >
                      {markingReadUid === selectedFullMsg.uid ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCheck className="w-3.5 h-3.5 text-emerald-500" />
                      )}
                      <span>Mark Read</span>
                    </button>
                  )}
                  {isSafeGmailExternalUrl(selectedFullMsg.threadUrl) && (
                    <a
                      href={selectedFullMsg.threadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] text-[12px] font-medium border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:border-[#42D5F5]/45 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in Gmail Web</span>
                    </a>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-600 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {selectedFullMsg.sender}
                  </span>
                  {selectedFullMsg.senderEmail && (
                    <span className="font-mono text-[12px] text-slate-500 dark:text-slate-400">
                      &lt;{selectedFullMsg.senderEmail}&gt;
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {headerHasAttachments && (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border border-sky-500/30 dark:border-[#42D5F5]/30 bg-sky-500/10 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] font-mono text-[11px] tabular-nums"
                      title={`${headerAttachmentCount} ${headerAttachmentCount === 1 ? 'attachment' : 'attachments'}`}
                    >
                      <Paperclip className="w-3 h-3 shrink-0" />
                      <span>{headerAttachmentCount}</span>
                    </span>
                  )}
                  <span className="text-[12px] font-mono tabular-nums text-slate-400 shrink-0">
                    {formatFullDateTime(selectedFullMsg.date)}
                  </span>
                </div>
              </div>
            </div>

            {/* Subtle loading strip while attachment metadata is being fetched for a message with attachments */}
            {headerHasAttachments &&
              loadingFullUid === selectedFullMsg.uid &&
              (!Array.isArray(selectedFullMsg.attachments) || selectedFullMsg.attachments.length === 0) && (
                <div className="px-6 py-2.5 border-b border-slate-200/80 dark:border-[#293746] bg-slate-50/70 dark:bg-[#111821] flex items-center gap-2 text-[12px] text-sky-600 dark:text-[#42D5F5] shrink-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Loading attachments...</span>
                </div>
              )}

            {/* Attachments Strip (rendered directly below metadata header only when present) */}
            {Array.isArray(selectedFullMsg.attachments) && selectedFullMsg.attachments.length > 0 && (
              <div className="px-6 py-3 border-b border-slate-200/80 dark:border-[#293746] bg-slate-50/70 dark:bg-[#111821] space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-slate-700 dark:text-slate-200">
                    <Paperclip className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5] shrink-0" />
                    <span className="font-mono tabular-nums">
                      Attachments ({selectedFullMsg.attachments.length})
                    </span>
                  </div>
                  {selectedFullMsg.attachments.length >= 2 && (
                    <button
                      type="button"
                      disabled={downloadingAllUid === selectedFullMsg.uid}
                      onClick={() =>
                        void handleDownloadAllAttachments(
                          selectedFullMsg.uid,
                          selectedFullMsg.attachments || []
                        )
                      }
                      className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-sky-500/35 dark:border-[#42D5F5]/40 bg-sky-500/10 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-500/15 dark:hover:bg-[#42D5F5]/18 text-[11.5px] font-medium disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {downloadingAllUid === selectedFullMsg.uid ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Download className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {downloadingAllUid === selectedFullMsg.uid ? 'Saving...' : 'Download All'}
                      </span>
                    </button>
                  )}
                </div>

                {attachmentError && (
                  <div
                    role="alert"
                    className="flex items-start justify-between gap-2 px-3 py-2 rounded-[4px] border border-rose-500/30 bg-rose-500/10 text-[12px] text-rose-700 dark:text-rose-300"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span className="leading-snug">{attachmentError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachmentError(null)}
                      aria-label="Dismiss attachment error"
                      className="text-rose-500 hover:text-rose-300 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {selectedFullMsg.attachments.map((att) => {
                    const meta = getAttachmentVisualMeta(att);
                    const TypeIcon = meta.Icon;
                    const canPreview = isPreviewableAttachment(att);
                    const key = `${selectedFullMsg.uid}_${att.partId}`;
                    const isDownloading = downloadingPartKey === key;

                    return (
                      <div
                        key={att.partId}
                        className="flex items-center gap-2.5 px-2.5 py-2 rounded-[4px] bg-white dark:bg-[#151E28] border border-slate-200 dark:border-[#293746] hover:border-slate-300 dark:hover:border-[#42D5F5]/40 transition-colors max-w-full sm:max-w-[340px]"
                      >
                        <div className={`px-1.5 py-1 rounded-[4px] border flex items-center gap-1 shrink-0 ${meta.badgeClass}`}>
                          <TypeIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-mono text-[10px] font-semibold leading-none tracking-[0.02em]">
                            {meta.label}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <p
                            title={att.filename}
                            className="text-[12.5px] font-medium text-slate-800 dark:text-slate-100 truncate"
                          >
                            {att.filename}
                          </p>
                          <p className="font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatFileSize(att.size)}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {canPreview && (
                            <button
                              type="button"
                              onClick={() => void handlePreviewAttachment(selectedFullMsg.uid, att)}
                              title="Preview inline inside Cadence"
                              className="h-7 px-2 inline-flex items-center gap-1 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#111821] text-slate-700 dark:text-[#42D5F5] hover:bg-sky-50 dark:hover:bg-[#42D5F5]/12 dark:hover:border-[#42D5F5]/45 text-[11px] font-medium transition-colors"
                            >
                              <Eye className="w-3 h-3 shrink-0" />
                              <span>Preview</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isDownloading || downloadingAllUid === selectedFullMsg.uid}
                            onClick={() => void handleDownloadAttachment(selectedFullMsg.uid, att)}
                            title="Download to Downloads folder"
                            className="h-7 px-2 inline-flex items-center gap-1 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#111821] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:border-[#42D5F5]/45 text-[11px] font-medium disabled:opacity-50 transition-colors"
                          >
                            {isDownloading ? (
                              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                            ) : (
                              <Download className="w-3 h-3 shrink-0" />
                            )}
                            <span>Download</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {showHtmlView ? (
              <div className="flex-1 min-h-0 flex flex-col p-4 bg-slate-100/70 dark:bg-[#0B0F14]">
                {loadingFullUid === selectedFullMsg.uid && !fullMessageByUid[selectedFullMsg.uid] && (
                  <div className="mb-2.5 inline-flex items-center gap-1.5 text-[12px] text-sky-600 dark:text-[#42D5F5] shrink-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading full message...</span>
                  </div>
                )}
                <iframe
                  srcDoc={sandboxedSrcDoc}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  title={selectedFullMsg.subject || 'Email message'}
                  className="w-full flex-1 min-h-[420px] rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white"
                />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-6 py-5">
                {loadingFullUid === selectedFullMsg.uid && !fullMessageByUid[selectedFullMsg.uid] && (
                  <div className="mb-3 inline-flex items-center gap-1.5 text-[12px] text-sky-600 dark:text-[#42D5F5]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Loading full message...</span>
                  </div>
                )}
                <div className="max-w-3xl text-[14px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {selectedFullMsg.bodyText || selectedFullMsg.preview || '(No message body)'}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400 space-y-2">
            <MailOpen className="w-7 h-7 opacity-45" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Select an email from your Gmail inbox
            </p>
            <p className="text-[12.5px] max-w-sm">
              Click any email on the left to read it here, then use <strong>Summarize Open Mail</strong> or <strong>Ready Reply</strong> in the top bar.
            </p>
          </div>
        )}
      </div>

      {/* Inline Attachment Preview Lightbox (Images & PDFs) */}
      {previewState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B0F14]/90 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              handleClosePreview();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Preview ${previewState.attachment.filename}`}
            className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-[4px] bg-[#111821] border border-[#293746] shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {(() => {
                  const meta = getAttachmentVisualMeta(previewState.attachment);
                  const TypeIcon = meta.Icon;
                  return (
                    <span className={`px-1.5 py-0.5 rounded-[4px] border inline-flex items-center gap-1 shrink-0 ${meta.badgeClass}`}>
                      <TypeIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-mono text-[10px] font-semibold">{meta.label}</span>
                    </span>
                  );
                })()}
                <span
                  title={previewState.attachment.filename}
                  className="text-[13px] font-semibold text-slate-100 truncate"
                >
                  {previewState.attachment.filename}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400 shrink-0">
                  {formatFileSize(previewState.attachment.size)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={downloadingPartKey === `${previewState.uid}_${previewState.attachment.partId}`}
                  onClick={() =>
                    void handleDownloadAttachment(previewState.uid, previewState.attachment)
                  }
                  className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-[#42D5F5]/40 bg-[#42D5F5]/12 text-[#42D5F5] hover:bg-[#42D5F5]/20 text-[12px] font-medium disabled:opacity-50 transition-colors"
                >
                  {downloadingPartKey === `${previewState.uid}_${previewState.attachment.partId}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Download className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={handleClosePreview}
                  aria-label="Close preview"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-[4px] border border-[#293746] bg-[#111821] text-slate-300 hover:text-white hover:border-[#42D5F5]/45 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-[320px] p-4 bg-[#0B0F14] flex items-center justify-center overflow-auto">
              {previewState.loading ? (
                <div className="py-16 flex flex-col items-center gap-2 text-slate-300 text-sm">
                  <Loader2 className="w-6 h-6 animate-spin text-[#42D5F5]" />
                  <span>Loading attachment preview...</span>
                </div>
              ) : previewState.error ? (
                <div className="max-w-md text-center space-y-3 py-10">
                  <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" />
                  <p className="text-sm text-rose-300">{previewState.error}</p>
                  <button
                    type="button"
                    onClick={() =>
                      void handleDownloadAttachment(previewState.uid, previewState.attachment)
                    }
                    className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-[#42D5F5]/40 bg-[#42D5F5]/12 text-[#42D5F5] text-[12px] font-medium hover:bg-[#42D5F5]/20"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Instead</span>
                  </button>
                </div>
              ) : previewState.blobUrl ? (
                isPdfAttachment({
                  contentType: previewState.contentType,
                  filename: previewState.attachment.filename,
                }) ? (
                  <iframe
                    src={previewState.blobUrl}
                    title={previewState.attachment.filename}
                    className="w-full h-[76vh] rounded-[4px] border border-[#293746] bg-[#151E28]"
                  />
                ) : (
                  <img
                    src={previewState.blobUrl}
                    alt={previewState.attachment.filename}
                    className="max-h-[76vh] max-w-full object-contain rounded-[4px] border border-[#293746]"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Subtle "Saved" Confirmation Toast with Open File & Show in Folder */}
      {savedToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 w-[340px] max-w-[calc(100vw-2.5rem)] rounded-[4px] bg-[#111821] border border-[#293746] shadow-2xl p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-slate-100 leading-tight">
                  {savedToast.title}
                </p>
                <p
                  title={savedToast.subtitle}
                  className="mt-0.5 text-[11.5px] font-mono text-slate-400 truncate"
                >
                  {savedToast.subtitle}
                </p>
                {savedToast.warning && (
                  <p className="mt-1 text-[11px] text-[#F5B942]">{savedToast.warning}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSavedToast(null)}
              aria-label="Dismiss saved notification"
              className="text-slate-400 hover:text-slate-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {!savedToast.isBatch && (
              <button
                type="button"
                onClick={() => void handleOpenSavedFile(savedToast.filePath)}
                className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-[#42D5F5]/40 bg-[#42D5F5]/12 text-[#42D5F5] hover:bg-[#42D5F5]/20 text-[11.5px] font-medium transition-colors"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span>Open File</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleShowSavedInFolder(savedToast.filePath)}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-[#293746] bg-[#151E28] text-slate-200 hover:border-[#42D5F5]/45 text-[11.5px] font-medium transition-colors"
            >
              <FolderOpen className="w-3 h-3 shrink-0" />
              <span>Show in Folder</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
