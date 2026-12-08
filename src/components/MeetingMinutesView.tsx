import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatTimerClock } from '../lib/formatters';
import { GeminiEmailError, getStoredGeminiApiKey } from '../lib/geminiEmailService';
import {
  deleteMeetingMinutesRecord,
  formatTranscriptAndMinutesForCopy,
  generateMeetingMinutes,
  getStoredMeetingMinutes,
  MEETING_MINUTES_UPDATED_EVENT,
  saveMeetingMinutesRecord,
  transcribeAudioChunk,
  type GeneratedMeetingMinutes,
  type MeetingActionItem,
} from '../lib/geminiMeetingService';
import type { SavedMeetingMinutesRecord } from '../types/models';
import {
  startLiveAudioCapture,
  type AudioCaptureSourceMode,
  type LiveAudioCaptureSession,
} from '../lib/liveAudioEngine';

interface MeetingMinutesViewProps {
  selectedProjectId: string | 'all';
  onOpenSettings: () => void;
}

const SLICE_SECONDS = 20;

const SOURCE_MODE_LABEL: Record<AudioCaptureSourceMode, string> = {
  system_and_mic: 'System Audio + Mic',
  mic_only: 'Microphone Only',
  system_only: 'System Audio Only',
};

export function MeetingMinutesView({
  selectedProjectId,
  onOpenSettings,
}: MeetingMinutesViewProps) {
  const { clients, projects, createTask } = useWorkspace();

  const [manualProjectId, setManualProjectId] = useState<string>('');
  const [hasApiKey, setHasApiKey] = useState<boolean>(() => Boolean(getStoredGeminiApiKey()));

  // Live capture state (strictly in-memory; no audio persisted)
  const [isListening, setIsListening] = useState(false);
  const [startingCapture, setStartingCapture] = useState(false);
  const [stoppingAndSummarizing, setStoppingAndSummarizing] = useState(false);
  const [generatingMinutes, setGeneratingMinutes] = useState(false);
  const [sourceMode, setSourceMode] = useState<AudioCaptureSourceMode | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [inFlightChunks, setInFlightChunks] = useState(0);

  // Transcript & structured output state
  const [transcript, setTranscript] = useState('');
  const [minutes, setMinutes] = useState<GeneratedMeetingMinutes | null>(null);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);
  const [savedMinutesList, setSavedMinutesList] = useState<SavedMeetingMinutesRecord[]>(() =>
    getStoredMeetingMinutes()
  );
  const [addedActionIds, setAddedActionIds] = useState<Record<string, boolean>>({});
  const [copiedAll, setCopiedAll] = useState(false);

  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    needsApiKey?: boolean;
  } | null>(null);

  const captureSessionRef = useRef<LiveAudioCaptureSession | null>(null);
  const transcriptRef = useRef<string>('');
  transcriptRef.current = transcript;

  // Serialized transcription queue so 20s slices append strictly in chronological order
  const transcribeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const transcriptScrollRef = useRef<HTMLTextAreaElement | null>(null);
  const minutesSectionRef = useRef<HTMLDivElement | null>(null);

  // Sync API key and saved meeting minutes when Settings/backup restores or updates localStorage
  useEffect(() => {
    const syncKey = () => {
      const exists = Boolean(getStoredGeminiApiKey());
      setHasApiKey(exists);
      if (exists) {
        setErrorBanner((prev) => (prev?.needsApiKey ? null : prev));
      }
    };
    const syncSavedMinutes = () => {
      setSavedMinutesList(getStoredMeetingMinutes());
    };
    window.addEventListener('cadence:email-settings-updated', syncKey);
    window.addEventListener(MEETING_MINUTES_UPDATED_EVENT, syncSavedMinutes);
    window.addEventListener('storage', syncKey);
    window.addEventListener('storage', syncSavedMinutes);
    return () => {
      window.removeEventListener('cadence:email-settings-updated', syncKey);
      window.removeEventListener(MEETING_MINUTES_UPDATED_EVENT, syncSavedMinutes);
      window.removeEventListener('storage', syncKey);
      window.removeEventListener('storage', syncSavedMinutes);
    };
  }, []);

  // Ensure all live audio streams and AudioContext are released if user switches tabs
  useEffect(() => {
    return () => {
      if (captureSessionRef.current) {
        captureSessionRef.current.stopAndFlush();
        captureSessionRef.current = null;
      }
    };
  }, []);

  // Live 1-second session timer while actively listening
  useEffect(() => {
    if (!isListening) return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isListening]);

  // Auto-scroll live transcript feed to the bottom as new dialogue arrives
  useEffect(() => {
    if (!isListening && inFlightChunks === 0) return;
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [transcript, isListening, inFlightChunks]);

  // Auto-clear "Copied!" confirmation after 2 seconds
  useEffect(() => {
    if (!copiedAll) return;
    const timeout = window.setTimeout(() => setCopiedAll(false), 2000);
    return () => window.clearTimeout(timeout);
  }, [copiedAll]);

  // Clear manual dropdown selection if project is deleted
  useEffect(() => {
    if (manualProjectId && !projects.some((p) => p.id === manualProjectId)) {
      setManualProjectId('');
    }
  }, [projects, manualProjectId]);

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      map.set(c.id, c.name);
    }
    return map;
  }, [clients]);

  const activeProject = useMemo(() => {
    const targetId = selectedProjectId !== 'all' ? selectedProjectId : manualProjectId;
    if (!targetId) return null;
    return projects.find((p) => p.id === targetId) || null;
  }, [selectedProjectId, manualProjectId, projects]);

  const activeClientName = useMemo(() => {
    if (!activeProject) return '';
    if (activeProject.clientId && clientNameById.has(activeProject.clientId)) {
      return clientNameById.get(activeProject.clientId)!;
    }
    return activeProject.client || '';
  }, [activeProject, clientNameById]);

  const selectableProjects = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active');
    const archived = projects.filter((p) => p.status === 'archived');
    return [...active, ...archived];
  }, [projects]);

  const scopedSavedMinutes = useMemo(() => {
    if (!activeProject) return savedMinutesList;
    return savedMinutesList.filter((item) => item.projectId === activeProject.id);
  }, [savedMinutesList, activeProject]);

  const enqueueAudioChunkTranscription = (blob: Blob) => {
    setInFlightChunks((n) => n + 1);

    const runChunk = async () => {
      try {
        const text = await transcribeAudioChunk({
          blob,
          previousContext: transcriptRef.current,
          clientName: activeClientName || undefined,
          projectName: activeProject?.name || undefined,
        });

        if (text) {
          setTranscript((prev) => {
            const trimmedPrev = prev.trimEnd();
            const next = trimmedPrev ? `${trimmedPrev}\n${text}` : text;
            transcriptRef.current = next;
            return next;
          });
        }
      } catch (err) {
        if (err instanceof GeminiEmailError) {
          setErrorBanner({
            message: err.message,
            needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
          });
        } else {
          setErrorBanner({
            message: 'A 20-second audio slice could not be transcribed. Live listening will continue.',
          });
        }
      } finally {
        setInFlightChunks((n) => Math.max(0, n - 1));
      }
    };

    transcribeQueueRef.current = transcribeQueueRef.current.then(runChunk, runChunk);
  };

  const handleStartLiveTranscript = async () => {
    setErrorBanner(null);
    setInfoNotice(null);

    if (!getStoredGeminiApiKey()) {
      setErrorBanner({
        message: 'Add your Google AI Studio API Key in Settings & Backup to start live transcription.',
        needsApiKey: true,
      });
      return;
    }

    setStartingCapture(true);
    try {
      const session = await startLiveAudioCapture({
        sliceDurationMs: SLICE_SECONDS * 1000,
        includeSystemAudio: true,
        includeMicrophone: true,
        onAudioChunk: (tempBlob) => {
          enqueueAudioChunkTranscription(tempBlob);
        },
        onAudioLevel: (lvl) => setAudioLevel(lvl),
        onSourceEnded: (reason) => {
          setInfoNotice(reason);
          setIsListening(false);
          setAudioLevel(0);
          captureSessionRef.current = null;
        },
      });

      captureSessionRef.current = session;
      setSourceMode(session.sourceMode);
      setElapsedSeconds(0);
      setIsListening(true);
      if (session.warnings.length > 0) {
        setInfoNotice(session.warnings[0]);
      }
    } catch (err) {
      setErrorBanner({
        message:
          err instanceof Error
            ? err.message
            : 'Unable to access system audio or microphone.',
      });
    } finally {
      setStartingCapture(false);
    }
  };

  const runMinutesGeneration = async () => {
    const finalTranscript = transcriptRef.current.trim();
    if (!finalTranscript) {
      setErrorBanner({
        message:
          'No spoken dialogue was captured yet. Speak or play meeting audio for a few seconds before generating minutes.',
      });
      return;
    }

    setGeneratingMinutes(true);
    setErrorBanner(null);

    try {
      const result = await generateMeetingMinutes({
        transcript: finalTranscript,
        clientName: activeClientName || undefined,
        projectName: activeProject?.name || undefined,
        projectDeadline: activeProject?.deadline || undefined,
      });
      setMinutes(result);
      setAddedActionIds({});
      const saved = saveMeetingMinutesRecord({
        projectId: activeProject?.id || '',
        clientName: activeClientName || undefined,
        projectName: activeProject?.name || undefined,
        transcript: finalTranscript,
        minutes: result,
      });
      setActiveRecordId(saved.id);
      setSavedMinutesList(getStoredMeetingMinutes());
      window.requestAnimationFrame(() => {
        minutesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        setErrorBanner({
          message: err.message,
          needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
        });
      } else {
        setErrorBanner({
          message: 'Could not generate meeting minutes. Please try again.',
        });
      }
    } finally {
      setGeneratingMinutes(false);
    }
  };

  const handleStopAndGenerateMinutes = async () => {
    setErrorBanner(null);
    setStoppingAndSummarizing(true);

    try {
      if (captureSessionRef.current) {
        captureSessionRef.current.stopAndFlush();
        captureSessionRef.current = null;
      }
      setIsListening(false);
      setAudioLevel(0);

      // Wait for the final 20s / partial in-memory slice to finish transcribing
      await transcribeQueueRef.current;

      await runMinutesGeneration();
    } finally {
      setStoppingAndSummarizing(false);
    }
  };

  const handleAddActionItemToProject = async (item: MeetingActionItem) => {
    if (addedActionIds[item.id]) return;

    if (!activeProject) {
      setErrorBanner({
        message:
          'Select a project in the left sidebar (or from the Project dropdown above) to add this action item to its Focus Watch To-Do list.',
      });
      return;
    }

    const noteParts = [
      item.owner ? `Owner: ${item.owner}` : '',
      minutes?.title ? `From meeting: ${minutes.title}` : 'From Meeting Minutes',
    ].filter(Boolean);

    await createTask({
      projectId: activeProject.id,
      title: item.title,
      notes: noteParts.join(' · '),
      priority: item.priority,
      status: 'todo',
      estimatedMinutes: 30,
      dueDate: item.dueDate || '',
    });

    setAddedActionIds((prev) => ({ ...prev, [item.id]: true }));
  };

  const handleCopyAll = async () => {
    const formatted = formatTranscriptAndMinutesForCopy({
      minutes,
      transcript,
      clientName: activeClientName || undefined,
      projectName: activeProject?.name || undefined,
    });
    if (!formatted) return;

    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedAll(true);
    } catch {
      const temp = document.createElement('textarea');
      temp.value = formatted;
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      document.body.removeChild(temp);
      setCopiedAll(true);
    }
  };

  const handleOpenSavedMinutes = (record: SavedMeetingMinutesRecord) => {
    setTranscript(record.transcript);
    transcriptRef.current = record.transcript;
    setMinutes({
      title: record.title,
      executiveSummary: record.executiveSummary,
      keyDecisions: record.keyDecisions,
      actionItems: record.actionItems,
      nextSteps: record.nextSteps,
      generatedAt: record.generatedAt,
    });
    setActiveRecordId(record.id);
    setAddedActionIds({});
    setErrorBanner(null);
    if (selectedProjectId === 'all' && record.projectId && projects.some((p) => p.id === record.projectId)) {
      setManualProjectId(record.projectId);
    }
    window.requestAnimationFrame(() => {
      minutesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleDeleteSavedMinutes = (recordId: string) => {
    const next = deleteMeetingMinutesRecord(recordId);
    setSavedMinutesList(next);
    if (activeRecordId === recordId) {
      setActiveRecordId(null);
    }
  };

  const sliceProgressPct = isListening
    ? ((elapsedSeconds % SLICE_SECONDS) / SLICE_SECONDS) * 100
    : 0;
  const secondsUntilNextSlice = SLICE_SECONDS - (elapsedSeconds % SLICE_SECONDS);
  const isBusySummarizing = stoppingAndSummarizing || generatingMinutes;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header & Linked Project Context */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Meeting Minutes
          </h1>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-[#CBD5E1]">
            {selectedProjectId !== 'all' && activeProject ? (
              <span className="inline-flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-[#F1F5F9]">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeProject.color }}
                  aria-hidden="true"
                />
                {activeClientName ? (
                  <>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-[#94A3B8]">Client: </span>
                      {activeClientName}
                    </span>
                    <span className="text-slate-400 dark:text-[#94A3B8]" aria-hidden="true">·</span>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-[#94A3B8]">Project: </span>
                      {activeProject.name}
                    </span>
                  </>
                ) : (
                  <span>
                    <span className="font-normal text-slate-500 dark:text-[#94A3B8]">Project: </span>
                    {activeProject.name}
                  </span>
                )}
              </span>
            ) : (
              <>
                <span className="text-slate-500 dark:text-[#94A3B8]">Project:</span>
                <select
                  aria-label="Select project for meeting minutes"
                  value={manualProjectId}
                  onChange={(e) => setManualProjectId(e.target.value)}
                  className="h-9 px-3 text-sm font-medium bg-slate-50 dark:bg-[#141720] text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                >
                  <option value="">General (select project to sync tasks)</option>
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
              </>
            )}
          </div>
        </div>

        {!hasApiKey && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 h-8 px-3 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200/80 dark:border-amber-500/25 rounded-lg transition-colors whitespace-nowrap"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>Add Gemini API Key</span>
          </button>
        )}
      </div>

      {/* Live Listening Controls & Real-Time Transcript Card */}
      <div className="bg-white dark:bg-[#11141C] border border-slate-200/90 dark:border-white/[0.08] rounded-xl p-5 sm:p-6 space-y-5">
        {/* Controls Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {!isListening ? (
              <button
                type="button"
                disabled={startingCapture || isBusySummarizing}
                onClick={() => void handleStartLiveTranscript()}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {startingCapture ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Connecting Audio...</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4 shrink-0" />
                    <span>Start Live Transcript</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusySummarizing}
                onClick={() => void handleStopAndGenerateMinutes()}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Stop &amp; Generate Minutes</span>
              </button>
            )}

            {!isListening && transcript.trim().length > 0 && (
              <button
                type="button"
                disabled={isBusySummarizing || inFlightChunks > 0}
                onClick={() => void runMinutesGeneration()}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] bg-transparent border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {isBusySummarizing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Generating Minutes...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>Generate Minutes</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Live Session Readout (Visible only while listening or finalizing) */}
          {isListening && (
            <div className="flex items-center gap-3 text-[12.5px] text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {formatTimerClock(elapsedSeconds)}
                </span>
              </div>

              {/* Minimal live voice level bar */}
              <div
                className="w-12 h-1.5 bg-slate-200 dark:bg-white/[0.08] rounded-full overflow-hidden"
                aria-hidden="true"
              >
                <div
                  className="h-full bg-blue-500 transition-[width] duration-100"
                  style={{ width: `${Math.max(8, Math.round(audioLevel * 100))}%` }}
                />
              </div>

              {sourceMode && (
                <span className="text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {SOURCE_MODE_LABEL[sourceMode]}
                </span>
              )}
            </div>
          )}

          {!isListening && isBusySummarizing && (
            <div className="flex items-center gap-2 text-[12.5px] text-blue-600 dark:text-blue-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>
                {inFlightChunks > 0
                  ? 'Finishing final transcript slice...'
                  : 'Summarizing meeting minutes...'}
              </span>
            </div>
          )}
        </div>

        {/* Subtle 20-second slice progress bar while listening */}
        {isListening && (
          <div className="space-y-1">
            <div className="h-1 w-full bg-slate-100 dark:bg-white/[0.06] rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600/80 dark:bg-blue-400/80 transition-[width] duration-500"
                style={{ width: `${sliceProgressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[12.5px] text-slate-400 dark:text-slate-400">
              <span>
                Next 20s transcript update in {secondsUntilNextSlice}s · Audio discarded immediately after transcription
              </span>
              {inFlightChunks > 0 && (
                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Transcribing...
                </span>
              )}
            </div>
          </div>
        )}

        {/* Info Notice (e.g., mic-only fallback notice) */}
        {infoNotice && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/[0.08] text-[12.5px] text-slate-600 dark:text-slate-300">
            <span>{infoNotice}</span>
            <button
              type="button"
              onClick={() => setInfoNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Inline Error Banner */}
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

        {/* Scrollable Live Transcript Box */}
        <div>
          <div className="flex items-center justify-between mb-2 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <label
                htmlFor="live-transcript-feed"
                className="text-sm font-medium text-slate-800 dark:text-[#F1F5F9]"
              >
                Live Transcript
              </label>
              <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                · In-memory only (no audio saved)
              </span>
            </div>

            {!isListening && transcript && (
              <button
                type="button"
                onClick={() => {
                  setTranscript('');
                  transcriptRef.current = '';
                  setMinutes(null);
                  setActiveRecordId(null);
                  setAddedActionIds({});
                  setErrorBanner(null);
                }}
                className="h-8 px-3 text-sm font-medium text-slate-600 dark:text-[#CBD5E1] border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] rounded-lg transition-colors shrink-0"
              >
                Clear
              </button>
            )}
          </div>

          <textarea
            ref={transcriptScrollRef}
            id="live-transcript-feed"
            rows={9}
            readOnly={isListening}
            value={transcript}
            onChange={(e) => {
              setTranscript(e.target.value);
              transcriptRef.current = e.target.value;
            }}
            placeholder={
              isListening
                ? 'Listening... Spoken dialogue with Speaker 1 / Speaker 2 labels will appear here every 20 seconds.'
                : 'Click "Start Live Transcript" to capture PC audio & microphone in real time, or paste a transcript here to generate minutes.'
            }
            className="w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/70 dark:bg-[#0B0D12] text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors"
          />
        </div>
      </div>

      {/* Structured Meeting Minutes Card */}
      {(minutes || isBusySummarizing) && (
        <div
          ref={minutesSectionRef}
          className="bg-white dark:bg-[#11141C] border border-slate-200/90 dark:border-white/[0.08] rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {minutes?.title || 'Generating Meeting Minutes...'}
              </h2>
              {activeProject && (
                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate mt-0.5">
                  {activeClientName
                    ? `Client: ${activeClientName}  ·  Project: ${activeProject.name}`
                    : `Project: ${activeProject.name}`}
                </p>
              )}
            </div>

            {minutes && (
              <button
                type="button"
                onClick={() => void handleCopyAll()}
                className={`h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  copiedAll
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                    : 'text-slate-700 dark:text-[#CBD5E1] border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                }`}
              >
                {copiedAll ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy Transcript &amp; Minutes</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="p-5 sm:p-6 space-y-6">
            {isBusySummarizing && !minutes ? (
              <div className="py-10 flex items-center justify-center gap-2 text-[12.5px] text-slate-400 dark:text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                <span>
                  {inFlightChunks > 0
                    ? 'Finishing final transcript slice...'
                    : 'Distilling Executive Summary, Key Decisions, Action Items & Next Steps...'}
                </span>
              </div>
            ) : (
              minutes && (
                <>
                  {/* 1) Executive Summary */}
                  {minutes.executiveSummary && (
                    <section className="space-y-2">
                      <h3 className="text-[12.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                        Executive Summary
                      </h3>
                      <p className="text-sm leading-[1.55] text-slate-700 dark:text-[#CBD5E1]">
                        {minutes.executiveSummary}
                      </p>
                    </section>
                  )}

                  {/* 2) Key Decisions */}
                  {minutes.keyDecisions.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-[12.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                        Key Decisions
                      </h3>
                      <ul className="space-y-2">
                        {minutes.keyDecisions.map((decision, idx) => (
                          <li
                            key={`dec_${idx}`}
                            className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-[#CBD5E1] leading-[1.55]"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-2 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{decision}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* 3) Action Items with "+ Add to Project To-Do" sync */}
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[12.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                        Action Items
                      </h3>
                      {!activeProject && minutes.actionItems.length > 0 && (
                        <span className="text-[12.5px] text-amber-600 dark:text-amber-400">
                          Select a project above to push tasks to Focus Watch
                        </span>
                      )}
                    </div>

                    {minutes.actionItems.length === 0 ? (
                      <p className="text-sm text-slate-500 dark:text-[#94A3B8]">
                        No specific action items were identified in this transcript.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06] border border-slate-200/80 dark:border-white/[0.08] rounded-lg bg-slate-50/50 dark:bg-[#0B0D12]">
                        {minutes.actionItems.map((item) => {
                          const added = Boolean(addedActionIds[item.id]);
                          return (
                            <li
                              key={item.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-sm text-slate-900 dark:text-[#F1F5F9] leading-[1.55]">
                                  {item.title}
                                </p>
                                {(item.owner || item.dueDate) && (
                                  <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                                    {[
                                      item.owner ? `Owner: ${item.owner}` : '',
                                      item.dueDate ? `Due: ${item.dueDate}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={added}
                                onClick={() => void handleAddActionItemToProject(item)}
                                className={`self-start sm:self-center h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                                  added
                                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-500/35 cursor-default'
                                    : 'bg-white dark:bg-[#141720] text-slate-700 dark:text-[#CBD5E1] border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                                }`}
                              >
                                {added ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    <span>Added to To-Do</span>
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-3.5 h-3.5 shrink-0" />
                                    <span>Add to Project To-Do</span>
                                  </>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>

                  {/* 4) Next Steps */}
                  {minutes.nextSteps.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-[12.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#94A3B8]">
                        Next Steps
                      </h3>
                      <ul className="space-y-2">
                        {minutes.nextSteps.map((step, idx) => (
                          <li
                            key={`step_${idx}`}
                            className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-[#CBD5E1] leading-[1.55]"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-2 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{step}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              )
            )}
          </div>
        </div>
      )}

      {/* Saved Meeting Minutes History (synced in cadence-backup.json) */}
      <div className="bg-white dark:bg-[#11141C] border border-slate-200/90 dark:border-white/[0.08] rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
            Saved Meeting Minutes ({scopedSavedMinutes.length})
          </h2>
          {activeProject && (
            <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
              {activeProject.name}
            </span>
          )}
        </div>

        {scopedSavedMinutes.length === 0 ? (
          <p className="px-5 sm:px-6 py-6 text-sm text-slate-500 dark:text-[#94A3B8]">
            No saved meeting minutes yet. Start a live transcript or paste notes above to generate your first summary.
          </p>
        ) : (

          <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
            {scopedSavedMinutes.map((rec) => {
              const isSelected = activeRecordId === rec.id;
              const dateLabel = (() => {
                const parsed = new Date(rec.generatedAt);
                if (Number.isNaN(parsed.getTime())) return '';
                return parsed.toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                });
              })();

              return (
                <li
                  key={rec.id}
                  className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/50 dark:bg-blue-500/[0.07]'
                      : 'hover:bg-slate-50 dark:hover:bg-white/[0.025]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenSavedMinutes(rec)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p
                      className={`text-sm truncate ${
                        isSelected
                          ? 'font-medium text-blue-700 dark:text-blue-300'
                          : 'text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {rec.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-400 dark:text-slate-400">
                      {dateLabel && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>{dateLabel}</span>
                        </span>
                      )}
                      {!activeProject && rec.projectName && (
                        <span className="truncate">
                          · {rec.clientName ? `${rec.clientName} › ` : ''}
                          {rec.projectName}
                        </span>
                      )}
                      {rec.actionItems.length > 0 && (
                        <span>
                          · {rec.actionItems.length} action{' '}
                          {rec.actionItems.length === 1 ? 'item' : 'items'}
                        </span>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteSavedMinutes(rec.id)}
                    aria-label={`Delete saved meeting "${rec.title}"`}
                    title="Delete saved meeting minutes"
                    className="h-7 w-7 inline-flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-md transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
