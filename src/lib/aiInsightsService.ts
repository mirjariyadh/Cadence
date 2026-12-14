import { format, subDays } from 'date-fns';
import {
  SYSTEM_MISC_PROJECT_ID,
  type Client,
  type Project,
  type Task,
  type TimeEntry,
  type UserSettings,
} from '../types/models';
import { getWeekBounds } from './analytics';
import { toDateKey } from './formatters';
import {
  callGeminiStructuredJson,
  GeminiEmailError,
  getStoredGeminiModel,
  notifyAiMemoryUpdated,
} from './geminiEmailService';
import { createValidId } from './localStorageService';

export const AI_INSIGHT_REPORTS_STORAGE_KEY = 'cadence_ai_insight_reports_v1';
export const AI_INSIGHT_DELETED_IDS_STORAGE_KEY = 'cadence_ai_insight_deleted_ids_v1';
export const AI_INSIGHTS_UPDATED_EVENT = 'cadence:ai-insights-updated';
export const AI_INSIGHTS_MODEL = 'gemini-3.5-flash-lite';
export const MAX_AI_INSIGHT_REPORTS = 30;

export function notifyAiInsightsUpdated(): void {
  try {
    window.dispatchEvent(new Event(AI_INSIGHTS_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM environments
  }
}

export interface DailyActiveVsMiscPoint {
  dateKey: string;
  dayLabel: string;
  shortDate: string;
  activeHours: number;
  miscHours: number;
  totalHours: number;
}

export interface HourlyProductivityPoint {
  hour: number; // 0..23
  label: string; // "12a", "6a", "12p", "6p", "11p"
  activeMinutes: number;
  miscMinutes: number;
  totalMinutes: number;
  isLateNight: boolean; // 11:00 PM (23) through 4:59 AM (0..4)
}

export interface ProjectCapUtilizationItem {
  projectId: string;
  projectName: string;
  clientName: string;
  color: string;
  loggedHours: number;
  capHours: number;
  capType: 'weekly' | 'budget' | 'none';
  percent: number;
  deadline: string;
  openTasks: number;
}

export interface InsightsTelemetry {
  periodStartKey: string;
  periodEndKey: string;
  periodLabel: string;
  dailySeries: DailyActiveVsMiscPoint[];
  hourlyStrip: HourlyProductivityPoint[];
  projectCaps: ProjectCapUtilizationItem[];
  totalActiveHours: number;
  totalMiscHours: number;
  totalHours: number;
  prevWeekActiveHours: number;
  miscSharePct: number;
  dailyTargetHours: number;
  weeklyTargetHours: number;
  avgDailyHours: number;
  peakWindowLabel: string;
  peakWindowSharePct: number;
  miscPeakWindowLabel: string;
  topMiscActivities: Array<{ title: string; minutes: number }>;
  tasksCompletedThisWeek: number;
  tasksCompletedLastWeek: number;
  openTasksTotal: number;
  overdueTasks: Array<{ title: string; projectName: string; dueDate: string }>;
  lateNightMinutes: number;
  lateNightDaysCount: number;
  longestStreakMinutes: number;
  streaksOver90Count: number;
}

export interface AiInsightReport {
  id: string;
  generatedAt: string;
  updatedAt: string;
  periodStartKey: string;
  periodEndKey: string;
  modelUsed: string;
  activeHours: number;
  miscHours: number;
  tasksCompleted: number;
  lateNightMinutes: number;
  longestStreakMinutes: number;
  timeLeaksAndPeakHours: string[];
  workOutputAndImprovement: string[];
  healthAndWorkRhythm: string[];
  next7DaysActionPlan: string[];
}

function isMiscProject(project: Project | undefined, projectId: string): boolean {
  if (projectId === SYSTEM_MISC_PROJECT_ID) return true;
  if (!project) return false;
  return Boolean(project.isSystemMisc || project.name.trim().toLowerCase() === 'misc');
}

function formatHourClock(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return '12:00 PM';
  return `${h - 12}:00 PM`;
}

function formatCompactHour(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function computeInsightsTelemetry(params: {
  timeEntries: TimeEntry[];
  tasks: Task[];
  projects: Project[];
  clients: Client[];
  settings: UserSettings;
  now?: Date;
}): InsightsTelemetry {
  const { timeEntries, tasks, projects, clients, settings } = params;
  const now = params.now ?? new Date();
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const clientMap = new Map(clients.map((c) => [c.id, c]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  // Rolling 7-day window ending today
  const dayDates: Date[] = [];
  for (let i = 6; i >= 0; i--) {
    dayDates.push(subDays(now, i));
  }
  const periodStartKey = toDateKey(dayDates[0]);
  const periodEndKey = toDateKey(dayDates[6]);
  const periodLabel = `${format(dayDates[0], 'MMM d')} – ${format(dayDates[6], 'MMM d, yyyy')}`;

  // Previous 7-day window for week-over-week pace comparison
  const prevStartKey = toDateKey(subDays(now, 13));
  const prevEndKey = toDateKey(subDays(now, 7));

  const dailyBuckets = new Map<
    string,
    { dateKey: string; dayLabel: string; shortDate: string; activeSec: number; miscSec: number }
  >();
  for (const d of dayDates) {
    const key = toDateKey(d);
    dailyBuckets.set(key, {
      dateKey: key,
      dayLabel: format(d, 'EEE'),
      shortDate: format(d, 'MMM d'),
      activeSec: 0,
      miscSec: 0,
    });
  }

  const hourlyBuckets: HourlyProductivityPoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: formatCompactHour(hour),
    activeMinutes: 0,
    miscMinutes: 0,
    totalMinutes: 0,
    isLateNight: hour >= 23 || hour < 5,
  }));

  const currentEntries = timeEntries.filter(
    (e) => !e.archived && e.dateKey >= periodStartKey && e.dateKey <= periodEndKey && e.durationSeconds > 0
  );
  const prevEntries = timeEntries.filter(
    (e) => !e.archived && e.dateKey >= prevStartKey && e.dateKey <= prevEndKey && e.durationSeconds > 0
  );

  let totalActiveSec = 0;
  let totalMiscSec = 0;
  let prevWeekActiveSec = 0;
  const miscActivityMap = new Map<string, number>();
  const lateNightDays = new Set<string>();
  const sessionIntervals: Array<{ startMs: number; endMs: number }> = [];

  for (const entry of prevEntries) {
    const proj = projectMap.get(entry.projectId);
    if (!isMiscProject(proj, entry.projectId)) {
      prevWeekActiveSec += entry.durationSeconds;
    }
  }

  for (const entry of currentEntries) {
    const proj = projectMap.get(entry.projectId);
    const isMisc = isMiscProject(proj, entry.projectId);
    const bucket = dailyBuckets.get(entry.dateKey);

    if (isMisc) {
      totalMiscSec += entry.durationSeconds;
      if (bucket) bucket.miscSec += entry.durationSeconds;
      const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
      const label = (linkedTask?.title || entry.description || 'Misc Activity')
        .replace(/^Misc\s*·\s*/i, '')
        .trim()
        .slice(0, 70);
      if (label) {
        miscActivityMap.set(label, (miscActivityMap.get(label) ?? 0) + entry.durationSeconds / 60);
      }
    } else {
      totalActiveSec += entry.durationSeconds;
      if (bucket) bucket.activeSec += entry.durationSeconds;
    }

    // Distribute entry across the 24 local clock hours
    const rawStartMs = Date.parse(entry.startTime);
    const rawEndMs = Date.parse(entry.endTime);
    const durationMs = Math.min(entry.durationSeconds * 1000, 16 * 3600 * 1000);
    if (Number.isFinite(rawStartMs) && durationMs > 0) {
      const startMs = rawStartMs;
      const endMs =
        Number.isFinite(rawEndMs) && rawEndMs > startMs && rawEndMs - startMs <= durationMs * 1.5
          ? rawEndMs
          : startMs + durationMs;

      sessionIntervals.push({ startMs, endMs });

      let cursor = startMs;
      while (cursor < endMs) {
        const d = new Date(cursor);
        const hr = d.getHours();
        const nextHourBoundary = new Date(d);
        nextHourBoundary.setMinutes(0, 0, 0);
        nextHourBoundary.setHours(hr + 1);
        const sliceEnd = Math.min(endMs, nextHourBoundary.getTime());
        const sliceMins = Math.max(0, (sliceEnd - cursor) / 60000);
        if (sliceMins > 0) {
          if (isMisc) {
            hourlyBuckets[hr].miscMinutes += sliceMins;
          } else {
            hourlyBuckets[hr].activeMinutes += sliceMins;
          }
          hourlyBuckets[hr].totalMinutes += sliceMins;
          if (hr >= 23 || hr < 5) {
            lateNightDays.add(toDateKey(d));
          }
        }
        cursor = sliceEnd > cursor ? sliceEnd : cursor + 60000;
      }
    }
  }

  // Merge adjacent work intervals separated by <= 10 minutes to detect >90m unbroken streaks
  sessionIntervals.sort((a, b) => a.startMs - b.startMs);
  const mergedStreaks: Array<{ startMs: number; endMs: number }> = [];
  const MAX_BREAK_GAP_MS = 10 * 60 * 1000;
  for (const seg of sessionIntervals) {
    const last = mergedStreaks[mergedStreaks.length - 1];
    if (!last || seg.startMs - last.endMs > MAX_BREAK_GAP_MS) {
      mergedStreaks.push({ ...seg });
    } else {
      last.endMs = Math.max(last.endMs, seg.endMs);
    }
  }

  let longestStreakMinutes = 0;
  let streaksOver90Count = 0;
  for (const streak of mergedStreaks) {
    const mins = Math.round((streak.endMs - streak.startMs) / 60000);
    if (mins > longestStreakMinutes) longestStreakMinutes = mins;
    if (mins > 90) streaksOver90Count += 1;
  }

  const lateNightMinutes = Math.round(
    hourlyBuckets
      .filter((h) => h.isLateNight)
      .reduce((acc, h) => acc + h.totalMinutes, 0)
  );

  // Peak 4-hour productive window (active non-Misc minutes)
  let bestWindowStart = 9;
  let bestWindowMins = 0;
  for (let start = 0; start < 24; start++) {
    let sum = 0;
    for (let offset = 0; offset < 4; offset++) {
      sum += hourlyBuckets[(start + offset) % 24].activeMinutes;
    }
    if (sum > bestWindowMins) {
      bestWindowMins = sum;
      bestWindowStart = start;
    }
  }
  const totalActiveMins = totalActiveSec / 60;
  const peakWindowSharePct =
    totalActiveMins > 0 ? Math.min(100, Math.round((bestWindowMins / totalActiveMins) * 100)) : 0;
  const peakWindowLabel =
    bestWindowMins > 0
      ? `${formatHourClock(bestWindowStart)} – ${formatHourClock(bestWindowStart + 4)}`
      : 'No data yet';

  // Peak 2-hour Misc leak window
  let worstMiscStart = 14;
  let worstMiscMins = 0;
  for (let start = 0; start < 24; start++) {
    const sum = hourlyBuckets[start].miscMinutes + hourlyBuckets[(start + 1) % 24].miscMinutes;
    if (sum > worstMiscMins) {
      worstMiscMins = sum;
      worstMiscStart = start;
    }
  }
  const miscPeakWindowLabel =
    worstMiscMins > 0
      ? `${formatHourClock(worstMiscStart)} – ${formatHourClock(worstMiscStart + 2)}`
      : 'None detected';

  const topMiscActivities = Array.from(miscActivityMap.entries())
    .map(([title, mins]) => ({ title, minutes: Math.round(mins) }))
    .filter((item) => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 5);

  // Project Cap Utilization (current workweek hours for weeklyHourCap, total logged for budgetHours)
  const { startKey: weekStartKey, endKey: weekEndKey } = getWeekBounds(
    now,
    settings.workweekStart ?? 'monday'
  );
  const weekSecByProject = new Map<string, number>();
  const allSecByProject = new Map<string, number>();
  const openTasksByProject = new Map<string, number>();

  for (const entry of timeEntries) {
    if (entry.archived) continue;
    allSecByProject.set(
      entry.projectId,
      (allSecByProject.get(entry.projectId) ?? 0) + entry.durationSeconds
    );
    if (entry.dateKey >= weekStartKey && entry.dateKey <= weekEndKey) {
      weekSecByProject.set(
        entry.projectId,
        (weekSecByProject.get(entry.projectId) ?? 0) + entry.durationSeconds
      );
    }
  }

  for (const task of tasks) {
    if (!task.archived && task.status !== 'done') {
      openTasksByProject.set(task.projectId, (openTasksByProject.get(task.projectId) ?? 0) + 1);
    }
  }

  const projectCaps: ProjectCapUtilizationItem[] = projects
    .filter((p) => p.status === 'active' && !p.completed && !isMiscProject(p, p.id))
    .map((p) => {
      const clientObj = p.clientId ? clientMap.get(p.clientId) : undefined;
      const clientName = clientObj?.name || p.client || 'Personal';
      const weeklyHours = (weekSecByProject.get(p.id) ?? 0) / 3600;
      const totalProjHours = (allSecByProject.get(p.id) ?? 0) / 3600;
      const hasWeeklyCap = typeof p.weeklyHourCap === 'number' && p.weeklyHourCap > 0;
      const hasBudgetCap = typeof p.budgetHours === 'number' && p.budgetHours > 0;
      const capType: 'weekly' | 'budget' | 'none' = hasWeeklyCap
        ? 'weekly'
        : hasBudgetCap
          ? 'budget'
          : 'none';
      const loggedHours = capType === 'budget' ? totalProjHours : weeklyHours;
      const capHours =
        capType === 'weekly'
          ? p.weeklyHourCap!
          : capType === 'budget'
            ? p.budgetHours
            : Math.max(settings.weeklyTargetHours || 40, 1);
      const percent =
        capType === 'none'
          ? Math.min(100, Math.round((loggedHours / capHours) * 100))
          : Math.round((loggedHours / capHours) * 100);

      return {
        projectId: p.id,
        projectName: p.name,
        clientName,
        color: p.color || '#2563EB',
        loggedHours: round1(loggedHours),
        capHours: capType === 'none' ? 0 : round1(capHours),
        capType,
        percent,
        deadline: p.deadline || '',
        openTasks: openTasksByProject.get(p.id) ?? 0,
      };
    })
    .filter((item) => item.capType !== 'none' || item.loggedHours > 0 || item.openTasks > 0)
    .sort((a, b) => {
      if (a.capType !== 'none' && b.capType === 'none') return -1;
      if (a.capType === 'none' && b.capType !== 'none') return 1;
      if (b.percent !== a.percent) return b.percent - a.percent;
      return b.loggedHours - a.loggedHours;
    })
    .slice(0, 7);

  // Task completion velocity (excluding system Misc tasks so auto-archived Misc doesn't distort output)
  let tasksCompletedThisWeek = 0;
  let tasksCompletedLastWeek = 0;
  let openTasksTotal = 0;
  const todayKey = toDateKey(now);
  const overdueTasks: Array<{ title: string; projectName: string; dueDate: string }> = [];

  for (const task of tasks) {
    const proj = projectMap.get(task.projectId);
    if (isMiscProject(proj, task.projectId)) continue;
    if (task.status === 'done' && task.completedAt) {
      const compKey = task.completedAt.slice(0, 10);
      if (compKey >= periodStartKey && compKey <= periodEndKey) {
        tasksCompletedThisWeek += 1;
      } else if (compKey >= prevStartKey && compKey <= prevEndKey) {
        tasksCompletedLastWeek += 1;
      }
    } else if (!task.archived && task.status !== 'done') {
      openTasksTotal += 1;
      if (task.dueDate && task.dueDate < todayKey) {
        overdueTasks.push({
          title: task.title,
          projectName: proj?.name || 'Project',
          dueDate: task.dueDate,
        });
      }
    }
  }

  overdueTasks.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const dailySeries: DailyActiveVsMiscPoint[] = Array.from(dailyBuckets.values()).map((b) => {
    const activeHours = round1(b.activeSec / 3600);
    const miscHours = round1(b.miscSec / 3600);
    return {
      dateKey: b.dateKey,
      dayLabel: b.dayLabel,
      shortDate: b.shortDate,
      activeHours,
      miscHours,
      totalHours: round1(activeHours + miscHours),
    };
  });

  const totalActiveHours = round1(totalActiveSec / 3600);
  const totalMiscHours = round1(totalMiscSec / 3600);
  const totalHours = round1((totalActiveSec + totalMiscSec) / 3600);
  const activeDaysWorked = dailySeries.filter((d) => d.totalHours > 0.1).length;

  return {
    periodStartKey,
    periodEndKey,
    periodLabel,
    dailySeries,
    hourlyStrip: hourlyBuckets.map((h) => ({
      ...h,
      activeMinutes: Math.round(h.activeMinutes),
      miscMinutes: Math.round(h.miscMinutes),
      totalMinutes: Math.round(h.totalMinutes),
    })),
    projectCaps,
    totalActiveHours,
    totalMiscHours,
    totalHours,
    prevWeekActiveHours: round1(prevWeekActiveSec / 3600),
    miscSharePct: totalHours > 0 ? Math.round((totalMiscHours / totalHours) * 100) : 0,
    dailyTargetHours: settings.dailyTargetHours || 8,
    weeklyTargetHours: settings.weeklyTargetHours || 40,
    avgDailyHours: activeDaysWorked > 0 ? round1(totalHours / activeDaysWorked) : 0,
    peakWindowLabel,
    peakWindowSharePct,
    miscPeakWindowLabel,
    topMiscActivities,
    tasksCompletedThisWeek,
    tasksCompletedLastWeek,
    openTasksTotal,
    overdueTasks: overdueTasks.slice(0, 6),
    lateNightMinutes,
    lateNightDaysCount: lateNightDays.size,
    longestStreakMinutes,
    streaksOver90Count,
  };
}

const AI_INSIGHTS_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    timeLeaksAndPeakHours: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        'Strictly 2 to 4 concise bullet points in natural Bengali Unicode script mixed with English technical/metric terms analyzing Misc time leaks, peak focus hours, and whether daily hours should increase or decrease.',
    },
    workOutputAndImprovement: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        'Strictly 2 to 4 concise bullet points in natural Bengali Unicode script mixed with English technical/project terms analyzing To-Do completion speed vs last week, delayed projects, and improvement areas.',
    },
    healthAndWorkRhythm: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        'Strictly 2 to 4 concise bullet points in natural Bengali Unicode script mixed with English metrics analyzing screen time after 11:00 PM, unbroken work stretches over 90 mins, and recovery/break advice.',
    },
    next7DaysActionPlan: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        'Strictly 3 specific, realistic, scannable action bullet points for the next 7 days in natural Bengali Unicode script mixed with English technical/project terms.',
    },
  },
  required: [
    'timeLeaksAndPeakHours',
    'workOutputAndImprovement',
    'healthAndWorkRhythm',
    'next7DaysActionPlan',
  ],
};

