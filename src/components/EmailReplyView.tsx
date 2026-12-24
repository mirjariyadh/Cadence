import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Copy,
  Globe,
  Lightbulb,
  ListChecks,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  analyzeAndLearnUserStyle,
  analyzeEmailReplyInsights,
  applyEmailImprovements,
  AUTO_LEARN_EVERY_N_COPIES,
  convertEmailReplyLanguage,
  EMAIL_INTENT_OPTIONS,
  EMAIL_OUTPUT_LANGUAGE_OPTIONS,
  EMAIL_REFINE_OPTIONS,
  EMAIL_TONE_OPTIONS,
  EMAIL_WORD_LENGTH_PRESETS,
  GeminiEmailError,
  generateEmailReply,
  getClientRecentReplies,
  getEmailOutputLanguageMeta,
  getStoredChatMode,
  getStoredEmailOutputLanguage,
  getStoredEmailSignature,
  getStoredEmailTargetWords,
  getStoredGeminiApiKey,
  getStoredUserStyleProfile,
  MAX_EMAIL_TARGET_WORDS,
  MAX_STYLE_RULES,
  MIN_EMAIL_TARGET_WORDS,
  normalizeEmailTargetWords,
  recordClientCopiedReply,
  recordFinalizedReplyForStyle,
  refineEmailReply,
  resetStoredUserStyleProfile,
  saveStoredChatMode,
  saveStoredEmailOutputLanguage,
  saveStoredEmailTargetWords,
  saveStoredUserStyleProfile,
  type EmailOutputLanguage,
  type EmailRefineAction,
  type EmailReplyInsights,
  type EmailReplyIntent,
  type EmailReplyTone,
  type UserStyleProfile,
} from '../lib/geminiEmailService';

import { buildCheckInInstruction } from '../lib/productivityUtils';
import type { AgentReadyReplyRequest } from '../lib/agentInboxService';
import type { CheckInDraftRequest, TaskUpdateDraftRequest } from '../types/models';

const TASK_STATUS_EMAIL_LABELS: Record<TaskUpdateDraftRequest['status'], string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'In Review',
  done: 'Completed',
};

function buildTaskClientUpdateInstruction(req: TaskUpdateDraftRequest): string {
  const refPrefix = req.issueNumber ? `${req.issueNumber} - ` : '';
  const taskLine = req.parentTaskTitle
    ? `${refPrefix}${req.parentTaskTitle} › ${req.taskTitle}`
    : `${refPrefix}${req.taskTitle}`;
  const lines = [
    'Draft a concise, professional client update email for the following task:',
    `Task: ${taskLine}`,
    `Project: ${req.projectName}`,
    `Status: ${TASK_STATUS_EMAIL_LABELS[req.status] || req.status}`,
    `Time Spent: ${req.timeSpentLabel}`,
  ];
  if (req.notes?.trim()) {
    lines.push(`Notes: ${req.notes.trim()}`);
  }
  return lines.join('\n');
}

interface EmailReplyViewProps {
  selectedProjectId: string | 'all';
  onOpenSettings: () => void;
  checkInRequest?: CheckInDraftRequest | null;
  taskUpdateRequest?: TaskUpdateDraftRequest | null;
  readyReplyRequest?: AgentReadyReplyRequest | null;
  onConsumeCheckIn?: () => void;
  onConsumeTaskUpdate?: () => void;
  onConsumeReadyReply?: () => void;
}

