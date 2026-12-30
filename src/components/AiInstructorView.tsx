import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  Copy,
  History,
  Loader2,
  RotateCcw,
  Sparkles,
  TerminalSquare,
  Trash2,
} from 'lucide-react';
import {
  AI_INSTRUCTOR_HISTORY_KEY,
  AI_INSTRUCTOR_TAGS,
  AI_INSTRUCTOR_TARGETS,
  AI_INSTRUCTOR_UPDATED_EVENT,
  BIM_SOFTWARE_OPTIONS,
  BIM_SOFTWARE_VERSION_OPTIONS,
  BIM_UNITS_OPTIONS,
  DEFAULT_BIM_CONTEXT,
  addAiInstructorHistoryItem,
  clearAiInstructorHistory,
  generateInstructorPrompt,
  getBimContextLabels,
  getStoredAiInstructorHistory,
  removeAiInstructorHistoryItem,
  sanitizeBimContext,
  type AiInstructorHistoryItem,
  type AiInstructorOutputLang,
  type AiInstructorTag,
  type AiInstructorTarget,
  type BimContextConfig,
} from '../lib/aiInstructorService';
import { GeminiEmailError, getStoredGeminiApiKey } from '../lib/geminiEmailService';
import { pickEnum, pickString, readTabState, writeTabState } from '../lib/tabStateStorage';

const TAB_STATE_KEY = 'cadence_ai_instructor_tab_state_v1';
const VALID_TARGET_IDS: readonly AiInstructorTarget[] = [
  'claude_mcp_bim',
  'antigravity_coding',
  'general_ai',
];
const VALID_OUTPUT_LANGS: readonly AiInstructorOutputLang[] = ['en', 'bn'];
const VALID_TAG_IDS = new Set<string>(AI_INSTRUCTOR_TAGS.map((t) => t.id));

interface AiInstructorViewProps {
  onOpenSettings: () => void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function getTargetShortLabel(target: AiInstructorTarget): string {
  return AI_INSTRUCTOR_TARGETS.find((t) => t.id === target)?.shortLabel || target;
}

export function AiInstructorView({ onOpenSettings }: AiInstructorViewProps) {
  const savedState = readTabState(TAB_STATE_KEY);

  const [target, setTarget] = useState<AiInstructorTarget>(() =>
    pickEnum(savedState?.target, VALID_TARGET_IDS, 'claude_mcp_bim')
  );
  const [selectedTags, setSelectedTags] = useState<AiInstructorTag[]>(() => {
    const raw = savedState?.selectedTags;
    if (!Array.isArray(raw)) return ['revit_modeling'];
    return raw.filter(
      (id): id is AiInstructorTag => typeof id === 'string' && VALID_TAG_IDS.has(id)
    );
  });
  const [bimContext, setBimContext] = useState<BimContextConfig>(() =>
    savedState?.bimContext ? sanitizeBimContext(savedState.bimContext) : { ...DEFAULT_BIM_CONTEXT }
  );
  const [inputText, setInputText] = useState<string>(() =>
    pickString(savedState?.inputText, '', 4000)
  );
  const [outputPrompt, setOutputPrompt] = useState<string>(() =>
    pickString(savedState?.outputPrompt, '', 8000)
  );
  const [outputPromptBn, setOutputPromptBn] = useState<string>(() =>
    pickString(savedState?.outputPromptBn, '', 8000)
  );
  const [outputLang, setOutputLang] = useState<AiInstructorOutputLang>(() =>
    pickEnum(savedState?.outputLang, VALID_OUTPUT_LANGS, 'en')
  );
  const [outputTarget, setOutputTarget] = useState<AiInstructorTarget>(() =>
    pickEnum(savedState?.outputTarget, VALID_TARGET_IDS, 'claude_mcp_bim')
  );
  const [outputTags, setOutputTags] = useState<AiInstructorTag[]>(() => {
    const raw = savedState?.outputTags;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (id): id is AiInstructorTag => typeof id === 'string' && VALID_TAG_IDS.has(id)
    );
  });
  const [outputBimContext, setOutputBimContext] = useState<BimContextConfig>(() =>
    savedState?.outputBimContext
      ? sanitizeBimContext(savedState.outputBimContext)
      : { ...DEFAULT_BIM_CONTEXT }
  );

  const [history, setHistory] = useState<AiInstructorHistoryItem[]>(() =>
    getStoredAiInstructorHistory()
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsApiKey, setNeedsApiKey] = useState<boolean>(() => !getStoredGeminiApiKey());
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [monospaceOutput, setMonospaceOutput] = useState<boolean>(true);

