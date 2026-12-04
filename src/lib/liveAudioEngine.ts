// Strictly in-memory Web Audio capture engine for Live Transcript.
// Mixes PC system audio (loopback) + microphone input via AudioContext,
// slices into temporary 20-second mono 16kHz WAV Blobs, and immediately clears
// all PCM buffers from memory after handoff. Never writes audio to disk or storage.

export type AudioCaptureSourceMode = 'system_and_mic' | 'mic_only' | 'system_only';

export interface LiveAudioCaptureOptions {
  sliceDurationMs?: number; // Defaults to 20_000 ms (20 seconds)
  includeSystemAudio?: boolean;
  includeMicrophone?: boolean;
  onAudioChunk: (blob: Blob, durationSec: number) => void;
  onAudioLevel?: (level: number) => void; // 0..1 normalized live meter
  onSourceEnded?: (reason: string) => void;
}

export interface LiveAudioCaptureSession {
  sourceMode: AudioCaptureSourceMode;
  warnings: string[];
  stopAndFlush: () => void;
}

const TARGET_SAMPLE_RATE = 16_000;
const MIN_RMS_SPEECH_THRESHOLD = 0.0022;
const MIN_FINAL_CHUNK_SECONDS = 1.2;

function downsampleFloat32(
  chunks: Float32Array[],
  totalSamples: number,
  inputRate: number,
  outputRate: number
): Int16Array {
  const merged = new Float32Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  if (inputRate <= outputRate) {
    const out = new Int16Array(merged.length);
    for (let i = 0; i < merged.length; i++) {
      const clamped = Math.max(-1, Math.min(1, merged[i]));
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
    const sample = count > 0 ? sum / count : merged[start] || 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}

function encodeMonoWavBlob(pcm16: Int16Array, sampleRate: number): Blob {
  const dataByteLength = pcm16.length * 2;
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

  let writeOffset = 44;
  for (let i = 0; i < pcm16.length; i++) {
    view.setInt16(writeOffset, pcm16[i], true);
    writeOffset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function computeChunkRms(chunks: Float32Array[], totalSamples: number): number {
  if (totalSamples <= 0) return 0;
  let sumSq = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = chunk[i];
      sumSq += s * s;
    }
  }
  return Math.sqrt(sumSq / totalSamples);
}

export async function startLiveAudioCapture(
  options: LiveAudioCaptureOptions
): Promise<LiveAudioCaptureSession> {
  if (!navigator.mediaDevices) {
    throw new Error('Audio capture is not available in this browser environment.');
  }

  const sliceDurationMs = options.sliceDurationMs ?? 20_000;
  const wantSystem = options.includeSystemAudio !== false;
  const wantMic = options.includeMicrophone !== false;
  const warnings: string[] = [];

  let systemStream: MediaStream | null = null;
  let micStream: MediaStream | null = null;

  // 1) Request PC system audio (loopback) via Display Media — discard video tracks immediately
  if (wantSystem && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    try {
      const rawDisplayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      // Immediately stop and discard any video track so we never capture video frames
      for (const videoTrack of rawDisplayStream.getVideoTracks()) {
        videoTrack.stop();
        rawDisplayStream.removeTrack(videoTrack);
      }

      if (rawDisplayStream.getAudioTracks().length > 0) {
        systemStream = rawDisplayStream;
      } else {
        warnings.push(
          'System audio was not shared — continuing with microphone input only. (Tip: check "Share system audio" when prompted.)'
        );
      }
    } catch {
      warnings.push('System audio capture skipped — using microphone input only.');
    }
  }

  // 2) Request microphone input
  if (wantMic && typeof navigator.mediaDevices.getUserMedia === 'function') {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch {
      if (systemStream) {
        warnings.push('Microphone permission denied — capturing PC system audio only.');
      }
    }
  }

  if (!systemStream && !micStream) {
    throw new Error(
      'No audio source was granted. Allow microphone access or share system audio to start live transcription.'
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
    micStream?.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API (AudioContext) is not supported in this browser.');
  }

  const audioCtx = new AudioCtxCtor();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const mixerGain = audioCtx.createGain();
  mixerGain.gain.value = 1.0;

  const connectedNodes: AudioNode[] = [];

  if (systemStream) {
    const sysSource = audioCtx.createMediaStreamSource(systemStream);
    const sysGain = audioCtx.createGain();
    sysGain.gain.value = micStream ? 0.85 : 1.0;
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

  let pcmChunks: Float32Array[] = [];
  let accumulatedSamples = 0;
  let stopped = false;
  let lastLevelEmitMs = 0;

  const targetSliceSamples = Math.round((sliceDurationMs / 1000) * audioCtx.sampleRate);

  const flushMemoryBuffer = (isFinal: boolean) => {
    if (accumulatedSamples === 0 || pcmChunks.length === 0) return;

    // Take ownership of current buffer and immediately release references
    const batch = pcmChunks;
    const batchSamples = accumulatedSamples;
    pcmChunks = [];
    accumulatedSamples = 0;

    const durationSec = batchSamples / audioCtx.sampleRate;
    if (isFinal && durationSec < MIN_FINAL_CHUNK_SECONDS) {
      return;
    }

    const rms = computeChunkRms(batch, batchSamples);
    if (rms < MIN_RMS_SPEECH_THRESHOLD) {
      // Discard silent slices without sending to the API
      return;
    }

    const pcm16 = downsampleFloat32(batch, batchSamples, audioCtx.sampleRate, TARGET_SAMPLE_RATE);
    const tempWavBlob = encodeMonoWavBlob(pcm16, TARGET_SAMPLE_RATE);
    options.onAudioChunk(tempWavBlob, durationSec);
  };

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    // Copy frame into fresh buffer (AudioBuffer internals are reused by Web Audio)
    const copy = new Float32Array(channelData.length);
    copy.set(channelData);
    pcmChunks.push(copy);
    accumulatedSamples += copy.length;

    if (options.onAudioLevel) {
      const now = performance.now();
      if (now - lastLevelEmitMs >= 110) {
        lastLevelEmitMs = now;
        let sumSq = 0;
        for (let i = 0; i < copy.length; i += 4) {
          sumSq += copy[i] * copy[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, Math.ceil(copy.length / 4)));
        options.onAudioLevel(Math.min(1, rms * 6.5));
      }
    }

    if (accumulatedSamples >= targetSliceSamples) {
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

  const stopAndFlush = () => {
    if (stopped) return;
    stopped = true;

    try {
      flushMemoryBuffer(true);
    } finally {
      pcmChunks = [];
      accumulatedSamples = 0;
      processor.onaudioprocess = null;

      try {
        processor.disconnect();
        silentSink.disconnect();
        mixerGain.disconnect();
        connectedNodes.forEach((node) => node.disconnect());
      } catch {
        // Ignore already-disconnected nodes
      }

      systemStream?.getAudioTracks().forEach((t) => {
        t.removeEventListener('ended', handleTrackEnded);
        t.stop();
      });
      micStream?.getAudioTracks().forEach((t) => {
        t.removeEventListener('ended', handleTrackEnded);
        t.stop();
      });

      void audioCtx.close().catch(() => {});
      options.onAudioLevel?.(0);
    }
  };

  return {
    sourceMode,
    warnings,
    stopAndFlush,
  };
}