function cleanBulletList(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) =>
      String(item || '')
        .replace(/^\s*[-•*]\s*/, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseAiInsightJson(rawText: string): {
  timeLeaksAndPeakHours: string[];
  workOutputAndImprovement: string[];
  healthAndWorkRhythm: string[];
  next7DaysActionPlan: string[];
} {
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) cleaned = fenceMatch[1].trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    throw new GeminiEmailError(
      'AI Insights returned an unreadable format. Please try generating again.',
      'API_ERROR'
    );
  }

  const timeLeaksAndPeakHours = cleanBulletList(parsed.timeLeaksAndPeakHours, 4);
  const workOutputAndImprovement = cleanBulletList(parsed.workOutputAndImprovement, 4);
  const healthAndWorkRhythm = cleanBulletList(parsed.healthAndWorkRhythm, 4);
  const next7DaysActionPlan = cleanBulletList(parsed.next7DaysActionPlan, 3);

  if (
    timeLeaksAndPeakHours.length === 0 &&
    workOutputAndImprovement.length === 0 &&
    healthAndWorkRhythm.length === 0 &&
    next7DaysActionPlan.length === 0
  ) {
    throw new GeminiEmailError(
      'AI Insights returned empty sections. Please try generating again.',
      'API_ERROR'
    );
  }

  return {
    timeLeaksAndPeakHours,
    workOutputAndImprovement,
    healthAndWorkRhythm,
    next7DaysActionPlan,
  };
}