  useEffect(() => {
    writeTabState(TAB_STATE_KEY, {
      target,
      selectedTags,
      bimContext,
      inputText,
      outputPrompt,
      outputPromptBn,
      outputLang,
      outputTarget,
      outputTags,
      outputBimContext,
    });
  }, [
    target,
    selectedTags,
    bimContext,
    inputText,
    outputPrompt,
    outputPromptBn,
    outputLang,
    outputTarget,
    outputTags,
    outputBimContext,
  ]);

  useEffect(() => {
    const syncHistory = () => setHistory(getStoredAiInstructorHistory());
    const syncKey = () => setNeedsApiKey(!getStoredGeminiApiKey());
    const onStorage = (e: StorageEvent) => {
      if (e.key === AI_INSTRUCTOR_HISTORY_KEY) syncHistory();
    };
    window.addEventListener(AI_INSTRUCTOR_UPDATED_EVENT, syncHistory);
    window.addEventListener('cadence:email-settings-updated', syncKey);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(AI_INSTRUCTOR_UPDATED_EVENT, syncHistory);
      window.removeEventListener('cadence:email-settings-updated', syncKey);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const showToast = (message: string, key?: string) => {
    setToast(message);
    if (key) setCopiedId(key);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
      if (key) setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const toggleTag = (tagId: AiInstructorTag) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  const handleGenerate = async () => {
    if (!inputText.trim() || isGenerating) return;
    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const { promptEn, promptBn } = await generateInstructorPrompt({
        target,
        tags: selectedTags,
        bimContext,
        input: inputText,
      });
      setOutputPrompt(promptEn);
      setOutputPromptBn(promptBn);
      setOutputTarget(target);
      setOutputTags(selectedTags);
      setOutputBimContext(bimContext);
      setNeedsApiKey(false);
      const updated = addAiInstructorHistoryItem({
        target,
        tags: selectedTags,
        bimContext,
        input: inputText,
        prompt: promptEn,
        promptBn,
      });
      setHistory(updated);
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        if (err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY') {
          setNeedsApiKey(true);
        }
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not translate prompt. Please try again.'
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const activeOutputPrompt = outputLang === 'bn' ? outputPromptBn : outputPrompt;

  const handleCopyPrompt = async () => {
    if (!activeOutputPrompt.trim()) return;
    if (await copyText(activeOutputPrompt)) {
      showToast(outputLang === 'bn' ? 'Copied (বাংলা)' : 'Copied', 'main');
    }
  };

  const handleCopyAndSave = async () => {
    if (!activeOutputPrompt.trim() || !outputPrompt.trim()) return;
    const updated = addAiInstructorHistoryItem({
      target: outputTarget,
      tags: outputTags,
      bimContext: outputBimContext,
      input: inputText,
      prompt: outputPrompt,
      promptBn: outputPromptBn,
    });
    setHistory(updated);
    const ok = await copyText(activeOutputPrompt);
    showToast(ok ? 'Copied & Saved' : 'Saved to History', 'save');
  };

  const handleReuseHistory = (item: AiInstructorHistoryItem) => {
    setTarget(item.target);
    setSelectedTags(item.tags);
    if (item.bimContext) {
      setBimContext(sanitizeBimContext(item.bimContext));
      setOutputBimContext(sanitizeBimContext(item.bimContext));
    }
    setInputText(item.input);
    setOutputPrompt(item.prompt);
    setOutputPromptBn(item.promptBn || '');
    setOutputTarget(item.target);
    setOutputTags(item.tags);
    setErrorMsg(null);
  };

  const handleClearInput = () => {
    setInputText('');
    setOutputPrompt('');
    setOutputPromptBn('');
    setErrorMsg(null);
  };

  const activeBimLabels = getBimContextLabels(bimContext);

  return (
    <div className="space-y-5 text-slate-900 dark:text-[#F0F5FA]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-sky-600 dark:text-[#42D5F5]">
            <TerminalSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Tools · BIM / CAD Prompt Compiler</span>
          </div>
          <h1 className="text-[22px] sm:text-[25px] font-semibold tracking-tight mt-0.5 text-slate-900 dark:text-[#F0F5FA]">
            AI Instructor
          </h1>
          <p className="text-[13px] text-slate-500 dark:text-[#9BB0C6] mt-0.5">
            Translate Banglish or Bangla BIM/Revit instructions into direct, execution-ready English and Bangla prompts with your active units and software context.
          </p>
        </div>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] border border-emerald-400/50 bg-emerald-50 dark:bg-[#34D399]/12 text-emerald-700 dark:text-[#34D399] font-mono text-[11.5px] font-medium shrink-0"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{toast}</span>
          </div>
        )}
      </div>

      {/* API Key Notice */}
      {needsApiKey && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-[4px] border border-amber-300 dark:border-[#F5B942]/45 bg-amber-50/80 dark:bg-[#F5B942]/10 text-amber-900 dark:text-[#F5B942] text-[12.5px]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Add your Gemini API key in Settings to generate translated prompts.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-7 px-3 rounded-[4px] border border-amber-400/70 dark:border-[#F5B942]/50 bg-white/80 dark:bg-[#151E28] text-[11.5px] font-medium hover:bg-amber-100/70 dark:hover:bg-[#F5B942]/15 transition-colors whitespace-nowrap shrink-0"
          >
            Open Settings
          </button>
        </div>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Target Selector + BIM Discipline Chips + BIM Context + Banglish Input */}
        <section className="lg:col-span-6 rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 sm:p-5 space-y-4">
          {/* Target AI Pills */}
          <div className="space-y-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
              Target AI
            </p>
            <div className="flex flex-wrap gap-1.5">
              {AI_INSTRUCTOR_TARGETS.map((item) => {
                const active = target === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTarget(item.id)}
                    className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-400/80 dark:border-[#42D5F5]/60'
                        : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] border-slate-200/90 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6 BIM-Focused Discipline Chips */}
          <div className="space-y-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
              BIM Discipline
            </p>
            <div className="flex flex-wrap gap-1.5">
              {AI_INSTRUCTOR_TAGS.map((tag) => {
                const active = selectedTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-50 dark:bg-[#34D399]/14 text-emerald-700 dark:text-[#34D399] border-emerald-400/70 dark:border-[#34D399]/55'
                        : 'bg-white dark:bg-[#0B0F14]/70 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        active
                          ? 'bg-emerald-500 dark:bg-[#34D399]'
                          : 'bg-slate-300 dark:bg-[#293746]'
                      }`}
                    />
                    <span>{tag.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact BIM Context Bar (Units | Software) */}
          <div className="rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/80 dark:bg-[#151E28] px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-[#42D5F5]">
                BIM Context
              </p>
              <span className="font-mono tabular-nums text-[10.5px] text-slate-500 dark:text-[#9BB0C6] truncate">
                {activeBimLabels.softwareLabel} · {activeBimLabels.unitsLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* Units */}
              <div className="inline-flex items-center gap-1 flex-wrap">
                <span className="font-mono text-[10px] uppercase text-slate-400 dark:text-[#6E8298] mr-0.5">
                  Units
                </span>
                <div className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]">
                  {BIM_UNITS_OPTIONS.map((opt) => {
                    const active = bimContext.units === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBimContext((prev) => ({ ...prev, units: opt.id }))}
                        className={`h-6 px-2 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-sky-50 dark:bg-[#42D5F5]/16 text-sky-700 dark:text-[#42D5F5]'
                            : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Software & Version */}
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-[10px] uppercase text-slate-400 dark:text-[#6E8298] mr-0.5">
                  Software
                </span>
                <div className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]">
                  {BIM_SOFTWARE_OPTIONS.map((opt) => {
                    const active = bimContext.software === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBimContext((prev) => ({ ...prev, software: opt.id }))}
                        className={`h-6 px-2 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399]'
                            : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {bimContext.software && (
                  <div
                    role="group"
                    aria-label={`${BIM_SOFTWARE_OPTIONS.find((o) => o.id === bimContext.software)?.label || 'Software'} version`}
                    className="inline-flex items-center p-0.5 rounded-[4px] border border-amber-300/70 dark:border-[#F5B942]/35 bg-white dark:bg-[#0B0F14]"
                  >
                    {BIM_SOFTWARE_VERSION_OPTIONS.map((ver) => {
                      const active = bimContext.softwareVersion === ver;
                      return (
                        <button
                          key={ver}
                          type="button"
                          onClick={() =>
                            setBimContext((prev) => ({ ...prev, softwareVersion: ver }))
                          }
                          className={`h-6 px-1.5 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-amber-50 dark:bg-[#F5B942]/18 text-amber-800 dark:text-[#F5B942]'
                              : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                          }`}
                        >
                          {ver}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Input Textarea */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ai-instructor-input"
                className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]"
              >
                Banglish / Bangla Instruction
              </label>
              <span className="font-mono tabular-nums text-[10.5px] text-slate-400 dark:text-[#6E8298]">
                {inputText.length}/4000
              </span>
            </div>

            <textarea
              id="ai-instructor-input"
              rows={7}
              maxLength={4000}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleGenerate();
                }
              }}
              placeholder='e.g. "ei revit model er floor plan e link kora pdf file dekhe sokol wall o grid model kore dao"'
              className="w-full rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/70 dark:bg-[#0B0F14] px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#6E8298] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] resize-y"
            />
          </div>

          {errorMsg && (
            <div className="rounded-[4px] border border-rose-300 dark:border-rose-500/45 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={isGenerating || !inputText.trim()}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#5DE0FA] text-white dark:text-[#0B0F14] font-semibold text-[12.5px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 shrink-0" />
                )}
                <span>{isGenerating ? 'Translating...' : 'Generate Prompt'}</span>
              </button>

              {(inputText || outputPrompt) && (
                <button
                  type="button"
                  onClick={handleClearInput}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[12px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <span className="font-mono text-[10.5px] text-slate-400 dark:text-[#6E8298]">
              Ctrl + Enter to generate
            </span>
          </div>
        </section>

        {/* Right: Copy-Ready Bilingual Prompt Output */}
        <section className="lg:col-span-6 rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
                Execution-Ready Prompt
              </p>
              {outputPrompt && (
                <span className="px-1.5 py-0.5 rounded-[3px] border border-sky-200/80 dark:border-[#42D5F5]/40 bg-sky-50/70 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] font-mono text-[10px]">
                  {getTargetShortLabel(outputTarget)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Language Toggle: English | বাংলা */}
              <div
                role="tablist"
                aria-label="Prompt output language"
                className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14]"
              >
                {([
                  { id: 'en', label: 'English' },
                  { id: 'bn', label: 'বাংলা' },
                ] as const).map((lang) => {
                  const active = outputLang === lang.id;
                  return (
                    <button
                      key={lang.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setOutputLang(lang.id)}
                      className={`h-6 px-2.5 rounded-[3px] text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-sky-50 dark:bg-[#42D5F5]/18 text-sky-700 dark:text-[#42D5F5]'
                          : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                      }`}
                    >
                      {lang.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setMonospaceOutput((prev) => !prev)}
                className="h-7 px-2 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] font-mono text-[10.5px] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] transition-colors"
                title="Toggle monospace / sans font"
              >
                {monospaceOutput ? 'MONO' : 'SANS'}
              </button>
              <button
                type="button"
                disabled={!activeOutputPrompt.trim()}
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-[11.5px] font-medium text-slate-700 dark:text-[#F0F5FA] hover:border-sky-400 dark:hover:border-[#42D5F5]/60 hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {copiedId === 'main' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy Prompt</span>
              </button>
              <button
                type="button"
                disabled={!activeOutputPrompt.trim()}
                onClick={() => void handleCopyAndSave()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-emerald-400/60 dark:border-[#34D399]/45 bg-emerald-50/70 dark:bg-[#34D399]/10 text-[11.5px] font-medium text-emerald-700 dark:text-[#34D399] hover:bg-emerald-100/70 dark:hover:bg-[#34D399]/20 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {copiedId === 'save' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <BookmarkCheck className="w-3.5 h-3.5" />
                )}
                <span>Copy &amp; Save</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-[320px] rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/80 dark:bg-[#0B0F14] p-3.5 overflow-auto">
            {activeOutputPrompt ? (
              <pre
                className={`whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-900 dark:text-[#F0F5FA] m-0 ${
                  monospaceOutput && outputLang === 'en' ? 'font-mono text-[12.5px]' : 'font-sans'
                }`}
              >
                {activeOutputPrompt}
              </pre>
            ) : outputLang === 'bn' && outputPrompt ? (
              <div className="h-full min-h-[290px] flex flex-col items-center justify-center text-center gap-2 text-slate-500 dark:text-[#9BB0C6]">
                <AlertTriangle className="w-5 h-5 text-amber-500 dark:text-[#F5B942]" />
                <p className="text-[12.5px] max-w-[340px]">
                  Bangla version not saved for this older prompt — regenerate to create both English and বাংলা outputs.
                </p>
                <button
                  type="button"
                  onClick={() => setOutputLang('en')}
                  className="h-7 px-3 rounded-[4px] border border-sky-300/80 dark:border-[#42D5F5]/45 bg-sky-50 dark:bg-[#42D5F5]/12 text-[11.5px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100/70 dark:hover:bg-[#42D5F5]/20 transition-colors"
                >
                  View English Prompt
                </button>
              </div>
            ) : (
              <div className="h-full min-h-[290px] flex flex-col items-center justify-center text-center gap-2 text-slate-400 dark:text-[#6E8298]">
                <TerminalSquare className="w-6 h-6 opacity-60" />
                <p className="text-[12.5px] max-w-[320px]">
                  Your direct, fluff-free{' '}
                  {outputLang === 'bn' ? 'Bangla (বাংলা)' : 'English'} BIM/CAD prompt will appear here with{' '}
                  <strong className="font-mono font-medium text-slate-600 dark:text-[#9BB0C6]">
                    {activeBimLabels.softwareLabel}
                  </strong>{' '}
                  and{' '}
                  <strong className="font-mono font-medium text-slate-600 dark:text-[#9BB0C6]">
                    {activeBimLabels.unitsLabel}
                  </strong>{' '}
                  baked in.
                </p>
              </div>
            )}
          </div>

          {target === 'claude_mcp_bim' && (
            <p className="text-[11px] font-mono text-sky-700/80 dark:text-[#42D5F5]/80">
              Silent MCP execution ON by default: no code dumps, verifies units first, preserves model integrity, checks levels/alignments, flags unclear details, brief confirmation only.
            </p>
          )}
        </section>
      </div>

      {/* Compact Local History Strip (Last 15 Prompts in CadenceData/) */}
      <section className="rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />
            <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-slate-600 dark:text-[#9BB0C6]">
              History ({history.length}/15)
            </h2>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory(clearAiInstructorHistory())}
              className="text-[11px] font-mono text-slate-500 dark:text-[#6E8298] hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
            >
              Clear All
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <p className="text-[12px] text-slate-400 dark:text-[#6E8298]">
            Generated prompts are automatically saved locally (last 15) for one-click reuse.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {history.map((item) => {
              const itemCtx = item.bimContext ? getBimContextLabels(item.bimContext) : null;
              return (
                <div
                  key={item.id}
                  className="group rounded-[4px] border border-slate-200/85 dark:border-[#293746] bg-slate-50/60 dark:bg-[#151E28] p-2.5 flex flex-col justify-between gap-2 hover:border-sky-400/70 dark:hover:border-[#42D5F5]/45 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleReuseHistory(item)}
                    className="text-left space-y-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="px-1.5 py-0.5 rounded-[3px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono text-[9.5px] text-sky-700 dark:text-[#42D5F5] shrink-0">
                          {getTargetShortLabel(item.target)}
                        </span>
                        {item.promptBn && (
                          <span className="px-1 py-0.5 rounded-[3px] border border-emerald-300/70 dark:border-[#34D399]/35 bg-emerald-50/70 dark:bg-[#34D399]/10 font-mono text-[9px] text-emerald-700 dark:text-[#34D399] shrink-0">
                            EN·বাং
                          </span>
                        )}
                        {itemCtx && (
                          <span className="font-mono text-[9.5px] text-slate-500 dark:text-[#9BB0C6] truncate">
                            {itemCtx.softwareLabel} · {itemCtx.unitsLabel}
                          </span>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-[#6E8298] shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-[12px] font-medium text-slate-800 dark:text-[#F0F5FA] line-clamp-2">
                      {outputLang === 'bn' && item.promptBn ? item.promptBn : item.prompt}
                    </p>
                    {item.input && (
                      <p className="text-[11px] text-slate-500 dark:text-[#9BB0C6] truncate">
                        {item.input}
                      </p>
                    )}
                  </button>

                  <div className="flex items-center justify-end gap-1 pt-1 border-t border-slate-200/60 dark:border-[#293746]/70">
                    <button
                      type="button"
                      onClick={async () => {
                        const textToCopy =
                          outputLang === 'bn' && item.promptBn ? item.promptBn : item.prompt;
                        if (await copyText(textToCopy)) {
                          showToast('Copied', item.id);
                        }
                      }}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] text-[10.5px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-sky-700 dark:hover:text-[#42D5F5] hover:bg-white dark:hover:bg-[#0B0F14] transition-colors"
                    >
                      {copiedId === item.id ? (
                        <Check className="w-3 h-3 text-emerald-500 dark:text-[#34D399]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Delete saved prompt"
                      onClick={() => setHistory(removeAiInstructorHistoryItem(item.id))}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-[3px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white dark:hover:bg-[#0B0F14] transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
