import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { GeminiEmailError, getStoredGeminiApiKey } from '../lib/geminiEmailService';
import {
  deleteMeetingMinutesRecord,
  generateMeetingMinutes,
  getStoredMeetingMinutes,
  MEETING_MINUTES_UPDATED_EVENT,
  saveMeetingMinutesRecord,
  transcribeAndGenerateMeetingMinutes,
  type GeneratedMeetingMinutes,
  type MeetingActionItem,
} from '../lib/geminiMeetingService';
import {
  startLiveAudioCapture,
  type AudioCaptureSourceMode,
  type LiveAudioCaptureSession,
  type LiveAudioDiagnostics,
} from '../lib/liveAudioEngine';
import { detectActiveMeetingCall, type DetectedMeetingCall } from '../lib/meetingDetector';
import type { Project, SavedMeetingMinutesRecord } from '../types/models';
import { useWorkspace } from './WorkspaceContext';

export const MEETING_SLICE_SECONDS = 90;

function buildEmptyTranscriptMessage(diag: LiveAudioDiagnostics | null): string {
  if (diag) {
    if (diag.audioCtxState === 'suspended') {
      return 'Audio capture was paused by the system before dialogue could be recorded. Click Start Listening again while the meeting audio is playing.';
    }
    if (diag.totalCallbacks === 0 || diag.maxPeakSeen < 0.001) {
      if (diag.sourceMode === 'system_only') {
        return 'No audio signal was detected on PC system audio (and microphone access is off). Make sure meeting audio is playing through your default speakers, or enable microphone access in Windows Privacy Settings → Microphone.';
      }
      if (diag.sourceMode === 'mic_only') {
        return 'No audio signal was detected from your microphone. Check that your mic is unmuted and selected as the default input device.';
      }
      return 'No audio signal was detected from your speakers or microphone. Make sure meeting audio is playing or your microphone is unmuted.';
    }
    if (diag.slicesDispatched > 0) {
      return 'Audio was captured, but no clear spoken dialogue was recognized yet. Speak or play meeting audio clearly for a few seconds and try again.';
    }
  }
  return 'No spoken dialogue was captured yet. Speak or play meeting audio for a few seconds before generating minutes.';
}

export interface MeetingErrorBanner {
  message: string;
  needsApiKey?: boolean;
}

interface MeetingRecorderContextValue {
  hasApiKey: boolean;
  autoMeetingMinutesEnabled: boolean;
  toggleAutoMeetingMinutes: (enabled?: boolean) => Promise<void>;

  // Project context linked to Meeting Minutes
  manualProjectId: string;
  setManualProjectId: (id: string) => void;
  setWorkspaceSelectedProjectId: (id: string | 'all') => void;
  activeProject: Project | null;
  activeClientName: string;

  // Live capture & auto-call detection state
  isListening: boolean;
  startingCapture: boolean;
  stoppingAndSummarizing: boolean;
  generatingMinutes: boolean;
  sourceMode: AudioCaptureSourceMode | null;
  inFlightChunks: number;
  detectedMeeting: DetectedMeetingCall | null;
  autoStartedMeeting: DetectedMeetingCall | null;

  // Transcript, generated minutes & history
  transcript: string;
  setTranscriptText: (text: string) => void;
  minutes: GeneratedMeetingMinutes | null;
  activeRecordId: string | null;
  savedMinutesList: SavedMeetingMinutesRecord[];
  addedActionIds: Record<string, boolean>;
  infoNotice: string | null;
  setInfoNotice: (notice: string | null) => void;
  errorBanner: MeetingErrorBanner | null;
  setErrorBanner: (banner: MeetingErrorBanner | null) => void;

  // Actions
  startLiveTranscript: (options?: { autoDetected?: DetectedMeetingCall }) => Promise<void>;
  stopAndGenerateMinutes: (options?: { autoEnded?: boolean }) => Promise<void>;
  generateMinutesFromTranscript: () => Promise<void>;
  clearSession: () => void;
  openSavedMinutes: (record: SavedMeetingMinutesRecord) => void;
  deleteSavedMinutes: (recordId: string) => void;
  addActionItemToProject: (item: MeetingActionItem) => Promise<void>;
}

