export type WorkType = 'deep_work' | 'meetings' | 'planning' | 'admin';
export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done';
export type SubTaskSortMode = 'manual' | 'number' | 'time_desc' | 'title_asc';
export type ProjectStatus = 'active' | 'archived';
export type BillingType = 'hourly' | 'fixed';
export type TimerMode = 'stopwatch' | 'focus_25' | 'focus_50';
export type WorkweekStart = 'monday' | 'sunday';
export type NotificationSoundPreset = 'chime' | 'bell' | 'pulse' | 'soft' | 'none';
export type AiInsightsLanguage = 'bilingual_bn_en' | 'english' | 'bengali';

export type WorkspaceTab =
  | 'focus'
  | 'overview'
  | 'timer'
  | 'projects'
  | 'reports'
  | 'insights'
  | 'email'
  | 'meetings'
  | 'finance'
  | 'timezone'
  | 'chat_refiner'
  | 'scratchpad'
  | 'quote_estimator'
  | 'ai_instructor'
  | 'settings';

export const FIELD_LIMITS = {
  DISPLAY_NAME_MAX: 80,
  PROJECT_NAME_MAX: 80,
  PROJECT_CLIENT_MAX: 80,
  TASK_TITLE_MAX: 160,
  TASK_ISSUE_NUMBER_MAX: 32,
  TASK_NOTES_MAX: 1000,
  ENTRY_DESCRIPTION_MAX: 240,
  REPORT_SUMMARY_MAX: 600,
  MIN_WEEKLY_HOURS: 1,
  MAX_WEEKLY_HOURS: 168,
  MIN_DAILY_HOURS: 1,
  MAX_DAILY_HOURS: 24,
  MAX_HOURLY_RATE: 10000,
  MAX_FIXED_AMOUNT: 10000000,
  MAX_BUDGET_HOURS: 10000,
  MAX_ESTIMATED_MINUTES: 100000,
  MIN_DURATION_SECONDS: 1,
  MAX_DURATION_SECONDS: 86400,
  BACKUP_PATH_MAX: 400,
  BACKUP_FILENAME_MAX: 120,
  CAPTURE_CAPTION_MAX: 300,
} as const;

export type CaptureSlot = 'before' | 'after';

export const WORK_TYPE_META: Record<
  WorkType,
  { label: string; shortLabel: string; color: string }
> = {
  deep_work: { label: 'Deep Work', shortLabel: 'Deep Work', color: '#2563EB' },
  meetings: { label: 'Meetings & Syncs', shortLabel: 'Meetings', color: '#D97706' },
  planning: { label: 'Planning & Review', shortLabel: 'Planning', color: '#0D9488' },
  admin: { label: 'Admin & Ops', shortLabel: 'Admin', color: '#64748B' },
};

export const PROJECT_PALETTE = [
  '#2563EB', // Cobalt
  '#0D9488', // Teal
  '#7C3AED', // Indigo Violet
  '#D97706', // Amber
  '#DC2626', // Crimson
  '#059669', // Emerald
  '#0284C7', // Sky
  '#475569', // Slate
] as const;

export const SYSTEM_MISC_CLIENT_ID = 'client_system_misc';
export const SYSTEM_MISC_PROJECT_ID = 'proj_system_misc';
export const GENERAL_PROJECT_WORK_TITLE = 'General Project Work';

export type InspectableEntity =
  | { kind: 'client'; id: string }
  | { kind: 'project'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'subTask'; id: string; taskId: string }
  | { kind: 'timeEntry'; id: string }
  | { kind: 'financeEntry'; id: string };

export interface AutoTrackerLiveStatus {
  enabled: boolean;
  mode: 'off' | 'idle_paused' | 'tracking_project' | 'tracking_misc' | 'waiting' | 'manual';
  projectId: string | null;
  projectName: string;
  taskTitle: string;
  matchedWindowTitle: string;
  matchedKeyword: string;
  pendingProjectName: string | null;
  pendingSwitchRemainingSec: number;
  idleSeconds: number;
}

