import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Loader2,
  Mic,
  Plus,
  Radio,
  Sparkles,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  MEETING_SLICE_SECONDS,
  useMeetingAudioLevel,
  useMeetingElapsedSeconds,
  useMeetingRecorder,
} from '../context/MeetingRecorderContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatTimerClock } from '../lib/formatters';
import { formatTranscriptAndMinutesForCopy } from '../lib/geminiMeetingService';
import type { AudioCaptureSourceMode } from '../lib/liveAudioEngine';
import type { SavedMeetingMinutesRecord } from '../types/models';
import { PaginationBar } from './PaginationBar';

const SAVED_MINUTES_PAGE_SIZE = 10;

interface MeetingMinutesViewProps {
  selectedProjectId: string | 'all';
  onOpenSettings: () => void;
}

const SOURCE_MODE_LABEL: Record<AudioCaptureSourceMode, string> = {
  system_and_mic: 'System Audio + Mic',
  mic_only: 'Microphone Only',
  system_only: 'System Audio Only',
};

function MeetingAudioMeter() {
  const audioLevel = useMeetingAudioLevel();
  return (
    <div
      className="w-12 h-1.5 bg-slate-200 dark:bg-cadence-bg rounded-full overflow-hidden"
      aria-hidden="true"
    >
      <div
        className="h-full bg-sky-500 dark:bg-cadence-cyan transition-[width] duration-150"
        style={{ width: `${Math.max(8, Math.round(audioLevel * 100))}%` }}
      />
    </div>
  );
}

function MeetingLiveClock() {
  const elapsedSeconds = useMeetingElapsedSeconds();
  return (
    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text">
      {formatTimerClock(elapsedSeconds)}
    </span>
  );
}

