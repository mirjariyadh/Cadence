// Strictly in-memory Web Audio capture engine for Live Transcript.
// Mixes PC system audio (loopback) + microphone input via AudioContext,
// slices into temporary mono 16kHz WAV Blobs with auto-gain normalization,
// and immediately clears all PCM buffers from memory after handoff.
// Never writes audio to disk or storage.

export type AudioCaptureSourceMode = 'system_and_mic' | 'mic_only' | 'system_only';

export interface LiveAudioDiagnostics {
  sourceMode: AudioCaptureSourceMode;
  audioCtxState: AudioContextState;
  totalCallbacks: number;
  slicesDispatched: number;
  slicesSkippedSilent: number;
  maxPeakSeen: number;
}

export interface LiveAudioCaptureOptions {
  sliceDurationMs?: number; // Defaults to 30_000 ms (30 seconds)
  recordUntilStopped?: boolean; // Buffers full meeting locally and returns 1 compact blob on stop
  includeSystemAudio?: boolean;
  includeMicrophone?: boolean;
  onAudioChunk?: (blob: Blob, durationSec: number) => void;
  shouldEmitAudioLevel?: () => boolean;
  onAudioLevel?: (level: number) => void; // 0..1 normalized live meter
  onSourceEnded?: (reason: string) => void;
}

export interface LiveAudioCaptureSession {
  sourceMode: AudioCaptureSourceMode;
  warnings: string[];
  micBlockedByOs: boolean;
  flushNow: () => boolean;
  getDiagnostics: () => LiveAudioDiagnostics;
  stopAndFlush: () => void;
  stopAndGetBlob: () => Promise<Blob | null>;
}

const TARGET_SAMPLE_RATE = 16_000;
const FALLBACK_FULL_MEETING_SAMPLE_RATE = 8_000;
const FULL_MEETING_AUDIO_BITRATE = 20_000; // ~9 MB per full hour (fits 1 single Gemini request)
const MIN_RMS_SPEECH_THRESHOLD = 0.0018;
const MIN_PEAK_SPEECH_THRESHOLD = 0.0085;
const MIN_FINAL_PEAK_THRESHOLD = 0.0035;
const MIN_FINAL_CHUNK_SECONDS = 0.75;

function pickPreferredRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
    'audio/webm',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore unsupported mime probe error
    }
  }
  return '';
}

function downsampleAndNormalizeFloat32(
  chunks: Float32Array[],
  totalSamples: number,
  inputRate: number,
  outputRate: number,
  slicePeak: number
): Int16Array {
  const merged = new Float32Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  // Smoothly normalize quiet call/headset audio so Gemini hears quiet voices clearly
  // without blowing up pure background hiss (cap gain at 10x).
  let gain = 1.0;
  if (slicePeak > 0.001 && slicePeak < 0.35) {
    gain = Math.min(10.0, 0.72 / slicePeak);
  }

  if (inputRate <= outputRate) {
    const out = new Int16Array(merged.length);
    for (let i = 0; i < merged.length; i++) {
      const clamped = Math.max(-1, Math.min(1, merged[i] * gain));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.floor(merged.length / ratio));
  const out = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      count++;
    }
    const sample = (count > 0 ? sum / count : merged[start] || 0) * gain;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}

function encodeMonoWavBlob(pcm16: Int16Array, sampleRate: number): Blob {
  const dataByteLength = pcm16.byteLength;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  // Fast bulk copy into WAV payload (little-endian on all x86/ARM desktop platforms)
  new Int16Array(buffer, 44, pcm16.length).set(pcm16);

  return new Blob([buffer], { type: 'audio/wav' });
}

function analyzeChunkSignal(
  chunks: Float32Array[],
  totalSamples: number
): { rms: number; peak: number } {
  if (totalSamples <= 0) return { rms: 0, peak: 0 };
  let sumSq = 0;
  let peak = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = chunk[i];
      const abs = s < 0 ? -s : s;
      if (abs > peak) peak = abs;
      sumSq += s * s;
    }
  }
  return {
    rms: Math.sqrt(sumSq / totalSamples),
    peak,
  };
}

