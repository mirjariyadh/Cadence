import type { ActivityMetrics, Client, Project, Task, TimeEntry } from '../types/models';

export const CONCENTRATION_BUCKET_SECONDS = 15;

export type ConcentrationTier = 'deep_flow' | 'steady' | 'light_review' | 'low_idle';

export interface ConcentrationTierMeta {
  tier: ConcentrationTier;
  label: string;
  hex: string;
  barClass: string;
  badgeClass: string;
  scoreTextClass: string;
}

export const CONCENTRATION_TIER_META: Record<ConcentrationTier, ConcentrationTierMeta> = {
  deep_flow: {
    tier: 'deep_flow',
    label: 'DEEP FLOW',
    hex: '#42D5F5',
    barClass: 'bg-sky-500 dark:bg-[#42D5F5]',
    badgeClass:
      'bg-sky-500/12 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-400/40 dark:border-[#42D5F5]/45',
    scoreTextClass: 'text-sky-600 dark:text-[#42D5F5]',
  },
  steady: {
    tier: 'steady',
    label: 'STEADY',
    hex: '#34D399',
    barClass: 'bg-emerald-500 dark:bg-[#34D399]',
    badgeClass:
      'bg-emerald-500/12 dark:bg-[#34D399]/14 text-emerald-700 dark:text-[#34D399] border-emerald-400/40 dark:border-[#34D399]/45',
    scoreTextClass: 'text-emerald-600 dark:text-[#34D399]',
  },
  light_review: {
    tier: 'light_review',
    label: 'LIGHT / REVIEW',
    hex: '#F5B942',
    barClass: 'bg-amber-500 dark:bg-[#F5B942]',
    badgeClass:
      'bg-amber-500/12 dark:bg-[#F5B942]/14 text-amber-700 dark:text-[#F5B942] border-amber-400/40 dark:border-[#F5B942]/45',
    scoreTextClass: 'text-amber-600 dark:text-[#F5B942]',
  },
  low_idle: {
    tier: 'low_idle',
    label: 'LOW / IDLE',
    hex: '#64748B',
    barClass: 'bg-slate-400 dark:bg-[#64748B]',
    badgeClass:
      'bg-slate-500/10 dark:bg-[#64748B]/18 text-slate-600 dark:text-[#94A3B8] border-slate-300/80 dark:border-[#64748B]/45',
    scoreTextClass: 'text-slate-600 dark:text-[#94A3B8]',
  },
};

export function getConcentrationTier(score: number): ConcentrationTier {
  if (score >= 80) return 'deep_flow';
  if (score >= 55) return 'steady';
  if (score >= 30) return 'light_review';
  return 'low_idle';
}

export function getConcentrationTierMeta(score: number): ConcentrationTierMeta {
  return CONCENTRATION_TIER_META[getConcentrationTier(score)];
}

/**
 * Returns true only when an entry carries actual recorded input telemetry.
 * Older historical logs or manual logs without activity metrics return false
 * so they display "No telemetry" and never skew weighted concentration averages.
 */
export function hasActivityTelemetry(activity?: ActivityMetrics | null): boolean {
  if (!activity) return false;
  return (
    (activity.totalBuckets ?? 0) > 0 ||
    (activity.activeBuckets ?? 0) > 0 ||
    typeof activity.concentrationScore === 'number' ||
    activity.mouseClicks > 0 ||
    activity.keyPresses > 0 ||
    activity.mouseMoves > 0 ||
    activity.activeSeconds > 0
  );
}

export interface SessionConcentrationMetrics {
  hasTelemetry: boolean;
  clicks: number;
  keypresses: number;
  activeBuckets: number;
  totalBuckets: number;
  clicksPerMin: number;
  keysPerMin: number;
  activeRatio: number; // 0..1
  activeRatioPercent: number; // 0..100
  concentrationScore: number; // 0..100
  tier: ConcentrationTier;
}

/**
 * Computes BIM/CAD & knowledge-work calibrated concentration score (0-100):
 * activeRatio * 40 + min(clicksPerMin / 18, 1) * 35 + min(keysPerMin / 25, 1) * 25
 */
