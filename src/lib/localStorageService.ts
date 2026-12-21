import { addDays, format, subDays } from 'date-fns';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type ActiveTimer,
  type ActivityMetrics,
  type AiInsightsLanguage,
  type BillingType,
  type Client,
  type NotificationSoundPreset,
  type Project,
  type SubTaskSortMode,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSubItem,
  type TimeEntry,
  type TimerMode,
  type UserSettings,
  type WeeklyReportSnapshot,
  type WorkType,
  type WorkweekStart,
  type WorkspaceStoreData,
} from '../types/models';

import { parseMatchKeywords } from './autoTrackerUtils';

export const STORAGE_KEY = 'cadence_workspace_v1';
export const LOCAL_USER_ID = 'local_workspace';

export interface ProjectInput {
  name: string;
  client: string;
  clientId?: string;
  color: string;
  billingType?: BillingType;
  hourlyRate: number;
  fixedAmount?: number;
  budgetHours: number;
  weeklyHourCap?: number;
  matchKeywords?: string[];
  deadline?: string;
  priority?: TaskPriority;
  completed?: boolean;
}

export interface TaskInput {
  projectId: string;
  issueNumber?: string;
  title: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  estimatedMinutes: number;
  billable?: boolean;
  dueDate: string;
}

export interface TimeEntryInput {
  projectId: string;
  taskId: string;
  subTaskId?: string;
  description: string;
  workType: WorkType;
  billable: boolean;
  dateKey: string;
  startTime: string;
  endTime: string;
  durationSeconds: number;
}

export interface StartTimerInput {
  projectId: string;
  taskId: string;
  subTaskId?: string;
  description: string;
  workType: WorkType;
  billable: boolean;
  mode: TimerMode;
}

export interface WeeklySnapshotInput {
  weekStart: string;
  weekEnd: string;
  totalSeconds: number;
  deepWorkSeconds: number;
  billableSeconds: number;
  billableAmount: number;
  tasksCompleted: number;
  targetHours: number;
  summaryNote: string;
}

