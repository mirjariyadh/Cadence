import type { NotificationSoundPreset } from '../types/models';

export const NOTIFICATION_SOUND_OPTIONS: Array<{
  id: NotificationSoundPreset;
  label: string;
}> = [
  { id: 'chime', label: 'Warm Chime' },
  { id: 'bell', label: 'Desk Bell' },
  { id: 'pulse', label: 'Minimal Pulse' },
  { id: 'soft', label: 'Soft Swell' },
  { id: 'none', label: 'Silent' },
];

export const REMINDER_INTERVAL_OPTIONS: Array<{
  minutes: number;
  label: string;
}> = [
  { minutes: 0, label: '25m Focus end only' },
  { minutes: 15, label: 'Every 15 minutes' },
  { minutes: 25, label: 'Every 25 minutes' },
  { minutes: 30, label: 'Every 30 minutes' },
  { minutes: 45, label: 'Every 45 minutes' },
  { minutes: 60, label: 'Every 60 minutes' },
];

interface ToneSpec {
  freq: number;
  startOffset: number;
  duration: number;
  gainPeak: number;
  type?: OscillatorType;
  attack?: number;
}

const WORKSPACE_STORAGE_KEY = 'cadence_workspace_v1';
const VALID_PRESETS = new Set<NotificationSoundPreset>([
  'chime',
  'bell',
  'pulse',
  'soft',
  'none',
]);

let sharedAudioContext: AudioContext | null = null;
let audioUnlockBound = false;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

// Unlock AudioContext on first user interaction in standard web browsers
function bindAudioUnlockOnce(): void {
  if (audioUnlockBound || typeof window === 'undefined') return;
  audioUnlockBound = true;
  const unlock = () => {
    const ctx = getOrCreateAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}

bindAudioUnlockOnce();

function buildPresetTones(preset: NotificationSoundPreset, volumePercent: number): ToneSpec[] {
  const scale = Math.min(1, Math.max(0, volumePercent / 100)) * 0.55;
  if (scale <= 0) return [];

  switch (preset) {
    case 'chime':
      // Clear two-note ascending harmonic chime (C5 -> G5)
      return [
        { freq: 523.25, startOffset: 0, duration: 0.42, gainPeak: scale },
        { freq: 783.99, startOffset: 0.14, duration: 0.62, gainPeak: scale * 0.92 },
      ];
    case 'bell':
      // Clear meditative desk bell with bright overtone
      return [
        { freq: 880, startOffset: 0, duration: 0.9, gainPeak: scale * 0.88 },
        { freq: 1760, startOffset: 0, duration: 0.42, gainPeak: scale * 0.28 },
      ];
    case 'pulse':
      // Crisp minimalist double-tap pulse
      return [
        {
          freq: 659.25,
          startOffset: 0,
          duration: 0.14,
          gainPeak: scale * 0.85,
          type: 'triangle',
          attack: 0.008,
        },
        {
          freq: 880,
          startOffset: 0.16,
          duration: 0.24,
          gainPeak: scale * 0.9,
          type: 'triangle',
          attack: 0.008,
        },
      ];
    case 'soft':
      // Warm gentle two-note swell (E4 -> B4)
      return [
        { freq: 329.63, startOffset: 0, duration: 0.55, gainPeak: scale * 0.92, attack: 0.035 },
        { freq: 493.88, startOffset: 0.18, duration: 0.72, gainPeak: scale * 0.82, attack: 0.035 },
      ];
    default:
      return [];
  }
}

function scheduleTone(ctx: AudioContext, baseTime: number, options: ToneSpec): void {
  const startAt = baseTime + options.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(options.freq, startAt);

  const attack = options.attack ?? 0.015;
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, options.gainPeak), startAt + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + options.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startAt);
  osc.stop(startAt + options.duration + 0.04);
}

/**
 * Fallback PCM WAV generator played via HTMLAudioElement in case Web Audio API
 * is unavailable or refuses to resume.
 */