export function computeConcentrationScore(params: {
  clicks: number;
  keypresses: number;
  activeBuckets: number;
  totalBuckets: number;
  durationSeconds: number;
  activeSeconds?: number;
}): {
  clicksPerMin: number;
  keysPerMin: number;
  activeRatio: number;
  concentrationScore: number;
} {
  const safeDurationSecs = Math.max(0, params.durationSeconds);
  const durationMinutes = safeDurationSecs / 60;
  const clicks = Math.max(0, params.clicks);
  const keypresses = Math.max(0, params.keypresses);
  const totalBuckets = Math.max(0, Math.round(params.totalBuckets));
  const activeBuckets = Math.min(totalBuckets, Math.max(0, Math.round(params.activeBuckets)));

  const clicksPerMin = durationMinutes > 0 ? clicks / durationMinutes : 0;
  const keysPerMin = durationMinutes > 0 ? keypresses / durationMinutes : 0;

  let activeRatio = 0;
  if (totalBuckets > 0) {
    activeRatio = Math.min(1, Math.max(0, activeBuckets / totalBuckets));
  } else if (safeDurationSecs > 0 && typeof params.activeSeconds === 'number') {
    activeRatio = Math.min(1, Math.max(0, params.activeSeconds / safeDurationSecs));
  }

  const rawScore =
    activeRatio * 40 +
    Math.min(clicksPerMin / 18, 1) * 35 +
    Math.min(keysPerMin / 25, 1) * 25;

  const concentrationScore = Math.min(100, Math.max(0, Math.round(rawScore)));

  return {
    clicksPerMin,
    keysPerMin,
    activeRatio,
    concentrationScore,
  };
}

export function computeSessionConcentration(
  activity: ActivityMetrics | undefined | null,
  durationSeconds: number
): SessionConcentrationMetrics {
  if (!hasActivityTelemetry(activity) || durationSeconds <= 0) {
    return {
      hasTelemetry: false,
      clicks: 0,
      keypresses: 0,
      activeBuckets: 0,
      totalBuckets: 0,
      clicksPerMin: 0,
      keysPerMin: 0,
      activeRatio: 0,
      activeRatioPercent: 0,
      concentrationScore: 0,
      tier: 'low_idle',
    };
  }

  const clicks = Math.max(0, activity!.mouseClicks || 0);
  const keypresses = Math.max(0, activity!.keyPresses || 0);
  const expectedTotalBuckets = Math.max(1, Math.ceil(durationSeconds / CONCENTRATION_BUCKET_SECONDS));
  const rawTotalBuckets = (activity!.totalBuckets ?? 0) > 0 ? Math.round(activity!.totalBuckets!) : 0;
  // Detect when a saved entry's duration was edited (>1 bucket drift from original recording)
  const durationWasEdited =
    rawTotalBuckets > 0 && Math.abs(rawTotalBuckets - expectedTotalBuckets) > 1;

  const derivedTotalBuckets =
    rawTotalBuckets > 0 && !durationWasEdited ? rawTotalBuckets : expectedTotalBuckets;

  const clampedActiveSeconds = Math.min(durationSeconds, Math.max(0, activity!.activeSeconds || 0));
  const derivedActiveBuckets =
    rawTotalBuckets > 0
      ? Math.min(derivedTotalBuckets, Math.max(0, Math.round(activity!.activeBuckets ?? 0)))
      : Math.min(
          derivedTotalBuckets,
          Math.max(0, Math.round((clampedActiveSeconds / durationSeconds) * derivedTotalBuckets))
        );

  const computed = computeConcentrationScore({
    clicks,
    keypresses,
    activeBuckets: derivedActiveBuckets,
    totalBuckets: derivedTotalBuckets,
    durationSeconds,
    activeSeconds: clampedActiveSeconds,
  });

  const finalScore =
    !durationWasEdited &&
    typeof activity!.concentrationScore === 'number' &&
    Number.isFinite(activity!.concentrationScore) &&
    rawTotalBuckets > 0
      ? Math.min(100, Math.max(0, Math.round(activity!.concentrationScore)))
      : computed.concentrationScore;

  return {
    hasTelemetry: true,
    clicks,
    keypresses,
    activeBuckets: derivedActiveBuckets,
    totalBuckets: derivedTotalBuckets,
    clicksPerMin: computed.clicksPerMin,
    keysPerMin: computed.keysPerMin,
    activeRatio: computed.activeRatio,
    activeRatioPercent: Math.round(computed.activeRatio * 100),
    concentrationScore: finalScore,
    tier: getConcentrationTier(finalScore),
  };
}