export async function generateAiInsightReport(
  telemetry: InsightsTelemetry
): Promise<AiInsightReport> {
  const systemInstruction = [
    'You are an expert personal productivity & wellness coach for a solo Bangladeshi BIM/CAD & Engineering freelancer using the Cadence time-tracking app.',
    'Analyze the 7-day work telemetry JSON and return ONLY a valid JSON object matching the schema {"timeLeaksAndPeakHours", "workOutputAndImprovement", "healthAndWorkRhythm", "next7DaysActionPlan"}.',
    '',
    'CRITICAL BILINGUAL SCRIPT RULES (STRICTLY ENFORCED):',
    '1. Write all explanations in natural, conversational Bengali Unicode script (বাংলা ফন্ট) mixed naturally with English script ONLY for technical BIM/CAD terms, numbers, project names, times, and metrics.',
    '   - Perfect example: "এই সপ্তাহে আপনার peak focus ছিল **9:30 AM – 1:30 PM**, এই সময়ে **78%** productive BIM কাজ হয়েছে।"',
    '   - Wrap key numbers, times, project names, and percentages in **bold** (e.g., **11:00 PM**, **90 mins**, **78%**, **Misc**) for fast visual scanning.',
    '2. NEVER transliterate Bengali words into Roman/English letters (NO "Ei shoptaho apnar..." or Romanized Banglish!). Every Bengali word MUST be written in proper Bengali Unicode script (বাংলা), and every English/technical word MUST stay in English script.',
    '3. NEVER write long paragraphs. Return STRICTLY concise, scannable bullet points (1 to 2 short sentences max per bullet):',
    '   - "timeLeaksAndPeakHours" (⏱️ সময় অপচয় ও প্রোডাক্টিভিটি — Time Leaks & Peak Hours): 2 to 4 bullets covering কোন সময়ে `Misc` টাইম বেশি যাচ্ছে, কোন সময়ে আপনার peak focus থাকে, এবং দৈনিক কাজের ঘণ্টা বাড়ানো বা কমানো উচিত কি না।',
    '   - "workOutputAndImprovement" (📈 কাজের গতি ও উন্নতির জায়গা — Work Output & Improvement Areas): 2 to 4 bullets covering গত সপ্তাহের তুলনায় `To-Do` শেষ করার গতি কেমন, কোন প্রজেক্টে দেরি হচ্ছে বা cap-এর কাছাকাছি যাচ্ছে, এবং কোথায় উন্নতি করা দরকার।',
    '   - "healthAndWorkRhythm" (🩺 স্বাস্থ্য ও বার্নআউট সতর্কতা — Health & Work Rhythm): 2 to 4 bullets covering রাত **11:00 PM**-এর পর স্ক্রিন টাইম, টানা **90 mins**-এর বেশি বিরতি ছাড়া কাজ, এবং বিশ্রামের প্রয়োজনীয় পরামর্শ।',
    '   - "next7DaysActionPlan" (🎯 আগামী ৭ দিনের অ্যাকশন প্ল্যান — Next 7 Days Action Plan): Strictly 3 specific, realistic, concrete action steps for next week.',
    '4. Ground every bullet in the real telemetry numbers provided (do not invent fake projects or hours). If a metric is 0 (e.g. 0 late-night minutes or 0 Misc hours), positively acknowledge that good habit in Bengali + English mix.',
  ].join('\n');

  const compactPayload = {
    period: `${telemetry.periodStartKey} to ${telemetry.periodEndKey}`,
    hours: {
      activeProjectHours: telemetry.totalActiveHours,
      miscHours: telemetry.totalMiscHours,
      totalHours: telemetry.totalHours,
      miscSharePercent: telemetry.miscSharePct,
      previous7DaysActiveHours: telemetry.prevWeekActiveHours,
      avgHoursPerWorkedDay: telemetry.avgDailyHours,
      dailyTargetHours: telemetry.dailyTargetHours,
      weeklyTargetHours: telemetry.weeklyTargetHours,
    },
    dailyBreakdown: telemetry.dailySeries.map((d) => ({
      day: `${d.dayLabel} (${d.shortDate})`,
      activeHours: d.activeHours,
      miscHours: d.miscHours,
    })),
    focusAndLeaks: {
      peakFocusWindow: telemetry.peakWindowLabel,
      peakWindowProductiveSharePercent: telemetry.peakWindowSharePct,
      miscLeakPeakWindow: telemetry.miscPeakWindowLabel,
      topMiscActivities: telemetry.topMiscActivities,
    },
    workOutput: {
      tasksCompletedThisWeek: telemetry.tasksCompletedThisWeek,
      tasksCompletedLastWeek: telemetry.tasksCompletedLastWeek,
      openTasksRemaining: telemetry.openTasksTotal,
      overdueTasks: telemetry.overdueTasks,
      projectCapUtilization: telemetry.projectCaps.map((p) => ({
        project: p.projectName,
        client: p.clientName,
        loggedHours: p.loggedHours,
        capHours: p.capHours,
        capType: p.capType,
        utilizationPercent: p.percent,
        deadline: p.deadline || 'none',
        openTasks: p.openTasks,
      })),
    },
    healthAndRhythm: {
      screenMinutesAfter11PM: telemetry.lateNightMinutes,
      lateNightDaysCount: telemetry.lateNightDaysCount,
      longestUnbrokenStretchMinutes: telemetry.longestStreakMinutes,
      stretchesOver90MinsCount: telemetry.streaksOver90Count,
    },
  };

  const userPrompt = [
    'Analyze this 7-day Cadence telemetry and generate the bilingual Bengali + English bullet-point insight report:',
    JSON.stringify(compactPayload, null, 2),
    '',
    'মনে রাখবেন: বাংলা শব্দ অবশ্যই বাংলা Unicode script-এ লিখবেন (কোনো Romanized Banglish নয়), আর technical BIM/CAD terms, numbers, project names, times ও metrics English script-এ রাখবেন। Return ONLY valid JSON.',
  ].join('\n');

  const activeModel = getStoredGeminiModel() || AI_INSIGHTS_MODEL;

  const rawJson = await callGeminiStructuredJson({
    systemInstruction,
    input: userPrompt,
    responseSchema: AI_INSIGHTS_RESPONSE_SCHEMA,
    model: activeModel,
    maxOutputTokens: 1600,
  });

  const sections = parseAiInsightJson(rawJson);
  const nowIso = new Date().toISOString();

  return {
    id: createValidId('insight'),
    generatedAt: nowIso,
    updatedAt: nowIso,
    periodStartKey: telemetry.periodStartKey,
    periodEndKey: telemetry.periodEndKey,
    modelUsed: activeModel,
    activeHours: telemetry.totalActiveHours,
    miscHours: telemetry.totalMiscHours,
    tasksCompleted: telemetry.tasksCompletedThisWeek,
    lateNightMinutes: telemetry.lateNightMinutes,
    longestStreakMinutes: telemetry.longestStreakMinutes,
    ...sections,
  };
}