export function EmailReplyView({
  selectedProjectId,
  onOpenSettings,
  checkInRequest,
  taskUpdateRequest,
  readyReplyRequest,
  onConsumeCheckIn,
  onConsumeTaskUpdate,
  onConsumeReadyReply,
}: EmailReplyViewProps) {
  const { clients, projects, touchProjectActivity } = useWorkspace();

  const savedEmailRef = useRef<Record<string, unknown> | null | undefined>(undefined);
  if (savedEmailRef.current === undefined) {
    try {
      const raw = window.localStorage.getItem('cadence_tab_state_email_v1');
      const parsed = raw ? JSON.parse(raw) : null;
      savedEmailRef.current =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
    } catch {
      savedEmailRef.current = null;
    }
  }
  const savedEmail = savedEmailRef.current;

  const [manualContextProjectId, setManualContextProjectId] = useState<string>(() =>
    typeof savedEmail?.manualContextProjectId === 'string'
      ? savedEmail.manualContextProjectId.slice(0, 128)
      : ''
  );
  const [matchedClientOverrideId, setMatchedClientOverrideId] = useState<string>(() =>
    typeof savedEmail?.matchedClientOverrideId === 'string'
      ? savedEmail.matchedClientOverrideId.slice(0, 128)
      : ''
  );
  const [clientMessage, setClientMessage] = useState<string>(() =>
    typeof savedEmail?.clientMessage === 'string' ? savedEmail.clientMessage.slice(0, 12000) : ''
  );
  const [selectedIntent, setSelectedIntent] = useState<EmailReplyIntent>(() => {
    const val = savedEmail?.selectedIntent;
    return val === 'agree' ||
      val === 'decline' ||
      val === 'need_info' ||
      val === 'project_update' ||
      val === 'custom' ||
      val === 'rewrite_polish'
      ? val
      : 'agree';
  });
  const [customInstruction, setCustomInstruction] = useState<string>(() =>
    typeof savedEmail?.customInstruction === 'string'
      ? savedEmail.customInstruction.slice(0, 4000)
      : ''
  );
  const [tone, setTone] = useState<EmailReplyTone>(() => {
    const val = savedEmail?.tone;
    return val === 'professional_polite' || val === 'brief_direct'
      ? val
      : 'professional_polite';
  });
  const [chatMode, setChatMode] = useState<boolean>(() => getStoredChatMode());
  const [outputLanguage, setOutputLanguage] = useState<EmailOutputLanguage>(() =>
    getStoredEmailOutputLanguage()
  );
  const [targetWordCount, setTargetWordCount] = useState<number | null>(() =>
    getStoredEmailTargetWords()
  );
  const [wordCountDraft, setWordCountDraft] = useState<string>(() => {
    const initial = getStoredEmailTargetWords();
    return initial ? String(initial) : '';
  });

  const [generatedReply, setGeneratedReply] = useState<string>(() =>
    typeof savedEmail?.generatedReply === 'string' ? savedEmail.generatedReply.slice(0, 12000) : ''
  );
  const [generating, setGenerating] = useState(false);
  const [refiningAction, setRefiningAction] = useState<EmailRefineAction | null>(null);
  const [translatingLanguage, setTranslatingLanguage] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);

  // Right-side Reply Insights panel state (Key Points, Action Needed, Improvements, Suggestions)
  const [insights, setInsights] = useState<EmailReplyInsights | null>(() => {
    const raw = savedEmail?.insights;
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as EmailReplyInsights)
      : null;
  });
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [applyingImprovement, setApplyingImprovement] = useState<number | 'all' | null>(null);
  const [appliedImprovements, setAppliedImprovements] = useState<Record<number, boolean>>({});

  // Reset applied checkmarks whenever insights are refreshed or cleared
  useEffect(() => {
    setAppliedImprovements({});
  }, [insights]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'cadence_tab_state_email_v1',
        JSON.stringify({
          manualContextProjectId,
          matchedClientOverrideId,
          clientMessage,
          selectedIntent,
          customInstruction,
          tone,
          generatedReply,
          insights,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    manualContextProjectId,
    matchedClientOverrideId,
    clientMessage,
    selectedIntent,
    customInstruction,
    tone,
    generatedReply,
    insights,
  ]);

  const [hasApiKey, setHasApiKey] = useState<boolean>(() => Boolean(getStoredGeminiApiKey()));
  const [signature, setSignature] = useState<string>(() => getStoredEmailSignature());

  // Self-learning style profile & editor modal state
  const [styleProfile, setStyleProfile] = useState<UserStyleProfile>(() =>
    getStoredUserStyleProfile()
  );
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const [draftRules, setDraftRules] = useState<string[]>([]);
  const [newRuleInput, setNewRuleInput] = useState('');
  const [analyzingStyle, setAnalyzingStyle] = useState(false);
  const [styleModalError, setStyleModalError] = useState<string | null>(null);
  const [confirmResetStyle, setConfirmResetStyle] = useState(false);

  const clientMessageRef = useRef<HTMLTextAreaElement | null>(null);
  const customInputRef = useRef<HTMLTextAreaElement | null>(null);
  const outputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastGeneratedBaselineRef = useRef<string>('');
  const lastRecordedCopyTextRef = useRef<string>('');
  const backgroundLearnInFlightRef = useRef<boolean>(false);
  const lastHandledCheckInNonceRef = useRef<number>(0);
  const lastHandledTaskUpdateNonceRef = useRef<number>(0);
  const lastHandledReadyReplyNonceRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const insightsRequestIdRef = useRef<number>(0);
  const latestContextRef = useRef({
    clients,
    projects,
    selectedIntent,
    tone,
    outputLanguage,
    targetWordCount,
    touchProjectActivity,
    onConsumeCheckIn,
    onConsumeTaskUpdate,
    onConsumeReadyReply,
  });
  latestContextRef.current = {
    clients,
    projects,
    selectedIntent,
    tone,
    outputLanguage,
    targetWordCount,
    touchProjectActivity,
    onConsumeCheckIn,
    onConsumeTaskUpdate,
    onConsumeReadyReply,
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Pre-load brief first-person check-in draft when triggered from a stale project header
  useEffect(() => {
    if (!checkInRequest || checkInRequest.nonce === lastHandledCheckInNonceRef.current) return;
    lastHandledCheckInNonceRef.current = checkInRequest.nonce;
    setMatchedClientOverrideId('');
    setSelectedIntent('custom');
    setClientMessage('');
    setCustomInstruction(
      buildCheckInInstruction({
        clientName: checkInRequest.clientName,
        projectName: checkInRequest.projectName,
        daysSinceActivity: checkInRequest.daysSinceActivity,
      })
    );
    setGeneratedReply('');
    setInsights(null);
    setInsightsError(null);
    setErrorBanner(null);
    setCopied(false);
    latestContextRef.current.onConsumeCheckIn?.();
    window.requestAnimationFrame(() => {
      customInputRef.current?.focus();
    });
  }, [checkInRequest]);

  // Pre-load task update brief when triggered from the right-click Quad Menu ("Draft Client Update")
  useEffect(() => {
    if (!taskUpdateRequest || taskUpdateRequest.nonce === lastHandledTaskUpdateNonceRef.current) {
      return;
    }
    lastHandledTaskUpdateNonceRef.current = taskUpdateRequest.nonce;
    setManualContextProjectId(taskUpdateRequest.projectId);
    setMatchedClientOverrideId('');
    setSelectedIntent('custom');
    setClientMessage('');
    setCustomInstruction(buildTaskClientUpdateInstruction(taskUpdateRequest));
    setGeneratedReply('');
    setInsights(null);
    setInsightsError(null);
    setErrorBanner(null);
    setCopied(false);
    latestContextRef.current.onConsumeTaskUpdate?.();
    window.requestAnimationFrame(() => {
      customInputRef.current?.focus();
    });
  }, [taskUpdateRequest]);

  // Step 2: One-click "Ready Reply" routing from Agent Inbox — auto-select client/project,
  // paste incoming message, and automatically trigger existing Email Reply generation flow
  useEffect(() => {
    if (
      !readyReplyRequest ||
      readyReplyRequest.nonce === lastHandledReadyReplyNonceRef.current
    ) {
      return;
    }
    lastHandledReadyReplyNonceRef.current = readyReplyRequest.nonce;
    latestContextRef.current.onConsumeReadyReply?.();

    const req = readyReplyRequest;
    const {
      clients: currentClients,
      projects: currentProjects,
      selectedIntent: currentIntent,
      tone: currentTone,
      touchProjectActivity: touchActivity,
    } = latestContextRef.current;

    const matchedProject = req.matchedProjectId
      ? currentProjects.find((p) => p.id === req.matchedProjectId) || null
      : null;
    const matchedClient =
      (req.matchedClientId && currentClients.find((c) => c.id === req.matchedClientId)) ||
      (matchedProject?.clientId
        ? currentClients.find((c) => c.id === matchedProject.clientId) || null
        : null);

    setManualContextProjectId(matchedProject ? matchedProject.id : '');
    setMatchedClientOverrideId(!matchedProject && matchedClient ? matchedClient.id : '');
    setClientMessage(req.incomingMessage);
    setCustomInstruction('');
    setGeneratedReply('');
    setInsights(null);
    setInsightsError(null);
    setErrorBanner(null);
    setCopied(false);

    const nextChatMode = req.platform === 'fiverr' || req.platform === 'upwork';
    setChatMode(nextChatMode);
    saveStoredChatMode(nextChatMode);

    // Preserve user's chosen intent pill unless it requires a custom instruction/draft
    const effectiveIntent: EmailReplyIntent =
      currentIntent === 'custom' || currentIntent === 'rewrite_polish'
        ? 'project_update'
        : currentIntent;
    if (effectiveIntent !== currentIntent) {
      setSelectedIntent(effectiveIntent);
    }

    const runAutoReply = async () => {
      setGenerating(true);
      try {
        const resolvedClientId =
          matchedClient?.id ||
          matchedProject?.clientId ||
          (matchedProject?.client
            ? `client_name:${matchedProject.client.trim().toLowerCase()}`
            : '');
        const resolvedClientName =
          matchedClient?.name ||
          req.matchedClientName ||
          matchedProject?.client ||
          req.sender ||
          undefined;
        const latestStyle = getStoredUserStyleProfile();
        const clientRecentReplies = resolvedClientId
          ? getClientRecentReplies(resolvedClientId)
          : [];

        const reply = await generateEmailReply({
          clientMessage: req.incomingMessage,
          intent: effectiveIntent,
          customInstruction: '',
          tone: currentTone,
          chatMode: nextChatMode,
          outputLanguage: latestContextRef.current.outputLanguage,
          targetWordCount: latestContextRef.current.targetWordCount,
          clientId: resolvedClientId || undefined,
          clientName: resolvedClientName,
          clientContextNote: matchedClient?.contextNote || undefined,
          projectName: matchedProject?.name || req.matchedProjectName || undefined,
          projectDeadline: matchedProject?.deadline || undefined,
          signature: getStoredEmailSignature(),
          variationHint: false,
          styleProfile: latestStyle,
          clientRecentReplies,
        });

        if (!isMountedRef.current || lastHandledReadyReplyNonceRef.current !== req.nonce) {
          return;
        }
        setGeneratedReply(reply);
        lastGeneratedBaselineRef.current = reply;
        lastRecordedCopyTextRef.current = '';

        // Populate right-side Insights panel in parallel without blocking the draft
        const reqId = ++insightsRequestIdRef.current;
        setInsightsLoading(true);
        setInsightsError(null);
        void analyzeEmailReplyInsights({
          clientMessage: req.incomingMessage,
          customInstruction: '',
          generatedReply: reply,
          intent: effectiveIntent,
          clientName: resolvedClientName,
          projectName: matchedProject?.name || req.matchedProjectName || undefined,
        })
          .then((result) => {
            if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
            setInsights(result);
          })
          .catch(() => {
            if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
            setInsightsError('Could not load insights right now. Click Refresh to retry.');
          })
          .finally(() => {
            if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
            setInsightsLoading(false);
          });

        if (matchedProject) {
          touchActivity(matchedProject.id);
        }

        window.requestAnimationFrame(() => {
          const activeEl = document.activeElement;
          const isEditingInputs =
            activeEl === customInputRef.current || activeEl === clientMessageRef.current;
          if (!isEditingInputs) {
            outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        });
      } catch (err) {
        if (!isMountedRef.current || lastHandledReadyReplyNonceRef.current !== req.nonce) {
          return;
        }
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
        if (isMountedRef.current && lastHandledReadyReplyNonceRef.current === req.nonce) {
          setGenerating(false);
        }
      }
    };

    void runAutoReply();
  }, [readyReplyRequest]);

  // Sync local API key / signature / style state when Settings modal saves or another tab updates storage
  useEffect(() => {
    const syncLocalEmailSettings = () => {
      const keyExists = Boolean(getStoredGeminiApiKey());
      setHasApiKey(keyExists);
      setSignature(getStoredEmailSignature());
      setStyleProfile(getStoredUserStyleProfile());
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

  // Close style modal on Escape
  useEffect(() => {
    if (!styleModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStyleModalOpen(false);
        setConfirmResetStyle(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [styleModalOpen]);

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      map.set(c.id, c.name);
    }
    return map;
  }, [clients]);

  const clientIdByNameLower = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      map.set(c.name.trim().toLowerCase(), c.id);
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
    if (activeContextProject) {
      if (activeContextProject.clientId && clientNameById.has(activeContextProject.clientId)) {
        return clientNameById.get(activeContextProject.clientId)!;
      }
      return activeContextProject.client || '';
    }
    if (matchedClientOverrideId && clientNameById.has(matchedClientOverrideId)) {
      return clientNameById.get(matchedClientOverrideId)!;
    }
    return '';
  }, [activeContextProject, clientNameById, matchedClientOverrideId]);

  // Stable Client ID for per-client continuity memory
  const activeClientId = useMemo(() => {
    if (activeContextProject) {
      if (activeContextProject.clientId) return activeContextProject.clientId;
      const lowerName = (activeContextProject.client || '').trim().toLowerCase();
      if (!lowerName) return '';
      return clientIdByNameLower.get(lowerName) || `client_name:${lowerName}`;
    }
    return matchedClientOverrideId || '';
  }, [activeContextProject, clientIdByNameLower, matchedClientOverrideId]);

  const activeClient = useMemo(
    () => (activeClientId ? clients.find((c) => c.id === activeClientId) || null : null),
    [activeClientId, clients]
  );

  const selectableProjects = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active');
    const archived = projects.filter((p) => p.status === 'archived');
    return [...active, ...archived];
  }, [projects]);

  const isBusy =
    generating ||
    refiningAction !== null ||
    translatingLanguage ||
    applyingImprovement !== null;

  const handleToggleChatMode = () => {
    const next = !chatMode;
    setChatMode(next);
    saveStoredChatMode(next);
  };

  const runInsightsAnalysis = async (params?: {
    message?: string;
    instruction?: string;
    reply?: string;
  }) => {
    const msg = (params?.message ?? clientMessage).trim();
    const instr = (params?.instruction ?? customInstruction).trim();
    const rep = (params?.reply ?? generatedReply).trim();
    if (!msg && !instr && !rep) return;

    const reqId = ++insightsRequestIdRef.current;
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const isRewritePolish = selectedIntent === 'rewrite_polish';
      const result = await analyzeEmailReplyInsights({
        clientMessage: msg,
        customInstruction: instr,
        generatedReply: rep,
        intent: selectedIntent,
        clientName: isRewritePolish ? undefined : activeClientName || undefined,
        projectName: isRewritePolish ? undefined : activeContextProject?.name || undefined,
      });
      if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
      setInsights(result);
    } catch (err) {
      if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
      if (err instanceof GeminiEmailError) {
        setInsightsError(err.message);
      } else {
        setInsightsError('Could not analyze insights right now. Click Refresh to try again.');
      }
    } finally {
      if (!isMountedRef.current || insightsRequestIdRef.current !== reqId) return;
      setInsightsLoading(false);
    }
  };

  const handleWordCountChange = (raw: string) => {
    setWordCountDraft(raw);
    const cleaned = raw.trim();
    if (!cleaned) {
      setTargetWordCount(null);
      saveStoredEmailTargetWords(null);
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed >= MIN_EMAIL_TARGET_WORDS) {
      const normalized = normalizeEmailTargetWords(parsed);
      setTargetWordCount(normalized);
      saveStoredEmailTargetWords(normalized);
    }
  };

  const handleWordCountBlur = () => {
    const cleaned = wordCountDraft.trim();
    if (!cleaned) {
      setTargetWordCount(null);
      setWordCountDraft('');
      saveStoredEmailTargetWords(null);
      return;
    }
    const normalized = normalizeEmailTargetWords(cleaned);
    setTargetWordCount(normalized);
    setWordCountDraft(normalized ? String(normalized) : '');
    saveStoredEmailTargetWords(normalized);
  };

  const handleClearWordCount = () => {
    setTargetWordCount(null);
    setWordCountDraft('');
    saveStoredEmailTargetWords(null);
  };

  const hasAnyClearableContent = Boolean(
    clientMessage ||
      customInstruction ||
      generatedReply ||
      insights ||
      insightsError ||
      errorBanner ||
      insightsLoading
  );

  const handleClearAll = () => {
    insightsRequestIdRef.current += 1;
    setClientMessage('');
    setCustomInstruction('');
    setGeneratedReply('');
    setInsights(null);
    setInsightsLoading(false);
    setInsightsError(null);
    setErrorBanner(null);
    setCopied(false);
  };

  const handleChangeOutputLanguage = async (nextLang: EmailOutputLanguage) => {
    if (nextLang === outputLanguage) return;
    setOutputLanguage(nextLang);
    saveStoredEmailOutputLanguage(nextLang);

    // If a draft is already in the output box, translate/rewrite it immediately into the new language
    if (!generatedReply.trim() || isBusy) return;
    setErrorBanner(null);
    setTranslatingLanguage(true);
    setCopied(false);

    try {
      const translated = await convertEmailReplyLanguage({
        currentReply: generatedReply,
        targetLanguage: nextLang,
        tone,
        chatMode,
        targetWordCount,
        signature,
        clientMessage,
        styleProfile: getStoredUserStyleProfile(),
      });
      if (!isMountedRef.current) return;
      setGeneratedReply(translated);
      lastGeneratedBaselineRef.current = translated;
      lastRecordedCopyTextRef.current = '';
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err instanceof GeminiEmailError) {
        setErrorBanner({
          message: err.message,
          needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
        });
      } else {
        setErrorBanner({
          message: 'Could not switch the reply language right now. Please try again.',
        });
      }
    } finally {
      if (isMountedRef.current) {
        setTranslatingLanguage(false);
      }
    }
  };

  const handleSelectIntent = (intentId: EmailReplyIntent) => {
    setSelectedIntent(intentId);
    if (intentId === 'custom' || intentId === 'rewrite_polish') {
      window.requestAnimationFrame(() => customInputRef.current?.focus());
    }
  };

  const runGeneration = async (isRegenerate = false) => {
    setErrorBanner(null);

    if (selectedIntent === 'rewrite_polish') {
      if (!customInstruction.trim()) {
        setErrorBanner({
          message: 'Paste or type your rough draft below so Gemini can rewrite and polish it.',
        });
        customInputRef.current?.focus();
        return;
      }
    } else if (selectedIntent === 'custom') {
      if (!customInstruction.trim()) {
        setErrorBanner({
          message: 'Add your custom instruction or rough notes below so Gemini knows what to write.',
        });
        customInputRef.current?.focus();
        return;
      }
    } else {
      if (!clientMessage.trim()) {
        setErrorBanner({ message: 'Paste the client email or message first.' });
        return;
      }
    }

    setGenerating(true);
    setCopied(false);

    try {
      const isRewritePolish = selectedIntent === 'rewrite_polish';
      const latestStyle = getStoredUserStyleProfile();
      const clientRecentReplies =
        !isRewritePolish && activeClientId ? getClientRecentReplies(activeClientId) : [];

      const reply = await generateEmailReply({
        clientMessage,
        intent: selectedIntent,
        customInstruction,
        tone,
        chatMode,
        outputLanguage,
        targetWordCount,
        clientId: isRewritePolish ? undefined : activeClientId || undefined,
        clientName: isRewritePolish ? undefined : activeClientName || undefined,
        clientContextNote: isRewritePolish ? undefined : activeClient?.contextNote || undefined,
        projectName: isRewritePolish ? undefined : activeContextProject?.name || undefined,
        projectDeadline: isRewritePolish ? undefined : activeContextProject?.deadline || undefined,
        signature,
        variationHint: isRegenerate,
        styleProfile: latestStyle,
        clientRecentReplies,
      });

      setGeneratedReply(reply);
      lastGeneratedBaselineRef.current = reply;
      lastRecordedCopyTextRef.current = '';

      // Refresh right-side Key Points / Action Needed / Improvements / Suggestions in background
      void runInsightsAnalysis({
        message: clientMessage,
        instruction: customInstruction,
        reply,
      });

      if (!isRewritePolish && activeContextProject) {
        touchProjectActivity(activeContextProject.id);
      }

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

  const handleRefine = async (action: EmailRefineAction) => {
    if (!generatedReply.trim() || isBusy) return;
    setErrorBanner(null);
    setRefiningAction(action);
    setCopied(false);

    try {
      const refined = await refineEmailReply({
        currentReply: generatedReply,
        action,
        tone,
        chatMode,
        outputLanguage,
        targetWordCount: action === 'shorter' ? undefined : targetWordCount,
        signature,
        clientMessage,
        styleProfile: getStoredUserStyleProfile(),
      });
      setGeneratedReply(refined);
      lastGeneratedBaselineRef.current = refined;
      lastRecordedCopyTextRef.current = '';
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        setErrorBanner({
          message: err.message,
          needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
        });
      } else {
        setErrorBanner({
          message: 'Could not refine the reply right now. Please try again.',
        });
      }
    } finally {
      setRefiningAction(null);
    }
  };

  const handleApplyImprovement = async (target: number | 'all') => {
    const allItems = insights?.improvements ?? [];
    if (!generatedReply.trim() || isBusy || allItems.length === 0) return;

    const indicesToApply =
      target === 'all'
        ? allItems
            .map((_, idx) => idx)
            .filter((idx) => !appliedImprovements[idx])
        : [target];

    if (indicesToApply.length === 0) return;

    const improvementsToApply = indicesToApply
      .map((idx) => allItems[idx])
      .filter((text): text is string => Boolean(text && text.trim()));

    if (improvementsToApply.length === 0) return;

    setErrorBanner(null);
    setInsightsError(null);
    setApplyingImprovement(target);
    setCopied(false);

    try {
      const updatedReply = await applyEmailImprovements({
        currentReply: generatedReply,
        improvements: improvementsToApply,
        tone,
        intent: selectedIntent,
        chatMode,
        outputLanguage,
        targetWordCount,
        signature,
        clientMessage: selectedIntent === 'rewrite_polish' ? undefined : clientMessage,
        styleProfile: getStoredUserStyleProfile(),
      });

      if (!isMountedRef.current) return;
      setGeneratedReply(updatedReply);
      lastGeneratedBaselineRef.current = updatedReply;
      lastRecordedCopyTextRef.current = '';
      setAppliedImprovements((prev) => {
        const next = { ...prev };
        for (const idx of indicesToApply) {
          next[idx] = true;
        }
        return next;
      });

      window.requestAnimationFrame(() => {
        outputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      if (!isMountedRef.current) return;
      const msg =
        err instanceof GeminiEmailError
          ? err.message
          : 'Could not apply the improvement right now. Please try again.';
      setInsightsError(msg);
      if (
        err instanceof GeminiEmailError &&
        (err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY')
      ) {
        setErrorBanner({ message: msg, needsApiKey: true });
      }
    } finally {
      if (isMountedRef.current) {
        setApplyingImprovement(null);
      }
    }
  };

  const triggerSilentBackgroundLearning = (profileSnapshot: UserStyleProfile) => {
    if (backgroundLearnInFlightRef.current || !getStoredGeminiApiKey()) return;
    backgroundLearnInFlightRef.current = true;
    void analyzeAndLearnUserStyle(profileSnapshot)
      .then((updated) => {
        setStyleProfile(updated);
      })
      .catch(() => {
        // Silent background call: never interrupt the user on transient errors
      })
      .finally(() => {
        backgroundLearnInFlightRef.current = false;
      });
  };

  const handleCopy = async () => {
    const finalizedText = generatedReply.trim();
    if (!finalizedText) return;

    let copySucceeded = false;
    try {
      await navigator.clipboard.writeText(generatedReply);
      copySucceeded = true;
    } catch {
      // Fallback copy when Clipboard API is restricted
      const el = outputRef.current;
      if (el) {
        el.select();
        document.execCommand('copy');
        copySucceeded = true;
      }
    }

    if (!copySucceeded) return;
    setCopied(true);

    // Prevent double-counting if user clicks Copy multiple times on identical text
    const normalizedFinal = finalizedText.replace(/\s+/g, ' ').trim();
    if (normalizedFinal === lastRecordedCopyTextRef.current) return;
    lastRecordedCopyTextRef.current = normalizedFinal;

    // 1. Save to client-specific continuity memory (last 2 copied replies per Client ID)
    if (selectedIntent !== 'rewrite_polish') {
      if (activeClientId) {
        recordClientCopiedReply({
          clientId: activeClientId,
          projectName: activeContextProject?.name || undefined,
          text: finalizedText,
        });
      }

      if (activeContextProject) {
        touchProjectActivity(activeContextProject.id);
      }
    }

    // 2. Save to self-learning writing style profile and silently analyze every 3rd copy
    const normalizedBaseline = lastGeneratedBaselineRef.current.replace(/\s+/g, ' ').trim();
    const wasEdited = Boolean(normalizedBaseline) && normalizedFinal !== normalizedBaseline;

    const { profile: updatedProfile, shouldAutoLearn } = recordFinalizedReplyForStyle({
      text: finalizedText,
      chatMode,
      wasEdited,
    });
    setStyleProfile(updatedProfile);

    if (shouldAutoLearn) {
      triggerSilentBackgroundLearning(updatedProfile);
    }
  };

  const handlePasteIntoField = async (setter: (value: string) => void) => {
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
      setter(text);
    } catch {
      setErrorBanner({
        message: 'Clipboard access was blocked by the browser. Click inside the box and press Ctrl+V / Cmd+V.',
      });
    }
  };

  const handlePasteClientMessage = () => handlePasteIntoField(setClientMessage);
  const handlePasteCustomInstruction = () => handlePasteIntoField(setCustomInstruction);

  const handleKeyDownShortcut = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isBusy) {
      e.preventDefault();
      void runGeneration(false);
    }
  };

  // Style modal handlers
  const openStyleModal = () => {
    const latest = getStoredUserStyleProfile();
    setStyleProfile(latest);
    setDraftRules([...latest.rules]);
    setNewRuleInput('');
    setStyleModalError(null);
    setConfirmResetStyle(false);
    setStyleModalOpen(true);
  };

  const handleAddDraftRule = () => {
    const cleaned = newRuleInput.trim();
    if (!cleaned || draftRules.length >= MAX_STYLE_RULES) return;
    setDraftRules((prev) => [...prev, cleaned]);
    setNewRuleInput('');
  };

  const handleSaveStyleRules = () => {
    const cleanedRules = draftRules.map((r) => r.trim()).filter(Boolean).slice(0, MAX_STYLE_RULES);
    const updated = saveStoredUserStyleProfile({
      ...styleProfile,
      rules: cleanedRules,
    });
    setStyleProfile(updated);
    setStyleModalOpen(false);
    setConfirmResetStyle(false);
  };

  const handleManualAnalyzeStyle = async () => {
    if (analyzingStyle) return;
    setStyleModalError(null);
    setAnalyzingStyle(true);
    try {
      const updated = await analyzeAndLearnUserStyle(styleProfile);
      setStyleProfile(updated);
      setDraftRules([...updated.rules]);
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        setStyleModalError(err.message);
      } else {
        setStyleModalError('Could not analyze saved replies right now. Please try again.');
      }
    } finally {
      setAnalyzingStyle(false);
    }
  };

  const handleConfirmResetStyle = () => {
    const cleared = resetStoredUserStyleProfile();
    setStyleProfile(cleared);
    setDraftRules([]);
    setNewRuleInput('');
    setStyleModalError(null);
    setConfirmResetStyle(false);
  };

  const copiesUntilNextLearn =
    AUTO_LEARN_EVERY_N_COPIES - (styleProfile.totalCopiedCount % AUTO_LEARN_EVERY_N_COPIES);
  const canAnalyzeInsights = Boolean(
    clientMessage.trim() || customInstruction.trim() || generatedReply.trim()
  );
  const activeLanguageMeta = getEmailOutputLanguageMeta(outputLanguage);
  const actualWordCount = useMemo(() => {
    const trimmed = generatedReply.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).filter(Boolean).length;
  }, [generatedReply]);
  const wordCountStatusClass = useMemo(() => {
    if (!targetWordCount || actualWordCount === 0) {
      return 'text-slate-500 dark:text-cadence-muted';
    }
    const diffRatio = Math.abs(actualWordCount - targetWordCount) / targetWordCount;
    if (diffRatio <= 0.2) {
      return 'text-emerald-700 dark:text-[#34D399]';
    }
    return 'text-amber-700 dark:text-[#F5B942]';
  }, [actualWordCount, targetWordCount]);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header & Context Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
            Email Reply
          </h1>

          {/* Context Indicator */}
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-cadence-muted">
            {selectedProjectId !== 'all' && activeContextProject ? (
              <span className="inline-flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-cadence-text">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeContextProject.color }}
                  aria-hidden="true"
                />
                {activeClientName ? (
                  <>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-cadence-muted">Client: </span>
                      {activeClientName}
                    </span>
                    <span className="text-slate-400 dark:text-cadence-muted" aria-hidden="true">·</span>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-cadence-muted">Project: </span>
                      {activeContextProject.name}
                    </span>
                  </>
                ) : (
                  <span>
                    <span className="font-normal text-slate-500 dark:text-cadence-muted">Project: </span>
                    {activeContextProject.name}
                  </span>
                )}
              </span>
            ) : (
              <>
                <span className="text-slate-500 dark:text-cadence-muted">Project:</span>
                <select
                  aria-label="Select client and project context"
                  value={manualContextProjectId}
                  onChange={(e) => {
                    setManualContextProjectId(e.target.value);
                    setMatchedClientOverrideId('');
                  }}
                  className="h-9 px-3 text-sm font-medium bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan"
                >
                  <option value="">General (no specific project)</option>
                  {selectableProjects.map((proj) => {
                    const cName =
                      (proj.clientId && clientNameById.get(proj.clientId)) || proj.client;
                    return (
                      <option key={proj.id} value={proj.id}>
                        {cName ? `Client: ${cName}  ·  Project: ${proj.name}` : `Project: ${proj.name}`}
                      </option>
                    );
                  })}
                </select>
                {!activeContextProject && activeClientName && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-sky-500/10 dark:bg-cadence-cyan/10 border border-sky-500/30 dark:border-cadence-cyan/35 text-xs font-medium text-sky-700 dark:text-cadence-cyan">
                    <span>Client: {activeClientName}</span>
                    <button
                      type="button"
                      onClick={() => setMatchedClientOverrideId('')}
                      aria-label="Clear matched client context"
                      className="opacity-70 hover:opacity-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </>
            )}
            {selectedIntent === 'rewrite_polish' && (activeContextProject || activeClientName) && (
              <span className="text-xs font-medium text-amber-700 dark:text-[#F5B942]">
                (Not targeted in Rewrite &amp; Polish)
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={isBusy || !hasAnyClearableContent}
            onClick={handleClearAll}
            title="Clear client message, instructions, generated reply, and insights"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-300 hover:border-red-300 dark:hover:border-red-500/35 border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white dark:disabled:hover:bg-cadence-card disabled:hover:text-slate-700 dark:disabled:hover:text-cadence-text disabled:hover:border-slate-300 dark:disabled:hover:border-cadence-border"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Clear All</span>
          </button>
          <button
            type="button"
            onClick={openStyleModal}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-100 dark:hover:bg-cadence-panel border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-cadence-cyan" />
            <span>View / Edit Learned Style</span>
            {styleProfile.rules.length > 0 && (
              <span className="ml-0.5 text-[12.5px] font-mono tabular-nums text-sky-600 dark:text-cadence-cyan">
                ({styleProfile.rules.length})
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace: Composer + Generated Reply (left) & Insights Panel (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_370px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          {/* Main Composer Card */}
          <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 space-y-4">
        {/* Incoming Client Message */}
        <div>
          <div className="flex items-center justify-between mb-2 gap-2">
            <label
              htmlFor="client-email-input"
              className="text-sm font-medium text-slate-800 dark:text-cadence-text"
            >
              {selectedIntent === 'rewrite_polish' || selectedIntent === 'custom'
                ? 'Client Email or Message (Optional)'
                : 'Client Email or Message'}
            </label>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handlePasteClientMessage()}
                className="h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg rounded-lg transition-colors"
              >
                <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-cadence-muted" />
                <span>Paste</span>
              </button>
            </div>
          </div>
          <textarea
            id="client-email-input"
            ref={clientMessageRef}
            dir="auto"
            rows={4}
            value={clientMessage}
            onChange={(e) => setClientMessage(e.target.value)}
            onKeyDown={handleKeyDownShortcut}
            placeholder="Paste the client's email or message thread here (any language)..."
            className="w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/70 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan transition-colors"
          />
        </div>

        {/* Quick Reply Intent Selector */}
        <div className="space-y-4">
          <div
            className="flex flex-wrap items-center gap-2"
            role="radiogroup"
            aria-label="Quick reply intent"
          >
            {EMAIL_INTENT_OPTIONS.map((opt) => {
              const isSelected = selectedIntent === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleSelectIntent(opt.id)}
                  className={`h-9 px-3.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-sky-50 dark:bg-cadence-cyan/15 text-sky-700 dark:text-cadence-cyan border-sky-500/70 dark:border-cadence-cyan/60'
                      : 'bg-slate-50 dark:bg-cadence-panel text-slate-700 dark:text-cadence-muted border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-text'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Expandable Multi-Line Custom Instruction / Rewrite & Polish Draft Box */}
          <div>
            <div className="flex items-center justify-between mb-2 gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <label
                  htmlFor="custom-draft-input"
                  className="text-sm font-medium text-slate-700 dark:text-cadence-text"
                >
                  {selectedIntent === 'rewrite_polish'
                    ? 'Rough Draft to Rewrite & Polish'
                    : selectedIntent === 'custom'
                      ? 'Custom Instruction or Rough Notes'
                      : 'Additional Instructions (Optional)'}
                </label>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-slate-200 dark:border-cadence-border bg-slate-100/80 dark:bg-cadence-panel font-mono text-[10.5px] font-medium text-slate-600 dark:text-cadence-cyan whitespace-nowrap">
                  <Globe className="w-3 h-3 shrink-0" />
                  <span>Any language · বাংলা / EN</span>
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePasteCustomInstruction()}
                  className="h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg rounded-lg transition-colors"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-cadence-muted" />
                  <span>Paste</span>
                </button>
              </div>
            </div>
            <textarea
              id="custom-draft-input"
              ref={customInputRef}
              dir="auto"
              rows={3}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              onKeyDown={handleKeyDownShortcut}
              aria-label="Custom reply instructions or rough draft in any language"
              placeholder={
                selectedIntent === 'rewrite_polish'
                  ? 'Paste or type your rough draft in any language (e.g., Bangla, English, Banglish) to translate and polish...'
                  : 'Type instructions or rough notes in any language (e.g., বাংলায় বা English-এ লিখুন)...'
              }
              className={`w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/70 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan transition-colors ${
                selectedIntent === 'custom' || selectedIntent === 'rewrite_polish'
                  ? 'border-sky-500/70 dark:border-cadence-cyan/60'
                  : 'border-slate-300 dark:border-cadence-border'
              }`}
            />
          </div>
        </div>

        {/* Bottom Controls: Subtle Tone Toggle + Chat Mode Switch + Primary Generate Button */}
        <div className="pt-1 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border rounded-lg"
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
                    className={`h-9 px-3.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-xs border border-slate-200/80 dark:border-cadence-cyan/35'
                        : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Subtle Chat Mode Toggle Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={chatMode}
              onClick={handleToggleChatMode}
              className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text transition-colors select-none"
              title="Omit greeting and sign-off for Fiverr, Upwork, or Teams chats"
            >
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                  chatMode
                    ? 'bg-cadence-action border-cadence-action'
                    : 'bg-slate-200 dark:bg-cadence-bg border-slate-300 dark:border-cadence-border'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                    chatMode ? 'translate-x-[18px]' : 'translate-x-[2px]'
                  }`}
                />
              </span>
              <span className={chatMode ? 'text-slate-900 dark:text-cadence-text font-medium' : ''}>
                Chat Mode (No Greeting/Sign-off)
              </span>
            </button>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void runGeneration(false)}
            className="h-10 px-5 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
            className="flex items-start justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-red-50/80 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 text-[12.5px] text-red-700 dark:text-red-300"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="leading-[1.55]">{errorBanner.message}</p>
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

      {/* Generated Output Card (always visible with language selector & quick refine actions below) */}
      <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
              Generated Reply
            </span>
            <span className="text-[12.5px] font-mono text-slate-500 dark:text-cadence-muted truncate">
              {chatMode ? '· Chat Mode' : `· Sign-off: ${signature}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Target Output Length (Words) Control */}
            <div
              className="h-9 inline-flex items-center gap-1.5 pl-2.5 pr-1.5 bg-white dark:bg-cadence-card border border-slate-300 dark:border-cadence-border rounded-lg focus-within:ring-2 focus-within:ring-cadence-cyan/25 focus-within:border-cadence-cyan transition-colors"
              title="Set target output length in words (leave empty for Auto)"
            >
              <span className="text-[12px] font-medium text-slate-500 dark:text-cadence-muted whitespace-nowrap">
                Words
              </span>
              <input
                type="number"
                inputMode="numeric"
                list="email-word-length-presets"
                min={MIN_EMAIL_TARGET_WORDS}
                max={MAX_EMAIL_TARGET_WORDS}
                step={10}
                value={wordCountDraft}
                disabled={isBusy}
                onChange={(e) => handleWordCountChange(e.target.value)}
                onBlur={handleWordCountBlur}
                placeholder="Auto"
                aria-label="Target output length in words"
                className="w-16 h-7 px-1.5 text-sm font-mono tabular-nums text-slate-900 dark:text-cadence-text placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 bg-slate-50/80 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border rounded-[4px] focus:outline-none disabled:opacity-50"
              />
              <datalist id="email-word-length-presets">
                {EMAIL_WORD_LENGTH_PRESETS.map((preset) => (
                  <option key={preset} value={preset} />
                ))}
              </datalist>
              {wordCountDraft && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleClearWordCount}
                  aria-label="Reset target word count to Auto"
                  title="Reset to Auto"
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-cadence-text rounded disabled:opacity-40"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Output Language Dropdown */}
            <div className="relative inline-flex items-center">
              <Globe
                className={`w-3.5 h-3.5 absolute left-2.5 pointer-events-none ${
                  translatingLanguage
                    ? 'text-sky-500 dark:text-cadence-cyan animate-pulse'
                    : 'text-slate-500 dark:text-cadence-cyan'
                }`}
                aria-hidden="true"
              />
              <select
                aria-label="Generated reply output language"
                value={outputLanguage}
                disabled={isBusy}
                onChange={(e) =>
                  void handleChangeOutputLanguage(e.target.value as EmailOutputLanguage)
                }
                title={`Reply language: ${activeLanguageMeta.label}`}
                className="h-9 pl-8 pr-7 text-sm font-medium bg-white dark:bg-cadence-card text-slate-800 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan disabled:opacity-50 cursor-pointer transition-colors"
              >
                {EMAIL_OUTPUT_LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang.id} value={lang.id}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={
                isBusy ||
                (selectedIntent === 'rewrite_polish' || selectedIntent === 'custom'
                  ? !customInstruction.trim()
                  : !clientMessage.trim())
              }
              onClick={() => void runGeneration(true)}
              title="Regenerate reply"
              aria-label="Regenerate reply"
              className="h-9 w-9 inline-flex items-center justify-center text-slate-600 dark:text-cadence-text hover:text-slate-900 dark:hover:text-cadence-cyan border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-card hover:bg-slate-100 dark:hover:bg-cadence-bg disabled:opacity-40 rounded-lg transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              disabled={isBusy || !generatedReply.trim()}
              onClick={() => void handleCopy()}
              className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap disabled:opacity-40 ${
                copied
                  ? 'bg-emerald-50 dark:bg-cadence-success/15 text-emerald-700 dark:text-cadence-success border-emerald-300 dark:border-cadence-success/40'
                  : 'bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-cyan'
              }`}
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {generating && !generatedReply ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-cadence-muted">
              <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-cadence-cyan" />
              <span>Drafting reply in {activeLanguageMeta.label}...</span>
            </div>
          ) : (
            <div className="relative">
              <textarea
                ref={outputRef}
                dir="auto"
                rows={5}
                value={generatedReply}
                onChange={(e) => setGeneratedReply(e.target.value)}
                disabled={
                  refiningAction !== null ||
                  translatingLanguage ||
                  applyingImprovement !== null
                }
                placeholder={`Your generated reply in ${activeLanguageMeta.label} will appear here — or paste any draft to refine it directly.`}
                aria-label="Generated email reply"
                className="w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan disabled:opacity-60 transition-colors"
              />
              {(translatingLanguage || applyingImprovement !== null) && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-white/70 dark:bg-cadence-bg/75 backdrop-blur-[1px] text-sm font-medium text-sky-700 dark:text-cadence-cyan">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>
                    {applyingImprovement !== null
                      ? applyingImprovement === 'all'
                        ? 'Applying improvements...'
                        : 'Applying improvement...'
                      : `Converting to ${activeLanguageMeta.label}...`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Quick Tone & Length Adjusters + Live Word Count */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-medium text-slate-500 dark:text-cadence-muted mr-1">
                Quick refine:
              </span>
              {EMAIL_REFINE_OPTIONS.map((opt) => {
                const isThisRefining = refiningAction === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isBusy || !generatedReply.trim()}
                    onClick={() => void handleRefine(opt.id)}
                    className={`h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                      isThisRefining
                        ? 'bg-sky-50 dark:bg-cadence-cyan/15 text-sky-700 dark:text-cadence-cyan border-sky-400 dark:border-cadence-cyan/50'
                        : 'bg-slate-50 dark:bg-cadence-panel text-slate-700 dark:text-cadence-muted border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-text'
                    }`}
                  >
                    {isThisRefining && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    )}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <span
              className={`font-mono text-[12px] tabular-nums whitespace-nowrap ${wordCountStatusClass}`}
              title={
                targetWordCount
                  ? `Current word count vs. target (~${targetWordCount} words)`
                  : 'Current word count'
              }
            >
              {targetWordCount
                ? `${actualWordCount} / ${targetWordCount} words`
                : `${actualWordCount} ${actualWordCount === 1 ? 'word' : 'words'}`}
            </span>
          </div>
        </div>
      </div>
        </div>

        {/* Right Side Panel: Key Points, Action Needed, Improvements & Suggestions */}
        <aside
          aria-label="Reply insights panel"
          className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden lg:sticky lg:top-4"
        >
          <div className="px-4 py-3 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 shrink-0 text-sky-600 dark:text-cadence-cyan" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text truncate">
                Reply Insights
              </h2>
              <span className="px-1.5 py-0.5 rounded-[4px] border border-slate-200 dark:border-cadence-border bg-slate-100/80 dark:bg-cadence-card font-mono text-[10px] font-medium text-slate-600 dark:text-cadence-cyan whitespace-nowrap shrink-0">
                EN + বাংলা
              </span>
            </div>
            <button
              type="button"
              disabled={!canAnalyzeInsights || insightsLoading}
              onClick={() => void runInsightsAnalysis()}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-card hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-sky-700 dark:hover:text-cadence-cyan disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
              title="Extract Key Points, Action Needed, Improvements & Suggestions"
            >
              {insightsLoading ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span>Analyzing</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3 h-3 shrink-0" />
                  <span>{insights ? 'Refresh' : 'Analyze'}</span>
                </>
              )}
            </button>
          </div>

          <div className="p-4 space-y-4">
            {insightsError && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50/80 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 text-[12px] text-red-700 dark:text-red-300"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="leading-snug">{insightsError}</span>
              </div>
            )}

            {insightsLoading && !insights ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-center text-[12.5px] text-slate-500 dark:text-cadence-muted">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-cadence-cyan" />
                <span>Extracting key points, actions &amp; suggestions...</span>
              </div>
            ) : (
              <>
                {(
                  [
                    {
                      key: 'keyPoints',
                      title: 'Key Points',
                      icon: Target,
                      accentText: 'text-sky-700 dark:text-[#42D5F5]',
                      dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                      borderTint: 'border-sky-200/70 dark:border-[#42D5F5]/20',
                      bgTint: 'bg-sky-50/50 dark:bg-[#42D5F5]/[0.05]',
                      emptyText: 'Core facts, dates, and requests will appear here.',
                      items: insights?.keyPoints ?? [],
                    },
                    {
                      key: 'actionNeeded',
                      title: 'Action Needed',
                      icon: ListChecks,
                      accentText: 'text-amber-700 dark:text-[#F5B942]',
                      dotClass: 'bg-amber-500 dark:bg-[#F5B942]',
                      borderTint: 'border-amber-200/70 dark:border-[#F5B942]/20',
                      bgTint: 'bg-amber-50/50 dark:bg-[#F5B942]/[0.05]',
                      emptyText: 'Deliverables, approvals, or follow-ups required.',
                      items: insights?.actionNeeded ?? [],
                    },
                    {
                      key: 'improvements',
                      title: 'Improvements',
                      icon: Wand2,
                      accentText: 'text-emerald-700 dark:text-[#34D399]',
                      dotClass: 'bg-emerald-500 dark:bg-[#34D399]',
                      borderTint: 'border-emerald-200/70 dark:border-[#34D399]/20',
                      bgTint: 'bg-emerald-50/50 dark:bg-[#34D399]/[0.05]',
                      emptyText: 'Clarity, tone, and missing-detail polish tips.',
                      items: insights?.improvements ?? [],
                    },
                    {
                      key: 'suggestions',
                      title: 'Suggestions',
                      icon: Lightbulb,
                      accentText: 'text-indigo-700 dark:text-indigo-300',
                      dotClass: 'bg-indigo-500 dark:bg-indigo-400',
                      borderTint: 'border-indigo-200/70 dark:border-indigo-400/20',
                      bgTint: 'bg-indigo-50/50 dark:bg-indigo-400/[0.05]',
                      emptyText: 'Helpful follow-up ideas and proactive replies.',
                      items: insights?.suggestions ?? [],
                    },
                  ] as const
                ).map((section) => {
                  const Icon = section.icon;
                  const isImprovements = section.key === 'improvements';
                  const hasUnappliedImprovement =
                    isImprovements &&
                    section.items.some((_, idx) => !appliedImprovements[idx]);
                  const canApplyReply = Boolean(generatedReply.trim());
                  return (
                    <section
                      key={section.key}
                      className={`rounded-lg border p-3 ${section.borderTint} ${section.bgTint}`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] ${section.accentText}`}>
                          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{section.title}</span>
                          {section.items.length > 0 && (
                            <span className="font-mono text-[10.5px] font-normal tabular-nums text-slate-500 dark:text-cadence-muted">
                              {section.items.length}
                            </span>
                          )}
                        </div>
                        {isImprovements && section.items.length > 0 && (
                          hasUnappliedImprovement ? (
                            <button
                              type="button"
                              disabled={isBusy || !canApplyReply}
                              onClick={() => void handleApplyImprovement('all')}
                              title={
                                canApplyReply
                                  ? 'Agree and apply all remaining improvements to the generated reply'
                                  : 'Generate a reply first to apply improvements'
                              }
                              className="h-6 px-2 inline-flex items-center gap-1 text-[11px] font-medium rounded-md border border-emerald-300 dark:border-[#34D399]/35 bg-white dark:bg-cadence-card text-emerald-700 dark:text-[#34D399] hover:bg-emerald-50 dark:hover:bg-[#34D399]/15 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                            >
                              {applyingImprovement === 'all' ? (
                                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                              ) : (
                                <Check className="w-3 h-3 shrink-0" />
                              )}
                              <span>Apply All</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-[#34D399] whitespace-nowrap shrink-0">
                              <Check className="w-3 h-3 shrink-0" />
                              <span>All applied</span>
                            </span>
                          )
                        )}
                      </div>

                      {section.items.length === 0 ? (
                        <p className="text-[12px] leading-relaxed text-slate-500 dark:text-cadence-muted/80">
                          {section.emptyText}
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {section.items.map((item, idx) => {
                            const isApplied = isImprovements && Boolean(appliedImprovements[idx]);
                            const isApplyingThis =
                              isImprovements &&
                              (applyingImprovement === idx ||
                                (applyingImprovement === 'all' && !appliedImprovements[idx]));
                            return (
                              <li
                                key={`${section.key}-${idx}`}
                                className="flex items-start justify-between gap-2 text-[12.5px] leading-[1.45] text-slate-700 dark:text-cadence-text"
                              >
                                <div className="flex items-start gap-2 min-w-0">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 mt-[6px] ${section.dotClass}`}
                                    aria-hidden="true"
                                  />
                                  <span dir="auto" className={isApplied ? 'opacity-75' : ''}>
                                    {item}
                                  </span>
                                </div>
                                {isImprovements && (
                                  <button
                                    type="button"
                                    disabled={isBusy || !canApplyReply || isApplied}
                                    onClick={() => void handleApplyImprovement(idx)}
                                    title={
                                      isApplied
                                        ? 'Applied to the generated reply'
                                        : canApplyReply
                                          ? 'Agree and apply this improvement to the generated reply'
                                          : 'Generate a reply first to apply this improvement'
                                    }
                                    className={`h-6 px-2 mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                                      isApplied
                                        ? 'border-emerald-300/70 dark:border-[#34D399]/30 bg-emerald-100/70 dark:bg-[#34D399]/15 text-emerald-800 dark:text-[#34D399] cursor-default'
                                        : 'border-emerald-300 dark:border-[#34D399]/35 bg-white dark:bg-cadence-card text-emerald-700 dark:text-[#34D399] hover:bg-emerald-50 dark:hover:bg-[#34D399]/15 disabled:opacity-45 disabled:cursor-not-allowed'
                                    }`}
                                  >
                                    {isApplyingThis ? (
                                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                                    ) : (
                                      <Check className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>{isApplied ? 'Applied' : 'Apply'}</span>
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </>
            )}

            {!insights && !insightsLoading && (
              <p className="text-[11.5px] leading-snug text-slate-400 dark:text-cadence-muted/80 text-center">
                Insights update automatically when you generate a reply, or click{' '}
                <span className="font-medium text-slate-600 dark:text-cadence-text">Analyze</span>{' '}
                anytime.
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* View / Edit Learned Style Modal */}
      {styleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setStyleModalOpen(false);
              setConfirmResetStyle(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="learned-style-modal-title"
            className="w-full max-w-xl max-h-[85vh] flex flex-col bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Modal Header */}
            <div className="px-5 py-4 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2
                  id="learned-style-modal-title"
                  className="text-sm font-semibold text-slate-900 dark:text-cadence-text"
                >
                  Learned Writing Style
                </h2>
                <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-cadence-muted">
                  Automatically learns from your edited &amp; copied replies every {AUTO_LEARN_EVERY_N_COPIES} copies
                  {styleProfile.totalCopiedCount > 0
                    ? ` · ${copiesUntilNextLearn} ${copiesUntilNextLearn === 1 ? 'copy' : 'copies'} until next update`
                    : ''}
                  .
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStyleModalOpen(false);
                  setConfirmResetStyle(false);
                }}
                aria-label="Close learned style editor"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-cadence-muted dark:hover:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-card rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-5">
              {styleModalError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-50/80 dark:bg-red-500/10 border border-red-200/80 dark:border-red-500/25 text-[12.5px] text-red-700 dark:text-red-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{styleModalError}</span>
                </div>
              )}

              {/* Editable Style Rules */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-slate-700 dark:text-cadence-text">
                    Personal Style Rules ({draftRules.length}/{MAX_STYLE_RULES})
                  </span>
                  {styleProfile.recentExamples.length > 0 && hasApiKey && (
                    <button
                      type="button"
                      disabled={analyzingStyle}
                      onClick={() => void handleManualAnalyzeStyle()}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-600 dark:text-cadence-cyan hover:text-sky-700 dark:hover:text-sky-300 disabled:opacity-50 transition-colors"
                    >
                      {analyzingStyle ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>{analyzingStyle ? 'Analyzing...' : 'Refresh from Examples'}</span>
                    </button>
                  )}
                </div>

                {draftRules.length === 0 ? (
                  <div className="px-3.5 py-4 rounded-lg bg-slate-50/70 dark:bg-cadence-bg border border-dashed border-slate-200 dark:border-cadence-border text-[12.5px] text-slate-500 dark:text-cadence-muted leading-[1.55]">
                    No style rules learned yet. Edit and copy a few replies—Cadence will silently
                    extract your personal rules, or add your own below.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {draftRules.map((rule, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="w-5 text-right text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          maxLength={220}
                          value={rule}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftRules((prev) =>
                              prev.map((item, i) => (i === idx ? val : item))
                            );
                          }}
                          aria-label={`Style rule ${idx + 1}`}
                          className="flex-1 min-w-0 h-8 px-2.5 text-sm bg-slate-50/70 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-md focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDraftRules((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove rule ${idx + 1}`}
                          className="h-8 w-8 inline-flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {draftRules.length < MAX_STYLE_RULES && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      maxLength={220}
                      value={newRuleInput}
                      onChange={(e) => setNewRuleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDraftRule();
                        }
                      }}
                      placeholder="Add a rule (e.g., Keep paragraphs to 1–2 short sentences)..."
                      className="flex-1 min-w-0 h-8 px-3 text-sm bg-slate-50/70 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-200 dark:border-cadence-border rounded-md focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan"
                    />
                    <button
                      type="button"
                      disabled={!newRuleInput.trim()}
                      onClick={handleAddDraftRule}
                      className="h-9 px-3 inline-flex items-center gap-1 text-sm font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg disabled:opacity-40 rounded-lg transition-colors shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Recent Finalized Examples Preview */}
              <div className="space-y-2">
                <span className="text-[12.5px] font-medium text-slate-700 dark:text-cadence-text">
                  Recent Finalized Examples ({styleProfile.recentExamples.length}/3)
                </span>
                {styleProfile.recentExamples.length === 0 ? (
                  <p className="text-[12.5px] text-slate-400 dark:text-cadence-muted">
                    Your last 3 copied replies will be saved here locally to match your exact voice.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {styleProfile.recentExamples.map((ex, idx) => (
                      <div
                        key={`${ex.copiedAt}-${idx}`}
                        className="p-3 rounded-lg bg-slate-50/70 dark:bg-cadence-bg border border-slate-200/80 dark:border-cadence-border space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12.5px] font-mono text-slate-400 dark:text-cadence-muted">
                          <span>
                            Example {idx + 1}
                            {ex.wasEdited ? ' · Edited by you' : ''}
                            {ex.chatMode ? ' · Chat Mode' : ''}
                          </span>
                        </div>
                        <p className="text-sm text-slate-600 dark:text-cadence-muted whitespace-pre-line line-clamp-4 leading-[1.55]">
                          {ex.text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200/80 dark:border-cadence-border flex flex-wrap items-center justify-between gap-3 shrink-0 bg-slate-50/50 dark:bg-cadence-panel">
              {!confirmResetStyle ? (
                <button
                  type="button"
                  disabled={
                    styleProfile.rules.length === 0 &&
                    styleProfile.recentExamples.length === 0 &&
                    draftRules.length === 0
                  }
                  onClick={() => setConfirmResetStyle(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-medium text-slate-500 dark:text-cadence-muted hover:text-red-600 dark:hover:text-red-400 disabled:opacity-35 rounded-md transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Style</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                    Clear all learned rules &amp; examples?
                  </span>
                  <button
                    type="button"
                    onClick={handleConfirmResetStyle}
                    className="h-7 px-2.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded-md transition-colors"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetStyle(false)}
                    className="h-7 px-2 text-sm text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text"
                  >
                    Cancel
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    setStyleModalOpen(false);
                    setConfirmResetStyle(false);
                  }}
                  className="h-9 px-3.5 text-sm font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-card hover:bg-slate-100 dark:hover:bg-cadence-bg rounded-lg transition-colors"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleSaveStyleRules}
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