/**
 * Reconciles a TimeEntry's recorded ActivityMetrics when its durationSeconds is
 * manually edited so stored activeSeconds, buckets, and concentrationScore follow
 * the edited hours across all statistics, charts, and synced devices.
 */
export function reconcileActivityWithDuration(
  activity: ActivityMetrics | undefined | null,
  newDurationSeconds: number
): ActivityMetrics | undefined {
  if (!activity || !hasActivityTelemetry(activity)) return undefined;
  const clampedDuration = Math.max(1, Math.round(newDurationSeconds));
  const clampedActiveSecs = Math.min(
    clampedDuration,
    Math.max(0, Math.round(activity.activeSeconds || 0))
  );
  const totalBuckets = Math.max(1, Math.ceil(clampedDuration / CONCENTRATION_BUCKET_SECONDS));
  const activeBuckets =
    (activity.totalBuckets ?? 0) > 0
      ? Math.min(totalBuckets, Math.max(0, Math.round(activity.activeBuckets ?? 0)))
      : Math.min(
          totalBuckets,
          Math.max(0, Math.round((clampedActiveSecs / clampedDuration) * totalBuckets))
        );

  const { concentrationScore } = computeConcentrationScore({
    clicks: activity.mouseClicks || 0,
    keypresses: activity.keyPresses || 0,
    activeBuckets,
    totalBuckets,
    durationSeconds: clampedDuration,
    activeSeconds: clampedActiveSecs,
  });

  return {
    mouseMoves: Math.max(0, Math.round(activity.mouseMoves || 0)),
    mouseDistancePx: Math.max(0, Math.round(activity.mouseDistancePx || 0)),
    mouseClicks: Math.max(0, Math.round(activity.mouseClicks || 0)),
    keyPresses: Math.max(0, Math.round(activity.keyPresses || 0)),
    activeSeconds: clampedActiveSecs,
    activeBuckets,
    totalBuckets,
    concentrationScore,
  };
}

/**
 * Normalizes and stamps aggregated 15s bucket counters and concentrationScore onto
 * an ActivityMetrics payload right before attaching it to a finalized TimeEntry.
 */
export function finalizeActivityWithConcentration(
  activity: ActivityMetrics | undefined | null,
  durationSeconds: number
): ActivityMetrics | undefined {
  if (!activity || !hasActivityTelemetry(activity)) return undefined;
  const clampedDuration = Math.max(1, Math.round(durationSeconds));
  const clampedActiveSecs = Math.min(clampedDuration, Math.max(0, Math.round(activity.activeSeconds || 0)));

  const totalBuckets =
    (activity.totalBuckets ?? 0) > 0
      ? Math.max(1, Math.round(activity.totalBuckets!))
      : Math.max(1, Math.ceil(clampedDuration / CONCENTRATION_BUCKET_SECONDS));

  const activeBuckets =
    (activity.totalBuckets ?? 0) > 0
      ? Math.min(totalBuckets, Math.max(0, Math.round(activity.activeBuckets ?? 0)))
      : Math.min(
          totalBuckets,
          Math.max(0, Math.round((clampedActiveSecs / clampedDuration) * totalBuckets))
        );

  const { concentrationScore } = computeConcentrationScore({
    clicks: activity.mouseClicks || 0,
    keypresses: activity.keyPresses || 0,
    activeBuckets,
    totalBuckets,
    durationSeconds: clampedDuration,
    activeSeconds: clampedActiveSecs,
  });

  return {
    mouseMoves: Math.max(0, Math.round(activity.mouseMoves || 0)),
    mouseDistancePx: Math.max(0, Math.round(activity.mouseDistancePx || 0)),
    mouseClicks: Math.max(0, Math.round(activity.mouseClicks || 0)),
    keyPresses: Math.max(0, Math.round(activity.keyPresses || 0)),
    activeSeconds: clampedActiveSecs,
    activeBuckets,
    totalBuckets,
    concentrationScore,
  };
}

export type ConcentrationGroupBy = 'projects' | 'tasks' | 'subtasks';

export interface ConcentrationBreakdownItem {
  id: string;
  label: string;
  parentTag: string;
  color: string;
  totalDurationSeconds: number;
  telemetryDurationSeconds: number;
  sessionCount: number;
  telemetrySessionCount: number;
  hasTelemetry: boolean;
  clicks: number;
  keypresses: number;
  clicksPerMin: number;
  keysPerMin: number;
  activeRatioPercent: number;
  concentrationScore: number;
  tier: ConcentrationTier;
  isLive?: boolean;
}

