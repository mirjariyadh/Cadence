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

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx();
  }
  if (sharedAudioContext.state === 'suspended') {
    void sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    freq: number;
    startOffset: number;
    duration: number;
    gainPeak: number;
    type?: OscillatorType;
    attack?: number;
  }
) {
  const now = ctx.currentTime + options.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(options.freq, now);

  const attack = options.attack ?? 0.015;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, options.gainPeak), now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + options.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + options.duration + 0.03);
}

/**
 * Plays a pleasant, self-contained Web Audio reminder chime.
 * Works 100% offline in both web PWA and Electron desktop builds.
 */
export function playNotificationSound(
  preset: NotificationSoundPreset,
  volumePercent = 70
): void {
  if (preset === 'none' || volumePercent <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const scale = Math.min(1, Math.max(0, volumePercent / 100)) * 0.28;

  try {
    switch (preset) {
      case 'chime': {
        // Two-note ascending harmonic chime (C5 -> G5)
        scheduleTone(ctx, { freq: 523.25, startOffset: 0, duration: 0.45, gainPeak: scale });
        scheduleTone(ctx, { freq: 783.99, startOffset: 0.14, duration: 0.65, gainPeak: scale * 0.9 });
        break;
      }
      case 'bell': {
        // Clear meditative desk bell with subtle overtone
        scheduleTone(ctx, { freq: 880, startOffset: 0, duration: 0.95, gainPeak: scale * 0.85 });
        scheduleTone(ctx, {
          freq: 1760,
          startOffset: 0,
          duration: 0.45,
          gainPeak: scale * 0.25,
        });
        break;
      }
      case 'pulse': {
        // Crisp minimalist double-tap pulse
        scheduleTone(ctx, {
          freq: 659.25,
          startOffset: 0,
          duration: 0.14,
          gainPeak: scale * 0.8,
          type: 'triangle',
          attack: 0.008,
        });
        scheduleTone(ctx, {
          freq: 880,
          startOffset: 0.16,
          duration: 0.22,
          gainPeak: scale * 0.85,
          type: 'triangle',
          attack: 0.008,
        });
        break;
      }
      case 'soft': {
        // Gentle low warm swell (E4 -> B4)
        scheduleTone(ctx, {
          freq: 329.63,
          startOffset: 0,
          duration: 0.6,
          gainPeak: scale * 0.9,
          attack: 0.04,
        });
        scheduleTone(ctx, {
          freq: 493.88,
          startOffset: 0.2,
          duration: 0.75,
          gainPeak: scale * 0.75,
          attack: 0.04,
        });
        break;
      }
    }
  } catch {
    // Ignore audio context autoplay restrictions silently
  }
}
