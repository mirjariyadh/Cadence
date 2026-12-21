import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  analyzeAndLearnUserStyle,
  AUTO_LEARN_EVERY_N_COPIES,
  EMAIL_INTENT_OPTIONS,
  EMAIL_REFINE_OPTIONS,
  EMAIL_TONE_OPTIONS,
  GeminiEmailError,
  generateEmailReply,
  getClientRecentReplies,
  getStoredChatMode,
  getStoredEmailSignature,
  getStoredGeminiApiKey,
  getStoredUserStyleProfile,
  MAX_STYLE_RULES,
  recordClientCopiedReply,
  recordFinalizedReplyForStyle,
  refineEmailReply,
  resetStoredUserStyleProfile,
  saveStoredChatMode,
  saveStoredUserStyleProfile,
  type EmailRefineAction,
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

  const [manualContextProjectId, setManualContextProjectId] = useState<string>('');
  const [matchedClientOverrideId, setMatchedClientOverrideId] = useState<string>('');
  const [clientMessage, setClientMessage] = useState('');
  const [selectedIntent, setSelectedIntent] = useState<EmailReplyIntent>('agree');
  const [customInstruction, setCustomInstruction] = useState('');
  const [tone, setTone] = useState<EmailReplyTone>('professional_polite');
  const [chatMode, setChatMode] = useState<boolean>(() => getStoredChatMode());

  const [generatedReply, setGeneratedReply] = useState('');
  const [generating, setGenerating] = useState(false);
  const [refiningAction, setRefiningAction] = useState<EmailRefineAction | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);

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
  const latestContextRef = useRef({
    clients,
    projects,
    selectedIntent,
    tone,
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

  const isBusy = generating || refiningAction !== null;

  const handleToggleChatMode = () => {
    setChatMode((prev) => {
      const next = !prev;
      saveStoredChatMode(next);
      return next;
    });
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
      const latestStyle = getStoredUserStyleProfile();
      const clientRecentReplies = activeClientId ? getClientRecentReplies(activeClientId) : [];

      const reply = await generateEmailReply({
        clientMessage,
        intent: selectedIntent,
        customInstruction,
        tone,
        chatMode,
        clientId: activeClientId || undefined,
        clientName: activeClientName || undefined,
        clientContextNote: activeClient?.contextNote || undefined,
        projectName: activeContextProject?.name || undefined,
        projectDeadline: activeContextProject?.deadline || undefined,
        signature,
        variationHint: isRegenerate,
        styleProfile: latestStyle,
        clientRecentReplies,
      });

      setGeneratedReply(reply);
      lastGeneratedBaselineRef.current = reply;
      lastRecordedCopyTextRef.current = '';

      if (activeContextProject) {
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

  return (
    <div className="max-w-4xl mx-auto space-y-5">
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
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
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
              {clientMessage && (
                <button
                  type="button"
                  onClick={() => {
                    setClientMessage('');
                    setErrorBanner(null);
                  }}
                  className="h-8 px-3 text-sm font-medium text-slate-600 dark:text-cadence-muted border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-text rounded-lg transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <textarea
            id="client-email-input"
            ref={clientMessageRef}
            rows={4}
            value={clientMessage}
            onChange={(e) => setClientMessage(e.target.value)}
            onKeyDown={handleKeyDownShortcut}
            placeholder="Paste the client's email or message thread here..."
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
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePasteCustomInstruction()}
                  className="h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg rounded-lg transition-colors"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-cadence-muted" />
                  <span>Paste</span>
                </button>
                {customInstruction && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomInstruction('');
                      setErrorBanner(null);
                    }}
                    className="h-8 px-3 text-sm font-medium text-slate-600 dark:text-cadence-muted border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-text rounded-lg transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <textarea
              id="custom-draft-input"
              ref={customInputRef}
              rows={3}
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              onKeyDown={handleKeyDownShortcut}
              aria-label="Custom reply instructions or rough draft"
              placeholder={
                selectedIntent === 'rewrite_polish'
                  ? 'Paste or type your rough email/message draft here to fix grammar, clarity, and tone...'
                  : 'Type your instruction or rough notes for how to reply...'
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

      {/* Generated Output Card (always visible with quick refine actions below) */}
      <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
              Generated Reply
            </span>
            <span className="text-[12.5px] font-mono text-slate-500 dark:text-cadence-muted truncate">
              {chatMode ? '· Chat Mode' : `· Sign-off: ${signature}`}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
              <span>Drafting reply...</span>
            </div>
          ) : (
            <textarea
              ref={outputRef}
              rows={5}
              value={generatedReply}
              onChange={(e) => setGeneratedReply(e.target.value)}
              disabled={refiningAction !== null}
              placeholder="Your generated reply will appear here — or paste any draft to refine it directly."
              aria-label="Generated email reply"
              className="w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan disabled:opacity-65 transition-colors"
            />
          )}

          {/* Quick Tone & Length Adjusters */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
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
        </div>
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
