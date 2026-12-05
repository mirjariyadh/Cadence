import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  EMAIL_INTENT_OPTIONS,
  EMAIL_TONE_OPTIONS,
  GeminiEmailError,
  generateEmailReply,
  getStoredEmailSignature,
  getStoredGeminiApiKey,
  type EmailReplyIntent,
  type EmailReplyTone,
} from '../lib/geminiEmailService';

interface EmailReplyViewProps {
  selectedProjectId: string | 'all';
  onOpenSettings: () => void;
}

export function EmailReplyView({ selectedProjectId, onOpenSettings }: EmailReplyViewProps) {
  const { clients, projects } = useWorkspace();

  const [manualContextProjectId, setManualContextProjectId] = useState<string>('');
  const [clientMessage, setClientMessage] = useState('');
  const [selectedIntent, setSelectedIntent] = useState<EmailReplyIntent>('agree');
  const [customInstruction, setCustomInstruction] = useState('');
  const [tone, setTone] = useState<EmailReplyTone>('professional_polite');

  const [generatedReply, setGeneratedReply] = useState('');
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);

  const [hasApiKey, setHasApiKey] = useState<boolean>(() => Boolean(getStoredGeminiApiKey()));
  const [signature, setSignature] = useState<string>(() => getStoredEmailSignature());

  const customInputRef = useRef<HTMLTextAreaElement | null>(null);
  const outputRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync local API key / signature state when Settings modal saves or another tab updates storage
  useEffect(() => {
    const syncLocalEmailSettings = () => {
      const keyExists = Boolean(getStoredGeminiApiKey());
      setHasApiKey(keyExists);
      setSignature(getStoredEmailSignature());
      if (keyExists) {
        setErrorBanner((prev) => (prev?.needsApiKey ? null : prev));
      }
    };
    window.addEventListener('cadence:email-settings-updated', syncLocalEmailSettings);
    window.addEventListener('storage', syncLocalEmailSettings);
    return () => {
      window.removeEventListener('cadence:email-settings-updated', syncLocalEmailSettings);
      window.removeEventListener('storage', syncLocalEmailSettings);
    };
  }, []);

  // Auto-clear "Copied!" state after 2 seconds
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  // Clear manual dropdown if the chosen project was deleted
  useEffect(() => {
    if (
      manualContextProjectId &&
      !projects.some((p) => p.id === manualContextProjectId)
    ) {
      setManualContextProjectId('');
    }
  }, [projects, manualContextProjectId]);

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      map.set(c.id, c.name);
    }
    return map;
  }, [clients]);

  // Active context project: strictly follows sidebar selection, or optional dropdown when "All"
  const activeContextProject = useMemo(() => {
    const targetId =
      selectedProjectId !== 'all' ? selectedProjectId : manualContextProjectId;
    if (!targetId) return null;
    return projects.find((p) => p.id === targetId) || null;
  }, [selectedProjectId, manualContextProjectId, projects]);

  const activeClientName = useMemo(() => {
    if (!activeContextProject) return '';
    if (activeContextProject.clientId && clientNameById.has(activeContextProject.clientId)) {
      return clientNameById.get(activeContextProject.clientId)!;
    }
    return activeContextProject.client || '';
  }, [activeContextProject, clientNameById]);

  const selectableProjects = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active');
    const archived = projects.filter((p) => p.status === 'archived');
    return [...active, ...archived];
  }, [projects]);

  const handleSelectIntent = (intentId: EmailReplyIntent) => {
    setSelectedIntent(intentId);
    if (intentId === 'custom') {
      window.requestAnimationFrame(() => customInputRef.current?.focus());
    }
  };

  const runGeneration = async (isRegenerate = false) => {
    setErrorBanner(null);

    if (!clientMessage.trim()) {
      setErrorBanner({ message: 'Paste the client email or message first.' });
      return;
    }

    if (selectedIntent === 'custom' && !customInstruction.trim()) {
      setErrorBanner({
        message: 'Add your custom instruction or rough draft below so Gemini knows what to reply.',
      });
      customInputRef.current?.focus();
      return;
    }

    setGenerating(true);
    setCopied(false);

    try {
      const reply = await generateEmailReply({
        clientMessage,
        intent: selectedIntent,
        customInstruction,
        tone,
        clientName: activeClientName || undefined,
        projectName: activeContextProject?.name || undefined,
        projectDeadline: activeContextProject?.deadline || undefined,
        signature,
        variationHint: isRegenerate,
      });
      setGeneratedReply(reply);
      window.requestAnimationFrame(() => {
        outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        setErrorBanner({
          message: err.message,
          needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
        });
      } else {
        setErrorBanner({
          message: 'Something went wrong while generating the reply. Please try again.',
        });
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedReply.trim()) return;
    try {
      await navigator.clipboard.writeText(generatedReply);
      setCopied(true);
    } catch {
      // Fallback copy when Clipboard API is restricted
      const el = outputRef.current;
      if (el) {
        el.select();
        document.execCommand('copy');
        setCopied(true);
      }
    }
  };

  const handlePasteClientMessage = async () => {
    setErrorBanner(null);
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      setErrorBanner({
        message: 'Clipboard paste is not supported in this browser. Press Ctrl+V / Cmd+V inside the box instead.',
      });
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setErrorBanner({ message: 'Your clipboard is empty.' });
        return;
      }
      setClientMessage(text);
    } catch {
      setErrorBanner({
        message: 'Clipboard access was blocked by the browser. Click inside the box and press Ctrl+V / Cmd+V.',
      });
    }
  };

  const handleKeyDownShortcut = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !generating) {
      e.preventDefault();
      void runGeneration(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header & Context Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Email Reply
          </h1>

          {/* Context Indicator */}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Drafting reply for:</span>

            {selectedProjectId !== 'all' && activeContextProject ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeContextProject.color }}
                  aria-hidden="true"
                />
                {activeClientName && (
                  <>
                    <span>{activeClientName}</span>
                    <ChevronRight className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                  </>
                )}
                <span>{activeContextProject.name}</span>
              </span>
            ) : (
              <select
                aria-label="Select client and project context"
                value={manualContextProjectId}
                onChange={(e) => setManualContextProjectId(e.target.value)}
                className="h-7 px-2.5 text-xs font-medium bg-slate-50 dark:bg-[#141720] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-white/[0.09] rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="">General (no specific project)</option>
                {selectableProjects.map((proj) => {
                  const cName =
                    (proj.clientId && clientNameById.get(proj.clientId)) || proj.client;
                  return (
                    <option key={proj.id} value={proj.id}>
                      {cName ? `${cName} › ${proj.name}` : proj.name}
                    </option>
                  );
                })}
              </select>
            )}
          </div>
        </div>

        {!hasApiKey && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200/80 dark:border-amber-500/25 rounded-lg transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>Add Gemini API Key</span>
          </button>
        )}
      </div>

      {/* Main Composer Card */}
      <div className="bg-white dark:bg-[#11141C] border border-slate-200/90 dark:border-white/[0.08] rounded-xl p-5 sm:p-6 space-y-5">
        {/* Incoming Client Message */}
        <div>
          <div className="flex items-center justify-between mb-2 gap-2">
            <label
              htmlFor="client-email-input"
              className="text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Paste Client Email / Message
            </label>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => void handlePasteClientMessage()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              >
                <ClipboardPaste className="w-3 h-3 shrink-0" />
                <span>Paste</span>
              </button>
              {clientMessage && (
                <button
                  type="button"
                  onClick={() => {
                    setClientMessage('');
                    setErrorBanner(null);
                  }}
                  className="text-[11px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <textarea
            id="client-email-input"
            rows={6}
            value={clientMessage}
            onChange={(e) => setClientMessage(e.target.value)}
            onKeyDown={handleKeyDownShortcut}
            placeholder="Paste the client's email or message thread here..."
            className="w-full px-3.5 py-3 text-sm leading-relaxed bg-slate-50/70 dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 border border-slate-200 dark:border-white/[0.08] rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
          />
        </div>

        {/* Quick Instruction Pills */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Quick reply intent">
            {EMAIL_INTENT_OPTIONS.map((opt) => {
              const isSelected = selectedIntent === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectIntent(opt.id)}
                  className={`h-8 px-3.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-[#0B0D12] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/[0.09] hover:border-slate-300 dark:hover:border-white/[0.18] hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Expandable Multi-Line Custom Instruction / Rough Draft Box */}
          <div>
            <textarea
              ref={customInputRef}
              rows={3}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              onKeyDown={handleKeyDownShortcut}
              aria-label="Custom reply instructions or rough draft"
              placeholder="Type your instruction OR write/paste a rough reply draft to rewrite and polish..."
              className={`w-full px-3.5 py-2.5 text-sm leading-relaxed bg-slate-50/70 dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors ${
                selectedIntent === 'custom'
                  ? 'border-blue-500/60 dark:border-blue-500/50'
                  : 'border-slate-200 dark:border-white/[0.08]'
              }`}
            />
          </div>
        </div>

        {/* Bottom Controls: Subtle Tone Toggle + Primary Generate Button */}
        <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.07] rounded-lg self-start"
            role="radiogroup"
            aria-label="Reply tone"
          >
            {EMAIL_TONE_OPTIONS.map((opt) => {
              const active = tone === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTone(opt.id)}
                  className={`h-8 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#1B202C] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={() => void runGeneration(false)}
            className="h-10 px-5 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Generating...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>Generate Reply</span>
              </>
            )}
          </button>
        </div>

        {/* Non-intrusive Inline Error Alert */}
        {errorBanner && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-red-50/80 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 text-xs text-red-700 dark:text-red-300"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="leading-relaxed">{errorBanner.message}</p>
                {errorBanner.needsApiKey && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:text-red-900 dark:hover:text-red-200"
                  >
                    Open Settings &amp; Backup
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="p-0.5 text-red-400 hover:text-red-600 dark:hover:text-red-200 rounded shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Generated Output Card */}
      {(generatedReply || generating) && (
        <div className="bg-white dark:bg-[#11141C] border border-slate-200/90 dark:border-white/[0.08] rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Generated Reply
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                · Sign-off: {signature}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={generating || !clientMessage.trim()}
                onClick={() => void runGeneration(true)}
                title="Regenerate reply"
                aria-label="Regenerate reply"
                className="h-8 w-8 inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-40 rounded-lg transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                disabled={generating || !generatedReply.trim()}
                onClick={() => void handleCopy()}
                className={`h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap disabled:opacity-40 ${
                  copied
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                    : 'bg-slate-50 dark:bg-[#0B0D12] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/[0.09] hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy to Clipboard</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5">
            {generating && !generatedReply ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400 dark:text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                <span>Drafting reply...</span>
              </div>
            ) : (
              <textarea
                ref={outputRef}
                rows={8}
                value={generatedReply}
                onChange={(e) => setGeneratedReply(e.target.value)}
                aria-label="Generated email reply"
                className="w-full px-3.5 py-3 text-sm leading-relaxed bg-slate-50/50 dark:bg-[#0B0D12] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-white/[0.07] rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
