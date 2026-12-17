import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  clampNumber,
  cleanAiInsightsLanguage,
  cleanDateKey,
  cleanHexColor,
  cleanOptionalDateKey,
  cleanText,
  cleanWorkweekDays,
  normalizeWorkspaceData,
} from './localStorageService';
import {
  FIELD_LIMITS,
  type ActiveTimer,
  type Client,
  type Project,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSubItem,
  type TimeEntry,
  type TimerMode,
  type UserSettings,
  type WeeklyReportSnapshot,
  type WorkspaceStoreData,
  type WorkType,
} from '../types/models';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const COLLECTION_QUERY_LIMIT = 500;

export interface FirestoreRemoteIndex {
  hasSettings: boolean;
  settingsHash: string;
  hasActiveTimer: boolean;
  activeTimerHash: string;
  clients: Map<string, string>;
  projects: Map<string, string>;
  tasks: Map<string, string>;
  timeEntries: Map<string, string>;
  weeklyReports: Map<string, string>;
}

export function createEmptyRemoteIndex(): FirestoreRemoteIndex {
  return {
    hasSettings: false,
    settingsHash: '',
    hasActiveTimer: false,
    activeTimerHash: '',
    clients: new Map(),
    projects: new Map(),
    tasks: new Map(),
    timeEntries: new Map(),
    weeklyReports: new Map(),
  };
}

function isValidDocId(id: string): boolean {
  return typeof id === 'string' && VALID_ID_REGEX.test(id);
}

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function safeStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function toIsoString(val: unknown): string | undefined {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    return val.trim().slice(0, 40);
  }
  return undefined;
}

function cleanOptionalId(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  return VALID_ID_REGEX.test(trimmed) ? trimmed : '';
}

function cleanWorkType(val: unknown): WorkType {
  return val === 'meetings' || val === 'planning' || val === 'admin' ? val : 'deep_work';
}

function cleanTaskPriority(val: unknown): TaskPriority {
  return val === 'low' || val === 'high' ? val : 'medium';
}

function cleanTaskStatus(val: unknown): TaskStatus {
  return val === 'in_progress' || val === 'review' || val === 'done' ? val : 'todo';
}

function cleanTimerMode(val: unknown): TimerMode {
  return val === 'focus_25' || val === 'focus_50' ? val : 'stopwatch';
}

function sanitizeSubTasksForFirestore(subTasks?: TaskSubItem[]): TaskSubItem[] {
  if (!Array.isArray(subTasks) || subTasks.length === 0) return [];
  const out: TaskSubItem[] = [];
  for (const s of subTasks) {
    if (!s || !isValidDocId(s.id)) continue;
    const title = cleanText(s.title, FIELD_LIMITS.TASK_TITLE_MAX);
    if (!title) continue;
    const status = cleanTaskStatus(s.status ?? (s.completed ? 'done' : 'todo'));
    const cleanSub: TaskSubItem = {
      id: s.id,
      title,
      status,
      completed: status === 'done',
    };
    if (typeof s.notes === 'string' && s.notes.trim()) {
      cleanSub.notes = cleanText(s.notes, FIELD_LIMITS.TASK_NOTES_MAX);
    }
    if (s.priority) cleanSub.priority = cleanTaskPriority(s.priority);
    if (typeof s.estimatedMinutes === 'number' && Number.isFinite(s.estimatedMinutes)) {
      cleanSub.estimatedMinutes = Math.round(
        clampNumber(s.estimatedMinutes, 0, FIELD_LIMITS.MAX_ESTIMATED_MINUTES)
      );
    }
    if (typeof s.billable === 'boolean') cleanSub.billable = s.billable;
    if (typeof s.dueDate === 'string' && s.dueDate.trim()) {
      cleanSub.dueDate = cleanOptionalDateKey(s.dueDate);
    }
    if (typeof s.completedAt === 'string' && s.completedAt.trim()) {
      cleanSub.completedAt = s.completedAt.slice(0, 40);
    }
    if (typeof s.archived === 'boolean') cleanSub.archived = s.archived;
    if (typeof s.beforeImagePath === 'string' && s.beforeImagePath.trim()) {
      cleanSub.beforeImagePath = s.beforeImagePath.slice(0, FIELD_LIMITS.BACKUP_PATH_MAX);
    }
    if (typeof s.beforeCaption === 'string' && s.beforeCaption.trim()) {
      cleanSub.beforeCaption = s.beforeCaption.slice(0, FIELD_LIMITS.CAPTURE_CAPTION_MAX);
    }
    if (typeof s.beforeCapturedAt === 'string' && s.beforeCapturedAt.trim()) {
      cleanSub.beforeCapturedAt = s.beforeCapturedAt.slice(0, 40);
    }
    if (typeof s.afterImagePath === 'string' && s.afterImagePath.trim()) {
      cleanSub.afterImagePath = s.afterImagePath.slice(0, FIELD_LIMITS.BACKUP_PATH_MAX);
    }
    if (typeof s.afterCaption === 'string' && s.afterCaption.trim()) {
      cleanSub.afterCaption = s.afterCaption.slice(0, FIELD_LIMITS.CAPTURE_CAPTION_MAX);
    }
    if (typeof s.afterCapturedAt === 'string' && s.afterCapturedAt.trim()) {
      cleanSub.afterCapturedAt = s.afterCapturedAt.slice(0, 40);
    }
    if (typeof s.createdAt === 'string' && s.createdAt.trim()) {
      cleanSub.createdAt = s.createdAt.slice(0, 40);
    }
    if (typeof s.updatedAt === 'string' && s.updatedAt.trim()) {
      cleanSub.updatedAt = s.updatedAt.slice(0, 40);
    }
    out.push(cleanSub);
    if (out.length >= 50) break;
  }
  return out;
}

// --- Blueprint-Exact Outgoing Payload Builders ---

