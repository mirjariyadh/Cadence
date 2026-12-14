import { getWeekBounds } from './analytics';
import {
  DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
  formatKwh,
  getStoredDailyEnergyLogs,
  summarizeEnergyForPeriod,
} from './energyService';
import { formatBdt, getStoredBdtTransactions } from './financeService';
import { formatDecimalHours, toDateKey } from './formatters';
import {
  getAllClientReplyHistory,
  notifyAiMemoryUpdated,
  type ClientReplyMemoryItem,
} from './geminiEmailService';
import type {
  ActiveTimer,
  Client,
  DailyWrapUpCompletedTask,
  DailyWrapUpDeviceEnergy,
  DailyWrapUpEntry,
  DailyWrapUpProjectBreakdown,
  Project,
  Task,
  TimeEntry,
  WorkweekStart,
} from '../types/models';

export const DAILY_WRAPUPS_STORAGE_KEY = 'cadence_daily_wrapups_v1';
export const DAILY_WRAPUP_DELETED_IDS_STORAGE_KEY = 'cadence_daily_wrapup_deleted_ids_v1';
export const DAILY_WRAPUPS_UPDATED_EVENT = 'cadence:daily-wrapups-updated';
export const MAX_DAILY_WRAPUPS = 730;
export const STALE_PROJECT_DAYS_THRESHOLD = 3;

export interface TimeZoneOption {
  value: string;
  label: string;
}

export const CLIENT_TIME_ZONE_OPTIONS: readonly TimeZoneOption[] = [
  { value: 'UTC-12:00', label: 'UTC-12 (-12h)' },
  { value: 'UTC-11:00', label: 'UTC-11 (-11h)' },
  { value: 'UTC-10:00', label: 'UTC-10 (-10h · Hawaii)' },
  { value: 'UTC-09:00', label: 'UTC-9 (-9h · Alaska)' },
  { value: 'UTC-08:00', label: 'UTC-8 (-8h · Pacific)' },
  { value: 'UTC-07:00', label: 'UTC-7 (-7h · Mountain)' },
  { value: 'UTC-06:00', label: 'UTC-6 (-6h · Central)' },
  { value: 'UTC-05:00', label: 'UTC-5 (-5h · Eastern)' },
  { value: 'UTC-04:00', label: 'UTC-4 (-4h · Atlantic)' },
  { value: 'UTC-03:30', label: 'UTC-3:30 (-3.5h)' },
  { value: 'UTC-03:00', label: 'UTC-3 (-3h · São Paulo)' },
  { value: 'UTC-02:00', label: 'UTC-2 (-2h)' },
  { value: 'UTC-01:00', label: 'UTC-1 (-1h)' },
  { value: 'UTC+00:00', label: 'UTC+0 (0h · London)' },
  { value: 'UTC+01:00', label: 'UTC+1 (+1h · Paris / Prague)' },
  { value: 'UTC+02:00', label: 'UTC+2 (+2h · Cairo)' },
  { value: 'UTC+03:00', label: 'UTC+3 (+3h · Riyadh)' },
  { value: 'UTC+03:30', label: 'UTC+3:30 (+3.5h · Tehran)' },
  { value: 'UTC+04:00', label: 'UTC+4 (+4h · Dubai)' },
  { value: 'UTC+04:30', label: 'UTC+4:30 (+4.5h · Kabul)' },
  { value: 'UTC+05:00', label: 'UTC+5 (+5h · Karachi)' },
  { value: 'UTC+05:30', label: 'UTC+5:30 (+5.5h · India)' },
  { value: 'UTC+05:45', label: 'UTC+5:45 (+5.75h · Nepal)' },
  { value: 'UTC+06:00', label: 'UTC+6 (+6h · Dhaka)' },
  { value: 'UTC+06:30', label: 'UTC+6:30 (+6.5h)' },
  { value: 'UTC+07:00', label: 'UTC+7 (+7h · Bangkok)' },
  { value: 'UTC+08:00', label: 'UTC+8 (+8h · Singapore)' },
  { value: 'UTC+09:00', label: 'UTC+9 (+9h · Tokyo)' },
  { value: 'UTC+09:30', label: 'UTC+9:30 (+9.5h)' },
  { value: 'UTC+10:00', label: 'UTC+10 (+10h · Sydney)' },
  { value: 'UTC+11:00', label: 'UTC+11 (+11h)' },
  { value: 'UTC+12:00', label: 'UTC+12 (+12h · Auckland)' },
  { value: 'UTC+13:00', label: 'UTC+13 (+13h)' },
  { value: 'UTC+14:00', label: 'UTC+14 (+14h)' },
] as const;