export interface ConcentrationSummary {
  hasTelemetry: boolean;
  concentrationScore: number;
  tier: ConcentrationTier;
  clicksPerMin: number;
  keysPerMin: number;
  activeRatioPercent: number;
  totalSessions: number;
  telemetrySessions: number;
  telemetryDurationSeconds: number;
  totalDurationSeconds: number;
  items: ConcentrationBreakdownItem[];
}

interface InternalBucket {
  id: string;
  label: string;
  parentTag: string;
  color: string;
  totalDurationSeconds: number;
  telemetryDurationSeconds: number;
  sessionCount: number;
  telemetrySessionCount: number;
  clicks: number;
  keypresses: number;
  activeBuckets: number;
  totalBuckets: number;
  weightedScoreSum: number;
  isLive: boolean;
}

export interface TelemetrySampleEntry {
  projectId: string;
  taskId: string;
  subTaskId?: string;
  description?: string;
  durationSeconds: number;
  activity?: ActivityMetrics;
  isLive?: boolean;
}

export function buildWorkConcentrationSummary(params: {
  entries: ReadonlyArray<TelemetrySampleEntry>;
  groupBy: ConcentrationGroupBy;
  projects: ReadonlyArray<Project>;
  tasks: ReadonlyArray<Task>;
  clients: ReadonlyArray<Client>;
}): ConcentrationSummary {
  const { entries, groupBy, projects, tasks, clients } = params;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const clientMap = new Map(clients.map((c) => [c.id, c]));

  const buckets = new Map<string, InternalBucket>();

  let totalDurationSeconds = 0;
  let telemetryDurationSeconds = 0;
  let totalSessions = 0;
  let telemetrySessions = 0;
  let sumClicks = 0;
  let sumKeys = 0;
  let sumActiveBuckets = 0;
  let sumTotalBuckets = 0;
  let sumWeightedScore = 0;

  for (const entry of entries) {
    if (entry.durationSeconds <= 0) continue;
    const project = projectMap.get(entry.projectId);
    const task = entry.taskId ? taskMap.get(entry.taskId) : undefined;
    const clientName =
      (project?.clientId ? clientMap.get(project.clientId)?.name : undefined) ||
      project?.client ||
      'Personal';
    const projectName = project?.name || 'General Work';
    const projectColor = project?.color || '#42D5F5';

    let key = '';
    let label = '';
    let parentTag = '';

    if (groupBy === 'projects') {
      key = entry.projectId || '__unassigned_project__';
      label = projectName;
      parentTag = clientName.toUpperCase();
    } else if (groupBy === 'tasks') {
      if (entry.taskId) {
        key = entry.taskId;
        label = task?.title || entry.description || 'Untitled Task';
        const issuePrefix = task?.issueNumber?.trim()
          ? `${task.issueNumber.trim().startsWith('#') ? task.issueNumber.trim() : `#${task.issueNumber.trim()}`} · `
          : '';
        parentTag = `${issuePrefix}${projectName.toUpperCase()}`;
      } else {
        key = `__unassigned_task__:${entry.projectId}`;
        label = 'General / Unassigned';
        parentTag = projectName.toUpperCase();
      }
    } else {
      // groupBy === 'subtasks'
      if (!entry.subTaskId) continue;
      const sub = task?.subTasks?.find((s) => s.id === entry.subTaskId);
      key = `${entry.taskId}::${entry.subTaskId}`;
      label = sub?.title || entry.description || 'Sub-task';
      const subPrefix = sub?.issueNumber?.trim()
        ? `${sub.issueNumber.trim().startsWith('#') ? sub.issueNumber.trim() : `#${sub.issueNumber.trim()}`} · `
        : task?.issueNumber?.trim()
          ? `${task.issueNumber.trim().startsWith('#') ? task.issueNumber.trim() : `#${task.issueNumber.trim()}`} · `
          : '';
      parentTag = `${subPrefix}${task?.title || projectName}`.toUpperCase();
    }

    const session = computeSessionConcentration(entry.activity, entry.durationSeconds);

    totalDurationSeconds += entry.durationSeconds;
    totalSessions += 1;

    if (session.hasTelemetry) {
      telemetryDurationSeconds += entry.durationSeconds;
      telemetrySessions += 1;
      sumClicks += session.clicks;
      sumKeys += session.keypresses;
      sumActiveBuckets += session.activeBuckets;
      sumTotalBuckets += session.totalBuckets;
      sumWeightedScore += session.concentrationScore * entry.durationSeconds;
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        id: key,
        label,
        parentTag,
        color: projectColor,
        totalDurationSeconds: 0,
        telemetryDurationSeconds: 0,
        sessionCount: 0,
        telemetrySessionCount: 0,
        clicks: 0,
        keypresses: 0,
        activeBuckets: 0,
        totalBuckets: 0,
        weightedScoreSum: 0,
        isLive: Boolean(entry.isLive),
      };
      buckets.set(key, bucket);
    }

    bucket.totalDurationSeconds += entry.durationSeconds;
    bucket.sessionCount += 1;
    if (entry.isLive) bucket.isLive = true;

    if (session.hasTelemetry) {
      bucket.telemetryDurationSeconds += entry.durationSeconds;
      bucket.telemetrySessionCount += 1;
      bucket.clicks += session.clicks;
      bucket.keypresses += session.keypresses;
      bucket.activeBuckets += session.activeBuckets;
      bucket.totalBuckets += session.totalBuckets;
      bucket.weightedScoreSum += session.concentrationScore * entry.durationSeconds;
    }
  }

  const items: ConcentrationBreakdownItem[] = Array.from(buckets.values())
    .map((b) => {
      const hasTel = b.telemetrySessionCount > 0 && b.telemetryDurationSeconds > 0;
      const mins = b.telemetryDurationSeconds / 60;
      const clicksPerMin = hasTel && mins > 0 ? b.clicks / mins : 0;
      const keysPerMin = hasTel && mins > 0 ? b.keypresses / mins : 0;
      const activeRatioPercent =
        hasTel && b.totalBuckets > 0
          ? Math.min(100, Math.max(0, Math.round((b.activeBuckets / b.totalBuckets) * 100)))
          : 0;
      const score = hasTel
        ? Math.min(100, Math.max(0, Math.round(b.weightedScoreSum / b.telemetryDurationSeconds)))
        : 0;

      return {
        id: b.id,
        label: b.label,
        parentTag: b.parentTag,
        color: b.color,
        totalDurationSeconds: b.totalDurationSeconds,
        telemetryDurationSeconds: b.telemetryDurationSeconds,
        sessionCount: b.sessionCount,
        telemetrySessionCount: b.telemetrySessionCount,
        hasTelemetry: hasTel,
        clicks: b.clicks,
        keypresses: b.keypresses,
        clicksPerMin,
        keysPerMin,
        activeRatioPercent,
        concentrationScore: score,
        tier: getConcentrationTier(score),
        isLive: b.isLive,
      };
    })
    .sort((a, b) => {
      // Telemetry-bearing items first (sorted by duration desc, then score desc), then no-telemetry items by duration desc
      if (a.hasTelemetry !== b.hasTelemetry) return a.hasTelemetry ? -1 : 1;
      if (b.totalDurationSeconds !== a.totalDurationSeconds) {
        return b.totalDurationSeconds - a.totalDurationSeconds;
      }
      return b.concentrationScore - a.concentrationScore;
    });

  const hasOverallTelemetry = telemetrySessions > 0 && telemetryDurationSeconds > 0;
  const totalTelMins = telemetryDurationSeconds / 60;
  const overallScore = hasOverallTelemetry
    ? Math.min(100, Math.max(0, Math.round(sumWeightedScore / telemetryDurationSeconds)))
    : 0;

  return {
    hasTelemetry: hasOverallTelemetry,
    concentrationScore: overallScore,
    tier: getConcentrationTier(overallScore),
    clicksPerMin: hasOverallTelemetry && totalTelMins > 0 ? sumClicks / totalTelMins : 0,
    keysPerMin: hasOverallTelemetry && totalTelMins > 0 ? sumKeys / totalTelMins : 0,
    activeRatioPercent:
      hasOverallTelemetry && sumTotalBuckets > 0
        ? Math.min(100, Math.max(0, Math.round((sumActiveBuckets / sumTotalBuckets) * 100)))
        : 0,
    totalSessions,
    telemetrySessions,
    telemetryDurationSeconds,
    totalDurationSeconds,
    items,
  };
}