function buildSettingsFields(uid: string, s: UserSettings): Record<string, unknown> {
  return {
    userId: uid,
    displayName: cleanText(safeStr(s.displayName), FIELD_LIMITS.DISPLAY_NAME_MAX),
    weeklyTargetHours: clampNumber(
      s.weeklyTargetHours,
      FIELD_LIMITS.MIN_WEEKLY_HOURS,
      FIELD_LIMITS.MAX_WEEKLY_HOURS
    ),
    dailyTargetHours: clampNumber(
      s.dailyTargetHours,
      FIELD_LIMITS.MIN_DAILY_HOURS,
      FIELD_LIMITS.MAX_DAILY_HOURS
    ),
    workweekStart: s.workweekStart === 'sunday' ? 'sunday' : 'monday',
    defaultHourlyRate: clampNumber(s.defaultHourlyRate, 0, FIELD_LIMITS.MAX_HOURLY_RATE),
    notificationSoundEnabled: Boolean(s.notificationSoundEnabled),
    notificationSoundPreset:
      s.notificationSoundPreset === 'bell' ||
      s.notificationSoundPreset === 'pulse' ||
      s.notificationSoundPreset === 'soft' ||
      s.notificationSoundPreset === 'none'
        ? s.notificationSoundPreset
        : 'chime',
    notificationVolume: Math.round(clampNumber(s.notificationVolume ?? 65, 0, 100)),
    reminderIntervalMinutes: Math.round(clampNumber(s.reminderIntervalMinutes ?? 0, 0, 480)),
    autoPauseIdleEnabled: s.autoPauseIdleEnabled !== false,
    autoMeetingMinutesEnabled: s.autoMeetingMinutesEnabled !== false,
    workweekDays: cleanWorkweekDays(s.workweekDays),
    autoTrackIdleThresholdSeconds: Math.round(
      clampNumber(s.autoTrackIdleThresholdSeconds ?? 60, 15, 3600)
    ),
    autoTrackSwitchBufferSeconds: Math.round(
      clampNumber(s.autoTrackSwitchBufferSeconds ?? 30, 5, 600)
    ),
    aiInsightsLanguage: cleanAiInsightsLanguage(s.aiInsightsLanguage),
  };
}

function buildClientFields(uid: string, c: Client): Record<string, unknown> | null {
  const name = cleanText(c.name, FIELD_LIMITS.PROJECT_CLIENT_MAX);
  if (!name) return null;
  const fields: Record<string, unknown> = {
    userId: uid,
    name,
    archived: Boolean(c.archived),
  };
  if (typeof c.timeZone === 'string' && c.timeZone.trim()) {
    fields.timeZone = cleanText(c.timeZone, 80);
  }
  if (typeof c.weeklyHourCap === 'number' && Number.isFinite(c.weeklyHourCap) && c.weeklyHourCap >= 0) {
    fields.weeklyHourCap = clampNumber(c.weeklyHourCap, 0, 168);
  }
  if (typeof c.contextNote === 'string' && c.contextNote.trim()) {
    fields.contextNote = cleanText(c.contextNote, 1000);
  }
  if (typeof c.sortOrder === 'number' && Number.isFinite(c.sortOrder)) {
    fields.sortOrder = Math.round(clampNumber(c.sortOrder, 0, 100000));
  }
  return fields;
}

function buildProjectFields(
  uid: string,
  p: Project,
  validClientIds: Set<string>
): Record<string, unknown> | null {
  const name = cleanText(p.name, FIELD_LIMITS.PROJECT_NAME_MAX);
  if (!name) return null;
  const rawClientId = cleanOptionalId(p.clientId);
  const safeClientId = rawClientId && validClientIds.has(rawClientId) ? rawClientId : '';
  const keywords = Array.isArray(p.matchKeywords)
    ? p.matchKeywords
        .map((k) => cleanText(k, 80))
        .filter(Boolean)
        .slice(0, 30)
    : [];
  const fields: Record<string, unknown> = {
    userId: uid,
    name,
    client: cleanText(p.client, FIELD_LIMITS.PROJECT_CLIENT_MAX),
    clientId: safeClientId,
    color: cleanHexColor(p.color),
    billingType: p.billingType === 'fixed' ? 'fixed' : 'hourly',
    hourlyRate: clampNumber(p.hourlyRate, 0, FIELD_LIMITS.MAX_HOURLY_RATE),
    fixedAmount: clampNumber(p.fixedAmount ?? 0, 0, FIELD_LIMITS.MAX_FIXED_AMOUNT),
    budgetHours: clampNumber(p.budgetHours, 0, FIELD_LIMITS.MAX_BUDGET_HOURS),
    matchKeywords: keywords,
    isSystemMisc: Boolean(p.isSystemMisc),
    lastActivityAt: typeof p.lastActivityAt === 'string' ? p.lastActivityAt.slice(0, 40) : '',
    deadline: cleanOptionalDateKey(p.deadline || ''),
    priority: cleanTaskPriority(p.priority),
    completed: Boolean(p.completed),
    completedAt: typeof p.completedAt === 'string' ? p.completedAt.slice(0, 40) : '',
    status: p.status === 'archived' ? 'archived' : 'active',
  };
  if (typeof p.weeklyHourCap === 'number' && Number.isFinite(p.weeklyHourCap) && p.weeklyHourCap >= 0) {
    fields.weeklyHourCap = clampNumber(p.weeklyHourCap, 0, 168);
  }
  if (typeof p.sortOrder === 'number' && Number.isFinite(p.sortOrder)) {
    fields.sortOrder = Math.round(clampNumber(p.sortOrder, 0, 100000));
  }
  return fields;
}

