import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  computeSessionConcentration,
  CONCENTRATION_TIER_META,
  type ConcentrationTier,
} from '../lib/concentrationTelemetry';

type CrewAnimState = 'running' | 'paused' | 'idle';

interface EngineeringCrewStripProps {
  visible: boolean;
}

interface CrewMotionProfile {
  accent: string;
  accentSoft: string;
  accentGlow: string;
  horizonBg: string;
  datumColor: string;
  leftTag: string;
  walkADur: string;
  walkBDur: string;
  strideDur: string;
  armDur: string;
  bobSlowDur: string;
  scanDur: string;
  sketchDur: string;
  sketchDelay: string;
  cursorDur: string;
  droneDur: string;
  sparkDur: string;
  steamDur: string;
  ledDur: string;
  scanOpacityMin: string;
  scanOpacityMax: string;
  deskGlowOpacity: number;
  showBeam: boolean;
  showWalkers: boolean;
  showSparks: boolean;
  showDrone: boolean;
}

const TIER_MOTION_PROFILES: Record<ConcentrationTier, CrewMotionProfile> = {
  deep_flow: {
    accent: CONCENTRATION_TIER_META.deep_flow.hex,
    accentSoft: 'rgba(66,213,245,0.28)',
    accentGlow: 'rgba(66,213,245,0.56)',
    horizonBg: 'linear-gradient(to top, rgba(66,213,245,0.20), transparent 70%)',
    datumColor: 'rgba(66,213,245,0.6)',
    leftTag: 'SCAN:DEEP',
    walkADur: '9.5s',
    walkBDur: '11s',
    strideDur: '0.28s',
    armDur: '0.46s',
    bobSlowDur: '1.3s',
    scanDur: '2.3s',
    sketchDur: '2.6s',
    sketchDelay: '0.6s',
    cursorDur: '2.1s',
    droneDur: '6.8s',
    sparkDur: '1.15s',
    steamDur: '1.4s',
    ledDur: '0.75s',
    scanOpacityMin: '0.32',
    scanOpacityMax: '0.64',
    deskGlowOpacity: 0.45,
    showBeam: true,
    showWalkers: true,
    showSparks: true,
    showDrone: true,
  },
  steady: {
    accent: CONCENTRATION_TIER_META.steady.hex,
    accentSoft: 'rgba(52,211,153,0.22)',
    accentGlow: 'rgba(52,211,153,0.42)',
    horizonBg: 'linear-gradient(to top, rgba(52,211,153,0.14), transparent 70%)',
    datumColor: 'rgba(52,211,153,0.46)',
    leftTag: 'SCAN:STDY',
    walkADur: '14s',
    walkBDur: '16.5s',
    strideDur: '0.44s',
    armDur: '0.72s',
    bobSlowDur: '2.1s',
    scanDur: '3.9s',
    sketchDur: '4.4s',
    sketchDelay: '1.1s',
    cursorDur: '3.6s',
    droneDur: '10s',
    sparkDur: '1.65s',
    steamDur: '1.9s',
    ledDur: '1.35s',
    scanOpacityMin: '0.20',
    scanOpacityMax: '0.45',
    deskGlowOpacity: 0.3,
    showBeam: true,
    showWalkers: true,
    showSparks: true,
    showDrone: true,
  },
  light_review: {
    accent: CONCENTRATION_TIER_META.light_review.hex,
    accentSoft: 'rgba(245,185,66,0.19)',
    accentGlow: 'rgba(245,185,66,0.34)',
    horizonBg: 'linear-gradient(to top, rgba(245,185,66,0.10), transparent 70%)',
    datumColor: 'rgba(245,185,66,0.38)',
    leftTag: 'SCAN:REVW',
    walkADur: '22s',
    walkBDur: '25s',
    strideDur: '0.68s',
    armDur: '1.15s',
    bobSlowDur: '3.2s',
    scanDur: '6.2s',
    sketchDur: '6.8s',
    sketchDelay: '1.9s',
    cursorDur: '5.8s',
    droneDur: '15s',
    sparkDur: '2.4s',
    steamDur: '2.5s',
    ledDur: '2.2s',
    scanOpacityMin: '0.12',
    scanOpacityMax: '0.28',
    deskGlowOpacity: 0.18,
    showBeam: true,
    showWalkers: true,
    showSparks: false,
    showDrone: true,
  },
  low_idle: {
    accent: '#94A3B8',
    accentSoft: 'rgba(100,116,139,0.16)',
    accentGlow: 'rgba(100,116,139,0.22)',
    horizonBg: 'linear-gradient(to top, rgba(100,116,139,0.07), transparent 70%)',
    datumColor: 'rgba(100,116,139,0.38)',
    leftTag: 'SCAN:LOW',
    walkADur: '34s',
    walkBDur: '38s',
    strideDur: '0.95s',
    armDur: '1.6s',
    bobSlowDur: '4.2s',
    scanDur: '9.5s',
    sketchDur: '10s',
    sketchDelay: '2.8s',
    cursorDur: '8s',
    droneDur: '22s',
    sparkDur: '3s',
    steamDur: '2.3s',
    ledDur: '3.0s',
    scanOpacityMin: '0.06',
    scanOpacityMax: '0.15',
    deskGlowOpacity: 0.1,
    showBeam: false,
    showWalkers: false,
    showSparks: false,
    showDrone: false,
  },
};