function MeetingSliceProgress({ inFlightChunks }: { inFlightChunks: number }) {
  const elapsedSeconds = useMeetingElapsedSeconds();
  const sliceProgressPct =
    ((elapsedSeconds % MEETING_SLICE_SECONDS) / MEETING_SLICE_SECONDS) * 100;
  const secondsUntilNextSlice =
    MEETING_SLICE_SECONDS - (elapsedSeconds % MEETING_SLICE_SECONDS);
  return (
    <div className="space-y-1">
      <div className="h-1 w-full bg-slate-100 dark:bg-cadence-bg rounded-full overflow-hidden">
        <div
          className="h-full bg-sky-500 dark:bg-cadence-cyan transition-[width] duration-500"
          style={{ width: `${sliceProgressPct}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
        <span>
          Next {MEETING_SLICE_SECONDS}s transcript update in {secondsUntilNextSlice}s · Audio discarded immediately
          after transcription
        </span>
        {inFlightChunks > 0 && (
          <span className="inline-flex items-center gap-1 text-sky-600 dark:text-cadence-cyan">
            <Loader2 className="w-3 h-3 animate-spin" />
            Transcribing...
          </span>
        )}
      </div>
    </div>
  );
}

export function MeetingMinutesView({
  selectedProjectId,
  onOpenSettings,
}: MeetingMinutesViewProps) {
  const { clients, projects } = useWorkspace();
  const {
    autoMeetingMinutesEnabled,
    toggleAutoMeetingMinutes,
    manualProjectId,
    setManualProjectId,
    activeProject,
    activeClientName,
    isListening,
    startingCapture,
    stoppingAndSummarizing,
    generatingMinutes,
    sourceMode,
    inFlightChunks,
    detectedMeeting,
    autoStartedMeeting,
    transcript,
    setTranscriptText,
    minutes,
    activeRecordId,
    savedMinutesList,
    addedActionIds,
    infoNotice,
    setInfoNotice,
    errorBanner,
    setErrorBanner,
    startLiveTranscript,
    stopAndGenerateMinutes,
    generateMinutesFromTranscript,
    clearSession,
    openSavedMinutes,
    deleteSavedMinutes,
    addActionItemToProject,
  } = useMeetingRecorder();

  const [copiedAll, setCopiedAll] = useState(false);
  const [historyPage, setHistoryPage] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem('cadence_tab_state_meetings_v1');
      if (!raw) return 1;
      const parsed = JSON.parse(raw);
      return typeof parsed?.historyPage === 'number' &&
        Number.isFinite(parsed.historyPage) &&
        parsed.historyPage >= 1
        ? Math.floor(parsed.historyPage)
        : 1;
    } catch {
      return 1;
    }
  });
  const lastMeetingProjectIdRef = useRef<string | undefined>(activeProject?.id);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'cadence_tab_state_meetings_v1',
        JSON.stringify({ historyPage })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [historyPage]);

  useEffect(() => {
    if (lastMeetingProjectIdRef.current !== activeProject?.id) {
      lastMeetingProjectIdRef.current = activeProject?.id;
      setHistoryPage(1);
    }
  }, [activeProject?.id]);

  const transcriptScrollRef = useRef<HTMLTextAreaElement | null>(null);
  const minutesSectionRef = useRef<HTMLDivElement | null>(null);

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

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      map.set(c.id, c.name);
    }
    return map;
  }, [clients]);

  const selectableProjects = useMemo(() => {
    const active = projects.filter((p) => p.status === 'active');
    const archived = projects.filter((p) => p.status === 'archived');
    return [...active, ...archived];
  }, [projects]);

  const scopedSavedMinutes = useMemo(() => {
    if (!activeProject) return savedMinutesList;
    return savedMinutesList.filter((item) => item.projectId === activeProject.id);
  }, [savedMinutesList, activeProject]);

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
    openSavedMinutes(record);
    window.requestAnimationFrame(() => {
      minutesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleGenerateAndScroll = async () => {
    await generateMinutesFromTranscript();
    window.requestAnimationFrame(() => {
      minutesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleStopAndScroll = async () => {
    await stopAndGenerateMinutes();
    window.requestAnimationFrame(() => {
      minutesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const isBusySummarizing = stoppingAndSummarizing || generatingMinutes;
  const liveCallBadge = autoStartedMeeting || detectedMeeting;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Header & Linked Project Context */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
            Meeting Minutes
          </h1>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-cadence-muted">
            {selectedProjectId !== 'all' && activeProject ? (
              <span className="inline-flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-cadence-text">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: activeProject.color }}
                  aria-hidden="true"
                />
                {activeClientName ? (
                  <>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-cadence-muted">
                        Client:{' '}
                      </span>
                      {activeClientName}
                    </span>
                    <span className="text-slate-400 dark:text-cadence-muted" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      <span className="font-normal text-slate-500 dark:text-cadence-muted">
                        Project:{' '}
                      </span>
                      {activeProject.name}
                    </span>
                  </>
                ) : (
                  <span>
                    <span className="font-normal text-slate-500 dark:text-cadence-muted">
                      Project:{' '}
                    </span>
                    {activeProject.name}
                  </span>
                )}
              </span>
            ) : (
              <>
                <span className="text-slate-500 dark:text-cadence-muted">Project:</span>
                <select
                  aria-label="Select project for meeting minutes"
                  value={manualProjectId}
                  onChange={(e) => setManualProjectId(e.target.value)}
                  className="h-9 px-3 text-sm font-medium bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan"
                >
                  <option value="">General (select project to sync tasks)</option>
                  {selectableProjects.map((proj) => {
                    const cName =
                      (proj.clientId && clientNameById.get(proj.clientId)) || proj.client;
                    return (
                      <option key={proj.id} value={proj.id}>
                        {cName
                          ? `Client: ${cName}  ·  Project: ${proj.name}`
                          : `Project: ${proj.name}`}
                      </option>
                    );
                  })}
                </select>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            role="switch"
            aria-checked={autoMeetingMinutesEnabled}
            onClick={() => void toggleAutoMeetingMinutes()}
            title="Automatically turn on live Meeting Minutes when a Microsoft Teams, Zoom, or Google Meet call starts, and generate minutes when the call ends."
            className={`inline-flex items-center gap-2 h-9 px-3 text-[12.5px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
              autoMeetingMinutesEnabled
                ? 'border-emerald-500/40 dark:border-cadence-success/45 bg-emerald-500/10 dark:bg-cadence-success/10 text-emerald-700 dark:text-cadence-success hover:bg-emerald-500/15'
                : 'border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-card text-slate-600 dark:text-cadence-muted hover:bg-slate-100 dark:hover:bg-cadence-panel'
            }`}
          >
            <Radio
              className={`w-3.5 h-3.5 shrink-0 ${
                autoMeetingMinutesEnabled
                  ? 'text-emerald-500 dark:text-cadence-success'
                  : 'text-slate-400 dark:text-cadence-muted'
              }`}
            />
            <span>
              Auto-Start Calls (Teams / Zoom / Meet):{' '}
              <strong className="font-mono">{autoMeetingMinutesEnabled ? 'ON' : 'OFF'}</strong>
            </span>
          </button>
        </div>
      </div>

      {/* Live Listening Controls & Real-Time Transcript Card */}
      <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 space-y-5">
        {/* Detected Active Call Banner (Teams / Zoom / Google Meet) */}
        {liveCallBadge && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-sky-50/80 dark:bg-cadence-cyan/10 border border-sky-200/80 dark:border-cadence-cyan/35 text-[12.5px] text-sky-900 dark:text-cadence-cyan">
            <div className="flex items-center gap-2 min-w-0">
              <Video className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
              <span className="truncate">
                <strong>{liveCallBadge.platformLabel}</strong>
                {liveCallBadge.meetingTitle ? ` · ${liveCallBadge.meetingTitle}` : ''}
                {isListening && autoStartedMeeting
                  ? ' — Auto-recording active'
                  : isListening
                    ? ' — Recording active'
                    : ' — Active call detected'}
              </span>
            </div>
            {isListening && autoStartedMeeting && (
              <span className="text-[11.5px] font-mono text-sky-700/90 dark:text-cadence-cyan/90 whitespace-nowrap shrink-0">
                Auto-stops when call ends
              </span>
            )}
          </div>
        )}

        {/* Controls Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {!isListening ? (
              <button
                type="button"
                disabled={startingCapture || isBusySummarizing}
                onClick={() => void startLiveTranscript()}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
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
                onClick={() => void handleStopAndScroll()}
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
                onClick={() => void handleGenerateAndScroll()}
                className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel border border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-bg disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {isBusySummarizing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Generating Minutes...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
                    <span>Generate Minutes</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Live Session Readout (Visible only while listening or finalizing) */}
          {isListening && (
            <div className="flex items-center gap-3 px-3 py-1.5 rounded-lg bg-slate-100/80 dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border text-[12.5px] text-slate-600 dark:text-cadence-muted">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                <MeetingLiveClock />
              </div>

              {/* Minimal live voice level bar */}
              <MeetingAudioMeter />

              {sourceMode && (
                <span className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted whitespace-nowrap">
                  {SOURCE_MODE_LABEL[sourceMode]}
                </span>
              )}
            </div>
          )}

          {!isListening && isBusySummarizing && (
            <div className="flex items-center gap-2 text-[12.5px] text-sky-600 dark:text-cadence-cyan">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>
                {inFlightChunks > 0
                  ? 'Finishing final transcript slice...'
                  : 'Summarizing meeting minutes...'}
              </span>
            </div>
          )}
        </div>

        {/* Subtle slice progress bar while listening */}
        {isListening && <MeetingSliceProgress inFlightChunks={inFlightChunks} />}

        {/* Info Notice (e.g., auto-started call or mic-only fallback notice) */}
        {infoNotice && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border text-[12.5px] text-slate-600 dark:text-cadence-muted">
            <span>{infoNotice}</span>
            <button
              type="button"
              onClick={() => setInfoNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:text-cadence-muted dark:hover:text-cadence-text rounded shrink-0"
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
                className="text-sm font-medium text-slate-800 dark:text-cadence-text"
              >
                Live Transcript
              </label>
              <span className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted truncate">
                · In-memory only (no audio saved)
              </span>
            </div>

            {!isListening && transcript && (
              <button
                type="button"
                onClick={clearSession}
                className="h-8 px-3 text-sm font-medium text-slate-600 dark:text-cadence-muted border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-text rounded-lg transition-colors shrink-0"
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
            onChange={(e) => setTranscriptText(e.target.value)}
            placeholder={
              isListening
                ? `Listening... Spoken dialogue with Speaker 1 / Speaker 2 labels will appear here every ${MEETING_SLICE_SECONDS} seconds.`
                : 'Starts automatically when a Microsoft Teams, Zoom, or Google Meet call begins — or click "Start Live Transcript" / paste a transcript here.'
            }
            className="w-full px-4 py-3 text-sm leading-[1.55] bg-slate-50/70 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg resize-y focus:outline-none focus:ring-2 focus:ring-cadence-cyan/25 focus:border-cadence-cyan transition-colors"
          />
        </div>
      </div>

      {/* Structured Meeting Minutes Card */}
      {(minutes || isBusySummarizing) && (
        <div
          ref={minutesSectionRef}
          className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text truncate">
                {minutes?.title || 'Generating Meeting Minutes...'}
              </h2>
              {activeProject && (
                <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted truncate mt-0.5">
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
                    ? 'bg-emerald-50 dark:bg-cadence-success/15 text-emerald-700 dark:text-cadence-success border-emerald-200 dark:border-cadence-success/35'
                    : 'bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-bg hover:text-slate-900 dark:hover:text-cadence-cyan'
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
              <div className="py-10 flex items-center justify-center gap-2 text-[12.5px] text-slate-400 dark:text-cadence-muted">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-cadence-cyan" />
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
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-cyan">
                        Executive Summary
                      </h3>
                      <p className="text-sm leading-[1.55] text-slate-700 dark:text-cadence-text/90">
                        {minutes.executiveSummary}
                      </p>
                    </section>
                  )}

                  {/* 2) Key Decisions */}
                  {minutes.keyDecisions.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-cyan">
                        Key Decisions
                      </h3>
                      <ul className="space-y-2">
                        {minutes.keyDecisions.map((decision, idx) => (
                          <li
                            key={`dec_${idx}`}
                            className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-cadence-text/90 leading-[1.55]"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-cadence-cyan mt-2 shrink-0"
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
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-cyan">
                        Action Items
                      </h3>
                      {!activeProject && minutes.actionItems.length > 0 && (
                        <span className="text-[12.5px] text-amber-600 dark:text-cadence-warning">
                          Select a project above to push tasks to Focus Watch
                        </span>
                      )}
                    </div>

                    {minutes.actionItems.length === 0 ? (
                      <p className="text-sm text-slate-500 dark:text-cadence-muted">
                        No specific action items were identified in this transcript.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-200/70 dark:divide-cadence-border border border-slate-200/80 dark:border-cadence-border rounded-lg bg-slate-50/50 dark:bg-cadence-bg">
                        {minutes.actionItems.map((item) => {
                          const added = Boolean(addedActionIds[item.id]);
                          return (
                            <li
                              key={item.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-sm text-slate-900 dark:text-cadence-text leading-[1.55]">
                                  {item.title}
                                </p>
                                {(item.owner || item.dueDate) && (
                                  <p className="mt-0.5 text-[12px] font-mono text-slate-500 dark:text-cadence-muted">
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
                                onClick={() => void addActionItemToProject(item)}
                                className={`self-start sm:self-center h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                                  added
                                    ? 'bg-emerald-50 dark:bg-cadence-success/15 text-emerald-700 dark:text-cadence-success border-emerald-300 dark:border-cadence-success/40 cursor-default'
                                    : 'bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-panel hover:text-slate-900 dark:hover:text-cadence-cyan'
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
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-cyan">
                        Next Steps
                      </h3>
                      <ul className="space-y-2">
                        {minutes.nextSteps.map((step, idx) => (
                          <li
                            key={`step_${idx}`}
                            className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-cadence-text/90 leading-[1.55]"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success mt-2 shrink-0"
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
      <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
        <div className="px-5 sm:px-6 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text flex items-center gap-2">
            <span>Saved Meeting Minutes</span>
            <span className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-cadence-muted">
              ({scopedSavedMinutes.length})
            </span>
          </h2>
          {activeProject && (
            <span className="text-[12.5px] text-slate-500 dark:text-cadence-muted truncate">
              {activeProject.name}
            </span>
          )}
        </div>

        {scopedSavedMinutes.length === 0 ? (
          <p className="px-5 sm:px-6 py-6 text-sm text-slate-500 dark:text-cadence-muted">
            No saved meeting minutes yet. Start a Teams, Zoom, or Google Meet call — or click Start
            Live Transcript above — to generate your first summary.
          </p>
        ) : (
          <div>
            <ul className="divide-y divide-slate-200/70 dark:divide-cadence-border">
              {scopedSavedMinutes
                .slice(
                  (historyPage - 1) * SAVED_MINUTES_PAGE_SIZE,
                  historyPage * SAVED_MINUTES_PAGE_SIZE
                )
                .map((rec) => {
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
                      ? 'bg-sky-50/70 dark:bg-cadence-cyan/10 border-l-2 border-l-sky-500 dark:border-l-cadence-cyan'
                      : 'hover:bg-slate-50 dark:hover:bg-cadence-panel/70'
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
                          ? 'font-medium text-sky-700 dark:text-cadence-cyan'
                          : 'text-slate-800 dark:text-cadence-text'
                      }`}
                    >
                      {rec.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                      {dateLabel && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>{dateLabel}</span>
                        </span>
                      )}
                      {!activeProject && rec.projectName && (
                        <span className="truncate font-sans">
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
                    onClick={() => deleteSavedMinutes(rec.id)}
                    aria-label={`Delete saved meeting "${rec.title}"`}
                    title="Delete saved meeting minutes"
                    className="h-7 w-7 inline-flex items-center justify-center text-slate-400 hover:text-red-600 dark:text-cadence-muted dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-md transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              );
              })}
            </ul>
            <PaginationBar
              page={historyPage}
              pageSize={SAVED_MINUTES_PAGE_SIZE}
              totalItems={scopedSavedMinutes.length}
              onPageChange={setHistoryPage}
              itemLabel="meetings"
            />
          </div>
        )}
      </div>
    </div>
  );
}