const MIN_UTC_OFFSET_MINUTES = -12 * 60;
const MAX_UTC_OFFSET_MINUTES = 14 * 60;

export function parseUtcOffsetMinutes(raw?: string | null): number | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^(?:UTC|GMT)$/i.test(trimmed)) return 0;

  const match = trimmed.match(/^(?:UTC|GMT)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);
  if (!match) return null;

  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = match[3] ? Number(match[3]) : 0;

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  if (minutes < 0 || minutes >= 60) return null;

  const totalMinutes = sign * (hours * 60 + minutes);
  if (totalMinutes < MIN_UTC_OFFSET_MINUTES || totalMinutes > MAX_UTC_OFFSET_MINUTES) {
    return null;
  }
  return totalMinutes;
}

export function formatUtcOffsetValue(offsetMinutes: number): string {
  const clamped = Math.max(
    MIN_UTC_OFFSET_MINUTES,
    Math.min(MAX_UTC_OFFSET_MINUTES, Math.round(offsetMinutes))
  );
  const sign = clamped < 0 ? '-' : '+';
  const abs = Math.abs(clamped);
  const h = String(Math.floor(abs / 60)).padStart(2, '0');
  const m = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${h}:${m}`;
}

export function formatUtcOffsetShort(offsetMinutes: number): string {
  if (offsetMinutes === 0) return 'UTC';
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, '0')}`;
}

function getIanaOffsetMinutes(ianaTz: string, now: Date = new Date()): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      timeZoneName: 'shortOffset',
    }).formatToParts(now);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    return parseUtcOffsetMinutes(tzPart);
  } catch {
    return null;
  }
}

export function stepTimeZoneByHours(currentTz: string, deltaHours: number): string {
  let baseMinutes = parseUtcOffsetMinutes(currentTz);
  if (baseMinutes === null && currentTz.trim()) {
    baseMinutes = getIanaOffsetMinutes(currentTz.trim());
  }
  const startMinutes = baseMinutes === null ? 0 : baseMinutes;
  const nextMinutes = Math.max(
    MIN_UTC_OFFSET_MINUTES,
    Math.min(MAX_UTC_OFFSET_MINUTES, startMinutes + Math.round(deltaHours * 60))
  );
  return formatUtcOffsetValue(nextMinutes);
}

export function cleanTimeZone(raw?: string | null): string {
  const trimmed = String(raw || '').trim().slice(0, 64);
  if (!trimmed) return '';
  const offsetMinutes = parseUtcOffsetMinutes(trimmed);
  if (offsetMinutes !== null) {
    return formatUtcOffsetValue(offsetMinutes);
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    return '';
  }
}

export interface ClientLocalTimeInfo {
  timeZone: string;
  formattedTime: string; // e.g., "10:08 AM UTC-6" or "10:08 AM CST"
  isBusinessHours: boolean; // Mon-Fri 08:30-18:00 local time
  statusLabel: string;
}

export function getClientLocalTimeInfo(
  timeZone?: string | null,
  now: Date = new Date()
): ClientLocalTimeInfo | null {
  const tz = cleanTimeZone(timeZone);
  if (!tz) return null;

  const offsetMinutes = parseUtcOffsetMinutes(tz);
  if (offsetMinutes !== null) {
    const shifted = new Date(now.getTime() + offsetMinutes * 60 * 1000);
    const utcDay = shifted.getUTCDay(); // 0=Sun, 6=Sat
    const hour = shifted.getUTCHours();
    const minute = shifted.getUTCMinutes();

    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const shortTag = formatUtcOffsetShort(offsetMinutes);
    const formattedTime = `${hour12}:${String(minute).padStart(2, '0')} ${period} ${shortTag}`;

    const isWeekday = utcDay >= 1 && utcDay <= 5;
    const minsFromMidnight = hour * 60 + minute;
    const isBusinessHours =
      isWeekday && minsFromMidnight >= 8 * 60 + 30 && minsFromMidnight < 18 * 60;

    return {
      timeZone: tz,
      formattedTime,
      isBusinessHours,
      statusLabel: isBusinessHours
        ? `Business hours (${shortTag})`
        : isWeekday
          ? `Outside business hours (${shortTag})`
          : `Weekend (${shortTag})`,
    };
  }

  try {
    const displayFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    });
    const formattedTime = displayFormatter.format(now);

    const partsFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = partsFormatter.formatToParts(now);
    const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');

    const isWeekday = !['Sat', 'Sun'].includes(weekday);
    const minsFromMidnight = hour * 60 + minute;
    const isBusinessHours =
      isWeekday && minsFromMidnight >= 8 * 60 + 30 && minsFromMidnight < 18 * 60;

    return {
      timeZone: tz,
      formattedTime,
      isBusinessHours,
      statusLabel: isBusinessHours
        ? `Business hours (${tz})`
        : isWeekday
          ? `Outside business hours (${tz})`
          : `Weekend (${tz})`,
    };
  } catch {
    return null;
  }
}