export interface UserSettings {
  id: string;
  userId: string;
  displayName: string;
  weeklyTargetHours: number;
  dailyTargetHours: number;
  workweekStart: WorkweekStart;
  defaultHourlyRate: number;
  notificationSoundEnabled: boolean;
  notificationSoundPreset: NotificationSoundPreset;
  notificationVolume: number; // 0-100
  reminderIntervalMinutes: number; // 0 = 25m Focus end only
  jsonBackupPath: string; // Optional default folder path for JSON import/export
  jsonBackupFileName: string; // Default JSON backup filename (supports {date})
  jsonAutoSyncEnabled: boolean; // Automatically pull/push JSON backup changes
  autoPauseIdleEnabled?: boolean; // System-wide idle auto-pause (default true)
  autoDisplayTrackingEnabled?: boolean; // Full-display window auto-time tracker (default true)
  autoMeetingMinutesEnabled?: boolean; // Auto-start Meeting Minutes on Teams/Zoom/Google Meet calls (default true)
  autoCompleteArchiveMiscTasksEnabled?: boolean; // Automatically mark System > Misc tasks completed & archived (default true)
  workweekDays?: number[]; // Active workweek days (0=Sun..6=Sat, default [1,2,3,4,5])
  autoTrackIdleThresholdSeconds?: number; // Idle guard threshold in seconds (default 60)
  autoTrackSwitchBufferSeconds?: number; // Window switch confirmation buffer in seconds (default 30)
  aiInsightsLanguage?: AiInsightsLanguage; // AI Insights output language preference
  desktopIdleWatts?: number; // Configurable Desktop PC base/idle wattage profile (default 65W)
  desktopMaxWatts?: number; // Configurable Desktop PC full-load wattage profile (default 220W)
  electricityRateBdtPerKwh?: number; // BDT per kWh for estimated electricity cost (default 10)
  createdAt?: string;
  updatedAt?: string;
}