export function sanitizeAiInsightReport(raw: unknown): AiInsightReport | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
  const generatedAt =
    typeof rec.generatedAt === 'string' && rec.generatedAt.trim() ? rec.generatedAt.trim() : '';
  if (!id || !generatedAt) return null;

  const updatedAt =
    typeof rec.updatedAt === 'string' && rec.updatedAt.trim() ? rec.updatedAt.trim() : generatedAt;

  const toNum = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? round1(n) : 0;
  };

  return {
    id,
    generatedAt,
    updatedAt,
    periodStartKey:
      typeof rec.periodStartKey === 'string' ? rec.periodStartKey.trim().slice(0, 10) : '',
    periodEndKey:
      typeof rec.periodEndKey === 'string' ? rec.periodEndKey.trim().slice(0, 10) : '',
    modelUsed:
      typeof rec.modelUsed === 'string' && rec.modelUsed.trim()
        ? rec.modelUsed.trim()
        : AI_INSIGHTS_MODEL,
    activeHours: toNum(rec.activeHours),
    miscHours: toNum(rec.miscHours),
    tasksCompleted: Math.round(toNum(rec.tasksCompleted)),
    lateNightMinutes: Math.round(toNum(rec.lateNightMinutes)),
    longestStreakMinutes: Math.round(toNum(rec.longestStreakMinutes)),
    timeLeaksAndPeakHours: cleanBulletList(rec.timeLeaksAndPeakHours, 6),
    workOutputAndImprovement: cleanBulletList(rec.workOutputAndImprovement, 6),
    healthAndWorkRhythm: cleanBulletList(rec.healthAndWorkRhythm, 6),
    next7DaysActionPlan: cleanBulletList(rec.next7DaysActionPlan, 6),
  };
}