export function resolveClientForProject(
  project: Project | null | undefined,
  clients: Client[]
): Client | null {
  if (!project) return null;
  if (project.clientId) {
    const byId = clients.find((c) => c.id === project.clientId);
    if (byId) return byId;
  }
  const lower = (project.client || '').trim().toLowerCase();
  if (!lower) return null;
  return clients.find((c) => c.name.trim().toLowerCase() === lower) || null;
}

// ============================================================================
// WEEKLY HOUR CAP PROGRESS CALCULATION
// ============================================================================

export interface WeeklyCapProgress {
  loggedHours: number;
  capHours: number;
  percent: number;
  tone: 'blue' | 'amber' | 'red';
  scope: 'project' | 'client';
}

export function computeWeeklyCapProgress(params: {
  project: Project;
  client: Client | null;
  projects: Project[];
  timeEntries: TimeEntry[];
  activeTimer: ActiveTimer | null;
  elapsedSeconds: number;
  workweekStart: WorkweekStart;
  now?: Date;
}): WeeklyCapProgress | null {
  const {
    project,
    client,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    workweekStart,
    now = new Date(),
  } = params;

  const projectCap =
    typeof project.weeklyHourCap === 'number' && project.weeklyHourCap > 0
      ? project.weeklyHourCap
      : 0;
  const clientCap =
    !projectCap && client && typeof client.weeklyHourCap === 'number' && client.weeklyHourCap > 0
      ? client.weeklyHourCap
      : 0;

  const capHours = projectCap || clientCap;
  if (!capHours) return null;

  const scope: 'project' | 'client' = projectCap > 0 ? 'project' : 'client';
  const { startKey, endKey } = getWeekBounds(now, workweekStart);
  const todayKey = toDateKey(now);

  let targetProjectIds: Set<string>;
  if (scope === 'project') {
    targetProjectIds = new Set([project.id]);
  } else {
    const clientNameLower = (client?.name || '').trim().toLowerCase();
    targetProjectIds = new Set(
      projects
        .filter(
          (p) =>
            (client && p.clientId === client.id) ||
            (clientNameLower && (p.client || '').trim().toLowerCase() === clientNameLower)
        )
        .map((p) => p.id)
    );
    targetProjectIds.add(project.id);
  }

  let totalSeconds = 0;
  for (const entry of timeEntries) {
    if (entry.archived) continue;
    if (!targetProjectIds.has(entry.projectId)) continue;
    if (entry.dateKey >= startKey && entry.dateKey <= endKey) {
      totalSeconds += entry.durationSeconds;
    }
  }

  if (
    activeTimer &&
    targetProjectIds.has(activeTimer.projectId) &&
    todayKey >= startKey &&
    todayKey <= endKey
  ) {
    totalSeconds += elapsedSeconds;
  }

  const loggedHours = totalSeconds / 3600;
  const percent = capHours > 0 ? (loggedHours / capHours) * 100 : 0;
  const tone: 'blue' | 'amber' | 'red' =
    percent >= 100 ? 'red' : percent >= 85 ? 'amber' : 'blue';

  return {
    loggedHours,
    capHours,
    percent,
    tone,
    scope,
  };
}

// ============================================================================
// STALE PROJECT FOLLOW-UP NUDGES (3+ DAYS)
// ============================================================================

export interface ProjectStalenessInfo {
  lastActivityAt: string | null;
  daysSinceActivity: number;
  isStale: boolean;
}