function describeMicFailure(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone detected — capturing PC system audio only.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is currently busy in another app — capturing PC system audio only.';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone access is blocked (check Windows Privacy → Microphone or browser site permissions) — capturing PC system audio only.';
  }
  return 'Microphone unavailable — capturing PC system audio only.';
}

async function requestMicrophoneStream(): Promise<{ stream: MediaStream | null; error: unknown }> {
  if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return { stream: null, error: new Error('getUserMedia unavailable') };
  }
  // 1) Try speech-optimized constraints first
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    return { stream, error: null };
  } catch (firstErr) {
    // 2) Retry with bare `{ audio: true }` in case Windows headset / Teams call rejected DSP constraints
    try {
      const fallbackStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      return { stream: fallbackStream, error: null };
    } catch (secondErr) {
      return { stream: null, error: secondErr || firstErr };
    }
  }
}

export async function startLiveAudioCapture(
  options: LiveAudioCaptureOptions
): Promise<LiveAudioCaptureSession> {
  if (!navigator.mediaDevices) {
    throw new Error('Audio capture is not available in this browser environment.');
  }

  const sliceDurationMs = options.sliceDurationMs ?? 30_000;
  const recordUntilStopped = Boolean(options.recordUntilStopped);
  const wantSystem = options.includeSystemAudio !== false;
  const wantMic = options.includeMicrophone !== false;
  const warnings: string[] = [];

  let systemStream: MediaStream | null = null;
  const retainedDisplayVideoTracks: MediaStreamTrack[] = [];
  let micStream: MediaStream | null = null;

  // 1) Request PC system audio (loopback) via Display Media.
  // CRITICAL: Do NOT call videoTrack.stop() immediately — in Chromium/Electron, stopping the
  // paired display video track tears down or silences the WASAPI system audio loopback session!
  // Instead, keep the track disabled (`enabled = false`, never rendered) until stopAndFlush().
  if (wantSystem && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    let rawDisplayStream: MediaStream | null = null;
    try {
      rawDisplayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { max: 160 },
          height: { max: 90 },
          frameRate: { max: 1 },
        },
        audio: true,
      });
    } catch {
      try {
        rawDisplayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch {
        warnings.push('System audio capture skipped — using microphone input only.');
      }
    }

    if (rawDisplayStream) {
      const audioTracks = rawDisplayStream.getAudioTracks();
      const videoTracks = rawDisplayStream.getVideoTracks();
      if (audioTracks.length > 0) {
        for (const vt of videoTracks) {
          // Disable video frame production without terminating the loopback audio session
          vt.enabled = false;
          retainedDisplayVideoTracks.push(vt);
        }
        systemStream = new MediaStream(audioTracks);
      } else {
        for (const vt of videoTracks) {
          vt.stop();
        }
        warnings.push(
          'System audio was not shared — continuing with microphone input only. (Tip: check "Share system audio" when prompted.)'
        );
      }
    }
  }

  // 2) Request microphone input with automatic fallback to bare `{ audio: true }`
  let micBlockedByOs = false;
  if (wantMic) {
    const micRes = await requestMicrophoneStream();
    if (micRes.stream) {
      micStream = micRes.stream;
    } else {
      const errName =
        micRes.error && typeof micRes.error === 'object' && 'name' in micRes.error
          ? String((micRes.error as { name?: string }).name || '')
          : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        micBlockedByOs = true;
      }
      if (systemStream) {
        warnings.push(describeMicFailure(micRes.error));
      }
    }
  }

  if (!systemStream && !micStream) {
    for (const vt of retainedDisplayVideoTracks) {
      vt.stop();
    }
    throw new Error(
      'No audio source was granted. Allow microphone access (check Windows Privacy → Microphone or browser permissions) or share system audio to start live transcription.'
    );
  }

  const sourceMode: AudioCaptureSourceMode =
    systemStream && micStream
      ? 'system_and_mic'
      : systemStream
        ? 'system_only'
        : 'mic_only';

  // 3) Mix both streams strictly in memory using Web Audio API
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtxCtor) {
    systemStream?.getTracks().forEach((t) => t.stop());
    retainedDisplayVideoTracks.forEach((t) => t.stop());
    micStream?.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API (AudioContext) is not supported in this browser.');
  }

  const audioCtx = new AudioCtxCtor();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume().catch(() => {});
  }

  const mixerGain = audioCtx.createGain();
  mixerGain.gain.value = 1.0;

  const connectedNodes: AudioNode[] = [];

  if (systemStream) {
    const sysSource = audioCtx.createMediaStreamSource(systemStream);
    const sysGain = audioCtx.createGain();
    sysGain.gain.value = micStream ? 0.9 : 1.0;
    sysSource.connect(sysGain);
    sysGain.connect(mixerGain);
    connectedNodes.push(sysSource, sysGain);
  }

  if (micStream) {
    const micSource = audioCtx.createMediaStreamSource(micStream);
    const micGain = audioCtx.createGain();
    micGain.gain.value = 1.0;
    micSource.connect(micGain);
    micGain.connect(mixerGain);
    connectedNodes.push(micSource, micGain);
  }

  // Capture mixed mono PCM strictly in memory; route through 0-gain sink to prevent speaker echo
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const silentSink = audioCtx.createGain();
  silentSink.gain.value = 0;

  mixerGain.connect(processor);
  processor.connect(silentSink);
  silentSink.connect(audioCtx.destination);

  // When recordUntilStopped is enabled, compress the entire meeting in memory via MediaRecorder
  // so a 1-hour call stays ~9 MB instead of ~115 MB raw WAV and can be sent once at the end.
  let mediaRecorder: MediaRecorder | null = null;
  let recorderDest: MediaStreamAudioDestinationNode | null = null;
  let recordedChunks: Blob[] = [];
  let recordedMimeType = '';
  let recorderStopPromise: Promise<void> | null = null;
  let resolveRecorderStop: (() => void) | null = null;

  if (recordUntilStopped && typeof MediaRecorder !== 'undefined') {
    try {
      recorderDest = audioCtx.createMediaStreamDestination();
      mixerGain.connect(recorderDest);
      recordedMimeType = pickPreferredRecorderMimeType();
      const recorderOptions: MediaRecorderOptions = {
        audioBitsPerSecond: FULL_MEETING_AUDIO_BITRATE,
      };
      if (recordedMimeType) {
        recorderOptions.mimeType = recordedMimeType;
      }
      mediaRecorder = new MediaRecorder(recorderDest.stream, recorderOptions);
      recordedMimeType = mediaRecorder.mimeType || recordedMimeType || 'audio/webm';
      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunks.push(event.data);
        }
      };
      recorderStopPromise = new Promise<void>((resolve) => {
        resolveRecorderStop = resolve;
      });
      mediaRecorder.onstop = () => {
        resolveRecorderStop?.();
        resolveRecorderStop = null;
      };
      mediaRecorder.start(5000);
    } catch {
      // Fall back to in-memory downsampled mono PCM if MediaRecorder cannot start
      try {
        recorderDest?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      recorderDest = null;
      mediaRecorder = null;
      recordedChunks = [];
      recorderStopPromise = null;
      resolveRecorderStop = null;
    }
  }

  let pcmChunks: Float32Array[] = [];
  let accumulatedSamples = 0;
  let sessionSumSq = 0;
  let sessionSampleCount = 0;
  let stopped = false;
  let lastLevelEmitMs = 0;
  let totalCallbacks = 0;
  let slicesDispatched = 0;
  let slicesSkippedSilent = 0;
  let maxPeakSeen = 0;

  const targetSliceSamples = Math.round((sliceDurationMs / 1000) * audioCtx.sampleRate);

  // Keep AudioContext awake if OS/browser suspends it during an auto-detected background call
  const resumeWatchdog = window.setInterval(() => {
    if (!stopped && audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
  }, 1500);

  const flushMemoryBuffer = (isFinal: boolean): boolean => {
    if (recordUntilStopped) return false;
    if (accumulatedSamples === 0 || pcmChunks.length === 0) return false;

    // Take ownership of current buffer and immediately release references
    const batch = pcmChunks;
    const batchSamples = accumulatedSamples;
    pcmChunks = [];
    accumulatedSamples = 0;

    const durationSec = batchSamples / audioCtx.sampleRate;
    if (isFinal && durationSec < MIN_FINAL_CHUNK_SECONDS) {
      return false;
    }

    const { rms, peak } = analyzeChunkSignal(batch, batchSamples);
    if (peak > maxPeakSeen) maxPeakSeen = peak;

    const peakFloor = isFinal ? MIN_FINAL_PEAK_THRESHOLD : MIN_PEAK_SPEECH_THRESHOLD;
    if (rms < MIN_RMS_SPEECH_THRESHOLD && peak < peakFloor) {
      slicesSkippedSilent += 1;
      return false;
    }

    const pcm16 = downsampleAndNormalizeFloat32(
      batch,
      batchSamples,
      audioCtx.sampleRate,
      TARGET_SAMPLE_RATE,
      peak
    );
    const tempWavBlob = encodeMonoWavBlob(pcm16, TARGET_SAMPLE_RATE);
    slicesDispatched += 1;
    options.onAudioChunk?.(tempWavBlob, durationSec);
    return true;
  };

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    totalCallbacks += 1;
    const channelData = event.inputBuffer.getChannelData(0);

    // Track overall peak/RMS across sampled frames so silent calls spend 0 API calls
    let frameSumSq = 0;
    let framePeak = 0;
    let sampledCount = 0;
    for (let i = 0; i < channelData.length; i += 8) {
      const s = channelData[i];
      const abs = s < 0 ? -s : s;
      if (abs > framePeak) framePeak = abs;
      frameSumSq += s * s;
      sampledCount += 1;
    }
    if (framePeak > maxPeakSeen) maxPeakSeen = framePeak;
    sessionSumSq += frameSumSq;
    sessionSampleCount += sampledCount;

    if (
      options.onAudioLevel &&
      (!options.shouldEmitAudioLevel || options.shouldEmitAudioLevel())
    ) {
      const now = performance.now();
      if (now - lastLevelEmitMs >= 150) {
        lastLevelEmitMs = now;
        const rms = Math.sqrt(frameSumSq / Math.max(1, sampledCount));
        options.onAudioLevel(Math.min(1, Math.max(rms * 8.5, framePeak * 2.2)));
      }
    }

    // In compressed full-meeting mode, skip duplicating raw Float32 PCM in memory
    if (recordUntilStopped && mediaRecorder) {
      return;
    }

    // Copy frame into fresh buffer (AudioBuffer internals are reused by Web Audio)
    const copy = new Float32Array(channelData.length);
    copy.set(channelData);
    pcmChunks.push(copy);
    accumulatedSamples += copy.length;

    if (!recordUntilStopped && accumulatedSamples >= targetSliceSamples) {
      flushMemoryBuffer(false);
    }
  };

  // Detect if user manually stops sharing system audio in browser controls
  const handleTrackEnded = () => {
    if (stopped) return;
    const anyLive =
      Boolean(systemStream?.getAudioTracks().some((t) => t.readyState === 'live')) ||
      Boolean(micStream?.getAudioTracks().some((t) => t.readyState === 'live'));
    if (!anyLive) {
      options.onSourceEnded?.('Audio capture source ended.');
    }
  };

  systemStream?.getAudioTracks().forEach((t) => t.addEventListener('ended', handleTrackEnded));
  micStream?.getAudioTracks().forEach((t) => t.addEventListener('ended', handleTrackEnded));

  const flushNow = (): boolean => {
    if (stopped) return false;
    return flushMemoryBuffer(true);
  };

  const getDiagnostics = (): LiveAudioDiagnostics => ({
    sourceMode,
    audioCtxState: audioCtx.state,
    totalCallbacks,
    slicesDispatched,
    slicesSkippedSilent,
    maxPeakSeen,
  });

  const teardownResources = () => {
    pcmChunks = [];
    accumulatedSamples = 0;
    processor.onaudioprocess = null;

    try {
      processor.disconnect();
      silentSink.disconnect();
      recorderDest?.disconnect();
      mixerGain.disconnect();
      connectedNodes.forEach((node) => node.disconnect());
    } catch {
      // Ignore already-disconnected nodes
    }

    systemStream?.getAudioTracks().forEach((t) => {
      t.removeEventListener('ended', handleTrackEnded);
      t.stop();
    });
    retainedDisplayVideoTracks.forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore track stop errors
      }
    });
    micStream?.getAudioTracks().forEach((t) => {
      t.removeEventListener('ended', handleTrackEnded);
      t.stop();
    });

    void audioCtx.close().catch(() => {});
    options.onAudioLevel?.(0);
  };

  const stopAndFlush = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(resumeWatchdog);

    try {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        try {
          mediaRecorder.stop();
        } catch {
          // Ignore stop race
        }
      }
      flushMemoryBuffer(true);
    } finally {
      recordedChunks = [];
      mediaRecorder = null;
      teardownResources();
    }
  };

  const stopAndGetBlob = async (): Promise<Blob | null> => {
    if (stopped) return null;
    stopped = true;
    window.clearInterval(resumeWatchdog);

    const overallRms = Math.sqrt(sessionSumSq / Math.max(1, sessionSampleCount));
    const hasSpeechSignal =
      overallRms >= MIN_RMS_SPEECH_THRESHOLD || maxPeakSeen >= MIN_FINAL_PEAK_THRESHOLD;

    let finalBlob: Blob | null = null;

    try {
      if (mediaRecorder) {
        if (mediaRecorder.state !== 'inactive') {
          try {
            mediaRecorder.requestData();
          } catch {
            // Ignore if recorder doesn't support requestData right before stop
          }
          try {
            mediaRecorder.stop();
          } catch {
            resolveRecorderStop?.();
            resolveRecorderStop = null;
          }
          if (recorderStopPromise) {
            await Promise.race([
              recorderStopPromise,
              new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
            ]);
          }
        }
        if (hasSpeechSignal && recordedChunks.length > 0) {
          const assembled = new Blob(recordedChunks, {
            type: recordedMimeType || 'audio/webm',
          });
          if (assembled.size > 0) {
            finalBlob = assembled;
            slicesDispatched += 1;
          }
        } else if (!hasSpeechSignal) {
          slicesSkippedSilent += 1;
        }
      } else if (accumulatedSamples > 0 && pcmChunks.length > 0) {
        const durationSec = accumulatedSamples / audioCtx.sampleRate;
        const { rms, peak } = analyzeChunkSignal(pcmChunks, accumulatedSamples);
        if (peak > maxPeakSeen) maxPeakSeen = peak;
        if (
          durationSec >= MIN_FINAL_CHUNK_SECONDS &&
          (rms >= MIN_RMS_SPEECH_THRESHOLD || peak >= MIN_FINAL_PEAK_THRESHOLD)
        ) {
          const pcm16 = downsampleAndNormalizeFloat32(
            pcmChunks,
            accumulatedSamples,
            audioCtx.sampleRate,
            FALLBACK_FULL_MEETING_SAMPLE_RATE,
            peak
          );
          finalBlob = encodeMonoWavBlob(pcm16, FALLBACK_FULL_MEETING_SAMPLE_RATE);
          slicesDispatched += 1;
        } else {
          slicesSkippedSilent += 1;
        }
      }
    } finally {
      recordedChunks = [];
      mediaRecorder = null;
      recorderStopPromise = null;
      resolveRecorderStop = null;
      teardownResources();
    }

    return finalBlob;
  };

  return {
    sourceMode,
    warnings,
    micBlockedByOs,
    flushNow,
    getDiagnostics,
    stopAndFlush,
    stopAndGetBlob,
  };
}
