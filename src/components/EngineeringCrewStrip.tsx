import { memo, useEffect, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';

type CrewAnimState = 'running' | 'paused' | 'idle';

interface EngineeringCrewStripProps {
  visible: boolean;
}

/**
 * Lightweight, toggleable retro pixel-art / micro-isometric BIM & CAD crew strip.
 * Uses pure inline SVG + GPU-composited CSS animations (0 rAF loops, ~0% CPU),
 * respects prefers-reduced-motion, and pauses automatically when hidden/minimized.
 */
export const EngineeringCrewStrip = memo(function EngineeringCrewStrip({
  visible,
}: EngineeringCrewStripProps) {
  const { activeTimer } = useWorkspace();
  const [docHidden, setDocHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );

  useEffect(() => {
    const onVisibility = () => {
      setDocHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onVisibility);
    window.addEventListener('focus', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, []);

  if (!visible) return null;

  const state: CrewAnimState = activeTimer
    ? activeTimer.isPaused
      ? 'paused'
      : 'running'
    : 'idle';

  const isRunning = state === 'running';
  const isPaused = state === 'paused';

  const accent = isPaused ? '#F5B942' : '#42D5F5';
  const accentSoft = isPaused ? 'rgba(245,185,66,0.22)' : 'rgba(66,213,245,0.22)';
  const accentGlow = isPaused ? 'rgba(245,185,66,0.45)' : 'rgba(66,213,245,0.42)';
  const emerald = '#34D399';
  const amber = '#F5B942';

  return (
    <div
      data-cadence-chrome="crew-strip"
      data-anim-state={state}
      data-doc-hidden={docHidden ? 'true' : 'false'}
      aria-hidden="true"
      className="cadence-crew-strip fixed bottom-8 left-0 right-0 z-30 h-10 pointer-events-none select-none overflow-hidden no-print bg-[#e8eff7]/95 dark:bg-[#0B0F14] border-t border-slate-300/80 dark:border-[#293746]"
    >
      {/* Subtle 16px CAD hairline drafting grid background */}
      <div
        className="absolute inset-0 opacity-65 dark:opacity-100"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(41,55,70,0.42) 1px, transparent 1px), linear-gradient(to bottom, rgba(41,55,70,0.34) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* Ambient horizon glow tied to live timer state */}
      <div
        className="absolute inset-x-0 bottom-0 h-6 transition-colors duration-300"
        style={{
          background: isPaused
            ? 'linear-gradient(to top, rgba(245,185,66,0.12), transparent)'
            : isRunning
              ? 'linear-gradient(to top, rgba(66,213,245,0.11), transparent)'
              : 'linear-gradient(to top, rgba(52,211,153,0.04), transparent)',
        }}
      />

      {/* Drafting floor datum line */}
      <div
        className="absolute left-0 right-0 bottom-[3px] h-px transition-colors duration-300"
        style={{
          backgroundColor: isPaused
            ? 'rgba(245,185,66,0.45)'
            : isRunning
              ? 'rgba(66,213,245,0.35)'
              : 'rgba(41,55,70,0.9)',
        }}
      />

      {/* Foreground 3-vignette scene container (anchored cleanly on any width) */}
      <div className="relative h-full w-full max-w-[1440px] mx-auto px-3 sm:px-6 flex items-end justify-between">
        {/* LEFT VIGNETTE: Surveying Engineer & Laser Total Station */}
        <svg
          width="240"
          height="40"
          viewBox="0 0 240 40"
          className="h-10 w-[180px] sm:w-[240px] shrink-0 overflow-visible"
          shapeRendering="crispEdges"
        >
          {/* Surveying datum ticks */}
          <rect x="8" y="34" width="1" height="3" fill="#293746" />
          <rect x="40" y="33" width="1" height="4" fill={accent} opacity={isRunning ? 0.85 : 0.45} />
          <rect x="72" y="34" width="1" height="3" fill="#293746" />
          <rect x="116" y="34" width="1" height="3" fill="#293746" />
          <rect x="158" y="34" width="1" height="3" fill="#293746" />
          <rect x="200" y="33" width="1" height="4" fill={emerald} opacity="0.55" />

          {/* Faint laser scan beam (sweeps when RUNNING, freezes amber when PAUSED) */}
          {(isRunning || isPaused) && (
            <g className="cadence-crew-scan-beam">
              <polygon
                points="54,19 225,6 225,29"
                fill={accentSoft}
              />
              <line
                x1="54"
                y1="19"
                x2="225"
                y2="19"
                stroke={accent}
                strokeWidth="1"
                strokeDasharray="4 3"
                opacity="0.72"
              />
              <rect x="223" y="17" width="3" height="3" fill={accent} opacity="0.85" />
            </g>
          )}

          {/* Surveying Target Prism Rod on right side of left vignette */}
          <g>
            <rect x="218" y="12" width="2" height="25" fill="#475569" />
            <rect x="215" y="12" width="8" height="6" fill="#151E28" stroke={emerald} strokeWidth="0.8" />
            <rect
              x="217"
              y="14"
              width="4"
              height="2"
              fill={isPaused ? amber : isRunning ? accent : emerald}
              className={isRunning ? 'cadence-crew-led' : undefined}
            />
            <rect x="214" y="36" width="10" height="1" fill="#334155" />
          </g>

          {/* Total Station / Laser Scanner on Tripod */}
          <g>
            {/* Tripod legs */}
            <line x1="51" y1="24" x2="43" y2="37" stroke="#64748B" strokeWidth="1.5" />
            <line x1="51" y1="24" x2="51" y2="37" stroke="#475569" strokeWidth="1.2" />
            <line x1="51" y1="24" x2="59" y2="37" stroke="#64748B" strokeWidth="1.5" />
            {/* Tribrach base */}
            <rect x="46" y="23" width="10" height="2" fill="#334155" />
            {/* Instrument yoke */}
            <rect x="47" y="15" width="8" height="8" fill="#EAB308" />
            <rect x="48" y="16" width="6" height="4" fill="#151E28" />
            {/* Lens barrel */}
            <rect x="53" y="17" width="4" height="4" fill="#1E293B" />
            <rect
              x="56"
              y="18"
              width="2"
              height="2"
              fill={accent}
              className={isRunning || isPaused ? 'cadence-crew-led' : undefined}
            />
            {/* Handle */}
            <rect x="48" y="13" width="6" height="2" fill="#475569" />
          </g>

          {/* Surveyor Engineer (hardhat + high-vis vest) */}
          <g className={isRunning ? 'cadence-crew-bob-slow' : undefined}>
            {/* Boots */}
            <rect x="26" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="31" y="35" width="4" height="2" fill="#1E293B" />
            {/* Pants */}
            <rect x="27" y="29" width="3" height="6" fill="#334155" />
            <rect x="31" y="29" width="3" height="6" fill="#334155" />
            {/* High-vis torso */}
            <rect x="26" y="22" width="9" height="7" fill="#1E293B" />
            <rect x="26" y="25" width="9" height="1.5" fill={accent} opacity="0.8" />
            <rect x="27" y="22" width="2" height="7" fill={amber} opacity="0.9" />
            <rect x="32" y="22" width="2" height="7" fill={amber} opacity="0.9" />
            {/* Arm reaching toward total station */}
            <rect x="35" y="22" width="6" height="2" fill="#334155" />
            <rect x="40" y="21" width="2" height="2" fill="#E2B48D" />
            {/* Head */}
            <rect x="28" y="17" width="5" height="5" fill="#E2B48D" />
            {/* Hardhat */}
            <rect x="27" y="14" width="7" height="3" fill={amber} />
            <rect x="26" y="16" width="9" height="1.5" fill={amber} />
            <rect x="30" y="14.5" width="2" height="1.5" fill="#FEF3C7" opacity="0.7" />
          </g>

          {/* Compact CAD micro-tag */}
          <text
            x="6"
            y="10"
            fill={accent}
            opacity="0.72"
            fontFamily="Consolas, monospace"
            fontSize="6.5"
            fontWeight="700"
            letterSpacing="0.6"
          >
            {isRunning ? 'SCAN:ACTIVE' : isPaused ? 'HOLD:PAUSE' : 'SITE:IDLE'}
          </text>
        </svg>

        {/* CENTER LANE: Walking / Idle Engineering Crew (hidden on very narrow phones) */}
        <svg
          width="360"
          height="40"
          viewBox="0 0 360 40"
          className="hidden md:block h-10 flex-1 max-w-[440px] mx-2 overflow-visible"
          shapeRendering="crispEdges"
        >
          {/* Baseline BIM axis markers */}
          <rect x="18" y="34" width="1" height="3" fill="#293746" />
          <rect x="90" y="32" width="1" height="5" fill="#293746" />
          <rect x="180" y="32" width="1" height="5" fill={accent} opacity="0.5" />
          <rect x="270" y="32" width="1" height="5" fill="#293746" />
          <rect x="342" y="34" width="1" height="3" fill="#293746" />

          {/* Faint ground reference circles */}
          <circle cx="90" cy="37" r="1.5" fill="#293746" />
          <circle cx="180" cy="37" r="1.5" fill={accent} opacity="0.45" />
          <circle cx="270" cy="37" r="1.5" fill="#293746" />

          {isRunning || isPaused ? (
            <>
              {/* Engineer A: Carrying rolled cyan blueprints */}
              <g className="cadence-crew-walker-a">
                <g className="cadence-crew-bob">
                  {/* Legs/Boots */}
                  <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                  <rect x="22" y="35" width="4" height="2" fill="#1E293B" />
                  <rect x="17" y="29" width="3" height="6" fill="#334155" />
                  <rect x="22" y="29" width="3" height="6" fill="#334155" />
                  {/* Torso */}
                  <rect x="16" y="22" width="9" height="7" fill="#0F172A" />
                  <rect x="16" y="22" width="9" height="6" fill="#1E293B" />
                  <rect x="17" y="22" width="2" height="6" fill={emerald} opacity="0.8" />
                  <rect x="22" y="22" width="2" height="6" fill={emerald} opacity="0.8" />
                  <rect x="16" y="25" width="9" height="1" fill="#E2E8F0" opacity="0.7" />
                  {/* Rolled Blueprint Tube (cyan-accented!) */}
                  <rect x="10" y="19" width="15" height="3.5" fill="#E0F7FF" stroke={accent} strokeWidth="0.7" />
                  <rect x="24" y="19.5" width="2" height="2.5" fill={accent} />
                  {/* Head & Cyan-Trimmed White Hardhat */}
                  <rect x="18" y="17" width="5" height="5" fill="#E2B48D" />
                  <rect x="17" y="14" width="7" height="3" fill="#F1F5F9" />
                  <rect x="16" y="16" width="9" height="1.5" fill={accent} />
                </g>
              </g>

              {/* Engineer B: Carrying drafting T-square / ruler */}
              <g className="cadence-crew-walker-b">
                <g className="cadence-crew-bob">
                  {/* Legs/Boots */}
                  <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                  <rect x="22" y="35" width="4" height="2" fill="#1E293B" />
                  <rect x="17" y="29" width="3" height="6" fill="#334155" />
                  <rect x="22" y="29" width="3" height="6" fill="#334155" />
                  {/* Torso */}
                  <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                  <rect x="17" y="22" width="2" height="6" fill={amber} opacity="0.85" />
                  <rect x="22" y="22" width="2" height="6" fill={amber} opacity="0.85" />
                  <rect x="16" y="25" width="9" height="1" fill="#FDE68A" opacity="0.6" />
                  {/* Drafting T-Square / Cyan Ruler */}
                  <rect x="24" y="20" width="12" height="2" fill={accent} />
                  <rect x="34" y="16" width="2" height="10" fill={accent} />
                  {/* Head & Hardhat */}
                  <rect x="18" y="17" width="5" height="5" fill="#D4A373" />
                  <rect x="17" y="14" width="7" height="3" fill={amber} />
                  <rect x="16" y="16" width="9" height="1.5" fill={amber} />
                </g>
              </g>
            </>
          ) : (
            /* IDLE STATE: Engineers calmly checking clipboard & sipping coffee */
            <>
              {/* Idle Engineer 1: Checking clipboard */}
              <g transform="translate(132, 0)">
                <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="21" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="17" y="29" width="3" height="6" fill="#334155" />
                <rect x="21" y="29" width="3" height="6" fill="#334155" />
                <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                <rect x="17" y="22" width="2" height="6" fill={emerald} opacity="0.7" />
                <rect x="22" y="22" width="2" height="6" fill={emerald} opacity="0.7" />
                {/* Clipboard */}
                <rect x="25" y="22" width="5" height="6" fill="#475569" />
                <rect x="26" y="23" width="3" height="4" fill="#E0F7FF" />
                <rect x="26.5" y="24" width="2" height="0.7" fill={accent} />
                {/* Head & Hardhat */}
                <rect x="18" y="17" width="5" height="5" fill="#E2B48D" />
                <rect x="17" y="14" width="7" height="3" fill="#F1F5F9" />
                <rect x="16" y="16" width="9" height="1.5" fill={accent} opacity="0.85" />
              </g>

              {/* Idle Engineer 2: Tiny steaming coffee mug */}
              <g transform="translate(186, 0)">
                <rect x="16" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="21" y="35" width="4" height="2" fill="#1E293B" />
                <rect x="17" y="29" width="3" height="6" fill="#334155" />
                <rect x="21" y="29" width="3" height="6" fill="#334155" />
                <rect x="16" y="22" width="9" height="7" fill="#1E293B" />
                <rect x="17" y="22" width="2" height="6" fill={amber} opacity="0.75" />
                <rect x="22" y="22" width="2" height="6" fill={amber} opacity="0.75" />
                {/* Coffee mug */}
                <rect x="11" y="22" width="4" height="4" fill="#E2E8F0" />
                <rect x="10" y="23" width="1" height="2" fill="#CBD5E1" />
                <rect x="12" y="19" width="1" height="2" fill="#CBD5E1" className="cadence-crew-steam" />
                {/* Head & Hardhat */}
                <rect x="18" y="17" width="5" height="5" fill="#D4A373" />
                <rect x="17" y="14" width="7" height="3" fill={amber} />
                <rect x="16" y="16" width="9" height="1.5" fill={amber} />
              </g>
            </>
          )}
        </svg>

        {/* RIGHT VIGNETTE: Glowing Digital Drafting Desk & Self-Sketching Blueprint Board */}
        <svg
          width="230"
          height="40"
          viewBox="0 0 230 40"
          className="h-10 w-[170px] sm:w-[230px] shrink-0 overflow-visible"
          shapeRendering="crispEdges"
        >
          {/* Blueprint Wall Board / CAD Sheet */}
          <g>
            <rect
              x="16"
              y="6"
              width="76"
              height="27"
              fill="#111821"
              stroke={isPaused ? amber : isRunning ? accent : '#293746'}
              strokeWidth="1"
              opacity={isRunning || isPaused ? 0.95 : 0.8}
            />
            {/* Inner Blueprint frame */}
            <rect x="19" y="9" width="70" height="21" fill="#0B131E" />

            {/* Subtle blueprint grid lines inside board */}
            <line x1="19" y1="16" x2="89" y2="16" stroke="#1E2D3D" strokeWidth="0.6" />
            <line x1="19" y1="23" x2="89" y2="23" stroke="#1E2D3D" strokeWidth="0.6" />
            <line x1="42" y1="9" x2="42" y2="30" stroke="#1E2D3D" strokeWidth="0.6" />
            <line x1="65" y1="9" x2="65" y2="30" stroke="#1E2D3D" strokeWidth="0.6" />

            {/* Self-sketching elevation / floorplan wireframe */}
            <path
              d="M24 26 L24 14 L46 14 L46 21 L62 21 L62 26 Z"
              fill="none"
              stroke={isPaused ? amber : accent}
              strokeWidth="1.2"
              className={isRunning || isPaused ? 'cadence-crew-sketch-line' : undefined}
              opacity={isRunning ? 0.95 : isPaused ? 0.8 : 0.45}
            />
            <path
              d="M66 26 L84 26 M66 13 L84 13 L84 22 L72 22"
              fill="none"
              stroke={isPaused ? amber : emerald}
              strokeWidth="1"
              className={isRunning || isPaused ? 'cadence-crew-sketch-line-delay' : undefined}
              opacity={isRunning ? 0.9 : isPaused ? 0.72 : 0.4}
            />

            {/* Board support legs */}
            <rect x="22" y="33" width="2" height="4" fill="#334155" />
            <rect x="84" y="33" width="2" height="4" fill="#334155" />
          </g>

          {/* Compact CAD Digital Drafting Desk + Dual Monitors */}
          <g>
            {/* Desk shadow glow when running/paused */}
            {(isRunning || isPaused) && (
              <ellipse
                cx="148"
                cy="25"
                rx="32"
                ry="8"
                fill={accentGlow}
                opacity="0.28"
              />
            )}

            {/* Left Monitor */}
            <rect x="122" y="12" width="22" height="14" fill="#151E28" stroke="#475569" strokeWidth="1" />
            <rect x="124" y="14" width="18" height="10" fill={isPaused ? '#261D0D' : '#081722'} />
            <line
              x1="126"
              y1="19"
              x2="140"
              y2="19"
              stroke={isPaused ? amber : accent}
              strokeWidth="1"
              opacity={isRunning ? 0.9 : 0.45}
            />
            <line
              x1="128"
              y1="22"
              x2="136"
              y2="22"
              stroke={emerald}
              strokeWidth="1"
              opacity={isRunning ? 0.85 : 0.4}
            />
            <rect x="132" y="26" width="2" height="3" fill="#475569" />

            {/* Right Monitor */}
            <rect x="148" y="13" width="20" height="13" fill="#151E28" stroke="#475569" strokeWidth="1" />
            <rect x="150" y="15" width="16" height="9" fill={isPaused ? '#261D0D' : '#081722'} />
            <rect
              x="152"
              y="17"
              width="7"
              height="5"
              fill="none"
              stroke={isPaused ? amber : accent}
              strokeWidth="0.9"
              opacity={isRunning ? 0.9 : 0.45}
            />
            <rect
              x="161"
              y="18"
              width="3"
              height="3"
              fill={isPaused ? amber : emerald}
              opacity={isRunning ? 0.9 : 0.45}
              className={isRunning ? 'cadence-crew-led' : undefined}
            />
            <rect x="157" y="26" width="2" height="3" fill="#475569" />

            {/* Desk surface */}
            <rect x="114" y="29" width="62" height="2.5" fill="#334155" />
            <rect x="114" y="29" width="62" height="0.8" fill={accent} opacity={isRunning ? 0.65 : 0.2} />
            {/* Desk legs */}
            <rect x="118" y="31.5" width="2.5" height="5.5" fill="#1E293B" />
            <rect x="170" y="31.5" width="2.5" height="5.5" fill="#1E293B" />
          </g>

          {/* Desk Operator / BIM Modeler Engineer */}
          <g className={isRunning ? 'cadence-crew-bob-slow' : undefined}>
            <rect x="190" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="195" y="35" width="4" height="2" fill="#1E293B" />
            <rect x="191" y="29" width="3" height="6" fill="#334155" />
            <rect x="195" y="29" width="3" height="6" fill="#334155" />
            <rect x="190" y="22" width="9" height="7" fill="#1E293B" />
            <rect x="191" y="22" width="2" height="6" fill={accent} opacity="0.7" />
            <rect x="196" y="22" width="2" height="6" fill={accent} opacity="0.7" />
            {/* Head & Hardhat */}
            <rect x="192" y="17" width="5" height="5" fill="#E2B48D" />
            <rect x="191" y="14" width="7" height="3" fill="#F1F5F9" />
            <rect x="190" y="16" width="9" height="1.5" fill={isPaused ? amber : accent} />
          </g>

          {/* Blueprint Roll Stand */}
          <g>
            <rect x="210" y="28" width="9" height="9" fill="#151E28" stroke="#293746" strokeWidth="0.8" />
            <rect x="212" y="21" width="2.5" height="7" fill="#E0F7FF" />
            <rect x="212" y="21" width="2.5" height="1.2" fill={accent} />
            <rect x="215.5" y="23" width="2.5" height="5" fill="#D1FAE5" />
            <rect x="215.5" y="23" width="2.5" height="1.2" fill={emerald} />
          </g>

          {/* Tiny CAD sheet label */}
          <text
            x="224"
            y="10"
            textAnchor="end"
            fill={isPaused ? amber : emerald}
            opacity="0.72"
            fontFamily="Consolas, monospace"
            fontSize="6.5"
            fontWeight="700"
            letterSpacing="0.6"
          >
            {isRunning ? 'BIM:LIVE' : isPaused ? 'BIM:HOLD' : 'CAD:STBY'}
          </text>
        </svg>
      </div>
    </div>
  );
});