export interface Client {
  id: string;
  userId: string;
  name: string;
  timeZone?: string; // Optional IANA time zone (e.g., America/Chicago)
  weeklyHourCap?: number; // Optional weekly cap in hours across client projects
  contextNote?: string; // Optional client preferences / background context for AI replies
  archived?: boolean;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface Project {
  id: string;
  userId: string;
  name: string;
  client: string;
  clientId?: string;
  color: string;
  billingType: BillingType;
  hourlyRate: number;
  fixedAmount: number;
  budgetHours: number;
  weeklyHourCap?: number; // Optional weekly cap in hours (e.g., 20)
  matchKeywords?: string[]; // Optional comma-separated window title keywords for auto-tracking
  isSystemMisc?: boolean; // True for the built-in system Misc fallback project
  lastActivityAt?: string; // ISO timestamp of latest logged session or email reply
  deadline?: string; // YYYY-MM-DD or ''
  priority?: TaskPriority; // 'high' | 'medium' | 'low' (defaults to 'medium')
  completed?: boolean; // True when project is ticked successfully completed; false/undefined = currently running
  completedAt?: string; // ISO timestamp when marked completed, or ''
  status: ProjectStatus; // 'active' | 'archived' (independent of completed)
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface TaskSubItem {
  id: string;
  issueNumber?: string;
  title: string;
  notes?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  estimatedMinutes?: number;
  billable?: boolean;
  dueDate?: string; // YYYY-MM-DD or ''
  completed?: boolean;
  completedAt?: string;
  archived?: boolean;
  sortOrder?: number;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Task {
  id: string;
  userId: string;
  projectId: string;
  issueNumber?: string;
  title: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  estimatedMinutes: number;
  billable?: boolean;
  dueDate: string; // YYYY-MM-DD or ''
  completedAt: string; // ISO string or ''
  archived?: boolean;
  sortOrder?: number;
  subTaskSortMode?: SubTaskSortMode;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
  subTasks?: TaskSubItem[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ActivityMetrics {
  mouseMoves: number;
  mouseDistancePx: number;
  mouseClicks: number;
  keyPresses: number;
  activeSeconds: number;
  activeBuckets?: number;
  totalBuckets?: number;
  concentrationScore?: number;
}

export interface TimeEntry {
  id: string;
  userId: string;
  projectId: string;
  taskId: string; // '' when unassigned
  subTaskId?: string;
  description: string;
  workType: WorkType;
  billable: boolean;
  dateKey: string; // YYYY-MM-DD
  startTime: string; // ISO string
  endTime: string; // ISO string
  durationSeconds: number;
  archived?: boolean;
  deviceId?: string;
  activity?: ActivityMetrics;
  createdAt?: string;
  updatedAt?: string;
}

export interface ActiveTimer {
  id: string;
  userId: string;
  projectId: string;
  taskId: string;
  subTaskId?: string;
  description: string;
  workType: WorkType;
  billable: boolean;
  mode: TimerMode;
  isPaused: boolean;
  autoPausedIdle?: boolean; // True only when paused automatically by 1m idle detection
  autoTracked?: boolean; // True when started/managed by Full-Display Auto-Tracker
  startedAtMs: number;
  accumulatedSeconds: number;
  activity?: ActivityMetrics;
  createdAt?: string;
  updatedAt?: string;
}

export interface WeeklyReportSnapshot {
  id: string;
  userId: string;
  weekStart: string;
  weekEnd: string;
  totalSeconds: number;
  deepWorkSeconds: number;
  billableSeconds: number;
  billableAmount: number;
  tasksCompleted: number;
  targetHours: number;
  summaryNote: string;
  status: 'finalized';
  createdAt?: string;
}

export interface MeetingActionItemRecord {
  id: string;
  title: string;
  owner?: string;
  dueDate?: string;
  priority: TaskPriority;
}

export interface SavedMeetingMinutesRecord {
  id: string;
  projectId: string; // '' when general / unlinked
  clientName?: string;
  projectName?: string;
  title: string;
  transcript: string;
  executiveSummary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItemRecord[];
  nextSteps: string[];
  generatedAt: string;
  updatedAt: string;
}

export interface DailyWrapUpProjectBreakdown {
  projectId: string;
  projectName: string;
  color: string;
  seconds: number;
}

export interface DailyWrapUpCompletedTask {
  id: string;
  title: string;
  projectName: string;
}

export interface DailyEnergyLog {
  id: string; // `${dateKey}::${deviceId}`
  dateKey: string; // YYYY-MM-DD
  deviceId: string; // os.hostname()
  deviceType: 'laptop' | 'desktop';
  kwh: number;
  activeSeconds: number;
  avgWatts: number;
  peakWatts: number;
  lastWatts: number;
  lastSourceLabel: string;
  updatedAt: string;
}

export interface DailyWrapUpDeviceEnergy {
  deviceId: string;
  deviceType: 'laptop' | 'desktop';
  kwh: number;
  avgWatts: number;
  lastSourceLabel?: string;
}

export interface DailyWrapUpEntry {
  dateKey: string; // YYYY-MM-DD
  totalActiveSeconds: number;
  projectBreakdown: DailyWrapUpProjectBreakdown[];
  completedTasks: DailyWrapUpCompletedTask[];
  bdtDebitTotal: number;
  bdtCreditTotal: number;
  bdtTxCount: number;
  energyKwh?: number;
  energyCostBdt?: number;
  energyByDevice?: DailyWrapUpDeviceEnergy[];
  summaryLines: string[];
  note?: string;
  savedAt: string;
  updatedAt: string;
}

export interface CheckInDraftRequest {
  nonce: number;
  projectId: string;
  clientName: string;
  projectName: string;
  daysSinceActivity: number;
}

export interface TaskUpdateDraftRequest {
  nonce: number;
  projectId: string;
  projectName: string;
  clientName: string;
  taskTitle: string;
  parentTaskTitle?: string;
  issueNumber?: string;
  status: TaskStatus;
  timeSpentLabel: string;
  notes?: string;
}

export interface WorkspaceStoreData {
  version: number;
  settings: UserSettings;
  clients: Client[];
  projects: Project[];
  tasks: Task[];
  timeEntries: TimeEntry[];
  activeTimer: ActiveTimer | null;
  weeklySnapshots: WeeklyReportSnapshot[];
  deletedIds?: Record<string, string>; // entityId -> ISO timestamp for two-way sync deletions
}