export function sanitizeAiInsightReportsList(raw: unknown): AiInsightReport[] | null {
  if (!Array.isArray(raw)) return null;
  const dedupe = new Map<string, AiInsightReport>();
  for (const item of raw) {
    const clean = sanitizeAiInsightReport(item);
    if (!clean) continue;
    const prev = dedupe.get(clean.id);
    if (!prev || clean.updatedAt > prev.updatedAt) {
      dedupe.set(clean.id, clean);
    }
  }
  return Array.from(dedupe.values())
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))
    .slice(0, MAX_AI_INSIGHT_REPORTS);
}

export function sanitizeAiInsightDeletedIds(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
      out[k.trim()] = v.trim();
    }
  }
  return out;
}

export function getStoredAiInsightReports(): AiInsightReport[] {
  try {
    const raw = localStorage.getItem(AI_INSIGHT_REPORTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeAiInsightReportsList(parsed) ?? [];
  } catch {
    return [];
  }
}

export function saveStoredAiInsightReports(
  reports: AiInsightReport[],
  options?: { silent?: boolean }
): AiInsightReport[] {
  const clean = sanitizeAiInsightReportsList(reports) ?? [];
  try {
    localStorage.setItem(AI_INSIGHT_REPORTS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota issues
  }
  if (!options?.silent) {
    notifyAiInsightsUpdated();
    const latestYear = clean[0]?.generatedAt?.slice(0, 4);
    notifyAiMemoryUpdated('ai_history', latestYear);
  }
  return clean;
}

export function getStoredAiInsightDeletedIds(): Record<string, string> {
  try {
    const raw = localStorage.getItem(AI_INSIGHT_DELETED_IDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeAiInsightDeletedIds(JSON.parse(raw)) ?? {};
  } catch {
    return {};
  }
}

export function saveStoredAiInsightDeletedIds(
  map: Record<string, string>,
  options?: { silent?: boolean }
): void {
  try {
    localStorage.setItem(AI_INSIGHT_DELETED_IDS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
  if (!options?.silent) {
    notifyAiMemoryUpdated();
  }
}

export function saveAiInsightReport(report: AiInsightReport): AiInsightReport[] {
  const existing = getStoredAiInsightReports().filter((r) => r.id !== report.id);
  const next = [report, ...existing].slice(0, MAX_AI_INSIGHT_REPORTS);
  return saveStoredAiInsightReports(next);
}

export function deleteAiInsightReport(reportId: string): AiInsightReport[] {
  const deleted = getStoredAiInsightDeletedIds();
  deleted[reportId] = new Date().toISOString();
  saveStoredAiInsightDeletedIds(deleted, { silent: true });
  const next = getStoredAiInsightReports().filter((r) => r.id !== reportId);
  return saveStoredAiInsightReports(next);
}

export function formatInsightReportPlainText(report: AiInsightReport): string {
  const stripMd = (s: string) => s.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`(.*?)`/g, '$1');
  const formatSection = (title: string, bullets: string[]) =>
    [title, ...bullets.map((b) => `• ${stripMd(b)}`)].join('\n');

  return [
    `Cadence AI Insights (${report.periodStartKey} – ${report.periodEndKey})`,
    '',
    formatSection(
      '⏱️ সময় অপচয় ও প্রোডাক্টিভিটি (Time Leaks & Peak Hours)',
      report.timeLeaksAndPeakHours
    ),
    '',
    formatSection(
      '📈 কাজের গতি ও উন্নতির জায়গা (Work Output & Improvement Areas)',
      report.workOutputAndImprovement
    ),
    '',
    formatSection(
      '🩺 স্বাস্থ্য ও বার্নআউট সতর্কতা (Health & Work Rhythm)',
      report.healthAndWorkRhythm
    ),
    '',
    formatSection(
      '🎯 আগামী ৭ দিনের অ্যাকশন প্ল্যান (Next 7 Days Action Plan)',
      report.next7DaysActionPlan
    ),
  ].join('\n');
}