const MeetingRecorderContext = createContext<MeetingRecorderContextValue | null>(null);

// Lightweight external stores for high-frequency live audio level and 1s clock ticks
// so App.tsx, Inbox Hub, and unrelated views never re-render while recording.
let currentAudioLevel = 0;
const audioLevelListeners = new Set<() => void>();

function setSharedAudioLevel(next: number): void {
  const clamped = next <= 0.005 ? 0 : Math.min(1, next);
  if (Math.abs(clamped - currentAudioLevel) < 0.015 && !(clamped === 0 && currentAudioLevel !== 0)) {
    return;
  }
  currentAudioLevel = clamped;
  audioLevelListeners.forEach((fn) => fn());
}

export function useMeetingAudioLevel(): number {
  const [level, setLevel] = useState<number>(currentAudioLevel);
  useEffect(() => {
    const sync = () => setLevel(currentAudioLevel);
    sync();
    audioLevelListeners.add(sync);
    return () => {
      audioLevelListeners.delete(sync);
    };
  }, []);
  return level;
}

let currentMeetingElapsedSeconds = 0;
const elapsedListeners = new Set<() => void>();

function setSharedMeetingElapsedSeconds(next: number): void {
  if (next === currentMeetingElapsedSeconds) return;
  currentMeetingElapsedSeconds = next;
  elapsedListeners.forEach((fn) => fn());
}

export function useMeetingElapsedSeconds(): number {
  const [secs, setSecs] = useState<number>(currentMeetingElapsedSeconds);
  useEffect(() => {
    const sync = () => setSecs(currentMeetingElapsedSeconds);
    sync();
    elapsedListeners.add(sync);
    return () => {
      elapsedListeners.delete(sync);
    };
  }, []);
  return secs;
}

