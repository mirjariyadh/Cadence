import { useMemo, useState } from 'react';
import {
  CheckCheck,
  ExternalLink,
  Inbox,
  KeyRound,
  Loader2,
  Mail,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  AGENT_PLATFORM_MAP,
  buildOpenInboxMessageFromMarketplace,
  openExternalMarketplaceUrl,
  type ClientMarketplaceMessage,
  type MarketplacePlatform,
  type OpenInboxExtractedMessage,
} from '../lib/agentInboxService';

interface ClientMessagesPaneProps {
  messages: ClientMarketplaceMessage[];
  unreadCount: number;
  isDesktopHubAvailable: boolean;
  isChecking: boolean;
  lastCheckedAt: string | null;
  gmailConnected: boolean;
  gmailImapConfigured: boolean;
  onRefreshGmail: () => Promise<void>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDraftReply: (extracted: OpenInboxExtractedMessage) => void;
  onConnectGmailAppPassword: () => void;
  onOpenGmailTab: () => void;
}

type PlatformFilter = 'all' | MarketplacePlatform;

function formatCompactTimestamp(raw: string): string {
  if (!raw) return '--';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.slice(0, 18);
  }
  const now = new Date();
  const isToday =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();

  if (isToday) {
    return parsed.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getCategoryStyle(category: ClientMarketplaceMessage['category']): string {
  switch (category) {
    case 'OFFER':
      return 'bg-amber-500/12 dark:bg-[#F5B942]/12 text-amber-700 dark:text-[#F5B942] border-amber-500/30 dark:border-[#F5B942]/30';
    case 'ORDER':
      return 'bg-emerald-500/12 dark:bg-[#34D399]/12 text-emerald-700 dark:text-[#34D399] border-emerald-500/30 dark:border-[#34D399]/30';
    case 'HOURLY':
      return 'bg-sky-500/12 dark:bg-[#42D5F5]/12 text-sky-700 dark:text-[#42D5F5] border-sky-500/30 dark:border-[#42D5F5]/30';
    case 'MESSAGE':
      return 'bg-sky-500/10 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] border-sky-500/25 dark:border-[#42D5F5]/25';
    default:
      return 'bg-slate-200/70 dark:bg-[#1A2634] text-slate-600 dark:text-[#93A4B7] border-slate-300/80 dark:border-[#293746]';
  }
}

export function ClientMessagesPane({
  messages,
  unreadCount,
  isDesktopHubAvailable,
  isChecking,
  lastCheckedAt,
  gmailConnected,
  gmailImapConfigured,
  onRefreshGmail,
  onMarkRead,
  onMarkAllRead,
  onDraftReply,
  onConnectGmailAppPassword,
  onOpenGmailTab,
}: ClientMessagesPaneProps) {
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const counts = useMemo(() => {
    let upwork = 0;
    let fiverr = 0;
    for (const m of messages) {
      if (m.platform === 'upwork') upwork += 1;
      else if (m.platform === 'fiverr') fiverr += 1;
    }
    return { all: messages.length, upwork, fiverr };
  }, [messages]);

  const filteredMessages = useMemo(() => {
    return messages.filter((m) => {
      if (platformFilter !== 'all' && m.platform !== platformFilter) return false;
      if (unreadOnly && !m.isUnread) return false;
      return true;
    });
  }, [messages, platformFilter, unreadOnly]);

  const handleOpenThread = (msg: ClientMarketplaceMessage) => {
    onMarkRead(msg.id);
    void openExternalMarketplaceUrl(msg.directThreadUrl);
  };

  const handleDraftReply = (msg: ClientMarketplaceMessage) => {
    onMarkRead(msg.id);
    onDraftReply(buildOpenInboxMessageFromMarketplace(msg));
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0B0F14]">
      {/* Sub-header: Scope filters, safety indicator, and Gmail sync actions */}
      <div className="px-5 py-3 border-b border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#111821] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquareText className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
            <h2 className="text-[13.5px] font-semibold tracking-tight text-slate-900 dark:text-[#F0F5FA] uppercase font-mono">
              Client Messages
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-emerald-500/30 dark:border-[#34D399]/30 bg-emerald-500/10 dark:bg-[#34D399]/10 text-[10.5px] font-mono text-emerald-700 dark:text-[#34D399] whitespace-nowrap">
              <ShieldCheck className="w-3 h-3 shrink-0" />
              <span>VIA GMAIL · NO BOT POLLING</span>
            </span>
          </div>

          {/* Segmented Platform Filter: All | Upwork | Fiverr */}
          <div
            className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-200/75 dark:bg-[#0B0F14] border border-slate-300/80 dark:border-[#293746]"
            role="group"
            aria-label="Filter client messages by platform"
          >
            {(
              [
                { id: 'all', label: 'All', count: counts.all },
                { id: 'upwork', label: 'Upwork', count: counts.upwork },
                { id: 'fiverr', label: 'Fiverr', count: counts.fiverr },
              ] as const
            ).map((opt) => {
              const active = platformFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPlatformFilter(opt.id)}
                  className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border border-slate-300/70 dark:border-[#293746]'
                      : 'text-slate-600 dark:text-[#93A4B7] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                  }`}
                >
                  {opt.id === 'upwork' && <span className="w-1.5 h-1.5 rounded-full bg-lime-500" />}
                  {opt.id === 'fiverr' && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#34D399]" />
                  )}
                  <span>{opt.label}</span>
                  <span className="font-mono tabular-nums text-[10.5px] text-slate-500 dark:text-[#93A4B7]">
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            aria-pressed={unreadOnly}
            className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border text-[11.5px] font-mono transition-colors whitespace-nowrap ${
              unreadOnly
                ? 'bg-sky-500/15 dark:bg-[#42D5F5]/15 border-sky-500/40 dark:border-[#42D5F5]/40 text-sky-700 dark:text-[#42D5F5]'
                : 'bg-white dark:bg-[#151E28] border-slate-300/80 dark:border-[#293746] text-slate-600 dark:text-[#93A4B7] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                unreadOnly ? 'bg-sky-500 dark:bg-[#42D5F5]' : 'bg-slate-400 dark:bg-[#64748B]'
              }`}
            />
            <span>UNREAD ({unreadCount})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {lastCheckedAt && (
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#93A4B7]">
              SYNC {formatCompactTimestamp(lastCheckedAt)}
            </span>
          )}
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300/90 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[11.5px] font-medium text-slate-700 dark:text-[#D5E1EC] hover:border-sky-500/50 dark:hover:border-[#42D5F5]/50 transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
              <span>Mark All Read</span>
            </button>
          )}
          {isDesktopHubAvailable && (
            <button
              type="button"
              disabled={isChecking}
              onClick={() => void onRefreshGmail()}
              className="h-7 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-sky-500/40 dark:border-[#42D5F5]/40 bg-sky-500/12 dark:bg-[#42D5F5]/12 text-[11.5px] font-semibold text-sky-700 dark:text-[#42D5F5] hover:bg-sky-500/20 dark:hover:bg-[#42D5F5]/20 disabled:opacity-55 transition-colors"
            >
              {isChecking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{isChecking ? 'Checking Gmail...' : 'Check Gmail Now'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Feed Canvas */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        <div className="max-w-4xl mx-auto space-y-2.5">
          {filteredMessages.length > 0 ? (
            filteredMessages.map((msg) => {
              const isUpwork = msg.platform === 'upwork';
              const showSeparateSubject =
                msg.subject &&
                msg.subject.trim().toLowerCase() !== msg.clientName.trim().toLowerCase();

              return (
                <article
                  key={msg.id}
                  className={`rounded-[4px] border transition-colors p-3.5 ${
                    msg.isUnread
                      ? 'bg-white dark:bg-[#151E28] border-sky-400/55 dark:border-[#42D5F5]/45 border-l-2 border-l-sky-500 dark:border-l-[#42D5F5]'
                      : 'bg-white/90 dark:bg-[#111821] border-slate-200/90 dark:border-[#293746] hover:border-slate-300 dark:hover:border-[#3A4D61]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      {msg.isUnread && (
                        <span
                          className="w-2 h-2 rounded-full bg-sky-500 dark:bg-[#42D5F5] shrink-0"
                          title="Unread notification"
                        />
                      )}
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] border font-mono text-[10.5px] font-semibold uppercase tracking-wide shrink-0 ${
                          isUpwork
                            ? 'bg-lime-500/12 text-lime-700 dark:text-lime-300 border-lime-500/35'
                            : 'bg-emerald-500/12 dark:bg-[#34D399]/12 text-emerald-700 dark:text-[#34D399] border-emerald-500/35 dark:border-[#34D399]/35'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isUpwork ? 'bg-lime-500' : 'bg-emerald-500 dark:bg-[#34D399]'
                          }`}
                        />
                        <span>{isUpwork ? 'Upwork' : 'Fiverr'}</span>
                      </span>

                      <span
                        className={`px-1.5 py-0.5 rounded-[4px] border font-mono text-[10px] font-semibold tracking-wider shrink-0 ${getCategoryStyle(
                          msg.category
                        )}`}
                      >
                        {msg.category}
                      </span>

                      {msg.matchedProjectName && (
                        <span className="px-1.5 py-0.5 rounded-[4px] border border-slate-300/80 dark:border-[#293746] bg-slate-100 dark:bg-[#0B0F14] font-mono text-[10px] text-slate-700 dark:text-[#D5E1EC] truncate max-w-[200px]">
                          {msg.matchedProjectName}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <time className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#93A4B7]">
                        {formatCompactTimestamp(msg.timestamp)}
                      </time>
                      {msg.isUnread && (
                        <button
                          type="button"
                          onClick={() => onMarkRead(msg.id)}
                          title="Mark as read"
                          className="p-1 rounded-[4px] text-slate-400 hover:text-emerald-600 dark:text-[#93A4B7] dark:hover:text-[#34D399] hover:bg-slate-100 dark:hover:bg-[#1A2634] transition-colors"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Client / Subject + Short Snippet */}
                  <div className="mt-2 space-y-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                      <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-[#F0F5FA] truncate">
                        {msg.clientName}
                      </h3>
                      {showSeparateSubject && (
                        <span className="text-[12.5px] text-slate-600 dark:text-[#C4D1DF] truncate">
                          · {msg.subject}
                        </span>
                      )}
                    </div>
                    {msg.snippet && (
                      <p className="text-[12.5px] text-slate-600 dark:text-[#93A4B7] leading-relaxed line-clamp-2">
                        {msg.snippet}
                      </p>
                    )}
                  </div>

                  {/* Two Clean One-Click Actions: Open Thread + Draft Reply */}
                  <div className="mt-3 pt-2.5 border-t border-slate-200/75 dark:border-[#293746]/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B] truncate max-w-[280px]">
                      {msg.senderEmail || (isUpwork ? 'upwork.com' : 'fiverr.com')}
                    </span>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenThread(msg)}
                        title={`Open ${isUpwork ? 'Upwork' : 'Fiverr'} thread directly in your system browser (Firefox)`}
                        className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300/90 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-[12px] font-medium text-slate-700 dark:text-[#D5E1EC] hover:border-sky-500/60 dark:hover:border-[#42D5F5]/60 hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        <span>Open Thread</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDraftReply(msg)}
                        title="Send snippet into Tools → Email Reply to draft a clean reply before pasting on-platform"
                        className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-500/40 dark:border-[#34D399]/40 bg-emerald-600 hover:bg-emerald-700 dark:bg-[#34D399]/18 dark:hover:bg-[#34D399]/28 text-white dark:text-[#34D399] text-[12px] font-semibold transition-colors whitespace-nowrap"
                      >
                        <Mail className="w-3.5 h-3.5 shrink-0" />
                        <span>Draft Reply</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          ) : (
            <div className="mt-6 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#111821] p-8 text-center space-y-4">
              <div className="w-10 h-10 rounded-[4px] bg-sky-500/10 dark:bg-[#42D5F5]/10 border border-sky-500/25 dark:border-[#42D5F5]/25 text-sky-600 dark:text-[#42D5F5] flex items-center justify-center mx-auto">
                <Inbox className="w-5 h-5" />
              </div>

              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-[14px] font-semibold text-slate-900 dark:text-[#F0F5FA]">
                  {unreadOnly
                    ? 'No unread Upwork or Fiverr notifications'
                    : messages.length > 0
                      ? `No ${platformFilter === 'upwork' ? 'Upwork' : 'Fiverr'} notifications in feed`
                      : gmailConnected
                        ? 'No Upwork or Fiverr emails detected yet'
                        : 'Connect Gmail to detect Upwork & Fiverr alerts safely'}
                </h3>
                <p className="text-[12.5px] text-slate-600 dark:text-[#93A4B7] leading-relaxed">
                  Cadence never embeds or polls <span className="font-mono">upwork.com</span> or{' '}
                  <span className="font-mono">fiverr.com</span> inside Electron. Instead, incoming
                  emails from <span className="font-mono">upwork.com</span> and{' '}
                  <span className="font-mono">fiverr.com</span> in your Gmail inbox automatically
                  surface here with one-click browser launch and reply drafting.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {!gmailImapConfigured && isDesktopHubAvailable && (
                  <button
                    type="button"
                    onClick={onConnectGmailAppPassword}
                    className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#33c4e6] text-white dark:text-[#070A10] text-[12px] font-semibold transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Connect Gmail App Password</span>
                  </button>
                )}

                {isDesktopHubAvailable && gmailConnected && (
                  <button
                    type="button"
                    disabled={isChecking}
                    onClick={() => void onRefreshGmail()}
                    className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#33c4e6] text-white dark:text-[#070A10] text-[12px] font-semibold disabled:opacity-60 transition-colors"
                  >
                    {isChecking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Scan Gmail Inbox</span>
                  </button>
                )}

                {isDesktopHubAvailable && !gmailConnected && (
                  <button
                    type="button"
                    onClick={onOpenGmailTab}
                    className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[12px] font-medium text-slate-700 dark:text-[#D5E1EC] hover:border-sky-500/50 dark:hover:border-[#42D5F5]/50 transition-colors"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Open Gmail Tab</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.upwork.url)}
                  className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-lime-500/35 bg-lime-500/10 text-[12px] font-medium text-lime-700 dark:text-lime-300 hover:bg-lime-500/18 transition-colors"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-lime-500" />
                  <span>Open Upwork in Browser</span>
                  <ExternalLink className="w-3 h-3 opacity-75" />
                </button>

                <button
                  type="button"
                  onClick={() => void openExternalMarketplaceUrl(AGENT_PLATFORM_MAP.fiverr.url)}
                  className="h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-500/35 dark:border-[#34D399]/35 bg-emerald-500/10 dark:bg-[#34D399]/10 text-[12px] font-medium text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/18 dark:hover:bg-[#34D399]/18 transition-colors"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#34D399]" />
                  <span>Open Fiverr in Browser</span>
                  <ExternalLink className="w-3 h-3 opacity-75" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
