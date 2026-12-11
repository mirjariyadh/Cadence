import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderKanban,
  Globe,
  Inbox,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import {
  AGENT_PLATFORM_LIST,
  AGENT_PLATFORM_MAP,
  type AgentInboxDraft,
  type AgentPlatform,
} from '../lib/agentInboxService';
import { getStoredGeminiApiKey, getStoredGeminiModel } from '../lib/geminiEmailService';

interface AgentInboxDrawerProps {
  onOpenSettings: () => void;
}

function formatDetectedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AgentInboxDrawer({ onOpenSettings }: AgentInboxDrawerProps) {
  const {
    isDesktopHubAvailable,
    drafts,
    pendingDraftCount,
    drawerOpen,
    focusedDraftId,
    isScanning,
    scanStatusText,
    scanNotice,
    lastScannedAt,
    autoScanEnabled,
    closeAgentDrawer,
    openInboxHub,
    clearScanNotice,
    setAutoScanEnabled,
    checkAllInboxes,
    focusDraftInHub,
    editDraftReply,
    copyDraftReply,
    removeDraft,
    clearDrafts,
  } = useAgentInbox();

  const [platformFilter, setPlatformFilter] = useState<'all' | AgentPlatform>('all');
  const [expandedBodies, setExpandedBodies] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const hasApiKey = Boolean(getStoredGeminiApiKey());
  const selectedModel = getStoredGeminiModel();

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAgentDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, closeAgentDrawer]);

  // Reset filter to 'all' if opening directly to a specific notification draft
  useEffect(() => {
    if (drawerOpen && focusedDraftId) {
      setPlatformFilter('all');
    }
  }, [drawerOpen, focusedDraftId]);

  useEffect(() => {
    if (!copiedId) return;
    const t = window.setTimeout(() => setCopiedId(null), 2200);
    return () => window.clearTimeout(t);
  }, [copiedId]);

  const countsByPlatform = useMemo(() => {
    const counts: Record<AgentPlatform, number> = {
      gmail: 0,
      zoho: 0,
      fiverr: 0,
      upwork: 0,
      whatsapp: 0,
    };
    for (const d of drafts) {
      counts[d.platform] += 1;
    }
    return counts;
  }, [drafts]);

  const filteredDrafts = useMemo(() => {
    if (platformFilter === 'all') return drafts;
    return drafts.filter((d) => d.platform === platformFilter);
  }, [drafts, platformFilter]);

  if (!drawerOpen) return null;

  const handleCopy = async (draft: AgentInboxDraft) => {
    const ok = await copyDraftReply(draft);
    if (ok) {
      setCopiedId(draft.id);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px] no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-inbox-drawer-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          closeAgentDrawer();
        }
      }}
    >
      <div className="w-full max-w-2xl h-full bg-white dark:bg-[#0F1219] border-l border-slate-200 dark:border-white/[0.09] shadow-2xl flex flex-col">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#131722] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/12 border border-blue-500/25 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Inbox className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="agent-inbox-drawer-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
                >
                  Agent Inbox
                </h2>
                {pendingDraftCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md text-[11.5px] font-mono tabular-nums font-semibold bg-blue-600 text-white">
                    {pendingDraftCount} ready
                  </span>
                )}
              </div>
              <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                Unified AI reply drafts ({selectedModel} · 4.5s queue pacing)
              </p>
            </div>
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
              <span>{isScanning ? 'Checking...' : 'Check All Inboxes'}</span>
            </button>

            <button
              type="button"
              onClick={() => openInboxHub()}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#1B2030] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-white/[0.1] rounded-lg transition-colors whitespace-nowrap"
              title="Open Inbox Browser Hub to sign in or view tabs"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Inbox Hub</span>
            </button>

            <button
              type="button"
              onClick={closeAgentDrawer}
              aria-label="Close Agent Inbox"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Auto-Scan Control + Platform Filters */}
        <div className="px-5 py-3 border-b border-slate-200/70 dark:border-white/[0.07] space-y-2.5 bg-white dark:bg-[#10141D] shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <button
              type="button"
              role="switch"
              aria-checked={autoScanEnabled}
              onClick={() => setAutoScanEnabled(!autoScanEnabled)}
              className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white select-none"
              title="Runs an automatic background check roughly every 7 minutes with slight random jitter (stored locally per device)"
            >
              <span
                className={`relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full transition-colors ${
                  autoScanEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                    autoScanEnabled ? 'translate-x-4' : 'translate-x-1'
                  }`}
                />
              </span>
              <span className="font-medium">Background check (~7 min + jitter)</span>
              <span className="text-[11.5px] text-slate-400 hidden sm:inline">· Local device</span>
            </button>

            <div className="flex items-center gap-2.5 text-[11.5px] text-slate-400">
              {lastScannedAt && <span>Checked {formatDetectedTime(lastScannedAt)}</span>}
              {drafts.length > 0 &&
                (confirmClearAll ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        clearDrafts();
                        setConfirmClearAll(false);
                      }}
                      className="text-red-500 hover:text-red-400 font-medium"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="text-slate-400 hover:text-red-500 transition-colors"
                  >
                    Clear all
                  </button>
                ))}
            </div>
          </div>

          {/* Platform Filter Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setPlatformFilter('all')}
              className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                platformFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.09]'
              }`}
            >
              All ({drafts.length})
            </button>
            {AGENT_PLATFORM_LIST.map((plat) => {
              const count = countsByPlatform[plat.id];
              const active = platformFilter === plat.id;
              return (
                <button
                  key={plat.id}
                  type="button"
                  onClick={() => setPlatformFilter(plat.id)}
                  className={`h-7 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.09]'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${plat.dotClass}`} />
                  <span>{plat.label}</span>
                  {count > 0 && <span className="font-mono text-[11px] opacity-80">{count}</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status / API Key Notice Strip */}
        {(!hasApiKey || scanStatusText || scanNotice) && (
          <div className="px-5 pt-3 space-y-2 shrink-0">
            {!hasApiKey && (
              <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-300/80 dark:border-amber-500/30 flex items-center justify-between gap-3 text-[12.5px] text-amber-800 dark:text-amber-200">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 shrink-0" />
                  <span>Add your Google AI Studio API Key to enable automatic reply drafting.</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    closeAgentDrawer();
                    onOpenSettings();
                  }}
                  className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium whitespace-nowrap shrink-0"
                >
                  Settings
                </button>
              </div>
            )}

            {(scanStatusText || scanNotice) && (
              <div
                className={`px-3.5 py-2 rounded-lg text-[12.5px] border flex items-center justify-between gap-2 ${
                  scanStatusText
                    ? 'bg-blue-50/80 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/25 text-blue-700 dark:text-blue-300'
                    : scanNotice?.type === 'ok'
                      ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-50/80 dark:bg-red-500/10 border-red-200 dark:border-red-500/25 text-red-700 dark:text-red-300'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  {scanStatusText && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                  <span>{scanStatusText || scanNotice?.text}</span>
                </span>
                {!scanStatusText && (
                  <button
                    type="button"
                    onClick={clearScanNotice}
                    className="p-0.5 opacity-70 hover:opacity-100 shrink-0"
                    aria-label="Dismiss notice"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Draft Queue List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {filteredDrafts.length === 0 ? (
            <div className="py-12 px-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-white/[0.1] bg-slate-50/60 dark:bg-white/[0.02] space-y-3">
              <div className="w-10 h-10 rounded-xl bg-slate-200/70 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {drafts.length === 0
                    ? 'No reply drafts waiting right now'
                    : `No drafts for ${AGENT_PLATFORM_MAP[platformFilter as AgentPlatform]?.label || 'this platform'}`}
                </p>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  {isDesktopHubAvailable
                    ? 'Sign into Gmail, Zoho Mail, Fiverr, Upwork, or WhatsApp once inside Inbox Browser Hub, then click "Check All Inboxes".'
                    : 'Launch the Cadence desktop app to sign into your inboxes once and prepare reply drafts automatically.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openInboxHub()}
                  className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#1B2030] border border-slate-300 dark:border-white/[0.1] hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Open Inbox Hub</span>
                </button>
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => void checkAllInboxes()}
                  className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                  <span>Check All Inboxes</span>
                </button>
              </div>
            </div>
          ) : (
            filteredDrafts.map((draft) => {
              const plat = AGENT_PLATFORM_MAP[draft.platform];
              const isHighlighted = focusedDraftId === draft.id;
              const isBodyExpanded = Boolean(expandedBodies[draft.id]);
              const isCopiedNow = copiedId === draft.id;

              return (
                <article
                  key={draft.id}
                  className={`rounded-xl border bg-white dark:bg-[#141824] transition-colors overflow-hidden ${
                    isHighlighted
                      ? 'border-blue-500 ring-1 ring-blue-500/30'
                      : 'border-slate-200/90 dark:border-white/[0.08]'
                  }`}
                >
                  {/* Card Top Meta: Source Pill + Sender + Matched Workspace Context */}
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-white/[0.06] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11.5px] font-semibold shrink-0 ${plat.pillClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${plat.dotClass}`} />
                          <span>{plat.label}</span>
                        </span>

                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {draft.sender}
                        </span>
                        {draft.senderEmail && (
                          <span className="text-[12px] text-slate-400 truncate max-w-[200px]">
                            {draft.senderEmail}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {draft.status === 'copied' && (
                          <span className="text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400">
                            Copied
                          </span>
                        )}
                        <span className="text-[11.5px] text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDetectedTime(draft.detectedAt)}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeDraft(draft.id)}
                          title="Dismiss draft"
                          aria-label={`Dismiss draft from ${draft.sender}`}
                          className="p-1 text-slate-400 hover:text-red-500 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Matched Client / Project / Context Note Badges */}
                    {(draft.matchedClientName || draft.matchedProjectName) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        {draft.matchedClientName && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                            <User className="w-3 h-3 text-slate-400" />
                            <span>{draft.matchedClientName}</span>
                          </span>
                        )}
                        {draft.matchedProjectName && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                            <FolderKanban className="w-3 h-3 text-blue-400" />
                            <span>{draft.matchedProjectName}</span>
                          </span>
                        )}
                        {draft.usedClientContextNote && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20"
                            title="Draft used this client's Context Note"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Client Context Note</span>
                          </span>
                        )}
                      </div>
                    )}

                    {/* Incoming Subject & Preview */}
                    <div className="pt-0.5">
                      <p className="text-[13px] font-medium text-slate-800 dark:text-slate-200 leading-snug">
                        {draft.subject}
                      </p>
                      {(draft.preview || draft.messageBody) && (
                        <div className="mt-1">
                          <p
                            className={`text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed whitespace-pre-wrap ${
                              isBodyExpanded ? '' : 'line-clamp-2'
                            }`}
                          >
                            {isBodyExpanded ? draft.messageBody || draft.preview : draft.preview || draft.messageBody}
                          </p>
                          {(draft.messageBody || '').length > 140 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedBodies((prev) => ({
                                  ...prev,
                                  [draft.id]: !prev[draft.id],
                                }))
                              }
                              className="mt-1 inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {isBodyExpanded ? (
                                <>
                                  <ChevronUp className="w-3 h-3" />
                                  <span>Show less</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3 h-3" />
                                  <span>Show full message</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Editable Prepared Reply Draft + Strict Human-in-the-Loop Buttons */}
                  <div className="p-4 space-y-3 bg-slate-50/40 dark:bg-[#0D1018]">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Prepared Reply Draft (Editable)
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {draft.modelUsed}
                        </span>
                      </div>
                      <textarea
                        rows={4}
                        value={draft.replyDraft}
                        onChange={(e) => editDraftReply(draft.id, e.target.value)}
                        aria-label={`Prepared reply draft for ${draft.sender}`}
                        className="w-full px-3 py-2.5 text-[13.5px] leading-relaxed rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111520] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 resize-y"
                      />
                    </div>

                    {/* STRICT HUMAN-IN-THE-LOOP CONTROLS ONLY: Copy Reply + Focus Tab to Send */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopy(draft)}
                          className={`h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
                            isCopiedNow
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-400/60'
                              : 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600'
                          }`}
                        >
                          {isCopiedNow ? (
                            <>
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>Copied Reply</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 shrink-0" />
                              <span>Copy Reply</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => focusDraftInHub(draft)}
                          className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#171C2A] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-white/[0.12] rounded-lg transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>Focus Tab to Send</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeDraft(draft.id)}
                        className="text-[12px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* Human-in-the-loop Safety Footer */}
        <div className="px-5 py-2.5 border-t border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#131722] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>
              Human-in-the-loop safety: Cadence never auto-sends. Copy your draft and send manually in the tab.
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
