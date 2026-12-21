import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  ExternalLink,
  Eye,
  EyeOff,
  Inbox,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { PendingHubFocusTarget } from '../context/AgentInboxContext';
import type { CadenceGmailImapConfig, CadenceGmailImapMessage } from '../types/desktop';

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

  const selectedUidRef = useRef<number | null>(null);
  selectedUidRef.current = selectedUid;

  const isConfigured = Boolean(config?.configured);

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

  // Fetch full decoded body (up to 256 KB) when an email is opened
  useEffect(() => {
    if (!isConfigured || !selectedUid) {
      onSelectMessage(null);
      return;
    }

    const cached = fullMessageByUid[selectedUid];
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
  }, [isConfigured, selectedUid, fullMessageByUid, selectedSummaryMsg, onSelectMessage]);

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
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden bg-white dark:bg-[#0B0D12]">
      {/* Left Column: Gmail Message List */}
      <div className="w-[320px] xl:w-[360px] shrink-0 border-r border-slate-200/90 dark:border-white/[0.08] flex flex-col min-h-0 bg-slate-50/70 dark:bg-[#0F121A]">
        {/* Account & Filter Header */}
        <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-white/[0.08] space-y-2 shrink-0">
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
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.07] disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                title="Disconnect Gmail App Password"
                className="p-1.5 rounded-md text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-white/[0.07] disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`flex-1 h-7 rounded-md text-[12px] font-medium transition-colors ${
                filterMode === 'all'
                  ? 'bg-white dark:bg-[#1B2030] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Inbox
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unread')}
              className={`flex-1 h-7 rounded-md text-[12px] font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                filterMode === 'unread'
                  ? 'bg-white dark:bg-[#1B2030] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <span>Unread</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10.5px] font-mono bg-blue-600 text-white">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Message List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-white/[0.06]">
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
                className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-[12px] font-medium hover:bg-rose-700"
              >
                Retry
              </button>
            </div>
          ) : loadingList && messages.length === 0 ? (
            <div className="py-16 text-center space-y-2 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-blue-500 mx-auto" />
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
            messages.map((msg) => {
              const isSelected = msg.uid === selectedUid;
              return (
                <button
                  key={msg.uid}
                  type="button"
                  onClick={() => setSelectedUid(msg.uid)}
                  className={`w-full text-left px-3.5 py-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/95 dark:bg-blue-500/15 border-l-2 border-l-blue-600'
                      : 'hover:bg-slate-100/90 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {msg.isUnread && (
                        <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" aria-label="Unread" />
                      )}
                      <span
                        className={`text-[13px] truncate ${
                          msg.isUnread
                            ? 'font-semibold text-slate-900 dark:text-white'
                            : 'font-medium text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {msg.sender}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {formatMessageTime(msg.date)}
                    </span>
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
            })
          )}
        </div>
      </div>

      {/* Center Column: Selected Email Reader */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-[#0B0D12]">
        {selectedFullMsg ? (
          <>
            <div className="px-6 py-4 border-b border-slate-200/80 dark:border-white/[0.08] space-y-2 shrink-0 bg-slate-50/40 dark:bg-[#10131C]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-[16px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {selectedFullMsg.subject}
                </h2>
                <div className="flex items-center gap-2 shrink-0">
                  {selectedFullMsg.isUnread && (
                    <button
                      type="button"
                      disabled={markingReadUid === selectedFullMsg.uid}
                      onClick={() => void handleMarkAsRead(selectedFullMsg.uid)}
                      className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-[12px] font-medium border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-[#161B28] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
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
                      className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-[12px] font-medium border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-[#161B28] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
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
                <span className="text-[12px] font-mono text-slate-400 shrink-0">
                  {formatFullDateTime(selectedFullMsg.date)}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">
              {loadingFullUid === selectedFullMsg.uid && !fullMessageByUid[selectedFullMsg.uid] && (
                <div className="mb-3 inline-flex items-center gap-1.5 text-[12px] text-blue-600 dark:text-blue-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Loading full message...</span>
                </div>
              )}
              <div className="max-w-3xl text-[14px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                {selectedFullMsg.bodyText || selectedFullMsg.preview || '(No message body)'}
              </div>
            </div>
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
    </div>
  );
}