export function MeetingRecorderProvider({ children }: { children: ReactNode }) {
  const { settings, clients, projects, createTask, toggleAutoMeetingMinutes } = useWorkspace();

  const autoMeetingMinutesEnabled = settings.autoMeetingMinutesEnabled !== false;

  const [workspaceSelectedProjectId, setWorkspaceSelectedProjectId] = useState<string | 'all'>(
    'all'
  );
  const [manualProjectId, setManualProjectId] = useState<string>('');
  const [hasApiKey, setHasApiKey] = useState<boolean>(() => Boolean(getStoredGeminiApiKey()));

  // Live capture state (strictly in-memory; no audio persisted)
  const [isListening, setIsListening] = useState(false);
  const [startingCapture, setStartingCapture] = useState(false);
  const [stoppingAndSummarizing, setStoppingAndSummarizing] = useState(false);
  const [generatingMinutes, setGeneratingMinutes] = useState(false);
  const [sourceMode, setSourceMode] = useState<AudioCaptureSourceMode | null>(null);
  const [inFlightChunks, setInFlightChunks] = useState(0);

  // Auto-detection state (Teams / Zoom / Google Meet)
  const [detectedMeeting, setDetectedMeeting] = useState<DetectedMeetingCall | null>(null);
  const [autoStartedMeeting, setAutoStartedMeeting] = useState<DetectedMeetingCall | null>(null);

  // Transcript & structured output state
  const [transcript, setTranscript] = useState('');
  const [minutes, setMinutes] = useState<GeneratedMeetingMinutes | null>(null);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);
  const [savedMinutesList, setSavedMinutesList] = useState<SavedMeetingMinutesRecord[]>(() =>
    getStoredMeetingMinutes()
  );
  const [addedActionIds, setAddedActionIds] = useState<Record<string, boolean>>({});
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<MeetingErrorBanner | null>(null);

  // Refs to prevent stale closures in background display scans and audio chunk callbacks
  const captureSessionRef = useRef<LiveAudioCaptureSession | null>(null);
  const transcriptRef = useRef<string>('');
  transcriptRef.current = transcript;

  const minutesRef = useRef<GeneratedMeetingMinutes | null>(null);
  minutesRef.current = minutes;

  const isListeningRef = useRef<boolean>(false);
  isListeningRef.current = isListening;

  const startingCaptureRef = useRef<boolean>(false);
  startingCaptureRef.current = startingCapture;

  const stoppingRef = useRef<boolean>(false);
  stoppingRef.current = stoppingAndSummarizing;

  const generatingRef = useRef<boolean>(false);
  generatingRef.current = generatingMinutes;

  const detectedMeetingRef = useRef<DetectedMeetingCall | null>(null);
  detectedMeetingRef.current = detectedMeeting;

  const autoStartedMeetingRef = useRef<DetectedMeetingCall | null>(null);
  autoStartedMeetingRef.current = autoStartedMeeting;

  const dismissedCallSignatureRef = useRef<string | null>(null);
  const missingKeyNotifiedSignatureRef = useRef<string | null>(null);
  const pendingConfirmRef = useRef<{ signature: string; count: number } | null>(null);
  const missedCallScansRef = useRef<number>(0);
  const missedCallSinceMsRef = useRef<number>(0);
  const linkedMeetingDuringRecordingRef = useRef<boolean>(false);
  const lastChunkErrorRef = useRef<MeetingErrorBanner | null>(null);
  const lastDiagnosticsRef = useRef<LiveAudioDiagnostics | null>(null);

  // Serialized finalization queue (manual pasted transcript generation stays safe)
  const transcribeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const stopAndGenerateMinutesRef = useRef<
    ((options?: { autoEnded?: boolean }) => Promise<void>) | null
  >(null);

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
    const targetId =
      workspaceSelectedProjectId !== 'all' ? workspaceSelectedProjectId : manualProjectId;
    if (!targetId) return null;
    return projects.find((p) => p.id === targetId) || null;
  }, [workspaceSelectedProjectId, manualProjectId, projects]);

  const activeClientName = useMemo(() => {
    if (!activeProject) return '';
    if (activeProject.clientId && clientNameById.has(activeProject.clientId)) {
      return clientNameById.get(activeProject.clientId)!;
    }
    return activeProject.client || '';
  }, [activeProject, clientNameById]);

  const activeProjectRef = useRef<Project | null>(activeProject);
  activeProjectRef.current = activeProject;
  const activeClientNameRef = useRef<string>(activeClientName);
  activeClientNameRef.current = activeClientName;

  // Sync API key and saved meeting minutes when Settings/backup restores or updates localStorage
  useEffect(() => {
    const syncKey = () => {
      const exists = Boolean(getStoredGeminiApiKey());
      setHasApiKey(exists);
      if (exists) {
        missingKeyNotifiedSignatureRef.current = null;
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

  // Release live audio streams only when the entire app unmounts
  useEffect(() => {
    return () => {
      if (captureSessionRef.current) {
        captureSessionRef.current.stopAndFlush();
        captureSessionRef.current = null;
      }
    };
  }, []);

  // Live 1-second session timer while actively listening (updates only timer subscribers)
  useEffect(() => {
    if (!isListening) return;
    const interval = window.setInterval(() => {
      setSharedMeetingElapsedSeconds(currentMeetingElapsedSeconds + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isListening]);

  const setTranscriptText = useCallback((text: string) => {
    setTranscript(text);
    transcriptRef.current = text;
  }, []);

  const generateMinutesFromTranscript = useCallback(async (silentIfEmpty = false) => {
    if (generatingRef.current) return;

    setGeneratingMinutes(true);
    generatingRef.current = true;

    try {
      // Flush any live buffered audio and wait for in-flight transcription slices first
      if (captureSessionRef.current) {
        lastDiagnosticsRef.current = captureSessionRef.current.getDiagnostics();
        captureSessionRef.current.flushNow();
      }
      await transcribeQueueRef.current;
      if (captureSessionRef.current) {
        lastDiagnosticsRef.current = captureSessionRef.current.getDiagnostics();
      }

      const finalTranscript = transcriptRef.current.trim();
      if (!finalTranscript) {
        if (!silentIfEmpty) {
          if (lastChunkErrorRef.current) {
            setErrorBanner(lastChunkErrorRef.current);
          } else {
            setErrorBanner({
              message: buildEmptyTranscriptMessage(lastDiagnosticsRef.current),
            });
          }
        }
        return;
      }

      setErrorBanner(null);

      const proj = activeProjectRef.current;
      const clientName = activeClientNameRef.current;

      const result = await generateMeetingMinutes({
        transcript: finalTranscript,
        clientName: clientName || undefined,
        projectName: proj?.name || undefined,
        projectDeadline: proj?.deadline || undefined,
      });
      setMinutes(result);
      minutesRef.current = result;
      setAddedActionIds({});
      const saved = saveMeetingMinutesRecord({
        projectId: proj?.id || '',
        clientName: clientName || undefined,
        projectName: proj?.name || undefined,
        transcript: finalTranscript,
        minutes: result,
      });
      setActiveRecordId(saved.id);
      setSavedMinutesList(getStoredMeetingMinutes());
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
      generatingRef.current = false;
    }
  }, []);

  const startLiveTranscript = useCallback(
    async (options?: { autoDetected?: DetectedMeetingCall }) => {
      if (isListeningRef.current || startingCaptureRef.current || stoppingRef.current) {
        return;
      }

      const autoDetected = options?.autoDetected ?? null;

      setErrorBanner(null);
      lastChunkErrorRef.current = null;
      lastDiagnosticsRef.current = null;
      if (!autoDetected) {
        setInfoNotice(null);
      }

      if (!getStoredGeminiApiKey()) {
        if (autoDetected) {
          missingKeyNotifiedSignatureRef.current = autoDetected.signature;
        }
        setErrorBanner({
          message: autoDetected
            ? `${autoDetected.platformLabel} call detected — add your Google AI Studio API Key in Settings & Backup to auto-transcribe calls.`
            : 'Add your Google AI Studio API Key in Settings & Backup to start live transcription.',
          needsApiKey: true,
        });
        return;
      }

      // If starting a new auto-detected call after a previous completed summary, reset cleanly
      if (autoDetected && minutesRef.current) {
        setTranscript('');
        transcriptRef.current = '';
        setMinutes(null);
        minutesRef.current = null;
        setActiveRecordId(null);
        setAddedActionIds({});
      }

      setStartingCapture(true);
      startingCaptureRef.current = true;
      try {
        const session = await startLiveAudioCapture({
          recordUntilStopped: true,
          includeSystemAudio: true,
          includeMicrophone: true,
          shouldEmitAudioLevel: () => audioLevelListeners.size > 0,
          onAudioLevel: (lvl) => setSharedAudioLevel(lvl),
          onSourceEnded: (reason) => {
            if (stoppingRef.current) return;
            setInfoNotice(reason);
            void stopAndGenerateMinutesRef.current?.({ autoEnded: true });
          },
        });

        captureSessionRef.current = session;
        setSourceMode(session.sourceMode);
        setSharedMeetingElapsedSeconds(0);
        setIsListening(true);
        isListeningRef.current = true;
        missedCallScansRef.current = 0;
        missedCallSinceMsRef.current = 0;

        if (autoDetected) {
          linkedMeetingDuringRecordingRef.current = true;
          setAutoStartedMeeting(autoDetected);
          autoStartedMeetingRef.current = autoDetected;
          const autoNotice = `Auto-started for ${autoDetected.platformLabel} (${autoDetected.meetingTitle}). Audio is buffered locally and sent once when the call ends.`;
          setInfoNotice(
            session.warnings.length > 0 ? `${autoNotice} ${session.warnings[0]}` : autoNotice
          );
        } else {
          linkedMeetingDuringRecordingRef.current = Boolean(detectedMeetingRef.current);
          setAutoStartedMeeting(null);
          autoStartedMeetingRef.current = null;
          if (session.warnings.length > 0) {
            setInfoNotice(session.warnings[0]);
          }
        }
      } catch (err) {
        if (autoDetected) {
          // Don't retry endlessly for the same call if permissions failed
          dismissedCallSignatureRef.current = autoDetected.signature;
        }
        setErrorBanner({
          message:
            err instanceof Error
              ? err.message
              : 'Unable to access system audio or microphone.',
        });
      } finally {
        setStartingCapture(false);
        startingCaptureRef.current = false;
      }
    },
    []
  );

  const stopAndGenerateMinutes = useCallback(
    async (options?: { autoEnded?: boolean }) => {
      if (stoppingRef.current) return;
      const autoEnded = Boolean(options?.autoEnded);
      const endedMeeting = autoStartedMeetingRef.current;

      // If the user manually clicked Stop while a call is still active, suppress auto-restarting that call
      if (!autoEnded && detectedMeetingRef.current) {
        dismissedCallSignatureRef.current = detectedMeetingRef.current.signature;
      }

      setStoppingAndSummarizing(true);
      stoppingRef.current = true;

      let recordedBlob: Blob | null = null;
      try {
        const activeSession = captureSessionRef.current;
        captureSessionRef.current = null;

        setIsListening(false);
        isListeningRef.current = false;
        linkedMeetingDuringRecordingRef.current = false;
        missedCallScansRef.current = 0;
        missedCallSinceMsRef.current = 0;
        setSharedAudioLevel(0);
        setAutoStartedMeeting(null);
        autoStartedMeetingRef.current = null;

        if (activeSession) {
          recordedBlob = await activeSession.stopAndGetBlob();
          lastDiagnosticsRef.current = activeSession.getDiagnostics();
        }

        // Send the full meeting recording in 1 single API call after it finishes
        if (recordedBlob) {
          setErrorBanner(null);
          setInFlightChunks(1);
          try {
            const proj = activeProjectRef.current;
            const clientName = activeClientNameRef.current;
            const combined = await transcribeAndGenerateMeetingMinutes({
              blob: recordedBlob,
              clientName: clientName || undefined,
              projectName: proj?.name || undefined,
              projectDeadline: proj?.deadline || undefined,
            });
            recordedBlob = null;

            const finalTranscript = combined.transcript.trim();
            if (!finalTranscript && !combined.minutes) {
              if (autoEnded) {
                setInfoNotice(
                  endedMeeting
                    ? `${endedMeeting.platformLabel} call ended — no spoken dialogue was detected.`
                    : 'Call ended — no spoken dialogue was detected.'
                );
              } else {
                setErrorBanner({
                  message: buildEmptyTranscriptMessage(lastDiagnosticsRef.current),
                });
              }
              return;
            }

            if (finalTranscript) {
              setTranscript((prev) => {
                const trimmedPrev = prev.trimEnd();
                const next = trimmedPrev ? `${trimmedPrev}\n${finalTranscript}` : finalTranscript;
                transcriptRef.current = next;
                return next;
              });
            }

            if (combined.minutes) {
              setMinutes(combined.minutes);
              minutesRef.current = combined.minutes;
              setAddedActionIds({});
              const saved = saveMeetingMinutesRecord({
                projectId: proj?.id || '',
                clientName: clientName || undefined,
                projectName: proj?.name || undefined,
                transcript: transcriptRef.current.trim() || finalTranscript,
                minutes: combined.minutes,
              });
              setActiveRecordId(saved.id);
              setSavedMinutesList(getStoredMeetingMinutes());

              if (autoEnded) {
                setInfoNotice(
                  endedMeeting
                    ? `${endedMeeting.platformLabel} call ended — Meeting Minutes generated and saved.`
                    : 'Call ended — Meeting Minutes generated and saved.'
                );
              }
            }
          } catch (err) {
            const banner: MeetingErrorBanner =
              err instanceof GeminiEmailError
                ? {
                    message: err.message,
                    needsApiKey: err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY',
                  }
                : {
                    message: 'Could not transcribe and summarize the meeting recording. Please try again.',
                  };
            lastChunkErrorRef.current = banner;
            setErrorBanner(banner);
          } finally {
            recordedBlob = null;
            setInFlightChunks(0);
          }
          return;
        }

        // No recorded audio captured (silent meeting or manually pasted transcript)
        await transcribeQueueRef.current;

        const hasTranscript = transcriptRef.current.trim().length > 0;
        if (!hasTranscript) {
          if (autoEnded) {
            if (lastChunkErrorRef.current) {
              setErrorBanner(lastChunkErrorRef.current);
            } else {
              setInfoNotice(
                endedMeeting
                  ? `${endedMeeting.platformLabel} call ended — no spoken dialogue was detected.`
                  : 'Call ended — no spoken dialogue was detected.'
              );
            }
          } else {
            setErrorBanner({
              message: buildEmptyTranscriptMessage(lastDiagnosticsRef.current),
            });
          }
          return;
        }

        await generateMinutesFromTranscript(autoEnded);

        if (autoEnded && hasTranscript) {
          setInfoNotice(
            endedMeeting
              ? `${endedMeeting.platformLabel} call ended — Meeting Minutes generated and saved.`
              : 'Call ended — Meeting Minutes generated and saved.'
          );
        }
      } finally {
        recordedBlob = null;
        setStoppingAndSummarizing(false);
        stoppingRef.current = false;
      }
    },
    [generateMinutesFromTranscript]
  );

  stopAndGenerateMinutesRef.current = stopAndGenerateMinutes;

  // Automatic Teams / Zoom / Google Meet detection via Electron desktop display context
  useEffect(() => {
    if (!autoMeetingMinutesEnabled) {
      setDetectedMeeting(null);
      detectedMeetingRef.current = null;
      pendingConfirmRef.current = null;
      dismissedCallSignatureRef.current = null;
      missingKeyNotifiedSignatureRef.current = null;
      missedCallScansRef.current = 0;
      missedCallSinceMsRef.current = 0;
      return;
    }

    if (!window.cadenceDesktop?.onDisplayContext) return;

    const AUTO_STOP_MIN_SCANS = 3;
    const AUTO_STOP_GRACE_MS = 12_000;

    const unsub = window.cadenceDesktop.onDisplayContext((ctx) => {
      const detected = detectActiveMeetingCall(ctx);

      if (detected) {
        missedCallScansRef.current = 0;
        missedCallSinceMsRef.current = 0;

        if (isListeningRef.current) {
          linkedMeetingDuringRecordingRef.current = true;
        }

        if (
          !detectedMeetingRef.current ||
          detectedMeetingRef.current.signature !== detected.signature ||
          detectedMeetingRef.current.meetingTitle !== detected.meetingTitle
        ) {
          setDetectedMeeting(detected);
          detectedMeetingRef.current = detected;
        }

        // Skip if already recording, starting, or finalizing
        if (
          isListeningRef.current ||
          startingCaptureRef.current ||
          stoppingRef.current ||
          generatingRef.current
        ) {
          return;
        }

        // Skip if user manually stopped during this exact call
        if (dismissedCallSignatureRef.current === detected.signature) {
          return;
        }

        // Skip repeating missing-API-key warning for the same ongoing call
        if (
          !getStoredGeminiApiKey() &&
          missingKeyNotifiedSignatureRef.current === detected.signature
        ) {
          return;
        }

        // High-confidence call windows start immediately; medium-confidence requires 2 consecutive scans (~4-8s)
        if (detected.confidence === 'medium') {
          const prev = pendingConfirmRef.current;
          if (!prev || prev.signature !== detected.signature) {
            pendingConfirmRef.current = { signature: detected.signature, count: 1 };
            return;
          }
          prev.count += 1;
          if (prev.count < 2) return;
        }

        pendingConfirmRef.current = null;
        void startLiveTranscript({ autoDetected: detected });
      } else {
        pendingConfirmRef.current = null;
        missedCallScansRef.current += 1;
        if (missedCallSinceMsRef.current === 0) {
          missedCallSinceMsRef.current = Date.now();
        }
        const absentForMs = Date.now() - missedCallSinceMsRef.current;

        // Auto-stop recording & generate minutes once a detected meeting has genuinely ended
        // (absent across >= 3 consecutive window scans and >= 12s grace period to avoid mid-call blips).
        if (
          isListeningRef.current &&
          !stoppingRef.current &&
          (autoStartedMeetingRef.current !== null || linkedMeetingDuringRecordingRef.current) &&
          missedCallScansRef.current >= AUTO_STOP_MIN_SCANS &&
          absentForMs >= AUTO_STOP_GRACE_MS
        ) {
          if (detectedMeetingRef.current !== null) {
            setDetectedMeeting(null);
            detectedMeetingRef.current = null;
          }
          dismissedCallSignatureRef.current = null;
          missingKeyNotifiedSignatureRef.current = null;
          void stopAndGenerateMinutesRef.current?.({ autoEnded: true });
          return;
        }

        if (!isListeningRef.current && !stoppingRef.current && missedCallScansRef.current >= 5) {
          if (detectedMeetingRef.current !== null) {
            setDetectedMeeting(null);
            detectedMeetingRef.current = null;
          }
          dismissedCallSignatureRef.current = null;
          missingKeyNotifiedSignatureRef.current = null;
        }
      }
    });

    return () => {
      unsub?.();
    };
  }, [autoMeetingMinutesEnabled, startLiveTranscript]);

  const clearSession = useCallback(() => {
    setTranscript('');
    transcriptRef.current = '';
    setMinutes(null);
    minutesRef.current = null;
    setActiveRecordId(null);
    setAddedActionIds({});
    lastChunkErrorRef.current = null;
    lastDiagnosticsRef.current = null;
    setErrorBanner(null);
    setInfoNotice(null);
  }, []);

  const openSavedMinutes = useCallback(
    (record: SavedMeetingMinutesRecord) => {
      setTranscript(record.transcript);
      transcriptRef.current = record.transcript;
      const loaded: GeneratedMeetingMinutes = {
        title: record.title,
        executiveSummary: record.executiveSummary,
        keyDecisions: record.keyDecisions,
        actionItems: record.actionItems,
        nextSteps: record.nextSteps,
        generatedAt: record.generatedAt,
      };
      setMinutes(loaded);
      minutesRef.current = loaded;
      setActiveRecordId(record.id);
      setAddedActionIds({});
      lastChunkErrorRef.current = null;
      lastDiagnosticsRef.current = null;
      setErrorBanner(null);
      if (
        workspaceSelectedProjectId === 'all' &&
        record.projectId &&
        projects.some((p) => p.id === record.projectId)
      ) {
        setManualProjectId(record.projectId);
      }
    },
    [workspaceSelectedProjectId, projects]
  );

  const deleteSavedMinutes = useCallback((recordId: string) => {
    const next = deleteMeetingMinutesRecord(recordId);
    setSavedMinutesList(next);
    setActiveRecordId((prev) => (prev === recordId ? null : prev));
  }, []);

  const addActionItemToProject = useCallback(
    async (item: MeetingActionItem) => {
      if (addedActionIds[item.id]) return;

      const proj = activeProjectRef.current;
      if (!proj) {
        setErrorBanner({
          message:
            'Select a project in the left sidebar (or from the Project dropdown above) to add this action item to its Focus Watch To-Do list.',
        });
        return;
      }

      const noteParts = [
        item.owner ? `Owner: ${item.owner}` : '',
        minutesRef.current?.title
          ? `From meeting: ${minutesRef.current.title}`
          : 'From Meeting Minutes',
      ].filter(Boolean);

      await createTask({
        projectId: proj.id,
        title: item.title,
        notes: noteParts.join(' · '),
        priority: item.priority,
        status: 'todo',
        estimatedMinutes: 30,
        dueDate: item.dueDate || '',
      });

      setAddedActionIds((prev) => ({ ...prev, [item.id]: true }));
    },
    [addedActionIds, createTask]
  );

  const value = useMemo<MeetingRecorderContextValue>(
    () => ({
      hasApiKey,
      autoMeetingMinutesEnabled,
      toggleAutoMeetingMinutes,
      manualProjectId,
      setManualProjectId,
      setWorkspaceSelectedProjectId,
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
      generateMinutesFromTranscript: () => generateMinutesFromTranscript(false),
      clearSession,
      openSavedMinutes,
      deleteSavedMinutes,
      addActionItemToProject,
    }),
    [
      hasApiKey,
      autoMeetingMinutesEnabled,
      toggleAutoMeetingMinutes,
      manualProjectId,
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
      errorBanner,
      startLiveTranscript,
      stopAndGenerateMinutes,
      generateMinutesFromTranscript,
      clearSession,
      openSavedMinutes,
      deleteSavedMinutes,
      addActionItemToProject,
    ]
  );

  return (
    <MeetingRecorderContext.Provider value={value}>{children}</MeetingRecorderContext.Provider>
  );
}

export function useMeetingRecorder(): MeetingRecorderContextValue {
  const ctx = useContext(MeetingRecorderContext);
  if (!ctx) {
    throw new Error('useMeetingRecorder must be used within MeetingRecorderProvider');
  }
  return ctx;
}