function playFallbackWavTones(tones: ToneSpec[]): void {
  if (typeof window === 'undefined' || tones.length === 0) return;
  try {
    const sampleRate = 22050;
    const totalSec =
      Math.max(...tones.map((t) => t.startOffset + t.duration)) + 0.06;
    const numSamples = Math.max(1, Math.ceil(totalSec * sampleRate));
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i += 1) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i += 1) {
      const t = i / sampleRate;
      let sample = 0;
      for (const tone of tones) {
        const localT = t - tone.startOffset;
        if (localT < 0 || localT > tone.duration) continue;
        const attack = tone.attack ?? 0.015;
        let env = 1;
        if (localT < attack) {
          env = localT / Math.max(0.001, attack);
        } else {
          const decayFrac = (localT - attack) / Math.max(0.001, tone.duration - attack);
          env = Math.pow(0.002, decayFrac);
        }
        const phase = 2 * Math.PI * tone.freq * localT;
        const wave =
          tone.type === 'triangle'
            ? (2 / Math.PI) * Math.asin(Math.sin(phase))
            : Math.sin(phase);
        sample += wave * tone.gainPeak * env;
      }
      const clamped = Math.max(-0.98, Math.min(0.98, sample));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.volume = 1;
    const cleanup = () => URL.revokeObjectURL(url);
    audio.addEventListener('ended', cleanup, { once: true });
    audio.addEventListener('error', cleanup, { once: true });
    void audio.play().catch(cleanup);
  } catch {
    // Ignore playback restrictions
  }
}

export function getStoredNotificationSoundSettings(): {
  enabled: boolean;
  preset: NotificationSoundPreset;
  volume: number;
} {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      return { enabled: true, preset: 'chime', volume: 70 };
    }
    const parsed = JSON.parse(raw) as {
      settings?: {
        notificationSoundEnabled?: unknown;
        notificationSoundPreset?: unknown;
        notificationVolume?: unknown;
      };
    };
    const settings = parsed?.settings;
    const enabled =
      typeof settings?.notificationSoundEnabled === 'boolean'
        ? settings.notificationSoundEnabled
        : true;
    const rawPreset = settings?.notificationSoundPreset as NotificationSoundPreset;
    const preset: NotificationSoundPreset = VALID_PRESETS.has(rawPreset)
      ? rawPreset
      : 'chime';
    const rawVol = Number(settings?.notificationVolume);
    const volume = Number.isFinite(rawVol) ? Math.min(100, Math.max(0, rawVol)) : 70;
    return { enabled, preset, volume };
  } catch {
    return { enabled: true, preset: 'chime', volume: 70 };
  }
}

/**
 * Plays a pleasant, self-contained Web Audio notification chime.
 * Awaits AudioContext.resume() before scheduling tones (fixing silent first/background playback)
 * and falls back to an inline WAV Audio element if Web Audio cannot run.
 */
export function playNotificationSound(
  preset: NotificationSoundPreset,
  volumePercent = 70
): void {
  if (preset === 'none' || volumePercent <= 0) return;

  const tones = buildPresetTones(preset, volumePercent);
  if (tones.length === 0) return;

  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    playFallbackWavTones(tones);
    return;
  }

  const runSchedule = () => {
    try {
      if (ctx.state !== 'running') {
        playFallbackWavTones(tones);
        return;
      }
      const baseTime = ctx.currentTime + 0.01;
      for (const tone of tones) {
        scheduleTone(ctx, baseTime, tone);
      }
    } catch {
      playFallbackWavTones(tones);
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(runSchedule)
      .catch(() => {
        playFallbackWavTones(tones);
      });
  } else {
    runSchedule();
  }
}

/**
 * Plays the user's currently configured Cadence notification sound (respecting
 * Settings toggle, sound preset, and volume). Returns true if a sound was triggered.
 */
export function playAppNotificationSound(): boolean {
  const { enabled, preset, volume } = getStoredNotificationSoundSettings();
  if (!enabled || preset === 'none' || volume <= 0) {
    return false;
  }
  playNotificationSound(preset, volume);
  return true;
}
