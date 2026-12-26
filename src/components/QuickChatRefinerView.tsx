import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  History,
  Loader2,
  MessageSquareText,
  NotebookPen,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  addChatRefinerHistoryItem,
  CHAT_REFINER_PLATFORMS,
  getStoredChatRefinerHistory,
  refineChatMessage,
  removeChatRefinerHistoryItem,
  type ChatRefinerHistoryItem,
  type ChatRefinerPlatform,
  type RefinedChatVariations,
} from '../lib/chatRefinerService';
import { GeminiEmailError } from '../lib/geminiEmailService';
import { appendQuickNoteToScratchpad } from '../lib/scratchpadService';
import { pickBoolean, pickEnum, pickString, readTabState, writeTabState } from '../lib/tabStateStorage';

const CHAT_REFINER_UI_STATE_KEY = 'cadence_chat_refiner_ui_v1';
const VALID_PLATFORMS = ['fiverr', 'upwork', 'whatsapp'] as const;

interface QuickChatRefinerViewProps {
  selectedProjectId: string | 'all';
  onOpenSettings: () => void;
  onInsertedToScratchpad?: () => void;
}

const VARIATION_CARDS: ReadonlyArray<{
  key: keyof RefinedChatVariations;
  title: string;
  subtitle: string;
  accentClass: string;
  headerDotClass: string;
}> = [
  {
    key: 'friendly',
    title: 'Friendly & Professional',
    subtitle: 'Warm, collaborative tone',
    accentClass: 'border-emerald-500/35 dark:border-[#34D399]/35',
    headerDotClass: 'text-emerald-600 dark:text-[#34D399]',
  },
  {
    key: 'short',
    title: 'Short & Direct',
    subtitle: 'Concise — ideal for fast chat',
    accentClass: 'border-sky-500/35 dark:border-[#42D5F5]/35',
    headerDotClass: 'text-sky-600 dark:text-[#42D5F5]',
  },
  {
    key: 'boundary',
    title: 'Boundary / Follow-up',
    subtitle: 'Clarify scope, timeline, or approval',
    accentClass: 'border-amber-500/35 dark:border-[#F5B942]/35',
    headerDotClass: 'text-amber-600 dark:text-[#F5B942]',
  },
];

function formatHistoryTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function QuickChatRefinerView({
  selectedProjectId,
  onOpenSettings,
  onInsertedToScratchpad,
}: QuickChatRefinerViewProps) {
  const saved = useMemo(() => readTabState(CHAT_REFINER_UI_STATE_KEY), []);

  const [platform, setPlatform] = useState<ChatRefinerPlatform>(() =>
    pickEnum(saved?.platform, VALID_PLATFORMS, 'fiverr')
  );
  const [roughInput, setRoughInput] = useState<string>(() =>
    pickString(saved?.roughInput, '', 2000)
  );
  const [clientContext, setClientContext] = useState<string>(() =>
    pickString(saved?.clientContext, '', 2000)
  );
  const [showContext, setShowContext] = useState<boolean>(() =>
    pickBoolean(saved?.showContext, false)
  );
  const [variations, setVariations] = useState<RefinedChatVariations | null>(() => {
    const raw = saved?.variations as Record<string, unknown> | undefined;
    if (
      raw &&
      typeof raw.friendly === 'string' &&
      typeof raw.short === 'string' &&
      typeof raw.boundary === 'string'
    ) {
      return { friendly: raw.friendly, short: raw.short, boundary: raw.boundary };
    }
    return null;
  });

  const [history, setHistory] = useState<ChatRefinerHistoryItem[]>(() =>
    getStoredChatRefinerHistory()
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isMissingKey, setIsMissingKey] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    writeTabState(CHAT_REFINER_UI_STATE_KEY, {
      platform,
      roughInput,
      clientContext,
      showContext,
      variations,
    });
  }, [platform, roughInput, clientContext, showContext, variations]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((text: string) => {
    setToastMsg(text);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const handleRefine = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!roughInput.trim() || loading) return;
    setErrorMsg(null);
    setIsMissingKey(false);
    setLoading(true);
    try {
      const nextVariations = await refineChatMessage({
        platform,
        roughInput,
        clientContext: showContext ? clientContext : '',
      });
      setVariations(nextVariations);
      const updatedHistory = addChatRefinerHistoryItem({
        platform,
        roughInput: roughInput.trim(),
        clientContext: showContext ? clientContext.trim() : '',
        variations: nextVariations,
      });
      setHistory(updatedHistory);
    } catch (err) {
      if (err instanceof GeminiEmailError && err.code === 'MISSING_API_KEY') {
        setIsMissingKey(true);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Could not refine message.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyVariation = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    showToast('Copied');
  };

  const handleInsertToScratchpad = (label: string, text: string) => {
    const projectId = selectedProjectId === 'all' ? '' : selectedProjectId;
    appendQuickNoteToScratchpad({
      title: `${platform.toUpperCase()} · ${label}`,
      content: text,
      projectId,
    });
    showToast('Saved to Scratchpad');
    onInsertedToScratchpad?.();
  };

  const handleRestoreHistory = (item: ChatRefinerHistoryItem) => {
    setPlatform(item.platform);
    setRoughInput(item.roughInput);
    setClientContext(item.clientContext || '');
    if (item.clientContext) setShowContext(true);
    setVariations(item.variations);
    setErrorMsg(null);
  };

  const handleDeleteHistory = (id: string) => {
    setHistory(removeChatRefinerHistoryItem(id));
  };

  return (
    <div className="space-y-5">
      {/* Top Input Panel */}
      <form
        onSubmit={(e) => void handleRefine(e)}
        className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquareText className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white tracking-tight">
              Quick Chat Refiner
            </h2>
          </div>

          {/* Platform Selector Pills */}
          <div
            role="group"
            aria-label="Target chat platform"
            className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-[#293746]"
          >
            {CHAT_REFINER_PLATFORMS.map((p) => {
              const active = platform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPlatform(p.id)}
                  className={`h-7 px-3 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#151E28] text-sky-700 dark:text-[#42D5F5] border border-slate-200 dark:border-[#42D5F5]/40'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Rough Note Input */}
        <div className="space-y-1.5">
          <label
            htmlFor="quick-chat-rough-input"
            className="flex items-center justify-between text-[12px] font-medium text-slate-600 dark:text-[#B4BDC8]"
          >
            <span>Rough note (English, Bangla, or Banglish)</span>
            <span className="font-mono text-[11px] tabular-nums opacity-75">
              {roughInput.length}/2000
            </span>
          </label>
          <textarea
            id="quick-chat-rough-input"
            rows={3}
            maxLength={2000}
            value={roughInput}
            onChange={(e) => setRoughInput(e.target.value)}
            placeholder="e.g. bhai ajke level 2 plumbing duct update korbo, extra 3 hours lagte pare, confirm korle start kori..."
            className="w-full px-3 py-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] text-[13.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] focus:ring-2 focus:ring-sky-500/20 dark:focus:ring-[#42D5F5]/20 resize-y"
          />
        </div>

        {/* Collapsible Client Message Context */}
        <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50/70 dark:bg-[#151E28]">
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            aria-expanded={showContext}
            className="w-full px-3 py-2 flex items-center justify-between text-[12px] font-medium text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-[#42D5F5] transition-colors"
          >
            <span>Client Message Context (optional)</span>
            {showContext ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {showContext && (
            <div className="px-3 pb-3 border-t border-slate-200/70 dark:border-[#293746] pt-2.5">
              <textarea
                rows={2}
                maxLength={2000}
                value={clientContext}
                onChange={(e) => setClientContext(e.target.value)}
                placeholder="Paste the client's last message so the tone and references match..."
                className="w-full px-2.5 py-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-[12.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] resize-y"
              />
            </div>
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="px-3 py-2.5 rounded-[4px] border border-rose-500/35 bg-rose-500/10 text-[12.5px] text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            {isMissingKey && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="h-7 px-2.5 rounded-[4px] border border-rose-400/50 bg-rose-500/15 hover:bg-rose-500/25 text-[11.5px] font-medium inline-flex items-center gap-1"
              >
                <Settings className="w-3 h-3" />
                <span>Open Settings</span>
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="submit"
            disabled={loading || !roughInput.trim()}
            className="h-9 px-4 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#67E8F9] text-white dark:text-[#08121B] text-[13px] font-semibold inline-flex items-center gap-2 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0" />
            )}
            <span>{loading ? 'Refining...' : 'Refine Message'}</span>
          </button>

          {roughInput && (
            <button
              type="button"
              onClick={() => {
                setRoughInput('');
                setClientContext('');
                setErrorMsg(null);
              }}
              className="h-8 px-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[12px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              Clear Input
            </button>
          )}
        </div>
      </form>

      {/* Output Cards: 3 Distinct Variations */}
      {variations && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 items-stretch">
          {VARIATION_CARDS.map((card) => {
            const text = variations[card.key];
            return (
              <article
                key={card.key}
                className={`rounded-[4px] border ${card.accentClass} bg-white dark:bg-[#151E28] flex flex-col`}
              >
                <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-[#293746] flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className={`text-[13px] font-semibold ${card.headerDotClass}`}>
                      {card.title}
                    </h3>
                    <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                      {card.subtitle}
                    </p>
                  </div>
                  <span className="font-mono text-[10.5px] uppercase text-slate-400 shrink-0">
                    {platform}
                  </span>
                </div>

                <div className="flex-1 p-3.5 text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words">
                  {text}
                </div>

                <div className="px-3.5 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-slate-50/60 dark:bg-[#111821] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyVariation(text)}
                    className="h-7 px-2.5 rounded-[4px] border border-sky-500/35 dark:border-[#42D5F5]/40 bg-sky-500/10 dark:bg-[#42D5F5]/12 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-500/15 dark:hover:bg-[#42D5F5]/20 text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Copy className="w-3 h-3 shrink-0" />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleInsertToScratchpad(card.title, text)}
                    className="h-7 px-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-700 dark:text-slate-200 hover:border-sky-500/45 dark:hover:border-[#42D5F5]/45 text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <NotebookPen className="w-3 h-3 shrink-0" />
                    <span>Insert into Scratchpad</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Recent History (Last 10 refined drafts stored locally) */}
      <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-[#293746] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
            <History className="w-3.5 h-3.5 text-slate-400" />
            <span>Recent History</span>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {history.length}/10
            </span>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-slate-500 dark:text-slate-400">
            Your last 10 refined chat replies will appear here for quick reuse.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-[#293746]/70">
            {history.map((item) => (
              <div
                key={item.id}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-[#151E28]/70 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => handleRestoreHistory(item)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    <span className="uppercase text-sky-600 dark:text-[#42D5F5] font-semibold">
                      {item.platform}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatHistoryTime(item.createdAt)}</span>
                  </div>
                  <p className="text-[12.5px] text-slate-800 dark:text-slate-100 truncate mt-0.5">
                    {item.roughInput}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteHistory(item.id)}
                  aria-label="Delete history item"
                  className="p-1.5 rounded-[4px] text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Confirmation Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 right-5 z-50 px-3.5 py-2 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-lg text-[12.5px] font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