function parseTimestampMs(isoOrDate?: string | null): number {
  if (!isoOrDate) return 0;
  const trimmed = isoOrDate.trim();
  if (!trimmed) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T12:00:00` : trimmed;
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function getProjectStalenessInfo(params: {
  project: Project;
  timeEntries: TimeEntry[];
  activeTimer: ActiveTimer | null;
  clientReplyHistory?: Record<string, ClientReplyMemoryItem[]>;
  nowMs?: number;
}): ProjectStalenessInfo {
  const { project, timeEntries, activeTimer, nowMs = Date.now() } = params;

  if (project.status !== 'active' || project.completed) {
    return { lastActivityAt: null, daysSinceActivity: 0, isStale: false };
  }

  // If timer is currently active on this project, it's actively being worked right now
  if (activeTimer?.projectId === project.id) {
    return {
      lastActivityAt: new Date(nowMs).toISOString(),
      daysSinceActivity: 0,
      isStale: false,
    };
  }

  let latestMs = Math.max(
    parseTimestampMs(project.lastActivityAt),
    parseTimestampMs(project.createdAt)
  );

  for (const entry of timeEntries) {
    if (entry.archived) continue;
    if (entry.projectId !== project.id) continue;
    const entryMs = Math.max(
      parseTimestampMs(entry.endTime),
      parseTimestampMs(entry.startTime),
      parseTimestampMs(entry.dateKey)
    );
    if (entryMs > latestMs) latestMs = entryMs;
  }

  const replyHistory = params.clientReplyHistory ?? getAllClientReplyHistory();
  const candidateKeys: string[] = [];
  if (project.clientId) candidateKeys.push(project.clientId);
  const lowerClient = (project.client || '').trim().toLowerCase();
  if (lowerClient) candidateKeys.push(`client_name:${lowerClient}`);

  const projNameLower = project.name.trim().toLowerCase();
  for (const key of candidateKeys) {
    const replies = replyHistory[key] || [];
    for (const r of replies) {
      const replyProjLower = (r.projectName || '').trim().toLowerCase();
      if (!replyProjLower || replyProjLower === projNameLower) {
        const replyMs = parseTimestampMs(r.copiedAt);
        if (replyMs > latestMs) latestMs = replyMs;
      }
    }
  }

  if (latestMs <= 0) {
    return { lastActivityAt: null, daysSinceActivity: 0, isStale: false };
  }

  const diffMs = Math.max(0, nowMs - latestMs);
  const daysSinceActivity = Math.floor(diffMs / (24 * 60 * 60 * 1000));

  return {
    lastActivityAt: new Date(latestMs).toISOString(),
    daysSinceActivity,
    isStale: daysSinceActivity >= STALE_PROJECT_DAYS_THRESHOLD,
  };
}

export function buildCheckInInstruction(params: {
  clientName: string;
  projectName: string;
  daysSinceActivity: number;
}): string {
  const clientPart = params.clientName ? ` to ${params.clientName}` : '';
  const daysText =
    params.daysSinceActivity >= 1
      ? `It has been ${params.daysSinceActivity} day${params.daysSinceActivity === 1 ? '' : 's'} since my last update. `
      : '';
  return `Write a brief, polite status check-in email${clientPart} regarding "${params.projectName}". ${daysText}Use strict first-person singular (I / my / me — never we / us / our). Let them know I am checking in on where things stand, ask if they need any updates or files from my end, and keep it concise and natural.`;
}

// ============================================================================
// END-OF-DAY "DAILY WRAP-UP" DIGEST & JOURNAL STORAGE
// ============================================================================

export function notifyDailyWrapUpsUpdated(): void {
  try {
    window.dispatchEvent(new Event(DAILY_WRAPUPS_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM errors
  }
}

export function sanitizeDailyWrapUpDeletedIds(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const ts = typeof v === 'string' ? v.trim() : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && ts) {
      out[key] = ts;
    }
  }
  return out;
}

export function getStoredDailyWrapUpDeletedIds(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(DAILY_WRAPUP_DELETED_IDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeDailyWrapUpDeletedIds(JSON.parse(raw) as unknown) || {};
  } catch {
    return {};
  }
}

export function saveStoredDailyWrapUpDeletedIds(
  deletedIds: Record<string, string>,
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeDailyWrapUpDeletedIds(deletedIds) || {};
    window.localStorage.setItem(DAILY_WRAPUP_DELETED_IDS_STORAGE_KEY, JSON.stringify(sanitized));
    if (!options?.silent) {
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore
  }
}

export function sanitizeDailyWrapUpsList(raw: unknown): DailyWrapUpEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const byDate = new Map<string, DailyWrapUpEntry>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<DailyWrapUpEntry>;
    const dateKey = typeof rec.dateKey === 'string' ? rec.dateKey.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;

    const projectBreakdown: DailyWrapUpProjectBreakdown[] = Array.isArray(rec.projectBreakdown)
      ? rec.projectBreakdown
          .filter((p): p is DailyWrapUpProjectBreakdown => Boolean(p && typeof p === 'object'))
          .map((p) => ({
            projectId: String(p.projectId || '').trim(),
            projectName: String(p.projectName || 'Project').trim().slice(0, 100),
            color: /^#[0-9A-Fa-f]{6}$/.test(String(p.color || '')) ? String(p.color) : '#2563EB',
            seconds: Math.max(0, Math.round(Number(p.seconds) || 0)),
          }))
          .filter((p) => p.seconds > 0)
      : [];

    const completedTasks: DailyWrapUpCompletedTask[] = Array.isArray(rec.completedTasks)
      ? rec.completedTasks
          .filter((t): t is DailyWrapUpCompletedTask => Boolean(t && typeof t === 'object'))
          .map((t) => ({
            id: String(t.id || '').trim(),
            title: String(t.title || '').trim().slice(0, 200),
            projectName: String(t.projectName || '').trim().slice(0, 100),
          }))
          .filter((t) => Boolean(t.title))
      : [];

    const summaryLines = Array.isArray(rec.summaryLines)
      ? rec.summaryLines
          .filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
          .map((line) => line.trim().slice(0, 320))
          .slice(0, 8)
      : [];

    const energyByDevice: DailyWrapUpDeviceEnergy[] = Array.isArray(rec.energyByDevice)
      ? rec.energyByDevice
          .filter((d): d is DailyWrapUpDeviceEnergy => Boolean(d && typeof d === 'object'))
          .map((d) => ({
            deviceId: String(d.deviceId || '').trim().slice(0, 80),
            deviceType: (d.deviceType === 'laptop' ? 'laptop' : 'desktop') as 'laptop' | 'desktop',
            kwh: Math.max(0, Math.round((Number(d.kwh) || 0) * 1000) / 1000),
            avgWatts: Math.max(0, Math.round((Number(d.avgWatts) || 0) * 10) / 10),
            lastSourceLabel: String(d.lastSourceLabel || (d.deviceType === 'laptop' ? 'Battery Draw' : 'PC Est.'))
              .trim()
              .slice(0, 40),
          }))
          .filter((d) => Boolean(d.deviceId))
      : [];
    const energyKwh =
      typeof rec.energyKwh === 'number' && Number.isFinite(rec.energyKwh) && rec.energyKwh > 0
        ? Math.round(rec.energyKwh * 1000) / 1000
        : undefined;
    const energyCostBdt =
      typeof rec.energyCostBdt === 'number' && Number.isFinite(rec.energyCostBdt) && rec.energyCostBdt >= 0
        ? Math.round(rec.energyCostBdt * 100) / 100
        : undefined;

    const nowIso = new Date().toISOString();
    const savedAt =
      typeof rec.savedAt === 'string' && rec.savedAt.trim() ? rec.savedAt.trim() : nowIso;
    const updatedAt =
      typeof rec.updatedAt === 'string' && rec.updatedAt.trim() ? rec.updatedAt.trim() : savedAt;

    const entry: DailyWrapUpEntry = {
      dateKey,
      totalActiveSeconds: Math.max(0, Math.round(Number(rec.totalActiveSeconds) || 0)),
      projectBreakdown,
      completedTasks,
      bdtDebitTotal: Math.max(0, Math.round((Number(rec.bdtDebitTotal) || 0) * 100) / 100),
      bdtCreditTotal: Math.max(0, Math.round((Number(rec.bdtCreditTotal) || 0) * 100) / 100),
      bdtTxCount: Math.max(0, Math.round(Number(rec.bdtTxCount) || 0)),
      ...(energyKwh !== undefined ? { energyKwh } : {}),
      ...(energyCostBdt !== undefined ? { energyCostBdt } : {}),
      ...(energyByDevice.length > 0 ? { energyByDevice } : {}),
      summaryLines,
      ...(typeof rec.note === 'string' && rec.note.trim()
        ? { note: rec.note.trim().slice(0, 500) }
        : {}),
      savedAt,
      updatedAt,
    };

    const existing = byDate.get(dateKey);
    if (!existing || entry.updatedAt >= existing.updatedAt) {
      byDate.set(dateKey, entry);
    }
  }

  return Array.from(byDate.values())
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
    .slice(0, MAX_DAILY_WRAPUPS);
}

export function getStoredDailyWrapUps(): DailyWrapUpEntry[] {
  try {
    const raw = window.localStorage.getItem(DAILY_WRAPUPS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeDailyWrapUpsList(JSON.parse(raw) as unknown) || [];
  } catch {
    return [];
  }
}

export function saveStoredDailyWrapUps(
  list: DailyWrapUpEntry[],
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeDailyWrapUpsList(list) || [];
    window.localStorage.setItem(DAILY_WRAPUPS_STORAGE_KEY, JSON.stringify(sanitized));
    notifyDailyWrapUpsUpdated();
    if (!options?.silent) {
      const latestMonth = sanitized[0]?.dateKey?.slice(0, 7);
      notifyAiMemoryUpdated('monthly', latestMonth);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertDailyWrapUp(entry: DailyWrapUpEntry): DailyWrapUpEntry[] {
  const existing = getStoredDailyWrapUps();
  const nowIso = new Date().toISOString();
  const nextEntry: DailyWrapUpEntry = {
    ...entry,
    savedAt: entry.savedAt || nowIso,
    updatedAt: nowIso,
  };
  const next = [nextEntry, ...existing.filter((item) => item.dateKey !== entry.dateKey)];
  saveStoredDailyWrapUps(next);
  return getStoredDailyWrapUps();
}

export function deleteDailyWrapUp(dateKey: string): DailyWrapUpEntry[] {
  const existing = getStoredDailyWrapUps();
  const next = existing.filter((item) => item.dateKey !== dateKey);
  const deleted = { ...getStoredDailyWrapUpDeletedIds(), [dateKey]: new Date().toISOString() };
  saveStoredDailyWrapUpDeletedIds(deleted, { silent: true });
  saveStoredDailyWrapUps(next);
  return next;
}

export function compileTodayWrapUpDigest(params: {
  projects: Project[];
  tasks: Task[];
  timeEntries: TimeEntry[];
  activeTimer: ActiveTimer | null;
  elapsedSeconds: number;
  electricityRateBdtPerKwh?: number;
  note?: string;
  date?: Date;
}): DailyWrapUpEntry {
  const {
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    electricityRateBdtPerKwh = DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
    note,
    date = new Date(),
  } = params;
  const dateKey = toDateKey(date);
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  // 1) Active hours logged today, broken down by project
  const secondsByProj = new Map<string, number>();
  for (const entry of timeEntries) {
    if (entry.archived) continue;
    if (entry.dateKey !== dateKey) continue;
    secondsByProj.set(
      entry.projectId,
      (secondsByProj.get(entry.projectId) || 0) + entry.durationSeconds
    );
  }
  if (activeTimer && elapsedSeconds > 0) {
    const pid = activeTimer.projectId || '__general__';
    secondsByProj.set(pid, (secondsByProj.get(pid) || 0) + elapsedSeconds);
  }

  const projectBreakdown: DailyWrapUpProjectBreakdown[] = Array.from(secondsByProj.entries())
    .map(([projectId, seconds]) => {
      const proj = projectMap.get(projectId);
      return {
        projectId,
        projectName: proj?.name || 'General Work',
        color: proj?.color || '#2563EB',
        seconds,
      };
    })
    .filter((p) => p.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds);

  const totalActiveSeconds = projectBreakdown.reduce((sum, p) => sum + p.seconds, 0);

  // 2) Completed To-Do items today
  const completedTasks: DailyWrapUpCompletedTask[] = tasks
    .filter((t) => {
      if (t.archived) return false;
      if (t.status !== 'done' || !t.completedAt) return false;
      const completedDate = new Date(t.completedAt);
      if (Number.isNaN(completedDate.getTime())) {
        return t.completedAt.startsWith(dateKey);
      }
      return toDateKey(completedDate) === dateKey;
    })
    .map((t) => ({
      id: t.id,
      title: t.title,
      projectName: projectMap.get(t.projectId)?.name || 'General',
    }));

  // 3) Total BDT bank debits/credits recorded today in Finance module
  const bdtTxs = getStoredBdtTransactions().filter((tx) => !tx.archived && tx.date === dateKey);
  let bdtDebitTotal = 0;
  let bdtCreditTotal = 0;
  for (const tx of bdtTxs) {
    if (tx.type === 'Debit') bdtDebitTotal += tx.amount;
    else if (tx.type === 'Credit') bdtCreditTotal += tx.amount;
  }

  // Compile concise 4-5 line summary
  const summaryLines: string[] = [];
  if (totalActiveSeconds > 0) {
    const projSummary = projectBreakdown
      .slice(0, 4)
      .map((p) => `${p.projectName} (${formatDecimalHours(p.seconds, 1)})`)
      .join(', ');
    summaryLines.push(
      `Active time: ${formatDecimalHours(totalActiveSeconds, 2)} logged across ${projectBreakdown.length} project${projectBreakdown.length === 1 ? '' : 's'}.`
    );
    summaryLines.push(`Breakdown: ${projSummary}${projectBreakdown.length > 4 ? ` +${projectBreakdown.length - 4} more` : ''}.`);
  } else {
    summaryLines.push('Active time: 0.00h logged today.');
  }

  if (completedTasks.length > 0) {
    const taskPreview = completedTasks
      .slice(0, 3)
      .map((t) => t.title)
      .join(' · ');
    summaryLines.push(
      `Completed To-Dos (${completedTasks.length}): ${taskPreview}${completedTasks.length > 3 ? ` (+${completedTasks.length - 3} more)` : ''}.`
    );
  } else {
    summaryLines.push('Completed To-Dos: None marked done today.');
  }

  if (bdtTxs.length > 0) {
    summaryLines.push(
      `BDT Finance: ${formatBdt(bdtDebitTotal)} debit · ${formatBdt(bdtCreditTotal)} credit (${bdtTxs.length} transaction${bdtTxs.length === 1 ? '' : 's'}).`
    );
  } else {
    summaryLines.push('BDT Finance: No bank transactions recorded today.');
  }

  // 4) Combined daily workstation energy across all synced devices (Desktop PC + Laptop)
  const energySummary = summarizeEnergyForPeriod(
    getStoredDailyEnergyLogs(),
    dateKey,
    electricityRateBdtPerKwh
  );
  const energyByDevice: DailyWrapUpDeviceEnergy[] = energySummary.byDevice.map((d) => ({
    deviceId: d.deviceId,
    deviceType: d.deviceType,
    kwh: d.kwh,
    avgWatts: d.avgWatts,
    lastSourceLabel: d.lastSourceLabel,
  }));

  if (energySummary.totalKwh > 0) {
    const perMachine = energyByDevice
      .map((d) => `${d.deviceId}: ${formatKwh(d.kwh)}`)
      .join(', ');
    summaryLines.push(
      `Workstation Energy: ${formatKwh(energySummary.totalKwh)} (~${formatBdt(energySummary.totalCostBdt)}) across ${energyByDevice.length} device${energyByDevice.length === 1 ? '' : 's'}${perMachine ? ` (${perMachine})` : ''}.`
    );
  }

  if (note && note.trim()) {
    summaryLines.push(`Note: ${note.trim()}`);
  }

  const nowIso = new Date().toISOString();
  return {
    dateKey,
    totalActiveSeconds,
    projectBreakdown,
    completedTasks,
    bdtDebitTotal: Math.round(bdtDebitTotal * 100) / 100,
    bdtCreditTotal: Math.round(bdtCreditTotal * 100) / 100,
    bdtTxCount: bdtTxs.length,
    ...(energySummary.totalKwh > 0
      ? {
          energyKwh: energySummary.totalKwh,
          energyCostBdt: energySummary.totalCostBdt,
          energyByDevice,
        }
      : {}),
    summaryLines,
    ...(note && note.trim() ? { note: note.trim().slice(0, 500) } : {}),
    savedAt: nowIso,
    updatedAt: nowIso,
  };
}