function buildTaskFields(
  uid: string,
  t: Task,
  validProjectIds: Set<string>
): Record<string, unknown> | null {
  const title = cleanText(t.title, FIELD_LIMITS.TASK_TITLE_MAX);
  if (!title || !isValidDocId(t.projectId) || !validProjectIds.has(t.projectId)) return null;
  const fields: Record<string, unknown> = {
    userId: uid,
    projectId: t.projectId,
    title,
    notes: cleanText(t.notes, FIELD_LIMITS.TASK_NOTES_MAX),
    priority: cleanTaskPriority(t.priority),
    status: cleanTaskStatus(t.status),
    estimatedMinutes: Math.round(
      clampNumber(t.estimatedMinutes, 0, FIELD_LIMITS.MAX_ESTIMATED_MINUTES)
    ),
    billable: t.billable !== false,
    dueDate: cleanOptionalDateKey(t.dueDate),
    completedAt: typeof t.completedAt === 'string' ? t.completedAt.slice(0, 40) : '',
    archived: Boolean(t.archived),
    beforeImagePath:
      typeof t.beforeImagePath === 'string'
        ? t.beforeImagePath.slice(0, FIELD_LIMITS.BACKUP_PATH_MAX)
        : '',
    beforeCaption:
      typeof t.beforeCaption === 'string'
        ? t.beforeCaption.slice(0, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
        : '',
    beforeCapturedAt:
      typeof t.beforeCapturedAt === 'string' ? t.beforeCapturedAt.slice(0, 40) : '',
    afterImagePath:
      typeof t.afterImagePath === 'string'
        ? t.afterImagePath.slice(0, FIELD_LIMITS.BACKUP_PATH_MAX)
        : '',
    afterCaption:
      typeof t.afterCaption === 'string'
        ? t.afterCaption.slice(0, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
        : '',
    afterCapturedAt: typeof t.afterCapturedAt === 'string' ? t.afterCapturedAt.slice(0, 40) : '',
    subTasks: sanitizeSubTasksForFirestore(t.subTasks),
  };
  if (typeof t.sortOrder === 'number' && Number.isFinite(t.sortOrder)) {
    fields.sortOrder = Math.round(clampNumber(t.sortOrder, 0, 100000));
  }
  return fields;
}

function buildTimeEntryFields(
  uid: string,
  e: TimeEntry,
  validProjectIds: Set<string>,
  validTaskIds: Set<string>
): Record<string, unknown> | null {
  if (!isValidDocId(e.projectId) || !validProjectIds.has(e.projectId)) return null;
  const safeTaskId = e.taskId && validTaskIds.has(e.taskId) ? e.taskId : '';
  const safeSubTaskId = safeTaskId ? cleanOptionalId(e.subTaskId) : '';
  const startTime = (e.startTime || new Date().toISOString()).slice(0, 40);
  const endTime = (e.endTime || startTime).slice(0, 40);
  return {
    userId: uid,
    projectId: e.projectId,
    taskId: safeTaskId,
    subTaskId: safeSubTaskId,
    description: cleanText(e.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
    workType: cleanWorkType(e.workType),
    billable: Boolean(e.billable),
    dateKey: cleanDateKey(e.dateKey || '', todayDateKey()),
    startTime,
    endTime,
    durationSeconds: Math.round(
      clampNumber(
        e.durationSeconds,
        FIELD_LIMITS.MIN_DURATION_SECONDS,
        FIELD_LIMITS.MAX_DURATION_SECONDS
      )
    ),
    archived: Boolean(e.archived),
    deviceId: typeof e.deviceId === 'string' ? cleanText(e.deviceId, 120) : '',
  };
}

function buildActiveTimerFields(
  uid: string,
  t: ActiveTimer,
  validProjectIds: Set<string>,
  validTaskIds: Set<string>
): Record<string, unknown> {
  const safeProjectId = t.projectId && validProjectIds.has(t.projectId) ? t.projectId : '';
  const safeTaskId = t.taskId && validTaskIds.has(t.taskId) ? t.taskId : '';
  const safeSubTaskId = safeTaskId ? cleanOptionalId(t.subTaskId) : '';
  const rawStartedAtMs = Number(t.startedAtMs);
  const rawAccumulated = Number(t.accumulatedSeconds);
  return {
    userId: uid,
    projectId: safeProjectId,
    taskId: safeTaskId,
    subTaskId: safeSubTaskId,
    description: cleanText(safeStr(t.description), FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
    workType: cleanWorkType(t.workType),
    billable: Boolean(t.billable),
    mode: cleanTimerMode(t.mode),
    isPaused: Boolean(t.isPaused),
    autoPausedIdle: Boolean(t.autoPausedIdle),
    autoTracked: Boolean(t.autoTracked),
    startedAtMs: Number.isFinite(rawStartedAtMs) ? Math.max(0, Math.round(rawStartedAtMs)) : 0,
    accumulatedSeconds: Math.round(
      clampNumber(
        Number.isFinite(rawAccumulated) ? rawAccumulated : 0,
        0,
        FIELD_LIMITS.MAX_DURATION_SECONDS
      )
    ),
  };
}

export function syncRemoteIndexActiveTimer(
  remoteIndex: FirestoreRemoteIndex,
  uid: string,
  remoteTimer: ActiveTimer | null,
  projects: Project[],
  tasks: Task[]
): void {
  if (!remoteTimer) {
    remoteIndex.hasActiveTimer = false;
    remoteIndex.activeTimerHash = '';
    return;
  }
  const validProjectIds = new Set<string>();
  for (const p of projects) {
    if (isValidDocId(p.id)) validProjectIds.add(p.id);
  }
  const validTaskIds = new Set<string>();
  for (const t of tasks) {
    if (isValidDocId(t.id)) validTaskIds.add(t.id);
  }
  const fields = buildActiveTimerFields(uid, remoteTimer, validProjectIds, validTaskIds);
  remoteIndex.hasActiveTimer = true;
  remoteIndex.activeTimerHash = stableHash(fields);
}

function buildWeeklyReportFields(uid: string, r: WeeklyReportSnapshot): Record<string, unknown> {
  return {
    userId: uid,
    weekStart: cleanDateKey(r.weekStart || '', todayDateKey()),
    weekEnd: cleanDateKey(r.weekEnd || '', todayDateKey()),
    totalSeconds: Math.round(clampNumber(r.totalSeconds, 0, 604800)),
    deepWorkSeconds: Math.round(clampNumber(r.deepWorkSeconds, 0, 604800)),
    billableSeconds: Math.round(clampNumber(r.billableSeconds, 0, 604800)),
    billableAmount: clampNumber(r.billableAmount, 0, 10000000),
    tasksCompleted: Math.round(clampNumber(r.tasksCompleted, 0, 10000)),
    targetHours: clampNumber(
      r.targetHours,
      FIELD_LIMITS.MIN_WEEKLY_HOURS,
      FIELD_LIMITS.MAX_WEEKLY_HOURS
    ),
    summaryNote: cleanText(r.summaryNote, FIELD_LIMITS.REPORT_SUMMARY_MAX),
    status: 'finalized',
  };
}

function stableHash(obj: Record<string, unknown>): string {
  return JSON.stringify(obj);
}

// --- Incoming Document Mappers ---

function mapDocToSettings(
  uid: string,
  data: DocumentData,
  localSettings: UserSettings
): UserSettings {
  return {
    ...localSettings,
    id: uid,
    userId: uid,
    displayName: cleanText(safeStr(data.displayName), FIELD_LIMITS.DISPLAY_NAME_MAX),
    weeklyTargetHours: clampNumber(
      data.weeklyTargetHours,
      FIELD_LIMITS.MIN_WEEKLY_HOURS,
      FIELD_LIMITS.MAX_WEEKLY_HOURS
    ),
    dailyTargetHours: clampNumber(
      data.dailyTargetHours,
      FIELD_LIMITS.MIN_DAILY_HOURS,
      FIELD_LIMITS.MAX_DAILY_HOURS
    ),
    workweekStart: data.workweekStart === 'sunday' ? 'sunday' : 'monday',
    defaultHourlyRate: clampNumber(data.defaultHourlyRate, 0, FIELD_LIMITS.MAX_HOURLY_RATE),
    notificationSoundEnabled:
      typeof data.notificationSoundEnabled === 'boolean'
        ? data.notificationSoundEnabled
        : localSettings.notificationSoundEnabled,
    notificationSoundPreset:
      data.notificationSoundPreset === 'bell' ||
      data.notificationSoundPreset === 'pulse' ||
      data.notificationSoundPreset === 'soft' ||
      data.notificationSoundPreset === 'none' ||
      data.notificationSoundPreset === 'chime'
        ? data.notificationSoundPreset
        : localSettings.notificationSoundPreset,
    notificationVolume:
      typeof data.notificationVolume === 'number'
        ? Math.round(clampNumber(data.notificationVolume, 0, 100))
        : localSettings.notificationVolume,
    reminderIntervalMinutes:
      typeof data.reminderIntervalMinutes === 'number'
        ? Math.round(clampNumber(data.reminderIntervalMinutes, 0, 480))
        : localSettings.reminderIntervalMinutes,
    autoPauseIdleEnabled:
      typeof data.autoPauseIdleEnabled === 'boolean'
        ? data.autoPauseIdleEnabled
        : localSettings.autoPauseIdleEnabled,
    // Always preserve machine-local preferences (backup folder, wattage profile, auto-track toggle)
    autoDisplayTrackingEnabled: localSettings.autoDisplayTrackingEnabled,
    autoMeetingMinutesEnabled:
      typeof data.autoMeetingMinutesEnabled === 'boolean'
        ? data.autoMeetingMinutesEnabled
        : localSettings.autoMeetingMinutesEnabled,
    workweekDays: Array.isArray(data.workweekDays)
      ? cleanWorkweekDays(data.workweekDays)
      : localSettings.workweekDays,
    autoTrackIdleThresholdSeconds:
      typeof data.autoTrackIdleThresholdSeconds === 'number'
        ? Math.round(clampNumber(data.autoTrackIdleThresholdSeconds, 15, 3600))
        : localSettings.autoTrackIdleThresholdSeconds,
    autoTrackSwitchBufferSeconds:
      typeof data.autoTrackSwitchBufferSeconds === 'number'
        ? Math.round(clampNumber(data.autoTrackSwitchBufferSeconds, 5, 600))
        : localSettings.autoTrackSwitchBufferSeconds,
    aiInsightsLanguage: data.aiInsightsLanguage
      ? cleanAiInsightsLanguage(data.aiInsightsLanguage)
      : localSettings.aiInsightsLanguage,
    createdAt: toIsoString(data.createdAt) ?? localSettings.createdAt,
    updatedAt: toIsoString(data.updatedAt) ?? localSettings.updatedAt,
  };
}

function mapDocToClient(id: string, uid: string, data: DocumentData): Client {
  return {
    id,
    userId: uid,
    name: cleanText(data.name, FIELD_LIMITS.PROJECT_CLIENT_MAX) || 'Unnamed Client',
    timeZone: typeof data.timeZone === 'string' && data.timeZone.trim() ? data.timeZone : undefined,
    weeklyHourCap:
      typeof data.weeklyHourCap === 'number' && Number.isFinite(data.weeklyHourCap)
        ? data.weeklyHourCap
        : undefined,
    contextNote:
      typeof data.contextNote === 'string' && data.contextNote.trim()
        ? data.contextNote
        : undefined,
    archived: Boolean(data.archived),
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapDocToProject(id: string, uid: string, data: DocumentData): Project {
  return {
    id,
    userId: uid,
    name: cleanText(data.name, FIELD_LIMITS.PROJECT_NAME_MAX) || 'Untitled Project',
    client: cleanText(data.client, FIELD_LIMITS.PROJECT_CLIENT_MAX),
    clientId: typeof data.clientId === 'string' && data.clientId ? data.clientId : undefined,
    color: cleanHexColor(data.color),
    billingType: data.billingType === 'fixed' ? 'fixed' : 'hourly',
    hourlyRate: clampNumber(data.hourlyRate, 0, FIELD_LIMITS.MAX_HOURLY_RATE),
    fixedAmount: clampNumber(data.fixedAmount ?? 0, 0, FIELD_LIMITS.MAX_FIXED_AMOUNT),
    budgetHours: clampNumber(data.budgetHours, 0, FIELD_LIMITS.MAX_BUDGET_HOURS),
    weeklyHourCap:
      typeof data.weeklyHourCap === 'number' && Number.isFinite(data.weeklyHourCap)
        ? data.weeklyHourCap
        : undefined,
    matchKeywords: Array.isArray(data.matchKeywords)
      ? data.matchKeywords.filter((k: unknown): k is string => typeof k === 'string')
      : undefined,
    isSystemMisc: Boolean(data.isSystemMisc),
    lastActivityAt:
      typeof data.lastActivityAt === 'string' && data.lastActivityAt
        ? data.lastActivityAt
        : undefined,
    deadline: cleanOptionalDateKey(data.deadline),
    priority: cleanTaskPriority(data.priority),
    completed: Boolean(data.completed),
    completedAt: typeof data.completedAt === 'string' ? data.completedAt : '',
    status: data.status === 'archived' ? 'archived' : 'active',
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapDocToTask(id: string, uid: string, data: DocumentData): Task {
  return {
    id,
    userId: uid,
    projectId: String(data.projectId || ''),
    title: cleanText(data.title, FIELD_LIMITS.TASK_TITLE_MAX) || 'Untitled Task',
    notes: cleanText(data.notes, FIELD_LIMITS.TASK_NOTES_MAX),
    priority: cleanTaskPriority(data.priority),
    status: cleanTaskStatus(data.status),
    estimatedMinutes: Math.round(
      clampNumber(data.estimatedMinutes, 0, FIELD_LIMITS.MAX_ESTIMATED_MINUTES)
    ),
    billable: data.billable !== false,
    dueDate: cleanOptionalDateKey(data.dueDate),
    completedAt: typeof data.completedAt === 'string' ? data.completedAt : '',
    archived: Boolean(data.archived),
    sortOrder: typeof data.sortOrder === 'number' ? data.sortOrder : undefined,
    beforeImagePath:
      typeof data.beforeImagePath === 'string' && data.beforeImagePath
        ? data.beforeImagePath
        : undefined,
    beforeCaption:
      typeof data.beforeCaption === 'string' && data.beforeCaption ? data.beforeCaption : undefined,
    beforeCapturedAt:
      typeof data.beforeCapturedAt === 'string' && data.beforeCapturedAt
        ? data.beforeCapturedAt
        : undefined,
    afterImagePath:
      typeof data.afterImagePath === 'string' && data.afterImagePath
        ? data.afterImagePath
        : undefined,
    afterCaption:
      typeof data.afterCaption === 'string' && data.afterCaption ? data.afterCaption : undefined,
    afterCapturedAt:
      typeof data.afterCapturedAt === 'string' && data.afterCapturedAt
        ? data.afterCapturedAt
        : undefined,
    subTasks: Array.isArray(data.subTasks)
      ? sanitizeSubTasksForFirestore(data.subTasks as TaskSubItem[])
      : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapDocToTimeEntry(id: string, uid: string, data: DocumentData): TimeEntry {
  return {
    id,
    userId: uid,
    projectId: String(data.projectId || ''),
    taskId: typeof data.taskId === 'string' ? data.taskId : '',
    subTaskId: typeof data.subTaskId === 'string' && data.subTaskId ? data.subTaskId : undefined,
    description: cleanText(safeStr(data.description), FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
    workType: cleanWorkType(data.workType),
    billable: Boolean(data.billable),
    dateKey: cleanDateKey(safeStr(data.dateKey), todayDateKey()),
    startTime: typeof data.startTime === 'string' ? data.startTime : new Date().toISOString(),
    endTime: typeof data.endTime === 'string' ? data.endTime : new Date().toISOString(),
    durationSeconds: Math.round(
      clampNumber(
        data.durationSeconds,
        FIELD_LIMITS.MIN_DURATION_SECONDS,
        FIELD_LIMITS.MAX_DURATION_SECONDS
      )
    ),
    archived: Boolean(data.archived),
    deviceId: typeof data.deviceId === 'string' && data.deviceId ? data.deviceId : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapDocToActiveTimer(uid: string, data: DocumentData): ActiveTimer {
  return {
    id: uid,
    userId: uid,
    projectId: typeof data.projectId === 'string' ? data.projectId : '',
    taskId: typeof data.taskId === 'string' ? data.taskId : '',
    subTaskId: typeof data.subTaskId === 'string' && data.subTaskId ? data.subTaskId : undefined,
    description: cleanText(data.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
    workType: cleanWorkType(data.workType),
    billable: Boolean(data.billable),
    mode: cleanTimerMode(data.mode),
    isPaused: Boolean(data.isPaused),
    autoPausedIdle: Boolean(data.autoPausedIdle),
    autoTracked: Boolean(data.autoTracked),
    startedAtMs: Math.max(0, Number(data.startedAtMs) || 0),
    accumulatedSeconds: Math.max(0, Number(data.accumulatedSeconds) || 0),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapDocToWeeklyReport(id: string, uid: string, data: DocumentData): WeeklyReportSnapshot {
  return {
    id,
    userId: uid,
    weekStart: cleanDateKey(safeStr(data.weekStart), todayDateKey()),
    weekEnd: cleanDateKey(safeStr(data.weekEnd), todayDateKey()),
    totalSeconds: Math.max(0, Number(data.totalSeconds) || 0),
    deepWorkSeconds: Math.max(0, Number(data.deepWorkSeconds) || 0),
    billableSeconds: Math.max(0, Number(data.billableSeconds) || 0),
    billableAmount: Math.max(0, Number(data.billableAmount) || 0),
    tasksCompleted: Math.max(0, Number(data.tasksCompleted) || 0),
    targetHours: clampNumber(
      data.targetHours,
      FIELD_LIMITS.MIN_WEEKLY_HOURS,
      FIELD_LIMITS.MAX_WEEKLY_HOURS
    ),
    summaryNote: cleanText(data.summaryNote, FIELD_LIMITS.REPORT_SUMMARY_MAX),
    status: 'finalized',
    createdAt: toIsoString(data.createdAt),
  };
}

// --- Public Firestore Sync Operations ---

export async function pullWorkspaceFromFirestore(
  uid: string,
  localSettings: UserSettings
): Promise<{
  remoteStore: WorkspaceStoreData;
  remoteIndex: FirestoreRemoteIndex;
  hasAnyRemoteData: boolean;
}> {
  const remoteIndex = createEmptyRemoteIndex();

  let settingsSnap;
  try {
    settingsSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  let timerSnap;
  try {
    timerSnap = await getDoc(doc(db, 'activeTimers', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `activeTimers/${uid}`);
  }

  const fetchCollection = async (colName: string) => {
    try {
      const q = query(
        collection(db, colName),
        where('userId', '==', uid),
        limit(COLLECTION_QUERY_LIMIT)
      );
      return await getDocs(q);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colName);
    }
  };

  const [clientsSnap, projectsSnap, tasksSnap, entriesSnap, reportsSnap] = await Promise.all([
    fetchCollection('clients'),
    fetchCollection('projects'),
    fetchCollection('tasks'),
    fetchCollection('timeEntries'),
    fetchCollection('weeklyReports'),
  ]);

  const clients: Client[] = [];
  const validClientIds = new Set<string>();
  clientsSnap.forEach((docSnap) => {
    const mapped = mapDocToClient(docSnap.id, uid, docSnap.data());
    clients.push(mapped);
    validClientIds.add(mapped.id);
    const fields = buildClientFields(uid, mapped);
    if (fields) remoteIndex.clients.set(mapped.id, stableHash(fields));
  });

  const projects: Project[] = [];
  const validProjectIds = new Set<string>();
  projectsSnap.forEach((docSnap) => {
    const mapped = mapDocToProject(docSnap.id, uid, docSnap.data());
    projects.push(mapped);
    validProjectIds.add(mapped.id);
    const fields = buildProjectFields(uid, mapped, validClientIds);
    if (fields) remoteIndex.projects.set(mapped.id, stableHash(fields));
  });

  const tasks: Task[] = [];
  const validTaskIds = new Set<string>();
  tasksSnap.forEach((docSnap) => {
    const mapped = mapDocToTask(docSnap.id, uid, docSnap.data());
    tasks.push(mapped);
    validTaskIds.add(mapped.id);
    const fields = buildTaskFields(uid, mapped, validProjectIds);
    if (fields) remoteIndex.tasks.set(mapped.id, stableHash(fields));
  });

  const timeEntries: TimeEntry[] = [];
  entriesSnap.forEach((docSnap) => {
    const mapped = mapDocToTimeEntry(docSnap.id, uid, docSnap.data());
    timeEntries.push(mapped);
    const fields = buildTimeEntryFields(uid, mapped, validProjectIds, validTaskIds);
    if (fields) remoteIndex.timeEntries.set(mapped.id, stableHash(fields));
  });

  const weeklySnapshots: WeeklyReportSnapshot[] = [];
  reportsSnap.forEach((docSnap) => {
    const mapped = mapDocToWeeklyReport(docSnap.id, uid, docSnap.data());
    weeklySnapshots.push(mapped);
    remoteIndex.weeklyReports.set(mapped.id, stableHash(buildWeeklyReportFields(uid, mapped)));
  });

  const settings = settingsSnap.exists()
    ? mapDocToSettings(uid, settingsSnap.data(), localSettings)
    : localSettings;
  if (settingsSnap.exists()) {
    remoteIndex.hasSettings = true;
    remoteIndex.settingsHash = stableHash(buildSettingsFields(uid, settings));
  }

  const activeTimer = timerSnap.exists() ? mapDocToActiveTimer(uid, timerSnap.data()) : null;
  if (activeTimer) {
    remoteIndex.hasActiveTimer = true;
    remoteIndex.activeTimerHash = stableHash(
      buildActiveTimerFields(uid, activeTimer, validProjectIds, validTaskIds)
    );
  }

  const hasAnyRemoteData =
    settingsSnap.exists() ||
    timerSnap.exists() ||
    clients.length > 0 ||
    projects.length > 0 ||
    tasks.length > 0 ||
    timeEntries.length > 0 ||
    weeklySnapshots.length > 0;

  const remoteStore = normalizeWorkspaceData({
    version: 3,
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    weeklySnapshots,
  });

  return { remoteStore, remoteIndex, hasAnyRemoteData };
}

function getFirestoreErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
      return 'permission-denied';
    }
    if (msg.includes('not-found') || msg.includes('no document to update')) {
      return 'not-found';
    }
  }
  return '';
}

async function upsertFirestoreDoc(
  colName: string,
  docId: string,
  fields: Record<string, unknown>,
  knownExists: boolean
): Promise<OperationType> {
  const ref = doc(db, colName, docId);
  const { userId: _omit, ...updatePayload } = fields;

  if (knownExists) {
    try {
      await updateDoc(ref, {
        ...updatePayload,
        updatedAt: serverTimestamp(),
      });
      return OperationType.UPDATE;
    } catch (error) {
      if (getFirestoreErrorCode(error) === 'not-found') {
        // Document was deleted remotely on another device; recreate it cleanly.
        await setDoc(ref, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return OperationType.CREATE;
      }
      throw error;
    }
  }

  try {
    await setDoc(ref, {
      ...fields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return OperationType.CREATE;
  } catch (error) {
    if (getFirestoreErrorCode(error) === 'permission-denied') {
      // If another device/tab created this document after our last pull, setDoc hits
      // the immutable createdAt guard on `allow update`. Check existence once and update.
      let existingSnap;
      try {
        existingSnap = await getDoc(ref);
      } catch {
        throw error;
      }
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          ...updatePayload,
          updatedAt: serverTimestamp(),
        });
        return OperationType.UPDATE;
      }
    }
    throw error;
  }
}

export async function pushWorkspaceDiffToFirestore(
  uid: string,
  store: WorkspaceStoreData,
  remoteIndex: FirestoreRemoteIndex
): Promise<{ writtenCount: number; deletedCount: number }> {
  let writtenCount = 0;
  let deletedCount = 0;

  // 1. User Settings (/users/{uid})
  const settingsFields = buildSettingsFields(uid, store.settings);
  const nextSettingsHash = stableHash(settingsFields);
  if (!remoteIndex.hasSettings || remoteIndex.settingsHash !== nextSettingsHash) {
    try {
      await upsertFirestoreDoc('users', uid, settingsFields, remoteIndex.hasSettings);
      remoteIndex.hasSettings = true;
      remoteIndex.settingsHash = nextSettingsHash;
      writtenCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        remoteIndex.hasSettings ? OperationType.UPDATE : OperationType.CREATE,
        `users/${uid}`
      );
    }
  }

  // 2. Clients (/clients/{clientId}) — upserts first
  const localClientIds = new Set<string>();
  for (const client of store.clients) {
    if (!isValidDocId(client.id)) continue;
    const fields = buildClientFields(uid, client);
    if (!fields) continue;
    localClientIds.add(client.id);
    const hash = stableHash(fields);
    const prevHash = remoteIndex.clients.get(client.id);
    if (prevHash === hash) continue;

    try {
      await upsertFirestoreDoc('clients', client.id, fields, prevHash !== undefined);
      remoteIndex.clients.set(client.id, hash);
      writtenCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        prevHash !== undefined ? OperationType.UPDATE : OperationType.CREATE,
        `clients/${client.id}`
      );
    }
  }

  // 3. Projects (/projects/{projectId}) — upserts after clients
  const localProjectIds = new Set<string>();
  for (const project of store.projects) {
    if (!isValidDocId(project.id)) continue;
    const fields = buildProjectFields(uid, project, localClientIds);
    if (!fields) continue;
    localProjectIds.add(project.id);
    const hash = stableHash(fields);
    const prevHash = remoteIndex.projects.get(project.id);
    if (prevHash === hash) continue;

    try {
      await upsertFirestoreDoc('projects', project.id, fields, prevHash !== undefined);
      remoteIndex.projects.set(project.id, hash);
      writtenCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        prevHash !== undefined ? OperationType.UPDATE : OperationType.CREATE,
        `projects/${project.id}`
      );
    }
  }

  // 4. Tasks (/tasks/{taskId}) — upserts after projects
  const localTaskIds = new Set<string>();
  for (const task of store.tasks) {
    if (!isValidDocId(task.id)) continue;
    const fields = buildTaskFields(uid, task, localProjectIds);
    if (!fields) continue;
    localTaskIds.add(task.id);
    const hash = stableHash(fields);
    const prevHash = remoteIndex.tasks.get(task.id);
    if (prevHash === hash) continue;

    try {
      await upsertFirestoreDoc('tasks', task.id, fields, prevHash !== undefined);
      remoteIndex.tasks.set(task.id, hash);
      writtenCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        prevHash !== undefined ? OperationType.UPDATE : OperationType.CREATE,
        `tasks/${task.id}`
      );
    }
  }

  // 5. Time Entries (/timeEntries/{entryId}) — upserts after projects & tasks
  const localEntryIds = new Set<string>();
  for (const entry of store.timeEntries) {
    if (!isValidDocId(entry.id)) continue;
    const fields = buildTimeEntryFields(uid, entry, localProjectIds, localTaskIds);
    if (!fields) continue;
    localEntryIds.add(entry.id);
    const hash = stableHash(fields);
    const prevHash = remoteIndex.timeEntries.get(entry.id);
    if (prevHash === hash) continue;

    try {
      await upsertFirestoreDoc('timeEntries', entry.id, fields, prevHash !== undefined);
      remoteIndex.timeEntries.set(entry.id, hash);
      writtenCount += 1;
    } catch (error) {
      handleFirestoreError(
        error,
        prevHash !== undefined ? OperationType.UPDATE : OperationType.CREATE,
        `timeEntries/${entry.id}`
      );
    }
  }

  // 6. Active Timer (/activeTimers/{uid})
  if (store.activeTimer) {
    let fields = buildActiveTimerFields(uid, store.activeTimer, localProjectIds, localTaskIds);
    const hash = stableHash(fields);
    if (!remoteIndex.hasActiveTimer || remoteIndex.activeTimerHash !== hash) {
      try {
        await upsertFirestoreDoc('activeTimers', uid, fields, remoteIndex.hasActiveTimer);
        remoteIndex.hasActiveTimer = true;
        remoteIndex.activeTimerHash = hash;
        writtenCount += 1;
      } catch (error) {
        // Recovery path if referenced project/task was deleted remotely on another device
        if (
          getFirestoreErrorCode(error) === 'permission-denied' &&
          (Boolean(fields.projectId) || Boolean(fields.taskId))
        ) {
          let adjusted = false;
          const patched = { ...fields };
          if (typeof patched.projectId === 'string' && patched.projectId) {
            try {
              const pSnap = await getDoc(doc(db, 'projects', patched.projectId));
              if (!pSnap.exists()) {
                patched.projectId = '';
                patched.taskId = '';
                patched.subTaskId = '';
                adjusted = true;
              }
            } catch {
              patched.projectId = '';
              patched.taskId = '';
              patched.subTaskId = '';
              adjusted = true;
            }
          }
          if (typeof patched.taskId === 'string' && patched.taskId) {
            try {
              const tSnap = await getDoc(doc(db, 'tasks', patched.taskId));
              if (!tSnap.exists()) {
                patched.taskId = '';
                patched.subTaskId = '';
                adjusted = true;
              }
            } catch {
              patched.taskId = '';
              patched.subTaskId = '';
              adjusted = true;
            }
          }
          if (adjusted) {
            try {
              fields = patched;
              await upsertFirestoreDoc('activeTimers', uid, fields, remoteIndex.hasActiveTimer);
              remoteIndex.hasActiveTimer = true;
              remoteIndex.activeTimerHash = stableHash(fields);
              writtenCount += 1;
            } catch (retryError) {
              handleFirestoreError(
                retryError,
                remoteIndex.hasActiveTimer ? OperationType.UPDATE : OperationType.CREATE,
                `activeTimers/${uid}`
              );
            }
          } else {
            handleFirestoreError(
              error,
              remoteIndex.hasActiveTimer ? OperationType.UPDATE : OperationType.CREATE,
              `activeTimers/${uid}`
            );
          }
        } else {
          handleFirestoreError(
            error,
            remoteIndex.hasActiveTimer ? OperationType.UPDATE : OperationType.CREATE,
            `activeTimers/${uid}`
          );
        }
      }
    }
  } else if (remoteIndex.hasActiveTimer) {
    try {
      await deleteDoc(doc(db, 'activeTimers', uid));
      remoteIndex.hasActiveTimer = false;
      remoteIndex.activeTimerHash = '';
      deletedCount += 1;
    } catch (error) {
      if (getFirestoreErrorCode(error) === 'not-found') {
        remoteIndex.hasActiveTimer = false;
        remoteIndex.activeTimerHash = '';
      } else {
        handleFirestoreError(error, OperationType.DELETE, `activeTimers/${uid}`);
      }
    }
  }

  // 7. Weekly Reports (/weeklyReports/{reportId}) — create-only immutable snapshots
  const localReportIds = new Set<string>();
  for (const report of store.weeklySnapshots) {
    if (!isValidDocId(report.id)) continue;
    localReportIds.add(report.id);
    if (remoteIndex.weeklyReports.has(report.id)) continue;
    const fields = buildWeeklyReportFields(uid, report);
    try {
      await setDoc(doc(db, 'weeklyReports', report.id), {
        ...fields,
        createdAt: serverTimestamp(),
      });
      remoteIndex.weeklyReports.set(report.id, stableHash(fields));
      writtenCount += 1;
    } catch (error) {
      if (getFirestoreErrorCode(error) === 'permission-denied') {
        try {
          const existingReport = await getDoc(doc(db, 'weeklyReports', report.id));
          if (existingReport.exists()) {
            // Immutable snapshot already created on another device
            remoteIndex.weeklyReports.set(report.id, stableHash(fields));
            continue;
          }
        } catch {
          // Fall through to structured error handler
        }
      }
      handleFirestoreError(error, OperationType.CREATE, `weeklyReports/${report.id}`);
    }
  }

  // 8. Deletions in reverse dependency order (reports -> entries -> tasks -> projects -> clients)
  const deleteRemoved = async (
    colName: string,
    remoteMap: Map<string, string>,
    localIds: Set<string>
  ) => {
    for (const remoteId of Array.from(remoteMap.keys())) {
      if (localIds.has(remoteId)) continue;
      try {
        await deleteDoc(doc(db, colName, remoteId));
        remoteMap.delete(remoteId);
        deletedCount += 1;
      } catch (error) {
        if (getFirestoreErrorCode(error) === 'not-found') {
          remoteMap.delete(remoteId);
        } else {
          handleFirestoreError(error, OperationType.DELETE, `${colName}/${remoteId}`);
        }
      }
    }
  };

  await deleteRemoved('weeklyReports', remoteIndex.weeklyReports, localReportIds);
  await deleteRemoved('timeEntries', remoteIndex.timeEntries, localEntryIds);
  await deleteRemoved('tasks', remoteIndex.tasks, localTaskIds);
  await deleteRemoved('projects', remoteIndex.projects, localProjectIds);
  await deleteRemoved('clients', remoteIndex.clients, localClientIds);

  return { writtenCount, deletedCount };
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const code = getFirestoreErrorCode(error);
  if (code === 'unavailable' || code === 'failed-precondition' || code === 'deadline-exceeded') {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('internet') ||
    msg.includes('backend didn\'t respond')
  );
}

/**
 * Deterministic fingerprint of ONLY cloud-synced meaningful workspace fields.
 * Excludes 1-second timer ticks, activeTimer.activity mouse/keyboard telemetry,
 * and machine-local settings (backup folder paths, PC/Laptop wattage profiles, Auto-Track).
 */
export function computeCloudSyncFingerprint(uid: string, store: WorkspaceStoreData): string {
  const settingsHash = stableHash(buildSettingsFields(uid, store.settings));

  const validClientIds = new Set<string>();
  const clientParts: string[] = [];
  for (const c of store.clients) {
    if (!isValidDocId(c.id)) continue;
    const fields = buildClientFields(uid, c);
    if (!fields) continue;
    validClientIds.add(c.id);
    clientParts.push(`${c.id}:${stableHash(fields)}`);
  }
  clientParts.sort();

  const validProjectIds = new Set<string>();
  const projectParts: string[] = [];
  for (const p of store.projects) {
    if (!isValidDocId(p.id)) continue;
    const fields = buildProjectFields(uid, p, validClientIds);
    if (!fields) continue;
    validProjectIds.add(p.id);
    projectParts.push(`${p.id}:${stableHash(fields)}`);
  }
  projectParts.sort();

  const validTaskIds = new Set<string>();
  const taskParts: string[] = [];
  for (const t of store.tasks) {
    if (!isValidDocId(t.id)) continue;
    const fields = buildTaskFields(uid, t, validProjectIds);
    if (!fields) continue;
    validTaskIds.add(t.id);
    taskParts.push(`${t.id}:${stableHash(fields)}`);
  }
  taskParts.sort();

  const entryParts: string[] = [];
  for (const e of store.timeEntries) {
    if (!isValidDocId(e.id)) continue;
    const fields = buildTimeEntryFields(uid, e, validProjectIds, validTaskIds);
    if (!fields) continue;
    entryParts.push(`${e.id}:${stableHash(fields)}`);
  }
  entryParts.sort();

  const reportParts: string[] = [];
  for (const r of store.weeklySnapshots) {
    if (!isValidDocId(r.id)) continue;
    reportParts.push(`${r.id}:${stableHash(buildWeeklyReportFields(uid, r))}`);
  }
  reportParts.sort();

  const timerHash = store.activeTimer
    ? stableHash(buildActiveTimerFields(uid, store.activeTimer, validProjectIds, validTaskIds))
    : 'none';

  return JSON.stringify([
    settingsHash,
    timerHash,
    clientParts,
    projectParts,
    taskParts,
    entryParts,
    reportParts,
  ]);
}

export type SyncableCollectionKey =
  | 'clients'
  | 'projects'
  | 'tasks'
  | 'timeEntries'
  | 'weeklyReports';

export interface WorkspaceRealtimeHandlers {
  onSettings: (data: DocumentData) => void;
  onActiveTimer: (timer: ActiveTimer | null) => void;
  onCollectionDelta: (delta: {
    collection: SyncableCollectionKey;
    upserts: Array<{ id: string; data: DocumentData }>;
    removedIds: string[];
  }) => void;
  onError?: (err: Error) => void;
}

export function mapRemoteDocByCollection(
  colName: SyncableCollectionKey,
  id: string,
  uid: string,
  data: DocumentData
): Client | Project | Task | TimeEntry | WeeklyReportSnapshot {
  switch (colName) {
    case 'clients':
      return mapDocToClient(id, uid, data);
    case 'projects':
      return mapDocToProject(id, uid, data);
    case 'tasks':
      return mapDocToTask(id, uid, data);
    case 'timeEntries':
      return mapDocToTimeEntry(id, uid, data);
    case 'weeklyReports':
      return mapDocToWeeklyReport(id, uid, data);
  }
}

export function mapRemoteSettingsDoc(
  uid: string,
  data: DocumentData,
  localSettings: UserSettings
): { settings: UserSettings; hash: string } {
  const mapped = mapDocToSettings(uid, data, localSettings);
  return {
    settings: mapped,
    hash: stableHash(buildSettingsFields(uid, mapped)),
  };
}

export function computeEntityRemoteHash(
  colName: SyncableCollectionKey,
  uid: string,
  entity: Client | Project | Task | TimeEntry | WeeklyReportSnapshot,
  store: WorkspaceStoreData
): string | null {
  if (colName === 'clients') {
    const fields = buildClientFields(uid, entity as Client);
    return fields ? stableHash(fields) : null;
  }
  if (colName === 'projects') {
    const validClientIds = new Set(store.clients.map((c) => c.id));
    const fields = buildProjectFields(uid, entity as Project, validClientIds);
    return fields ? stableHash(fields) : null;
  }
  if (colName === 'tasks') {
    const validProjectIds = new Set(store.projects.map((p) => p.id));
    const fields = buildTaskFields(uid, entity as Task, validProjectIds);
    return fields ? stableHash(fields) : null;
  }
  if (colName === 'timeEntries') {
    const validProjectIds = new Set(store.projects.map((p) => p.id));
    const validTaskIds = new Set(store.tasks.map((t) => t.id));
    const fields = buildTimeEntryFields(uid, entity as TimeEntry, validProjectIds, validTaskIds);
    return fields ? stableHash(fields) : null;
  }
  return stableHash(buildWeeklyReportFields(uid, entity as WeeklyReportSnapshot));
}

export function subscribeWorkspaceSnapshots(
  uid: string,
  handlers: WorkspaceRealtimeHandlers
): () => void {
  const unsubscribers: Array<() => void> = [];

  const handleListenerError = (error: unknown, op: OperationType, path: string) => {
    try {
      handleFirestoreError(error, op, path);
    } catch (wrapped) {
      if (handlers.onError && wrapped instanceof Error) {
        handlers.onError(wrapped);
      }
    }
  };

  // 1. User Settings (/users/{uid})
  unsubscribers.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (!snap.exists()) return;
        handlers.onSettings(snap.data());
      },
      (error) => handleListenerError(error, OperationType.GET, `users/${uid}`)
    )
  );

  // 2. Live Active Timer (/activeTimers/{uid})
  unsubscribers.push(
    onSnapshot(
      doc(db, 'activeTimers', uid),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (!snap.exists()) {
          handlers.onActiveTimer(null);
          return;
        }
        handlers.onActiveTimer(mapDocToActiveTimer(uid, snap.data()));
      },
      (error) => handleListenerError(error, OperationType.GET, `activeTimers/${uid}`)
    )
  );

  // 3–7. Bounded User-Owned Collections (docChanges delta stream for conflict-safe ID+updatedAt merge)
  const collections: SyncableCollectionKey[] = [
    'clients',
    'projects',
    'tasks',
    'timeEntries',
    'weeklyReports',
  ];

  for (const colName of collections) {
    const q = query(
      collection(db, colName),
      where('userId', '==', uid),
      limit(COLLECTION_QUERY_LIMIT)
    );
    unsubscribers.push(
      onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          const upserts: Array<{ id: string; data: DocumentData }> = [];
          const removedIds: string[] = [];
          for (const change of snap.docChanges()) {
            if (change.type === 'removed') {
              removedIds.push(change.doc.id);
            } else {
              upserts.push({ id: change.doc.id, data: change.doc.data() });
            }
          }
          if (upserts.length === 0 && removedIds.length === 0) return;
          handlers.onCollectionDelta({
            collection: colName,
            upserts,
            removedIds,
          });
        },
        (error) => handleListenerError(error, OperationType.LIST, colName)
      )
    );
  }

  return () => {
    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore listener teardown errors
      }
    }
  };
}

export function subscribeActiveTimerSnapshot(
  uid: string,
  onRemoteTimer: (timer: ActiveTimer | null) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `activeTimers/${uid}`;
  const ref = doc(db, 'activeTimers', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!snap.exists()) {
        onRemoteTimer(null);
        return;
      }
      onRemoteTimer(mapDocToActiveTimer(uid, snap.data()));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}