const TIER_SHORT_LABEL: Record<ConcentrationTier, string> = {
  deep_flow: 'DEEP',
  steady: 'STDY',
  light_review: 'REVW',
  low_idle: 'LOW',
};

const INPUT_ACTIVE_HOLD_MS = 4000;
const INPUT_THROTTLE_MS = 250;

/**
 * Lightweight, toggleable animated BIM & CAD crew scene embedded inside the
 * Stopwatch background bezel. Uses pure inline SVG + GPU-composited CSS animations
 * (0 rAF loops, ~0% CPU), keeps full crew motion continuously visible, responds to
 * live movement/clicks/keys even when a task is paused or stopped, drives speed & glow
 * from live Work Concentration when running, respects prefers-reduced-motion, and
 * pauses automatically when the window is minimized/hidden.
 */
export const EngineeringCrewStrip = memo(function EngineeringCrewStrip({
  visible,
}: EngineeringCrewStripProps) {
  const { activeTimer, elapsedSeconds, liveActivity } = useWorkspace();
  const [docHidden, setDocHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [hasRecentInput, setHasRecentInput] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const lastTriggerRef = useRef<number>(0);

  useEffect(() => {
    const onVisibility = () => {
      setDocHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Track passive window input (movement/clicks/scroll/keys) and optional desktop global
  // activity deltas so crew movement stays lively whenever activity is detected, even
  // while a task is paused or stopped.
  useEffect(() => {
    if (!visible) return;

    const triggerInputActivity = () => {
      const now = Date.now();
      if (now - lastTriggerRef.current < INPUT_THROTTLE_MS && idleTimerRef.current !== null) {
        return;
      }
      lastTriggerRef.current = now;
      setHasRecentInput((prev) => (prev ? prev : true));

      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null;
        setHasRecentInput(false);
      }, INPUT_ACTIVE_HOLD_MS);
    };

    window.addEventListener('mousemove', triggerInputActivity, { passive: true });
    window.addEventListener('pointermove', triggerInputActivity, { passive: true });
    window.addEventListener('mousedown', triggerInputActivity, { passive: true });
    window.addEventListener('click', triggerInputActivity, { passive: true });
    window.addEventListener('wheel', triggerInputActivity, { passive: true });
    window.addEventListener('keydown', triggerInputActivity, { passive: true });
    window.addEventListener('touchstart', triggerInputActivity, { passive: true });

    const unsubscribeDesktop = window.cadenceDesktop?.onActivityDelta?.((delta) => {
      if (
        (delta?.mouseMoves ?? 0) > 0 ||
        (delta?.mouseDistancePx ?? 0) > 0 ||
        (delta?.mouseClicks ?? 0) > 0 ||
        (delta?.keyPresses ?? 0) > 0 ||
        (delta?.activeSeconds ?? 0) > 0
      ) {
        triggerInputActivity();
      }
    });

    return () => {
      window.removeEventListener('mousemove', triggerInputActivity);
      window.removeEventListener('pointermove', triggerInputActivity);
      window.removeEventListener('mousedown', triggerInputActivity);
      window.removeEventListener('click', triggerInputActivity);
      window.removeEventListener('wheel', triggerInputActivity);
      window.removeEventListener('keydown', triggerInputActivity);
      window.removeEventListener('touchstart', triggerInputActivity);
      unsubscribeDesktop?.();
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [visible]);

  if (!visible) return null;

  const state: CrewAnimState = activeTimer
    ? activeTimer.isPaused
      ? 'paused'
      : 'running'
    : 'idle';

  const isRunning = state === 'running';
  const isPaused = state === 'paused';

  const sessionConc = computeSessionConcentration(liveActivity, elapsedSeconds);
  const hasTelemetry = Boolean(activeTimer && sessionConc.hasTelemetry);
  const activeTier: ConcentrationTier = hasTelemetry ? sessionConc.tier : 'low_idle';
  const concScore = sessionConc.concentrationScore;

  // Pick motion profile so the crew keeps moving continuously in every state:
  // - Running with telemetry: follows live Work Concentration tier (or steady on active input)
  // - Paused or stopped: lively steady motion when movement/click is detected, calm cruise otherwise
  const motionTier: ConcentrationTier = isRunning
    ? hasTelemetry && activeTier !== 'low_idle'
      ? activeTier
      : hasRecentInput
        ? 'steady'
        : 'light_review'
    : hasRecentInput
      ? 'steady'
      : 'light_review';

  const tierProfile = TIER_MOTION_PROFILES[motionTier];
  const emerald = '#34D399';
  const amber = '#F5B942';
  const cyan = '#42D5F5';

  const accent = isPaused ? amber : isRunning ? tierProfile.accent : cyan;
  const accentSoft = isPaused
    ? hasRecentInput
      ? 'rgba(245,185,66,0.28)'
      : 'rgba(245,185,66,0.20)'
    : isRunning
      ? tierProfile.accentSoft
      : hasRecentInput
        ? 'rgba(66,213,245,0.22)'
        : 'rgba(66,213,245,0.14)';
  const accentGlow = isPaused
    ? hasRecentInput
      ? 'rgba(245,185,66,0.5)'
      : 'rgba(245,185,66,0.34)'
    : isRunning
      ? tierProfile.accentGlow
      : hasRecentInput
        ? 'rgba(66,213,245,0.34)'
        : 'rgba(52,211,153,0.18)';
  const horizonBg = isPaused
    ? hasRecentInput
      ? 'linear-gradient(to top, rgba(245,185,66,0.18), transparent 70%)'
      : 'linear-gradient(to top, rgba(245,185,66,0.11), transparent 70%)'
    : isRunning
      ? tierProfile.horizonBg
      : hasRecentInput
        ? 'linear-gradient(to top, rgba(66,213,245,0.13), transparent 70%)'
        : 'linear-gradient(to top, rgba(52,211,153,0.08), transparent 70%)';
  const datumColor = isPaused
    ? 'rgba(245,185,66,0.52)'
    : isRunning
      ? tierProfile.datumColor
      : hasRecentInput
        ? 'rgba(66,213,245,0.48)'
        : 'rgba(41,55,70,0.85)';

  // Always display full moving crew scene (walkers, laser beam, drone, drafting board & arms)
  const showWalkers = true;
  const showBeam = true;
  const showDrone = true;
  const isAnimatingDraft = true;
  const showSparks = isRunning
    ? (hasTelemetry ? TIER_MOTION_PROFILES[activeTier].showSparks : hasRecentInput)
    : hasRecentInput;
  const deskGlowOpacity = isPaused
    ? hasRecentInput
      ? 0.34
      : 0.22
    : isRunning
      ? tierProfile.deskGlowOpacity
      : hasRecentInput
        ? 0.26
        : 0.14;

  const leftTag = isPaused
    ? hasRecentInput
      ? 'HOLD:ACTV'
      : 'HOLD:PAUSE'
    : isRunning
      ? hasTelemetry
        ? TIER_MOTION_PROFILES[activeTier].leftTag
        : hasRecentInput
          ? 'SCAN:ACTV'
          : 'SCAN:WAIT'
      : hasRecentInput
        ? 'SITE:ACTV'
        : 'SITE:LOOP';

  const rightTag = isPaused
    ? hasRecentInput
      ? 'LIVE · MOVE'
      : hasTelemetry
        ? `HOLD · ${concScore}%`
        : 'BIM:HOLD'
    : isRunning
      ? hasTelemetry
        ? `${TIER_SHORT_LABEL[activeTier]} · ${concScore}%`
        : hasRecentInput
          ? 'LIVE · MOVE'
          : 'BIM:WAIT'
      : hasRecentInput
        ? 'LIVE · MOVE'
        : 'CAD:STBY';

  const crewStyleVars = {
    '--crew-walk-a-dur': tierProfile.walkADur,
    '--crew-walk-b-dur': tierProfile.walkBDur,
    '--crew-stride-dur': tierProfile.strideDur,
    '--crew-arm-dur': tierProfile.armDur,
    '--crew-bob-slow-dur': tierProfile.bobSlowDur,
    '--crew-scan-dur': tierProfile.scanDur,
    '--crew-sketch-dur': tierProfile.sketchDur,
    '--crew-sketch-delay': tierProfile.sketchDelay,
    '--crew-cursor-dur': tierProfile.cursorDur,
    '--crew-drone-dur': tierProfile.droneDur,
    '--crew-spark-dur': tierProfile.sparkDur,
    '--crew-steam-dur': tierProfile.steamDur,
    '--crew-led-dur': tierProfile.ledDur,
    '--crew-scan-opacity-min': tierProfile.scanOpacityMin,
    '--crew-scan-opacity-max': tierProfile.scanOpacityMax,
  } as CSSProperties;

  return (
    <div
      data-cadence-chrome="crew-backdrop"
      data-anim-state={state}
      data-input-active={hasRecentInput ? 'true' : 'false'}
      data-concentration-tier={isRunning || isPaused ? activeTier : 'idle'}
      data-doc-hidden={docHidden ? 'true' : 'false'}
      aria-hidden="true"
      style={crewStyleVars}
      className="cadence-crew-strip absolute inset-0 z-0 pointer-events-none select-none overflow-hidden rounded-[3px]"
    >
      {/* Subtle CAD hairline drafting grid across the stopwatch background */}
      <div
        className="absolute inset-0 opacity-75"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(41,55,70,0.42) 1px, transparent 1px), linear-gradient(to bottom, rgba(41,55,70,0.34) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      />

      {/* Ambient horizon glow tied to live timer & concentration tier */}
      <div
        className="absolute inset-x-0 bottom-0 h-14 transition-colors duration-500"
        style={{ background: horizonBg }}
      />

      {/* Drafting floor datum line */}
      <div
        className="absolute left-0 right-0 bottom-[3px] h-px transition-colors duration-500"
        style={{ backgroundColor: datumColor }}
      />

      {/* Overhead BIM Drone flight lane (cruises cleanly across upper stopwatch sky) */}
      <svg
        width="360"
        height="34"
        viewBox="0 0 360 34"
        preserveAspectRatio="xMidYMin meet"
        className="absolute top-[28px] inset-x-0 w-full h-[34px] opacity-80 overflow-visible"
        shapeRendering="crispEdges"
      >
        {showDrone ? (
          <g className="cadence-crew-drone">
            <polygon points="8,8 1,32 15,32" fill={accentSoft} opacity={isPaused ? 0.25 : 0.45} />
            <rect x="1" y="3" width="4" height="1" fill={accent} className="cadence-crew-rotor" />
            <rect x="11" y="3" width="4" height="1" fill={accent} className="cadence-crew-rotor" />
            <rect x="2" y="4" width="12" height="1.5" fill="#475569" />
            <rect x="5" y="4.5" width="6" height="3" fill="#1E293B" stroke={accent} strokeWidth="0.6" />
            <rect
              x="7"
              y="6"
              width="2"
              height="1.5"
              fill={isPaused ? amber : emerald}
              className="cadence-crew-led"
            />
          </g>
        ) : (
          <g transform="translate(172, 2)" className={isRunning ? 'cadence-crew-bob-slow' : undefined}>
            <rect x="1" y="3" width="4" height="1" fill="#64748B" opacity="0.5" />
            <rect x="11" y="3" width="4" height="1" fill="#64748B" opacity="0.5" />
            <rect x="2" y="4" width="12" height="1.5" fill="#475569" />
            <rect x="5" y="4.5" width="6" height="3" fill="#1E293B" stroke="#475569" strokeWidth="0.6" />
            <rect
              x="7"
              y="6"
              width="2"
              height="1.5"
              fill={emerald}
              opacity="0.55"
              className={isRunning ? 'cadence-crew-led' : undefined}
            />
          </g>
        )}
      </svg>

      {/* Floor-level 3-vignette living engineering crew (anchored neatly along bottom of bezel) */}
      <div className="absolute inset-x-0 bottom-0 h-10 px-2 flex items-end justify-between opacity-75">
        {/* LEFT VIGNETTE: Surveying Engineer & Laser Total Station */}
        <svg
          width="110"
          height="40"
          viewBox="0 0 110 40"
          className="h-10 w-[104px] shrink-0 overflow-visible"
          shapeRendering="crispEdges"
        >
          <rect x="6" y="34" width="1" height="3" fill="#293746" />
          <rect x="40" y="33" width="1" height="4" fill={accent} opacity={isRunning ? 0.85 : 0.45} />
          <rect x="86" y="34" width="1" height="3" fill="#293746" />

          {/* Sweeping laser scan beam + LiDAR point-cloud dots */}
          {showBeam && (
            <>
              <g className="cadence-crew-scan-beam">
                <polygon points="54,19 210,4 210,30" fill={accentSoft} />
                <line
                  x1="54"
                  y1="19"
                  x2="210"
                  y2="19"
                  stroke={accent}
                  strokeWidth="1"
                  strokeDasharray="4 3"
                  opacity="0.68"
                />
              </g>
              <rect x="92" y="15" width="2" height="2" fill={accent} className="cadence-crew-point-dot-a" />
              <rect x="130" y="21" width="1.5" height="1.5" fill={emerald} className="cadence-crew-point-dot-b" />
              <rect x="172" y="12" width="2" height="2" fill={accent} className="cadence-crew-point-dot-c" />
            </>
          )}

          {/* Total Station on Tripod */}
          <g>
            <line x1="51" y1="24" x2="43" y2="37" stroke="#64748B" strokeWidth="1.5" />
            <line x1="51" y1="24" x2="51" y2="37" stroke="#475569" strokeWidth="1.2" />
            <line x1="51" y1="24" x2="59" y2="37" stroke="#64748B" strokeWidth="1.5" />
            <rect x="46" y="23" width="10" height="2" fill="#334155" />
            <rect x="47" y="15" width="8" height="8" fill="#EAB308" />
            <rect x="48" y="16" width="6" height="4" fill="#151E28" />
            <rect x="53" y="17" width="4" height="4" fill="#1E293B" />
            <rect
              x="56"
              y="18"
              width="2"
              height="2"
              fill={accent}
              className={showBeam ? 'cadence-crew-led' : undefined}
            />
            <rect x="48" y="13" width="6" height="2" fill="#475569" />
          </g>

          {/* Surveyor Engineer with articulated adjusting arm */}
          <g>
            <rect x="26" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="31" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="27" y="29" width="3" height="6" fill="#334155" />
            <rect x="31" y="29" width="3" height="6" fill="#334155" />
            <g className="cadence-crew-bob-slow">
              <rect x="26" y="22" width="9" height="7" fill="#1E293B" />
              <rect x="26" y="25" width="9" height="1.5" fill={accent} opacity="0.85" />
              <rect x="27" y="22" width="2" height="7" fill={amber} opacity="0.9" />
              <rect x="32" y="22" width="2" height="7" fill={amber} opacity="0.9" />
              <g className={isAnimatingDraft ? 'cadence-crew-arm-work' : undefined}>
                <rect x="35" y="22" width="6" height="2" fill="#334155" />
                <rect x="40" y="21" width="2" height="2" fill="#E2B48D" />
              </g>
              <g className="cadence-crew-nod">
                <rect x="28" y="17" width="5" height="5" fill="#E2B48D" />
                <rect x="27" y="14" width="7" height="3" fill={amber} />
                <rect x="26" y="16" width="9" height="1.5" fill={amber} />
                <rect x="30" y="14.5" width="2" height="1.5" fill="#FEF3C7" opacity="0.7" />
              </g>
            </g>
          </g>
        </svg>

        {/* CENTER LANE: Articulated Walking / Idle Crew across the Stopwatch Floor */}
        <svg
          width="320"
          height="40"
          viewBox="0 0 320 40"
          className="absolute inset-x-0 bottom-0 w-full h-10 overflow-visible"
          shapeRendering="crispEdges"
        >
          <rect x="110" y="36" width="8" height="1" fill={accent} opacity={isAnimatingDraft ? 0.55 : 0.2} />
          <rect x="158" y="36" width="8" height="1" fill={accent} opacity={isAnimatingDraft ? 0.6 : 0.25} />
          <rect x="218" y="36" width="8" height="1" fill={emerald} opacity={isAnimatingDraft ? 0.55 : 0.2} />

          {showWalkers ? (
            <>
              {/* Engineer A: Articulated trot carrying rolled blueprints */}
              <g className="cadence-crew-walker-a">
                <g className="cadence-crew-leg-l">
                  <rect x="17" y="29" width="3" height="6" fill="#334155" />
                  <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                </g>
                <g className="cadence-crew-leg-r">
                  <rect x="22" y="29" width="3" height="6" fill="#334155" />
                  <rect x="22" y="35" width="4" height="2" fill="#1E293B" />
                </g>
                <g className="cadence-crew-bob">
                  <rect x="16" y="22" width="9" height="7" fill="#0F172A" />
                  <rect x="16" y="22" width="9" height="6" fill="#1E293B" />
                  <rect x="17" y="22" width="2" height="6" fill={emerald} opacity="0.85" />
                  <rect x="22" y="22" width="2" height="6" fill={emerald} opacity="0.85" />
                  <rect x="16" y="25" width="9" height="1" fill="#E2E8F0" opacity="0.72" />
                  <g className="cadence-crew-arm-work">
                    <rect x="10" y="19" width="15" height="3.5" fill="#E0F7FF" stroke={accent} strokeWidth="0.7" />
                    <rect x="24" y="19.5" width="2" height="2.5" fill={accent} />
                  </g>
                  <rect x="18" y="17" width="5" height="5" fill="#E2B48D" />
                  <rect x="17" y="14" width="7" height="3" fill="#F1F5F9" />
                  <rect x="16" y="16" width="9" height="1.5" fill={accent} />
                </g>
              </g>

              {/* Engineer B: Counter-phase builder carrying drafting T-square */}
              <g className="cadence-crew-walker-b">
                <g className="cadence-crew-leg-l">
                  <rect x="17" y="29" width="3" height="6" fill="#334155" />
                  <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                </g>
                <g className="cadence-crew-leg-r">
                  <rect x="22" y="29" width="3" height="6" fill="#334155" />
                  <rect x="22" y="35" width="4" height="2" fill="#1E293B" />
                </g>
                <g className="cadence-crew-bob">
                  <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                  <rect x="17" y="22" width="2" height="6" fill={amber} opacity="0.9" />
                  <rect x="22" y="22" width="2" height="6" fill={amber} opacity="0.9" />
                  <rect x="16" y="25" width="9" height="1" fill="#FDE68A" opacity="0.65" />
                  <g className="cadence-crew-arm-work">
                    <rect x="24" y="20" width="12" height="2" fill={accent} />
                    <rect x="34" y="16" width="2" height="10" fill={accent} />
                  </g>
                  <rect x="18" y="17" width="5" height="5" fill="#D4A373" />
                  <rect x="17" y="14" width="7" height="3" fill={amber} />
                  <rect x="16" y="16" width="9" height="1.5" fill={amber} />
                </g>
              </g>
            </>
          ) : (
            /* IDLE / LOW CONCENTRATION: Clipboard & steaming coffee mug */
            <>
              <g transform="translate(116, 0)" className={isRunning ? 'cadence-crew-bob-slow' : undefined}>
                <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="21" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="17" y="29" width="3" height="6" fill="#334155" />
                <rect x="21" y="29" width="3" height="6" fill="#334155" />
                <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                <rect x="17" y="22" width="2" height="6" fill={emerald} opacity="0.7" />
                <rect x="22" y="22" width="2" height="6" fill={emerald} opacity="0.7" />
                <rect x="25" y="22" width="5" height="6" fill="#475569" />
                <rect x="26" y="23" width="3" height="4" fill="#E0F7FF" />
                <rect x="26.5" y="24" width="2" height="0.7" fill={accent} />
                <g className={isRunning ? 'cadence-crew-nod' : undefined}>
                  <rect x="18" y="17" width="5" height="5" fill="#E2B48D" />
                  <rect x="17" y="14" width="7" height="3" fill="#F1F5F9" />
                  <rect x="16" y="16" width="9" height="1.5" fill={accent} opacity="0.85" />
                </g>
              </g>

              <g transform="translate(162, 0)" className={isRunning ? 'cadence-crew-bob-slow' : undefined}>
                <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="21" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="17" y="29" width="3" height="6" fill="#334155" />
                <rect x="21" y="29" width="3" height="6" fill="#334155" />
                <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                <rect x="17" y="22" width="2" height="6" fill={amber} opacity="0.75" />
                <rect x="22" y="22" width="2" height="6" fill={amber} opacity="0.75" />
                <rect x="11" y="22" width="4" height="4" fill="#E2E8F0" />
                <rect x="10" y="23" width="1" height="2" fill="#CBD5E1" />
                <rect x="12" y="19" width="1" height="2" fill="#CBD5E1" className="cadence-crew-steam" />
                <rect x="18" y="17" width="5" height="5" fill="#D4A373" />
                <rect x="17" y="14" width="7" height="3" fill={amber} />
                <rect x="16" y="16" width="9" height="1.5" fill={amber} />
              </g>
            </>
          )}
        </svg>

        {/* RIGHT VIGNETTE: Drafting Desk, Blueprint Board & Build Sparks */}
        <svg
          width="160"
          height="40"
          viewBox="70 0 160 40"
          className="h-10 w-[132px] shrink-0 overflow-visible"
          shapeRendering="crispEdges"
        >
          {/* Compact Blueprint Wall Board */}
          <g transform="translate(58, 0)">
            <rect
              x="16"
              y="6"
              width="48"
              height="25"
              fill="#111821"
              stroke={isPaused ? amber : isAnimatingDraft ? accent : '#293746'}
              strokeWidth="1"
              opacity={isRunning || isPaused ? 0.92 : 0.72}
            />
            <rect x="18" y="8" width="44" height="21" fill="#0B131E" />
            <line x1="18" y1="15" x2="62" y2="15" stroke="#1E2D3D" strokeWidth="0.6" />
            <line x1="39" y1="8" x2="39" y2="29" stroke="#1E2D3D" strokeWidth="0.6" />
            <path
              d="M22 25 L22 13 L42 13 L42 20 L56 20 L56 25 Z"
              fill="none"
              stroke={isPaused ? amber : accent}
              strokeWidth="1.1"
              className={isPaused || isAnimatingDraft ? 'cadence-crew-sketch-line' : undefined}
              opacity={isAnimatingDraft ? 0.95 : isPaused ? 0.8 : 0.45}
            />
            {(isAnimatingDraft || isPaused) && (
              <g transform="translate(22, 13)">
                <g className="cadence-crew-board-cursor">
                  <rect x="-2" y="0" width="5" height="0.8" fill={isPaused ? amber : '#FFFFFF'} />
                  <rect x="0" y="-2" width="0.8" height="5" fill={isPaused ? amber : '#FFFFFF'} />
                  <rect x="-0.5" y="-0.5" width="2" height="2" fill={accent} />
                </g>
              </g>
            )}
            <rect x="20" y="31" width="2" height="6" fill="#334155" />
            <rect x="58" y="31" width="2" height="6" fill="#334155" />
          </g>

          {/* Compact Drafting Desk + Dual Monitors + Sparks */}
          <g>
            <ellipse
              cx="154"
              cy="25"
              rx="26"
              ry="8"
              fill={accentGlow}
              opacity={deskGlowOpacity}
            />
            {showSparks && (
              <>
                <rect x="139" y="11" width="2" height="2" fill={accent} className="cadence-crew-spark-a" />
                <rect x="158" y="11" width="2" height="2" fill={emerald} className="cadence-crew-spark-b" />
                <rect x="168" y="12" width="1.5" height="1.5" fill={accent} className="cadence-crew-spark-c" />
              </>
            )}
            <rect x="130" y="13" width="20" height="13" fill="#151E28" stroke="#475569" strokeWidth="1" />
            <rect x="132" y="15" width="16" height="9" fill={isPaused ? '#261D0D' : '#081722'} />
            <line
              x1="134"
              y1="19"
              x2="146"
              y2="19"
              stroke={isPaused ? amber : accent}
              strokeWidth="1"
              opacity={isAnimatingDraft ? 0.92 : 0.45}
            />
            <rect x="139" y="26" width="2" height="3" fill="#475569" />

            <rect x="153" y="14" width="18" height="12" fill="#151E28" stroke="#475569" strokeWidth="1" />
            <rect x="155" y="16" width="14" height="8" fill={isPaused ? '#261D0D' : '#081722'} />
            <rect
              x="163"
              y="18"
              width="3"
              height="3"
              fill={isPaused ? amber : emerald}
              opacity={isAnimatingDraft ? 0.95 : 0.45}
              className="cadence-crew-led"
            />
            <rect x="161" y="26" width="2" height="3" fill="#475569" />

            <rect x="125" y="29" width="52" height="2.5" fill="#334155" />
            <rect x="125" y="29" width="52" height="0.8" fill={accent} opacity={isAnimatingDraft ? 0.72 : 0.25} />
            <rect x="128" y="31.5" width="2.5" height="5.5" fill="#1E293B" />
            <rect x="171" y="31.5" width="2.5" height="5.5" fill="#1E293B" />
          </g>

          {/* Desk Operator / BIM Modeler */}
          <g>
            <rect x="188" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="193" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="189" y="29" width="3" height="6" fill="#334155" />
            <rect x="193" y="29" width="3" height="6" fill="#334155" />
            <g className="cadence-crew-bob-slow">
              <rect x="188" y="22" width="9" height="7" fill="#1E293B" />
              <rect x="189" y="22" width="2" height="6" fill={accent} opacity="0.78" />
              <rect x="194" y="22" width="2" height="6" fill={accent} opacity="0.78" />
              <g className={isAnimatingDraft ? 'cadence-crew-arm-work' : undefined}>
                <rect x="180" y="25" width="8" height="2" fill="#334155" />
                <rect x="178" y="25" width="2" height="2" fill="#E2B48D" />
              </g>
              <g className="cadence-crew-nod">
                <rect x="190" y="17" width="5" height="5" fill="#E2B48D" />
                <rect x="189" y="14" width="7" height="3" fill="#F1F5F9" />
                <rect x="188" y="16" width="9" height="1.5" fill={isPaused ? amber : accent} />
              </g>
            </g>
          </g>

          {/* Blueprint Roll Stand */}
          <g>
            <rect x="208" y="28" width="9" height="9" fill="#151E28" stroke="#293746" strokeWidth="0.8" />
            <rect x="210" y="21" width="2.5" height="7" fill="#E0F7FF" />
            <rect x="210" y="21" width="2.5" height="1.2" fill={accent} />
            <rect x="213.5" y="23" width="2.5" height="5" fill="#D1FAE5" />
            <rect x="213.5" y="23" width="2.5" height="1.2" fill={emerald} />
          </g>
        </svg>
      </div>

      {/* Subtle radial dark vignette behind the center bold digits so clock contrast stays razor-sharp */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 56% 52% at 50% 56%, rgba(8,12,16,0.78) 0%, rgba(8,12,16,0.34) 62%, rgba(8,12,16,0) 100%)',
        }}
      />

      {/* Tiny corner CAD concentration tags tucked cleanly above the crew floor */}
      <span
        className="absolute left-2.5 bottom-[40px] font-mono text-[9px] font-bold tracking-[0.12em] uppercase opacity-75"
        style={{ color: accent }}
      >
        {leftTag}
      </span>
      <span
        className="absolute right-2.5 bottom-[40px] font-mono text-[9px] font-bold tracking-[0.12em] uppercase opacity-80"
        style={{ color: isPaused ? amber : isRunning ? accent : emerald }}
      >
        {rightTag}
      </span>
    </div>
  );
});