export function createValidId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`.slice(0, 64);
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function cleanText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function cleanHexColor(value: string): string {
  return /^#[0-9A-Fa-f]{6}$/.test(value) ? value : PROJECT_PALETTE[0];
}

export function cleanDateKey(value: string, fallback: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
}

export function cleanOptionalDateKey(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

export function createEmptyActivityMetrics(): ActivityMetrics {
  return {
    mouseMoves: 0,
    mouseDistancePx: 0,
    mouseClicks: 0,
    keyPresses: 0,
    activeSeconds: 0,
    activeBuckets: 0,
    totalBuckets: 0,
  };
}

export function cleanActivityMetrics(
  raw?: (Partial<ActivityMetrics> & { clicks?: number; keypresses?: number }) | null
): ActivityMetrics | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const mouseMoves = clampNumber(Math.round(Number(raw.mouseMoves ?? 0)), 0, 10_000_000);
  const mouseDistancePx = clampNumber(
    Math.round(Number(raw.mouseDistancePx ?? 0)),
    0,
    1_000_000_000
  );
  const mouseClicks = clampNumber(
    Math.round(Number(raw.mouseClicks ?? raw.clicks ?? 0)),
    0,
    10_000_000
  );
  const keyPresses = clampNumber(
    Math.round(Number(raw.keyPresses ?? raw.keypresses ?? 0)),
    0,
    10_000_000
  );
  const activeSeconds = clampNumber(Math.round(Number(raw.activeSeconds ?? 0)), 0, 86400);
  const totalBuckets = clampNumber(Math.round(Number(raw.totalBuckets ?? 0)), 0, 100_000);
  const activeBuckets = clampNumber(
    Math.round(Number(raw.activeBuckets ?? 0)),
    0,
    totalBuckets > 0 ? totalBuckets : 100_000
  );
  const hasConcentrationScore =
    typeof raw.concentrationScore === 'number' && Number.isFinite(raw.concentrationScore);
  const concentrationScore = hasConcentrationScore
    ? clampNumber(Math.round(raw.concentrationScore!), 0, 100)
    : undefined;

  if (
    mouseMoves === 0 &&
    mouseDistancePx === 0 &&
    mouseClicks === 0 &&
    keyPresses === 0 &&
    activeSeconds === 0 &&
    activeBuckets === 0 &&
    totalBuckets === 0 &&
    concentrationScore === undefined
  ) {
    return undefined;
  }
  return {
    mouseMoves,
    mouseDistancePx,
    mouseClicks,
    keyPresses,
    activeSeconds,
    ...(totalBuckets > 0 || activeBuckets > 0 ? { activeBuckets, totalBuckets } : {}),
    ...(concentrationScore !== undefined ? { concentrationScore } : {}),
  };
}

export const DEFAULT_JSON_BACKUP_FILENAME = 'cadence-backup.json';

export function cleanBackupPath(value: string): string {
  return String(value ?? '')
    .replace(/[\x00-\x1f]/g, '')
    .trim()
    .slice(0, FIELD_LIMITS.BACKUP_PATH_MAX);
}

export function cleanCapturePath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/[\x00-\x1f]/g, '').trim();
  // Never permit raw data URLs / base64 strings inside cadence-backup.json
  if (!trimmed || /^data:/i.test(trimmed) || trimmed.length > 260) return undefined;
  return trimmed;
}

export function cleanBackupFileNameTemplate(value: string): string {
  const cleaned = String(value ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .trim()
    .slice(0, FIELD_LIMITS.BACKUP_FILENAME_MAX);
  return cleaned || DEFAULT_JSON_BACKUP_FILENAME;
}

export function resolveBackupFileName(template: string, date: Date = new Date()): string {
  const dateStr = date.toISOString().slice(0, 10);
  const base = cleanBackupFileNameTemplate(template).replace(/\{date\}/gi, dateStr);
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || DEFAULT_JSON_BACKUP_FILENAME;
  return /\.json$/i.test(safe) ? safe : `${safe}.json`;
}

export function sortClients(list: Client[]): Client[] {
  return [...list].sort((a, b) => {
    const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
    const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.name.localeCompare(b.name);
  });
}

export function sortProjects(list: Project[]): Project[] {
  return [...list].sort((a, b) => {
    const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
    const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.name.localeCompare(b.name);
  });
}

export function cleanWorkweekDays(raw?: unknown): number[] {
  if (!Array.isArray(raw)) return [1, 2, 3, 4, 5];
  const unique = Array.from(
    new Set(
      raw
        .map((v) => Math.round(Number(v)))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    )
  ).sort((a, b) => a - b);
  return unique.length > 0 ? unique : [1, 2, 3, 4, 5];
}

export function cleanAiInsightsLanguage(raw?: unknown): AiInsightsLanguage {
  if (raw === 'english' || raw === 'bengali' || raw === 'bilingual_bn_en') {
    return raw;
  }
  return 'bilingual_bn_en';
}

export function createDefaultSettings(): UserSettings {
  const now = new Date().toISOString();
  return {
    id: LOCAL_USER_ID,
    userId: LOCAL_USER_ID,
    displayName: 'Mirja Riyadh',
    weeklyTargetHours: 40,
    dailyTargetHours: 8,
    workweekStart: 'monday' as WorkweekStart,
    workweekDays: [1, 2, 3, 4, 5],
    defaultHourlyRate: 95,
    notificationSoundEnabled: true,
    notificationSoundPreset: 'chime',
    notificationVolume: 70,
    reminderIntervalMinutes: 0,
    jsonBackupPath: '',
    jsonBackupFileName: DEFAULT_JSON_BACKUP_FILENAME,
    jsonAutoSyncEnabled: false,
    autoPauseIdleEnabled: true,
    autoDisplayTrackingEnabled: true,
    autoMeetingMinutesEnabled: true,
    autoCompleteArchiveMiscTasksEnabled: true,
    autoTrackIdleThresholdSeconds: 60,
    autoTrackSwitchBufferSeconds: 30,
    aiInsightsLanguage: 'bilingual_bn_en',
    desktopIdleWatts: 65,
    desktopMaxWatts: 220,
    electricityRateBdtPerKwh: 10,
    createdAt: now,
    updatedAt: now,
  };
}

export function cleanDeletedIds(
  raw: Record<string, string> | undefined
): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Object.entries(raw)
    .filter(([k, v]) => typeof k === 'string' && k.length > 0 && typeof v === 'string' && v.length > 0)
    .sort((a, b) => b[1].localeCompare(a[1]))
    .slice(0, 500);
  return Object.fromEntries(entries);
}

export function recordDeletedId(
  existing: Record<string, string> | undefined,
  id: string,
  nowIso: string = new Date().toISOString()
): Record<string, string> {
  return cleanDeletedIds({ ...(existing || {}), [id]: nowIso });
}

export function createEmptyWorkspace(): WorkspaceStoreData {
  return {
    version: 2,
    settings: createDefaultSettings(),
    clients: [],
    projects: [],
    tasks: [],
    timeEntries: [],
    activeTimer: null,
    weeklySnapshots: [],
    deletedIds: {},
  };
}

export function loadWorkspaceFromStorage(): WorkspaceStoreData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyWorkspace();
    const parsed = JSON.parse(raw) as Partial<WorkspaceStoreData>;
    return normalizeWorkspaceData(parsed);
  } catch {
    return createEmptyWorkspace();
  }
}

export function saveWorkspaceToStorage(data: WorkspaceStoreData): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Failed to persist workspace to localStorage:', err);
  }
}

export function normalizeWorkspaceData(
  parsed: Partial<WorkspaceStoreData>
): WorkspaceStoreData {
  const defaults = createDefaultSettings();
  const settings: UserSettings = {
    id: LOCAL_USER_ID,
    userId: LOCAL_USER_ID,
    displayName: cleanText(
      parsed.settings?.displayName || defaults.displayName,
      FIELD_LIMITS.DISPLAY_NAME_MAX
    ),
    weeklyTargetHours: clampNumber(
      Number(parsed.settings?.weeklyTargetHours ?? defaults.weeklyTargetHours),
      FIELD_LIMITS.MIN_WEEKLY_HOURS,
      FIELD_LIMITS.MAX_WEEKLY_HOURS
    ),
    dailyTargetHours: clampNumber(
      Number(parsed.settings?.dailyTargetHours ?? defaults.dailyTargetHours),
      FIELD_LIMITS.MIN_DAILY_HOURS,
      FIELD_LIMITS.MAX_DAILY_HOURS
    ),
    workweekStart: parsed.settings?.workweekStart === 'sunday' ? 'sunday' : 'monday',
    defaultHourlyRate: clampNumber(
      Number(parsed.settings?.defaultHourlyRate ?? defaults.defaultHourlyRate),
      0,
      FIELD_LIMITS.MAX_HOURLY_RATE
    ),
    notificationSoundEnabled:
      typeof parsed.settings?.notificationSoundEnabled === 'boolean'
        ? parsed.settings.notificationSoundEnabled
        : defaults.notificationSoundEnabled,
    notificationSoundPreset: (
      ['chime', 'bell', 'pulse', 'soft', 'none'] as NotificationSoundPreset[]
    ).includes(parsed.settings?.notificationSoundPreset as NotificationSoundPreset)
      ? (parsed.settings!.notificationSoundPreset as NotificationSoundPreset)
      : defaults.notificationSoundPreset,
    notificationVolume: clampNumber(
      Number(parsed.settings?.notificationVolume ?? defaults.notificationVolume),
      0,
      100
    ),
    reminderIntervalMinutes: clampNumber(
      Math.round(
        Number(parsed.settings?.reminderIntervalMinutes ?? defaults.reminderIntervalMinutes)
      ),
      0,
      240
    ),
    jsonBackupPath: cleanBackupPath(parsed.settings?.jsonBackupPath ?? defaults.jsonBackupPath),
    jsonBackupFileName: cleanBackupFileNameTemplate(
      parsed.settings?.jsonBackupFileName ?? defaults.jsonBackupFileName
    ),
    jsonAutoSyncEnabled:
      typeof parsed.settings?.jsonAutoSyncEnabled === 'boolean'
        ? parsed.settings.jsonAutoSyncEnabled
        : defaults.jsonAutoSyncEnabled,
    autoPauseIdleEnabled:
      typeof parsed.settings?.autoPauseIdleEnabled === 'boolean'
        ? parsed.settings.autoPauseIdleEnabled
        : true,
    autoDisplayTrackingEnabled:
      typeof parsed.settings?.autoDisplayTrackingEnabled === 'boolean'
        ? parsed.settings.autoDisplayTrackingEnabled
        : true,
    autoMeetingMinutesEnabled:
      typeof parsed.settings?.autoMeetingMinutesEnabled === 'boolean'
        ? parsed.settings.autoMeetingMinutesEnabled
        : true,
    autoCompleteArchiveMiscTasksEnabled:
      typeof parsed.settings?.autoCompleteArchiveMiscTasksEnabled === 'boolean'
        ? parsed.settings.autoCompleteArchiveMiscTasksEnabled
        : true,
    workweekDays: cleanWorkweekDays(parsed.settings?.workweekDays ?? defaults.workweekDays),
    autoTrackIdleThresholdSeconds: clampNumber(
      Math.round(
        Number(
          parsed.settings?.autoTrackIdleThresholdSeconds ??
            defaults.autoTrackIdleThresholdSeconds ??
            60
        )
      ),
      30,
      600
    ),
    autoTrackSwitchBufferSeconds: clampNumber(
      Math.round(
        Number(
          parsed.settings?.autoTrackSwitchBufferSeconds ??
            defaults.autoTrackSwitchBufferSeconds ??
            30
        )
      ),
      5,
      180
    ),
    aiInsightsLanguage: cleanAiInsightsLanguage(parsed.settings?.aiInsightsLanguage),
    desktopIdleWatts: clampNumber(
      Math.round(Number(parsed.settings?.desktopIdleWatts ?? defaults.desktopIdleWatts ?? 65)),
      5,
      1000
    ),
    desktopMaxWatts: Math.max(
      clampNumber(
        Math.round(Number(parsed.settings?.desktopIdleWatts ?? defaults.desktopIdleWatts ?? 65)),
        5,
        1000
      ) + 5,
      clampNumber(
        Math.round(Number(parsed.settings?.desktopMaxWatts ?? defaults.desktopMaxWatts ?? 220)),
        15,
        2500
      )
    ),
    electricityRateBdtPerKwh: clampNumber(
      Math.round(
        Number(
          parsed.settings?.electricityRateBdtPerKwh ?? defaults.electricityRateBdtPerKwh ?? 10
        ) * 100
      ) / 100,
      0,
      500
    ),
    createdAt: parsed.settings?.createdAt || defaults.createdAt,
    updatedAt: parsed.settings?.updatedAt || defaults.updatedAt,
  };

  const nowIso = new Date().toISOString();
  const clientsById = new Map<string, Client>();
  const clientsByNameLower = new Map<string, Client>();

  if (Array.isArray(parsed.clients)) {
    for (const rawClient of parsed.clients) {
      if (!rawClient || !rawClient.id || !rawClient.name) continue;
      const cleanedName = cleanText(rawClient.name, FIELD_LIMITS.PROJECT_CLIENT_MAX);
      if (!cleanedName) continue;
      const rawTz = typeof rawClient.timeZone === 'string' ? rawClient.timeZone.trim().slice(0, 64) : '';
      const rawClientCap = Number(rawClient.weeklyHourCap);
      const validClientCap =
        Number.isFinite(rawClientCap) && rawClientCap > 0
          ? clampNumber(Math.round(rawClientCap * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
          : undefined;
      const rawContextNote =
        typeof rawClient.contextNote === 'string'
          ? rawClient.contextNote.trim().slice(0, 1200)
          : '';
      const c: Client = {
        id: rawClient.id,
        userId: LOCAL_USER_ID,
        name: cleanedName,
        ...(rawTz ? { timeZone: rawTz } : {}),
        ...(validClientCap !== undefined ? { weeklyHourCap: validClientCap } : {}),
        ...(rawContextNote ? { contextNote: rawContextNote } : {}),
        ...(rawClient.archived ? { archived: true } : {}),
        ...(typeof rawClient.sortOrder === 'number' && Number.isFinite(rawClient.sortOrder)
          ? { sortOrder: Math.round(rawClient.sortOrder) }
          : {}),
        createdAt: rawClient.createdAt || nowIso,
        updatedAt: rawClient.updatedAt || nowIso,
      };
      clientsById.set(c.id, c);
      clientsByNameLower.set(c.name.toLowerCase(), c);
    }
  }

  const ensureClient = (preferredId: string | undefined, preferredName: string): Client => {
    if (preferredId && clientsById.has(preferredId)) {
      return clientsById.get(preferredId)!;
    }
    const cleanName =
      cleanText(preferredName, FIELD_LIMITS.PROJECT_CLIENT_MAX) || 'Personal';
    const existingByName = clientsByNameLower.get(cleanName.toLowerCase());
    if (existingByName) return existingByName;

    const created: Client = {
      id: createValidId('client'),
      userId: LOCAL_USER_ID,
      name: cleanName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    clientsById.set(created.id, created);
    clientsByNameLower.set(created.name.toLowerCase(), created);
    return created;
  };

  const projects: Project[] = Array.isArray(parsed.projects)
    ? parsed.projects
        .filter((p): p is Project => Boolean(p && p.id && p.name))
        .map((p) => {
          const linkedClient = ensureClient(p.clientId, p.client || 'Personal');
          const billingType: BillingType =
            p.billingType === 'fixed' ? 'fixed' : 'hourly';
          const rawWeeklyCap = Number(p.weeklyHourCap);
          const weeklyHourCap =
            Number.isFinite(rawWeeklyCap) && rawWeeklyCap > 0
              ? clampNumber(Math.round(rawWeeklyCap * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
              : undefined;
          const lastActivityAt =
            typeof p.lastActivityAt === 'string' && p.lastActivityAt.trim()
              ? p.lastActivityAt.trim()
              : undefined;
          const matchKeywords = parseMatchKeywords(p.matchKeywords);
          return {
            ...p,
            clientId: linkedClient.id,
            client: linkedClient.name,
            billingType,
            hourlyRate: clampNumber(
              Number(p.hourlyRate ?? 0),
              0,
              FIELD_LIMITS.MAX_HOURLY_RATE
            ),
            fixedAmount: clampNumber(
              Number(p.fixedAmount ?? 0),
              0,
              FIELD_LIMITS.MAX_FIXED_AMOUNT
            ),
            budgetHours: clampNumber(
              Number(p.budgetHours ?? 0),
              0,
              FIELD_LIMITS.MAX_BUDGET_HOURS
            ),
            weeklyHourCap,
            ...(matchKeywords.length > 0 ? { matchKeywords } : { matchKeywords: undefined }),
            ...(p.isSystemMisc ? { isSystemMisc: true } : {}),
            lastActivityAt,
            deadline: cleanOptionalDateKey(p.deadline || ''),
            ...(p.priority === 'high' || p.priority === 'medium' || p.priority === 'low'
              ? { priority: p.priority }
              : {}),
            ...(p.completed ? { completed: true } : {}),
            ...(p.completed && typeof p.completedAt === 'string' && p.completedAt.trim()
              ? { completedAt: p.completedAt.trim() }
              : {}),
            status: p.status === 'archived' ? 'archived' : 'active',
            ...(typeof p.sortOrder === 'number' && Number.isFinite(p.sortOrder)
              ? { sortOrder: Math.round(p.sortOrder) }
              : {}),
          };
        })
    : [];

  const clients: Client[] = sortClients(Array.from(clientsById.values()));

  const rawTasksSource = Array.isArray(parsed.tasks)
    ? parsed.tasks
    : Array.isArray((parsed as Record<string, unknown>).todos)
      ? ((parsed as Record<string, unknown>).todos as Task[])
      : [];

  const tasks: Task[] = rawTasksSource
    .filter((t): t is Task => Boolean(t && t.id && t.title))
    .map((t) => {
      const beforeImagePath = cleanCapturePath(t.beforeImagePath);
      const afterImagePath = cleanCapturePath(t.afterImagePath);
      const beforeCaption =
        typeof t.beforeCaption === 'string' && t.beforeCaption.trim()
          ? cleanText(t.beforeCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
          : undefined;
      const afterCaption =
        typeof t.afterCaption === 'string' && t.afterCaption.trim()
          ? cleanText(t.afterCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
          : undefined;
      const beforeCapturedAt =
        typeof t.beforeCapturedAt === 'string' && t.beforeCapturedAt.trim()
          ? t.beforeCapturedAt.trim().slice(0, 64)
          : undefined;
      const afterCapturedAt =
        typeof t.afterCapturedAt === 'string' && t.afterCapturedAt.trim()
          ? t.afterCapturedAt.trim().slice(0, 64)
          : undefined;
      const rawSubTasks = Array.isArray(t.subTasks) ? t.subTasks : [];
      const cleanedSubTasks: TaskSubItem[] = rawSubTasks
        .filter((s): s is TaskSubItem => Boolean(s && typeof s.id === 'string' && s.id.trim() && typeof s.title === 'string' && s.title.trim()))
        .map((s) => {
          const subBeforePath = cleanCapturePath(s.beforeImagePath);
          const subAfterPath = cleanCapturePath(s.afterImagePath);
          const subBeforeCaption =
            typeof s.beforeCaption === 'string' && s.beforeCaption.trim()
              ? cleanText(s.beforeCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
              : undefined;
          const subAfterCaption =
            typeof s.afterCaption === 'string' && s.afterCaption.trim()
              ? cleanText(s.afterCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
              : undefined;
          const subBeforeAt =
            typeof s.beforeCapturedAt === 'string' && s.beforeCapturedAt.trim()
              ? s.beforeCapturedAt.trim().slice(0, 64)
              : undefined;
          const subAfterAt =
            typeof s.afterCapturedAt === 'string' && s.afterCapturedAt.trim()
              ? s.afterCapturedAt.trim().slice(0, 64)
              : undefined;
          const subStatus: TaskStatus =
            s.status === 'todo' ||
            s.status === 'in_progress' ||
            s.status === 'review' ||
            s.status === 'done'
              ? s.status
              : s.completed
                ? 'done'
                : 'todo';
          const isCompleted = subStatus === 'done';
          const subPriority: TaskPriority | undefined =
            s.priority === 'low' || s.priority === 'medium' || s.priority === 'high'
              ? s.priority
              : undefined;
          const subNotes =
            typeof s.notes === 'string' && s.notes.trim()
              ? cleanText(s.notes, FIELD_LIMITS.TASK_NOTES_MAX)
              : undefined;
          const subEstimatedMinutes =
            typeof s.estimatedMinutes === 'number' && Number.isFinite(s.estimatedMinutes) && s.estimatedMinutes > 0
              ? clampNumber(Math.round(s.estimatedMinutes), 0, FIELD_LIMITS.MAX_ESTIMATED_MINUTES)
              : undefined;
          const subDueDate =
            typeof s.dueDate === 'string' && s.dueDate.trim()
              ? cleanOptionalDateKey(s.dueDate)
              : undefined;
          const subIssueNumber =
            typeof s.issueNumber === 'string' && s.issueNumber.trim()
              ? cleanText(s.issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
              : undefined;
          const subSortOrder =
            typeof s.sortOrder === 'number' && Number.isFinite(s.sortOrder)
              ? Math.round(s.sortOrder)
              : undefined;
          return {
            id: s.id.trim().slice(0, 120),
            ...(subIssueNumber ? { issueNumber: subIssueNumber } : {}),
            title: cleanText(s.title, FIELD_LIMITS.TASK_TITLE_MAX),
            ...(subNotes ? { notes: subNotes } : {}),
            status: subStatus,
            ...(subPriority ? { priority: subPriority } : {}),
            ...(subEstimatedMinutes !== undefined ? { estimatedMinutes: subEstimatedMinutes } : {}),
            ...(typeof s.billable === 'boolean' ? { billable: s.billable } : {}),
            ...(subDueDate ? { dueDate: subDueDate } : {}),
            ...(isCompleted ? { completed: true } : {}),
            ...(isCompleted && typeof s.completedAt === 'string' && s.completedAt.trim()
              ? { completedAt: s.completedAt.trim().slice(0, 64) }
              : {}),
            ...(s.archived ? { archived: true } : {}),
            ...(subSortOrder !== undefined ? { sortOrder: subSortOrder } : {}),
            beforeImagePath: subBeforePath,
            beforeCaption: subBeforePath ? subBeforeCaption : undefined,
            beforeCapturedAt: subBeforePath ? subBeforeAt : undefined,
            afterImagePath: subAfterPath,
            afterCaption: subAfterPath ? subAfterCaption : undefined,
            afterCapturedAt: subAfterPath ? subAfterAt : undefined,
            ...(typeof s.createdAt === 'string' && s.createdAt.trim()
              ? { createdAt: s.createdAt.trim().slice(0, 64) }
              : {}),
            ...(typeof s.updatedAt === 'string' && s.updatedAt.trim()
              ? { updatedAt: s.updatedAt.trim().slice(0, 64) }
              : {}),
          };
        });
      const taskIssueNumber =
        typeof t.issueNumber === 'string' && t.issueNumber.trim()
          ? cleanText(t.issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
          : undefined;
      const taskSubTaskSortMode: SubTaskSortMode | undefined =
        t.subTaskSortMode === 'manual' ||
        t.subTaskSortMode === 'number' ||
        t.subTaskSortMode === 'time_desc' ||
        t.subTaskSortMode === 'title_asc'
          ? t.subTaskSortMode
          : undefined;
      return {
        ...t,
        ...(taskIssueNumber ? { issueNumber: taskIssueNumber } : { issueNumber: undefined }),
        billable: t.billable !== false,
        ...(t.archived ? { archived: true } : { archived: undefined }),
        ...(typeof t.sortOrder === 'number' && Number.isFinite(t.sortOrder)
          ? { sortOrder: Math.round(t.sortOrder) }
          : {}),
        ...(taskSubTaskSortMode
          ? { subTaskSortMode: taskSubTaskSortMode }
          : { subTaskSortMode: undefined }),
        beforeImagePath,
        beforeCaption: beforeImagePath ? beforeCaption : undefined,
        beforeCapturedAt: beforeImagePath ? beforeCapturedAt : undefined,
        afterImagePath,
        afterCaption: afterImagePath ? afterCaption : undefined,
        afterCapturedAt: afterImagePath ? afterCapturedAt : undefined,
        ...(cleanedSubTasks.length > 0 ? { subTasks: cleanedSubTasks } : { subTasks: undefined }),
      };
    });

  const rawEntriesSource = Array.isArray(parsed.timeEntries)
    ? parsed.timeEntries
    : Array.isArray((parsed as Record<string, unknown>).timeLogs)
      ? ((parsed as Record<string, unknown>).timeLogs as TimeEntry[])
      : [];

  const timeEntries: TimeEntry[] = rawEntriesSource
    .filter((e): e is TimeEntry => Boolean(e && e.id && e.projectId))
    .map((e) => {
      const activity = cleanActivityMetrics(e.activity);
      const subTaskId =
        typeof e.subTaskId === 'string' && e.subTaskId.trim()
          ? e.subTaskId.trim().slice(0, 120)
          : undefined;
      return {
        ...e,
        ...(subTaskId ? { subTaskId } : { subTaskId: undefined }),
        ...(e.archived ? { archived: true } : { archived: undefined }),
        activity: activity ?? undefined,
      };
    });

  const activeTimer: ActiveTimer | null =
    parsed.activeTimer && typeof parsed.activeTimer === 'object'
      ? {
          ...parsed.activeTimer,
          ...(typeof parsed.activeTimer.subTaskId === 'string' &&
          parsed.activeTimer.subTaskId.trim()
            ? { subTaskId: parsed.activeTimer.subTaskId.trim().slice(0, 120) }
            : { subTaskId: undefined }),
          autoPausedIdle: Boolean(parsed.activeTimer.autoPausedIdle),
          autoTracked: Boolean(parsed.activeTimer.autoTracked),
          activity:
            cleanActivityMetrics(parsed.activeTimer.activity) ??
            createEmptyActivityMetrics(),
        }
      : null;

  const weeklySnapshots: WeeklyReportSnapshot[] = Array.isArray(parsed.weeklySnapshots)
    ? parsed.weeklySnapshots.filter((s): s is WeeklyReportSnapshot => Boolean(s && s.id))
    : [];

  return {
    version: 2,
    settings,
    clients,
    projects: sortProjects(projects),
    tasks,
    timeEntries: timeEntries.sort((a, b) => b.startTime.localeCompare(a.startTime)),
    activeTimer,
    weeklySnapshots: weeklySnapshots.sort((a, b) => b.weekStart.localeCompare(a.weekStart)),
    deletedIds: cleanDeletedIds(parsed.deletedIds),
  };
}

interface SyncableEntity {
  id: string;
  createdAt?: string;
  updatedAt?: string;
}

function getEntityTimestamp(item: SyncableEntity): string {
  return item.updatedAt || item.createdAt || '';
}

function mergeCollectionByTimestamp<T extends SyncableEntity>(
  localItems: T[],
  remoteItems: T[],
  mergedDeletedIds: Record<string, string>
): { items: T[]; pulledChanges: number } {
  const localMap = new Map(localItems.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteItems.map((item) => [item.id, item]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  const merged: T[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const localItem = localMap.get(id);
    const remoteItem = remoteMap.get(id);
    const deletedAt = mergedDeletedIds[id] || '';

    const localTs = localItem ? getEntityTimestamp(localItem) : '';
    const remoteTs = remoteItem ? getEntityTimestamp(remoteItem) : '';

    // Pick newest surviving candidate between local & remote
    let chosen: T | undefined;
    let chosenFromRemote = false;

    if (localItem && remoteItem) {
      if (remoteTs > localTs) {
        chosen = remoteItem;
        chosenFromRemote = true;
      } else {
        chosen = localItem;
      }
    } else if (remoteItem) {
      chosen = remoteItem;
      chosenFromRemote = true;
    } else {
      chosen = localItem;
    }

    if (!chosen) continue;

    const chosenTs = getEntityTimestamp(chosen);
    if (deletedAt && (!chosenTs || deletedAt >= chosenTs)) {
      // Deleted more recently than its last update
      if (localItem && !chosenFromRemote) {
        pulledChanges += 1;
      }
      continue;
    }

    if (chosenFromRemote) {
      if (!localItem || JSON.stringify(localItem) !== JSON.stringify(remoteItem)) {
        pulledChanges += 1;
      }
    }
    merged.push(chosen);
  }

  return { items: merged, pulledChanges };
}

export function mergeWorkspaceStores(
  local: WorkspaceStoreData,
  remoteRaw: Partial<WorkspaceStoreData>
): { merged: WorkspaceStoreData; pulledChanges: number } {
  const remote = normalizeWorkspaceData(remoteRaw);

  // Merge deletion tombstones keeping the latest deletion timestamp per ID
  const combinedDeleted: Record<string, string> = { ...(local.deletedIds || {}) };
  for (const [id, ts] of Object.entries(remote.deletedIds || {})) {
    if (!combinedDeleted[id] || ts > combinedDeleted[id]) {
      combinedDeleted[id] = ts;
    }
  }
  const mergedDeletedIds = cleanDeletedIds(combinedDeleted);

  const mergedClients = mergeCollectionByTimestamp(
    local.clients,
    remote.clients,
    mergedDeletedIds
  );
  const mergedProjects = mergeCollectionByTimestamp(
    local.projects,
    remote.projects,
    mergedDeletedIds
  );
  const mergedTasks = mergeCollectionByTimestamp(
    local.tasks,
    remote.tasks,
    mergedDeletedIds
  );
  const mergedEntries = mergeCollectionByTimestamp(
    local.timeEntries,
    remote.timeEntries,
    mergedDeletedIds
  );
  const mergedSnapshots = mergeCollectionByTimestamp(
    local.weeklySnapshots,
    remote.weeklySnapshots,
    mergedDeletedIds
  );

  // Merge shared settings by updatedAt, always keeping this machine's local backup, auto-tracking, & power profile preferences
  const localSettingsTs = local.settings.updatedAt || local.settings.createdAt || '';
  const remoteSettingsTs = remote.settings.updatedAt || remote.settings.createdAt || '';
  const baseSettings = remoteSettingsTs > localSettingsTs ? remote.settings : local.settings;

  const mergedSettings: UserSettings = {
    ...baseSettings,
    jsonBackupPath: local.settings.jsonBackupPath,
    jsonBackupFileName: local.settings.jsonBackupFileName,
    jsonAutoSyncEnabled: local.settings.jsonAutoSyncEnabled,
    autoPauseIdleEnabled: local.settings.autoPauseIdleEnabled,
    autoTrackIdleThresholdSeconds: local.settings.autoTrackIdleThresholdSeconds,
    autoDisplayTrackingEnabled: local.settings.autoDisplayTrackingEnabled,
    desktopIdleWatts: local.settings.desktopIdleWatts,
    desktopMaxWatts: local.settings.desktopMaxWatts,
    electricityRateBdtPerKwh: local.settings.electricityRateBdtPerKwh,
  };

  // Live running timers stay strictly device-local; only completed timeEntries merge across devices
  const merged = normalizeWorkspaceData({
    version: 2,
    settings: mergedSettings,
    clients: sortClients(mergedClients.items),
    projects: sortProjects(mergedProjects.items),
    tasks: mergedTasks.items,
    timeEntries: mergedEntries.items,
    activeTimer: local.activeTimer,
    weeklySnapshots: mergedSnapshots.items,
    deletedIds: mergedDeletedIds,
  });

  const pulledChanges =
    mergedClients.pulledChanges +
    mergedProjects.pulledChanges +
    mergedTasks.pulledChanges +
    mergedEntries.pulledChanges +
    mergedSnapshots.pulledChanges;

  return { merged, pulledChanges };
}

export function buildSampleWorkspaceData(existingSettings: UserSettings): WorkspaceStoreData {
  const now = new Date();
  const nowIso = now.toISOString();

  const cNorthstar = createValidId('client');
  const cMeridian = createValidId('client');
  const cStudio = createValidId('client');

  const clients: Client[] = [
    {
      id: cNorthstar,
      userId: LOCAL_USER_ID,
      name: 'Northstar Logistics',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: cMeridian,
      userId: LOCAL_USER_ID,
      name: 'Meridian Health',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: cStudio,
      userId: LOCAL_USER_ID,
      name: 'Internal Studio',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const pCore = createValidId('proj');
  const pClient = createValidId('proj');
  const pDesign = createValidId('proj');
  const pOps = createValidId('proj');

  const projects: Project[] = [
    {
      id: pCore,
      userId: LOCAL_USER_ID,
      name: 'Core Platform v3',
      client: 'Internal Studio',
      clientId: cStudio,
      color: '#2563EB',
      billingType: 'hourly',
      hourlyRate: 120,
      fixedAmount: 0,
      budgetHours: 60,
      deadline: '',
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: pClient,
      userId: LOCAL_USER_ID,
      name: 'Northstar Analytics Portal',
      client: 'Northstar Logistics',
      clientId: cNorthstar,
      color: '#0D9488',
      billingType: 'fixed',
      hourlyRate: 0,
      fixedAmount: 4800,
      budgetHours: 45,
      deadline: format(addDays(now, 6), 'yyyy-MM-dd'),
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: pDesign,
      userId: LOCAL_USER_ID,
      name: 'Design System Audit',
      client: 'Meridian Health',
      clientId: cMeridian,
      color: '#7C3AED',
      billingType: 'fixed',
      hourlyRate: 0,
      fixedAmount: 2400,
      budgetHours: 24,
      deadline: format(addDays(now, 14), 'yyyy-MM-dd'),
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: pOps,
      userId: LOCAL_USER_ID,
      name: 'Advisory & Retainer Support',
      client: 'Northstar Logistics',
      clientId: cNorthstar,
      color: '#D97706',
      billingType: 'hourly',
      hourlyRate: 135,
      fixedAmount: 0,
      budgetHours: 16,
      deadline: '',
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const t1 = createValidId('task');
  const t2 = createValidId('task');
  const t3 = createValidId('task');
  const t4 = createValidId('task');
  const t5 = createValidId('task');
  const t6 = createValidId('task');
  const t7 = createValidId('task');
  const t8 = createValidId('task');

  const dateOffsetKey = (daysAgo: number) => format(subDays(now, daysAgo), 'yyyy-MM-dd');
  const isoOffset = (daysAgo: number, hour: number, minute = 0) => {
    const d = subDays(now, daysAgo);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  const tasks: Task[] = [
    {
      id: t1,
      userId: LOCAL_USER_ID,
      projectId: pCore,
      title: 'Refactor streaming aggregation pipeline',
      notes: 'Reduce memory footprint on large date-range queries and add unit benchmarks.',
      priority: 'high',
      status: 'in_progress',
      estimatedMinutes: 180,
      dueDate: dateOffsetKey(0),
      completedAt: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t2,
      userId: LOCAL_USER_ID,
      projectId: pCore,
      title: 'Implement role-based export permissions',
      notes: 'Verify CSV and PDF export endpoints respect workspace scope.',
      priority: 'high',
      status: 'done',
      estimatedMinutes: 120,
      dueDate: dateOffsetKey(0),
      completedAt: isoOffset(0, 12, 30),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t3,
      userId: LOCAL_USER_ID,
      projectId: pClient,
      title: 'Build weekly shipment latency chart module',
      notes: 'Interactive stacked bar breakdown by warehouse hub.',
      priority: 'high',
      status: 'done',
      estimatedMinutes: 150,
      dueDate: dateOffsetKey(1),
      completedAt: isoOffset(1, 16, 45),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t4,
      userId: LOCAL_USER_ID,
      projectId: pClient,
      title: 'Client architecture review & sprint sign-off',
      notes: 'Walk through Q4 milestone checklist with Northstar engineering lead.',
      priority: 'medium',
      status: 'todo',
      estimatedMinutes: 90,
      dueDate: dateOffsetKey(0),
      completedAt: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t5,
      userId: LOCAL_USER_ID,
      projectId: pDesign,
      title: 'Audit WCAG AA contrast across data tables',
      notes: 'Standardize tabular numerals and border tokens.',
      priority: 'medium',
      status: 'in_progress',
      estimatedMinutes: 120,
      dueDate: dateOffsetKey(0),
      completedAt: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t6,
      userId: LOCAL_USER_ID,
      projectId: pDesign,
      title: 'Publish component spacing spec v2.1',
      notes: 'Document 4px grid rhythm and modal hierarchy.',
      priority: 'low',
      status: 'done',
      estimatedMinutes: 90,
      dueDate: dateOffsetKey(2),
      completedAt: isoOffset(2, 14, 15),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t7,
      userId: LOCAL_USER_ID,
      projectId: pOps,
      title: 'Daily sprint triage & time reconciliation',
      notes: 'Review billable hours and plan tomorrow priorities.',
      priority: 'medium',
      status: 'todo',
      estimatedMinutes: 60,
      dueDate: dateOffsetKey(0),
      completedAt: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: t8,
      userId: LOCAL_USER_ID,
      projectId: pClient,
      title: 'Optimize API pagination cache invalidation',
      notes: 'Fix stale cursor edge case on filter reset.',
      priority: 'high',
      status: 'done',
      estimatedMinutes: 210,
      dueDate: dateOffsetKey(8),
      completedAt: isoOffset(8, 17, 0),
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const entriesSpec: Array<{
    daysAgo: number;
    startHour: number;
    durationMinutes: number;
    projectId: string;
    taskId: string;
    workType: WorkType;
    billable: boolean;
    description: string;
  }> = [
    {
      daysAgo: 0,
      startHour: 9,
      durationMinutes: 135,
      projectId: pCore,
      taskId: t1,
      workType: 'deep_work',
      billable: true,
      description: 'Streaming aggregation memory profiling and query refactor',
    },
    {
      daysAgo: 0,
      startHour: 13,
      durationMinutes: 45,
      projectId: pClient,
      taskId: t4,
      workType: 'meetings',
      billable: true,
      description: 'Mid-week architecture sync with Northstar stakeholders',
    },
    {
      daysAgo: 0,
      startHour: 14,
      durationMinutes: 95,
      projectId: pDesign,
      taskId: t5,
      workType: 'deep_work',
      billable: true,
      description: 'Table typography and contrast verification across views',
    },
    {
      daysAgo: 1,
      startHour: 9,
      durationMinutes: 165,
      projectId: pCore,
      taskId: t2,
      workType: 'deep_work',
      billable: true,
      description: 'Export permission guards and regression test coverage',
    },
    {
      daysAgo: 1,
      startHour: 13,
      durationMinutes: 120,
      projectId: pClient,
      taskId: t3,
      workType: 'deep_work',
      billable: true,
      description: 'Warehouse latency tooltip formatting and edge cases',
    },
    {
      daysAgo: 1,
      startHour: 16,
      durationMinutes: 60,
      projectId: pOps,
      taskId: t7,
      workType: 'admin',
      billable: false,
      description: 'Weekly backlog triage and milestone schedule update',
    },
    {
      daysAgo: 2,
      startHour: 8,
      durationMinutes: 180,
      projectId: pClient,
      taskId: t3,
      workType: 'deep_work',
      billable: true,
      description: 'Stacked shipment latency chart implementation and state wiring',
    },
    {
      daysAgo: 2,
      startHour: 13,
      durationMinutes: 90,
      projectId: pCore,
      taskId: t1,
      workType: 'planning',
      billable: true,
      description: 'Draft pipeline streaming benchmark plan and schema specs',
    },
    {
      daysAgo: 2,
      startHour: 15,
      durationMinutes: 75,
      projectId: pDesign,
      taskId: t5,
      workType: 'deep_work',
      billable: true,
      description: 'Audit badge replacement and tabular metric alignment',
    },
    {
      daysAgo: 3,
      startHour: 9,
      durationMinutes: 150,
      projectId: pCore,
      taskId: t2,
      workType: 'deep_work',
      billable: true,
      description: 'Implement CSV export serialization and auth middleware',
    },
    {
      daysAgo: 3,
      startHour: 13,
      durationMinutes: 60,
      projectId: pClient,
      taskId: '',
      workType: 'meetings',
      billable: true,
      description: 'Sprint review and roadmap alignment call',
    },
    {
      daysAgo: 4,
      startHour: 9,
      durationMinutes: 140,
      projectId: pDesign,
      taskId: t6,
      workType: 'deep_work',
      billable: true,
      description: 'Finalize spacing documentation and token table v2.1',
    },
    {
      daysAgo: 4,
      startHour: 14,
      durationMinutes: 110,
      projectId: pClient,
      taskId: t3,
      workType: 'deep_work',
      billable: true,
      description: 'Integrate real-time filter controls for hub metrics',
    },
    {
      daysAgo: 7,
      startHour: 9,
      durationMinutes: 195,
      projectId: pClient,
      taskId: t8,
      workType: 'deep_work',
      billable: true,
      description: 'Pagination cursor invalidation fix and cache tests',
    },
    {
      daysAgo: 7,
      startHour: 14,
      durationMinutes: 90,
      projectId: pOps,
      taskId: '',
      workType: 'planning',
      billable: false,
      description: 'Weekly sprint planning and capacity forecasting',
    },
    {
      daysAgo: 8,
      startHour: 9,
      durationMinutes: 180,
      projectId: pCore,
      taskId: t1,
      workType: 'deep_work',
      billable: true,
      description: 'Core architecture benchmarking on 100k synthetic rows',
    },
    {
      daysAgo: 8,
      startHour: 14,
      durationMinutes: 120,
      projectId: pClient,
      taskId: t8,
      workType: 'deep_work',
      billable: true,
      description: 'Deploy pagination fix to staging and verify telemetry',
    },
    {
      daysAgo: 9,
      startHour: 10,
      durationMinutes: 150,
      projectId: pDesign,
      taskId: t6,
      workType: 'deep_work',
      billable: true,
      description: 'Draft component elevation rules and divider scale',
    },
    {
      daysAgo: 9,
      startHour: 14,
      durationMinutes: 75,
      projectId: pClient,
      taskId: '',
      workType: 'meetings',
      billable: true,
      description: 'Weekly client status checkpoint and demo',
    },
    {
      daysAgo: 10,
      startHour: 9,
      durationMinutes: 210,
      projectId: pCore,
      taskId: t2,
      workType: 'deep_work',
      billable: true,
      description: 'Design permission matrix and audit log structure',
    },
  ];

  const timeEntries: TimeEntry[] = entriesSpec
    .map((item, idx) => {
      const start = subDays(now, item.daysAgo);
      start.setHours(item.startHour, 0, 0, 0);
      const end = new Date(start.getTime() + item.durationMinutes * 60 * 1000);
      const durationSeconds = item.durationMinutes * 60;
      const variance = 0.88 + ((idx * 7) % 25) / 100;
      const profile =
        item.workType === 'deep_work'
          ? { movesPerMin: 18, clicksPerMin: 7.5, keysPerMin: 56, activeRatio: 0.86 }
          : item.workType === 'planning'
            ? { movesPerMin: 15, clicksPerMin: 6.2, keysPerMin: 34, activeRatio: 0.76 }
            : item.workType === 'admin'
              ? { movesPerMin: 20, clicksPerMin: 9.4, keysPerMin: 28, activeRatio: 0.72 }
              : { movesPerMin: 7, clicksPerMin: 2.6, keysPerMin: 9, activeRatio: 0.44 };

      const mouseMoves = Math.round(item.durationMinutes * profile.movesPerMin * variance);
      const mouseDistancePx = Math.round(mouseMoves * (135 + ((idx * 19) % 55)));
      const mouseClicks = Math.round(item.durationMinutes * profile.clicksPerMin * variance);
      const keyPresses = Math.round(item.durationMinutes * profile.keysPerMin * variance);
      const activeSeconds = Math.min(
        durationSeconds,
        Math.round(durationSeconds * Math.min(0.96, profile.activeRatio * (0.94 + ((idx * 5) % 12) / 100)))
      );

      return {
        id: createValidId('entry'),
        userId: LOCAL_USER_ID,
        projectId: item.projectId,
        taskId: item.taskId,
        description: item.description,
        workType: item.workType,
        billable: item.billable,
        dateKey: format(start, 'yyyy-MM-dd'),
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        durationSeconds,
        activity: {
          mouseMoves,
          mouseDistancePx,
          mouseClicks,
          keyPresses,
          activeSeconds,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    })
    .sort((a, b) => b.startTime.localeCompare(a.startTime));

  return {
    version: 2,
    settings: existingSettings,
    clients: clients.sort((a, b) => a.name.localeCompare(b.name)),
    projects: projects.sort((a, b) => a.name.localeCompare(b.name)),
    tasks,
    timeEntries,
    activeTimer: null,
    weeklySnapshots: [],
  };
}
