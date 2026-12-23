import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  firebaseProjectId,
  firestoreDatabaseId,
  signInWithGoogle,
  signOutFirebase,
} from '../lib/firebase';
import {
  computeCloudSyncFingerprint,
  computeEntityRemoteHash,
  createEmptyRemoteIndex,
  isFirestoreOfflineError,
  mapRemoteDocByCollection,
  mapRemoteSettingsDoc,
  pullWorkspaceFromFirestore,
  pushWorkspaceDiffToFirestore,
  subscribeWorkspaceSnapshots,
  type FirestoreRemoteIndex,
} from '../lib/firestoreSyncService';
import {
  CONCENTRATION_BUCKET_SECONDS,
  finalizeActivityWithConcentration,
  reconcileActivityWithDuration,
} from '../lib/concentrationTelemetry';
import {
  clearStoredActiveTimerHeartbeat,
  getStoredActiveTimerHeartbeatMs,
  getStoredFirestoreAutoSyncEnabled,
  getStoredFirestorePendingSync,
  saveStoredActiveTimerHeartbeatMs,
  saveStoredFirestoreAutoSyncEnabled,
  saveStoredFirestorePendingSync,
} from '../lib/devicePrefsService';
import {
  areBackupJsonContentsEquivalent,
  buildWorkspaceBackupJson,
  extractBackupDeviceId,
  extractBackupUpdatedAt,
  mergeAiMemoryFromBackup,
  restoreAiMemoryFromBackup,
} from '../lib/aiBackupSync';
import {
  DEFAULT_DESKTOP_IDLE_WATTS,
  DEFAULT_DESKTOP_MAX_WATTS,
  DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
  getCurrentDeviceId,
  getLastPulledBackupUpdatedAt,
  recordPowerTelemetrySample,
  setLastPulledBackupUpdatedAt,
} from '../lib/energyService';
import { toDateKey } from '../lib/formatters';
import {
  AI_MEMORY_UPDATED_EVENT,
  type AiMemoryUpdateDetail,
} from '../lib/geminiEmailService';
import {
  areAiHistoryJsonsEquivalent,
  areCoreStateJsonsEquivalent,
  areMonthlyLogJsonsEquivalent,
  buildAiHistoryFileForYear,
  buildCoreStateFile,
  buildModularBackupBundleJson,
  buildMonthlyLogFileForMonth,
  collectAllPresentAiYearKeys,
  collectAllPresentMonthKeys,
  extractMonthKey,
  flattenModularBundleToWorkspacePayload,
  getCurrentMonthKey,
  getCurrentYearKey,
  isModularBackupBundle,
  mergeAiHistoryYearIntoLocal,
  mergeCoreStateIntoLocal,
  mergeMonthlyLogIntoLocal,
  partitionAllAiHistoryByYear,
  partitionAllMonthlyLogs,
  splitLegacyMonolithicBackup,
  type AiHistoryYearFile,
  type CoreStateFile,
  type MonthlyLogFile,
} from '../lib/modularStorageService';
import { cleanTimeZone } from '../lib/productivityUtils';
import type { CadenceDesktopPowerTelemetry } from '../types/desktop';
import {
  buildSampleWorkspaceData,
  clampNumber,
  cleanActivityMetrics,
  cleanAiInsightsLanguage,
  cleanBackupFileNameTemplate,
  cleanBackupPath,
  cleanDateKey,
  cleanHexColor,
  cleanOptionalDateKey,
  cleanText,
  cleanWorkweekDays,
  createEmptyActivityMetrics,
  createValidId,
  loadWorkspaceFromStorage,
  LOCAL_USER_ID,
  mergeWorkspaceStores,
  normalizeWorkspaceData,
  recordDeletedId,
  resolveBackupFileName,
  saveWorkspaceToStorage,
  sortClients,
  sortProjects,
  STORAGE_KEY,
  type ProjectInput,
  type StartTimerInput,
  type TaskInput,
  type TimeEntryInput,
  type WeeklySnapshotInput,
} from '../lib/localStorageService';
import {
  completeAndArchiveMiscTasks,
  completeAndArchiveSingleMiscTask,
  findFirstIncompleteTask,
  isProjectLockedForTracking,
  matchDisplayToProject,
  parseMatchKeywords,
  resolveMiscTaskTitle,
} from '../lib/autoTrackerUtils';
import { playNotificationSound } from '../lib/soundService';
import {
  FIELD_LIMITS,
  GENERAL_PROJECT_WORK_TITLE,
  SYSTEM_MISC_CLIENT_ID,
  SYSTEM_MISC_PROJECT_ID,
  type ActiveTimer,
  type ActivityMetrics,
  type AutoTrackerLiveStatus,
  type BillingType,
  type Client,
  type NotificationSoundPreset,
  type SubTaskSortMode,
  type Project,
  type ProjectStatus,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSubItem,
  type TimeEntry,
  type UserSettings,
  type WeeklyReportSnapshot,
  type WorkspaceStoreData,
} from '../types/models';

export interface ActiveReminder {
  id: string;
  title: string;
  subtitle: string;
}

export interface JsonSyncResult {
  ok: boolean;
  mode: 'synced' | 'pushed' | 'canceled' | 'error';
  message: string;
  filePath?: string;
  pulledChanges?: number;
}

interface WebFileSystemFileHandle {
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
}

interface WorkspaceContextValue {
  dataLoading: boolean;
  settings: UserSettings;
  clients: Client[];
  projects: Project[];
  tasks: Task[];
  timeEntries: TimeEntry[];
  activeTimer: ActiveTimer | null;
  weeklySnapshots: WeeklyReportSnapshot[];
  elapsedSeconds: number;
  liveActivity: ActivityMetrics;
  telemetryMode: 'global' | 'window';
  activeReminder: ActiveReminder | null;
  syncingJson: boolean;
  deviceId: string;
  livePowerTelemetry: CadenceDesktopPowerTelemetry | null;
  autoTrackerStatus: AutoTrackerLiveStatus;
  lastAutoSelectedProject: { projectId: string; nonce: number } | null;
  dismissReminder: () => void;
  startTimer: (input: StartTimerInput) => Promise<void>;
  pauseTimer: () => Promise<void>;
  resumeTimer: () => Promise<void>;
  toggleAutoPauseIdle: (enabled?: boolean) => Promise<void>;
  toggleAutoDisplayTracking: (enabled?: boolean) => Promise<void>;
  toggleAutoMeetingMinutes: (enabled?: boolean) => Promise<void>;
  updateLiveTimer: (
    meta: Pick<ActiveTimer, 'projectId' | 'taskId' | 'description' | 'workType' | 'billable' | 'mode'>
  ) => Promise<void>;
  stopAndSaveTimer: (overrideProjectId?: string) => Promise<void>;
  discardTimer: () => Promise<void>;
  createClient: (
    name: string,
    options?: { timeZone?: string; weeklyHourCap?: number; contextNote?: string }
  ) => Promise<string>;
  renameClient: (clientId: string, name: string) => Promise<void>;
  updateClient: (
    clientId: string,
    updates: {
      name?: string;
      timeZone?: string;
      weeklyHourCap?: number | null;
      contextNote?: string | null;
    }
  ) => Promise<void>;
  toggleClientArchived: (clientId: string, archived: boolean) => Promise<void>;
  reorderClients: (orderedClientIds: string[]) => Promise<void>;
  deleteClient: (clientId: string) => Promise<void>;
  createProject: (input: ProjectInput) => Promise<string>;
  updateProject: (projectId: string, input: ProjectInput) => Promise<void>;
  updateProjectDeadline: (projectId: string, deadline: string) => Promise<void>;
  updateProjectWeeklyCap: (projectId: string, weeklyHourCap: number | null) => Promise<void>;
  touchProjectActivity: (projectId: string, atIso?: string) => void;
  toggleProjectStatus: (projectId: string, status: ProjectStatus) => Promise<void>;
  toggleProjectCompleted: (projectId: string, completed: boolean) => Promise<void>;
  updateProjectPriority: (projectId: string, priority: TaskPriority) => Promise<void>;
  reorderProjects: (orderedProjectIds: string[]) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  createTask: (input: TaskInput) => Promise<string>;
  updateTask: (taskId: string, input: TaskInput, existingCompletedAt: string) => Promise<void>;
  updateTaskEstimate: (taskId: string, estimatedMinutes: number) => Promise<void>;
  updateTaskBillable: (taskId: string, billable: boolean) => Promise<void>;
  updateTaskTitle: (taskId: string, title: string) => Promise<void>;
  updateTaskDueDate: (taskId: string, dueDate: string) => Promise<void>;
  updateTaskPriority: (taskId: string, priority: TaskPriority) => Promise<void>;
  updateTaskCapture: (
    taskId: string,
    patch: {
      beforeImagePath?: string | null;
      beforeCaption?: string | null;
      beforeCapturedAt?: string | null;
      afterImagePath?: string | null;
      afterCaption?: string | null;
      afterCapturedAt?: string | null;
    }
  ) => Promise<void>;
  addSubTask: (
    taskId: string,
    title: string,
    issueNumber?: string,
    options?: { billable?: boolean }
  ) => Promise<string>;
  updateSubTask: (
    taskId: string,
    subTaskId: string,
    updates: {
      issueNumber?: string;
      title?: string;
      notes?: string;
      status?: TaskStatus;
      priority?: TaskPriority;
      estimatedMinutes?: number;
      billable?: boolean;
      dueDate?: string;
      archived?: boolean;
    }
  ) => Promise<void>;
  updateSubTaskTitle: (taskId: string, subTaskId: string, title: string) => Promise<void>;
  updateSubTaskPriority: (taskId: string, subTaskId: string, priority: TaskPriority) => Promise<void>;
  setSubTaskStatus: (taskId: string, subTaskId: string, status: TaskStatus) => Promise<void>;
  toggleSubTaskCompleted: (taskId: string, subTaskId: string, completed: boolean) => Promise<void>;
  reorderSubTasks: (taskId: string, orderedSubTaskIds: string[]) => Promise<void>;
  setTaskSubTaskSortMode: (taskId: string, mode: SubTaskSortMode) => Promise<void>;
  deleteSubTask: (taskId: string, subTaskId: string) => Promise<void>;
  updateSubTaskCapture: (
    taskId: string,
    subTaskId: string,
    patch: {
      beforeImagePath?: string | null;
      beforeCaption?: string | null;
      beforeCapturedAt?: string | null;
      afterImagePath?: string | null;
      afterCaption?: string | null;
      afterCapturedAt?: string | null;
    }
  ) => Promise<void>;
  setTaskStatus: (taskId: string, status: TaskStatus) => Promise<void>;
  toggleTaskArchived: (taskId: string, archived: boolean) => Promise<void>;
  reorderTasks: (orderedTaskIds: string[]) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;
  createManualEntry: (input: TimeEntryInput) => Promise<string>;
  updateEntry: (entryId: string, input: TimeEntryInput) => Promise<void>;
  toggleEntryArchived: (entryId: string, archived: boolean) => Promise<void>;
  deleteEntry: (entryId: string) => Promise<void>;
  saveWeeklySnapshot: (input: WeeklySnapshotInput) => Promise<string>;
  deleteWeeklySnapshot: (reportId: string) => Promise<void>;
  updateSettings: (
    updates: Pick<
      UserSettings,
      | 'displayName'
      | 'weeklyTargetHours'
      | 'dailyTargetHours'
      | 'workweekStart'
      | 'defaultHourlyRate'
      | 'notificationSoundEnabled'
      | 'notificationSoundPreset'
      | 'notificationVolume'
      | 'reminderIntervalMinutes'
      | 'jsonBackupPath'
      | 'jsonBackupFileName'
      | 'jsonAutoSyncEnabled'
    > &
      Partial<
        Pick<
          UserSettings,
          | 'workweekDays'
          | 'autoTrackIdleThresholdSeconds'
          | 'autoTrackSwitchBufferSeconds'
          | 'autoPauseIdleEnabled'
          | 'autoDisplayTrackingEnabled'
          | 'autoMeetingMinutesEnabled'
          | 'autoCompleteArchiveMiscTasksEnabled'
          | 'aiInsightsLanguage'
          | 'desktopIdleWatts'
          | 'desktopMaxWatts'
          | 'electricityRateBdtPerKwh'
        >
      >
  ) => Promise<void>;
  archiveDataOlderThan6Months: () => Promise<{ archivedEntries: number; archivedTasks: number }>;
  compactOldTimeLogs: (days?: number) => Promise<{ compactedCount: number }>;
  loadSampleWorkspace: () => Promise<void>;
  exportWorkspaceJson: () => string;
  exportModularBackupJson: () => string;
  importWorkspaceJson: (jsonText: string) => void;
  mergeWorkspaceBackupJson: (
    jsonText: string,
    sourceTarget?: 'json' | 'drive'
  ) => {
    mergedJson: string;
    pulledChanges: number;
    remoteDeviceId: string;
    remoteUpdatedAt: string;
    wasRemoteNewer: boolean;
  };
  syncJsonBackup: (options?: {
    silent?: boolean;
    promptFolderIfMissing?: boolean;
    dirtyOnly?: boolean;
  }) => Promise<JsonSyncResult>;
  loadHistoricalModularData: (options?: { force?: boolean }) => Promise<number>;
  syncAllModularFilesToDisk: () => Promise<JsonSyncResult>;
  migratedLegacyFileName: string | null;
  firebaseUser: User | null;
  firebaseAuthReady: boolean;
  firestoreSyncStatus: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  firestoreLastSyncedAt: string | null;
  firestoreSyncError: string | null;
  firestoreAutoSyncEnabled: boolean;
  firestorePendingSync: boolean;
  setFirestoreAutoSyncEnabled: (enabled: boolean) => void;
  signInFirestore: () => Promise<void>;
  signOutFirestore: () => Promise<void>;
  syncFirestoreNow: () => Promise<{ ok: boolean; message: string }>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

function computeElapsedSecondsAt(timer: ActiveTimer | null, nowMs: number): number {
  if (!timer) return 0;
  if (timer.isPaused) return Math.max(0, Math.floor(timer.accumulatedSeconds));
  const runningDelta = Math.max(0, Math.floor((nowMs - timer.startedAtMs) / 1000));
  return Math.max(0, Math.floor(timer.accumulatedSeconds) + runningDelta);
}

function computeElapsedSeconds(timer: ActiveTimer | null): number {
  return computeElapsedSecondsAt(timer, Date.now());
}

function mergeActivityMetrics(
  base: ActivityMetrics | undefined,
  delta: ActivityMetrics | undefined
): ActivityMetrics {
  const activeBuckets = (base?.activeBuckets ?? 0) + (delta?.activeBuckets ?? 0);
  const totalBuckets = (base?.totalBuckets ?? 0) + (delta?.totalBuckets ?? 0);
  return {
    mouseMoves: (base?.mouseMoves ?? 0) + (delta?.mouseMoves ?? 0),
    mouseDistancePx: (base?.mouseDistancePx ?? 0) + (delta?.mouseDistancePx ?? 0),
    mouseClicks: (base?.mouseClicks ?? 0) + (delta?.mouseClicks ?? 0),
    keyPresses: (base?.keyPresses ?? 0) + (delta?.keyPresses ?? 0),
    activeSeconds: (base?.activeSeconds ?? 0) + (delta?.activeSeconds ?? 0),
    ...(totalBuckets > 0 || activeBuckets > 0 ? { activeBuckets, totalBuckets } : {}),
  };
}

function finalizeActiveTimerInState(
  prev: WorkspaceStoreData,
  options?: {
    overrideProjectId?: string;
    flushedActivity?: ActivityMetrics;
    endTimeMs?: number;
    minSecondsToSave?: number;
  }
): WorkspaceStoreData {
  if (!prev.activeTimer) return prev;
  const endMs =
    typeof options?.endTimeMs === 'number' && Number.isFinite(options.endTimeMs)
      ? options.endTimeMs
      : Date.now();
  const nowIso = new Date(endMs).toISOString();
  const rawSecs = computeElapsedSecondsAt(prev.activeTimer, endMs);
  const minSecondsToSave = options?.minSecondsToSave ?? 1;

  let nextProjects = prev.projects;
  let nextClients = prev.clients;
  let nextEntries = prev.timeEntries;

  const shouldSaveEntry = rawSecs >= minSecondsToSave;

  if (shouldSaveEntry) {
    const totalSecs = Math.max(1, rawSecs);
    let resolvedProjectId =
      options?.overrideProjectId ||
      prev.activeTimer.projectId ||
      prev.projects.find((p) => !isProjectLockedForTracking(p, prev.clients))?.id ||
      prev.projects[0]?.id ||
      '';

    if (!resolvedProjectId) {
      resolvedProjectId = createValidId('proj');
      let personalClient = prev.clients.find(
        (c) => c.name.toLowerCase() === 'personal'
      );
      if (!personalClient) {
        personalClient = {
          id: createValidId('client'),
          userId: LOCAL_USER_ID,
          name: 'Personal',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextClients = sortClients([...prev.clients, personalClient]);
      }
      const defaultProj: Project = {
        id: resolvedProjectId,
        userId: LOCAL_USER_ID,
        name: 'General Work',
        client: personalClient.name,
        clientId: personalClient.id,
        color: '#2563EB',
        billingType: 'hourly',
        hourlyRate: prev.settings.defaultHourlyRate,
        fixedAmount: 0,
        budgetHours: 40,
        deadline: '',
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      nextProjects = sortProjects([...prev.projects, defaultProj]);
    }

    const endDate = new Date(endMs);
    const startDate = new Date(endMs - totalSecs * 1000);
    const mergedActivity = cleanActivityMetrics(
      mergeActivityMetrics(prev.activeTimer.activity, options?.flushedActivity)
    );
    const finalizedActivity = finalizeActivityWithConcentration(mergedActivity, totalSecs);

    const newEntry: TimeEntry = {
      id: createValidId('entry'),
      userId: LOCAL_USER_ID,
      projectId: resolvedProjectId,
      taskId: prev.activeTimer.taskId || '',
      ...(prev.activeTimer.subTaskId ? { subTaskId: prev.activeTimer.subTaskId } : {}),
      description: prev.activeTimer.description || 'Focused work session',
      workType: prev.activeTimer.workType,
      billable: prev.activeTimer.billable,
      dateKey: toDateKey(endDate),
      startTime: startDate.toISOString(),
      endTime: endDate.toISOString(),
      durationSeconds: clampNumber(
        Math.round(totalSecs),
        FIELD_LIMITS.MIN_DURATION_SECONDS,
        FIELD_LIMITS.MAX_DURATION_SECONDS
      ),
      deviceId: getCurrentDeviceId(),
      activity: finalizedActivity,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    nextProjects = nextProjects.map((p) =>
      p.id === resolvedProjectId ? { ...p, lastActivityAt: nowIso } : p
    );
    nextEntries = [newEntry, ...prev.timeEntries].sort((a, b) =>
      b.startTime.localeCompare(a.startTime)
    );
  }

  const nextTasks =
    prev.settings.autoCompleteArchiveMiscTasksEnabled !== false && prev.activeTimer.taskId
      ? completeAndArchiveSingleMiscTask(
          prev.tasks,
          nextProjects,
          prev.activeTimer.taskId,
          nowIso
        )
      : prev.tasks;

  return {
    ...prev,
    clients: nextClients,
    projects: nextProjects,
    tasks: nextTasks,
    timeEntries: nextEntries,
    activeTimer: null,
  };
}

function loadAndSanitizeInitialWorkspaceStore(): WorkspaceStoreData {
  const initial = loadWorkspaceFromStorage();
  if (!initial.activeTimer) {
    clearStoredActiveTimerHeartbeat();
    return initial;
  }

  // Device-local policy: any timer still open when the app starts must have been
  // interrupted by an unexpected close/crash; stop & save it up to its last heartbeat.
  const nowMs = Date.now();
  const heartbeatMs = getStoredActiveTimerHeartbeatMs();
  const recoveryEndMs = initial.activeTimer.isPaused
    ? nowMs
    : heartbeatMs && heartbeatMs >= initial.activeTimer.startedAtMs
      ? Math.min(nowMs, heartbeatMs)
      : Math.min(nowMs, initial.activeTimer.startedAtMs + 1000);

  const recovered = finalizeActiveTimerInState(initial, {
    endTimeMs: recoveryEndMs,
    minSecondsToSave: 1,
  });
  saveWorkspaceToStorage(recovered);
  clearStoredActiveTimerHeartbeat();
  if (recovered.timeEntries.length > initial.timeEntries.length) {
    saveStoredFirestorePendingSync(true);
  }
  return recovered;
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<WorkspaceStoreData>(() =>
    loadAndSanitizeInitialWorkspaceStore()
  );
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    computeElapsedSeconds(store.activeTimer)
  );
  const [liveActivity, setLiveActivity] = useState<ActivityMetrics>(
    () => store.activeTimer?.activity ?? createEmptyActivityMetrics()
  );
  const pendingActivityRef = useRef<ActivityMetrics>(createEmptyActivityMetrics());
  const lastInputAtMsRef = useRef<number>(0);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const lastMoveSampleMsRef = useRef<number>(0);
  const webBucketStartMsRef = useRef<number>(0);
  const webBucketHasInputRef = useRef<boolean>(false);
  const desktopGlobalClicksKeysRef = useRef<boolean>(false);
  const desktopMouseActiveRef = useRef<boolean>(false);
  const desktopBucketsActiveRef = useRef<boolean>(false);
  const [telemetryMode, setTelemetryMode] = useState<'global' | 'window'>(() =>
    typeof window !== 'undefined' && window.cadenceDesktop?.isDesktop ? 'global' : 'window'
  );
  const fastCloudPushRef = useRef<boolean>(false);
  const [activeReminder, setActiveReminder] = useState<ActiveReminder | null>(null);
  const [syncingJson, setSyncingJson] = useState(false);
  const [deviceId, setDeviceId] = useState<string>(() => getCurrentDeviceId());
  const [livePowerTelemetry, setLivePowerTelemetry] =
    useState<CadenceDesktopPowerTelemetry | null>(null);
  const [aiMemoryRevision, setAiMemoryRevision] = useState(0);
  const [lastAutoSelectedProject, setLastAutoSelectedProject] = useState<{
    projectId: string;
    nonce: number;
  } | null>(null);
  const [autoTrackerStatus, setAutoTrackerStatus] = useState<AutoTrackerLiveStatus>(() => ({
    enabled: store.settings.autoDisplayTrackingEnabled !== false,
    mode:
      store.settings.autoDisplayTrackingEnabled !== false
        ? 'waiting'
        : 'off',
    projectId: null,
    projectName: '',
    taskTitle: '',
    matchedWindowTitle: '',
    matchedKeyword: '',
    pendingProjectName: null,
    pendingSwitchRemainingSec: 0,
    idleSeconds: 0,
  }));
  const pendingSwitchRef = useRef<{
    pendingKey: string;
    pendingTarget: string;
    pendingSinceTimestamp: number;
    targetDisplayName: string;
    matchedWindowTitle: string;
    matchedKeyword: string;
    isMiscFallback: boolean;
  } | null>(null);
  const autoTrackerIsIdleRef = useRef(false);
  const storeRef = useRef<WorkspaceStoreData>(store);
  storeRef.current = store;
  const syncInFlightRef = useRef(false);
  const pendingAutoSyncRef = useRef(false);
  const suppressAutoSyncRef = useRef(false);
  const hasMountedAutoSyncRef = useRef(false);
  const lastHandledAiRevRef = useRef(0);
  const lastFocusSyncMsRef = useRef(0);
  const webFileHandleRef = useRef<WebFileSystemFileHandle | null>(null);
  const focusNotifiedSessionRef = useRef<string | null>(null);
  const lastIntervalMarkerRef = useRef<{ sessionId: string; step: number }>({
    sessionId: '',
    step: 0,
  });
  // Per-module dirty flags so timer ticks only write monthly-logs/logs-YYYY-MM.json
  const isCoreDirtyRef = useRef(false);
  const dirtyMonthsRef = useRef<Set<string>>(new Set());
  const dirtyAiYearsRef = useRef<Set<string>>(new Set());
  const loadedHistoricalMonthsRef = useRef<Set<string>>(new Set());
  const loadedHistoricalAiYearsRef = useRef<Set<string>>(new Set());
  const prevCoreFingerprintRef = useRef<string | null>(null);
  const prevTimeByMonthRef = useRef<Map<string, string> | null>(null);
  const hasCheckedLegacyMigrationRef = useRef<string>('');
  const [migratedLegacyFileName, setMigratedLegacyFileName] = useState<string | null>(null);

  // Firebase Auth & Firestore Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firestoreSyncStatus, setFirestoreSyncStatus] = useState<
    'idle' | 'syncing' | 'synced' | 'offline' | 'error'
  >('idle');
  const [firestoreLastSyncedAt, setFirestoreLastSyncedAt] = useState<string | null>(null);
  const [firestoreSyncError, setFirestoreSyncError] = useState<string | null>(null);
  const [firestoreAutoSyncEnabled, setFirestoreAutoSyncEnabledState] = useState<boolean>(() =>
    getStoredFirestoreAutoSyncEnabled()
  );
  const [firestorePendingSync, setFirestorePendingSyncState] = useState<boolean>(() =>
    getStoredFirestorePendingSync()
  );
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [firestoreHydratedUid, setFirestoreHydratedUid] = useState<string | null>(null);
  const firestoreRemoteIndexRef = useRef<FirestoreRemoteIndex>(createEmptyRemoteIndex());
  const firestoreHydratedUidRef = useRef<string | null>(null);
  const firestoreSyncInFlightRef = useRef(false);
  const applyingRemoteFirestoreRef = useRef(false);
  const lastPushedCloudFingerprintRef = useRef<string>('');
  const pendingCloudPushRetryRef = useRef(false);
  const firestorePendingSyncRef = useRef<boolean>(firestorePendingSync);
  firestorePendingSyncRef.current = firestorePendingSync;
  const isBrowserOnlineRef = useRef<boolean>(isBrowserOnline);
  isBrowserOnlineRef.current = isBrowserOnline;

  const setFirestorePendingSync = useCallback((pending: boolean) => {
    firestorePendingSyncRef.current = pending;
    setFirestorePendingSyncState(pending);
    saveStoredFirestorePendingSync(pending);
  }, []);

  const formatFirestoreErrorMessage = useCallback((err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes('Free daily') && raw.includes('free tier database')) {
      return `Firestore daily free-tier quota exceeded (resets midnight Pacific). Upgrade at https://console.firebase.google.com/project/${firebaseProjectId}/firestore/databases/${firestoreDatabaseId}/data?openUpgradeDialog=true`;
    }
    if (raw.toLowerCase().includes('quota exceeded') || raw.includes('resource-exhausted')) {
      return 'Firestore daily quota exceeded. Quota resets midnight Pacific.';
    }
    if (raw.includes('unauthorized-domain')) {
      return `Add "${window.location.hostname}" under Authorized domains in Firebase Console to sign in from this URL.`;
    }
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        return `${parsed.operationType || 'sync'} ${parsed.path || ''}: ${parsed.error}`.trim();
      }
    } catch {
      // plain string error
    }
    return raw || 'Firestore sync failed.';
  }, []);

  // Auth Readiness Gate (only run Firestore operations once auth is ready & email is verified)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseAuthReady(true);
      if (!user) {
        firestoreHydratedUidRef.current = null;
        firestoreRemoteIndexRef.current = createEmptyRemoteIndex();
        setFirestoreSyncStatus('idle');
        setFirestoreSyncError(null);
      }
    });
    return unsubscribe;
  }, []);

  // Hydrate desktop deviceId + subscribe to async 5-second power telemetry (Laptop vs Desktop PC)
  useEffect(() => {
    const desktop = window.cadenceDesktop;
    if (!desktop) return;

    if (desktop.deviceId && desktop.deviceId.trim()) {
      setDeviceId(desktop.deviceId.trim());
    }

    if (desktop.getDeviceInfo) {
      void desktop
        .getDeviceInfo()
        .then((info) => {
          if (info?.deviceId) setDeviceId(info.deviceId);
          if (info?.latestPower) setLivePowerTelemetry(info.latestPower);
        })
        .catch(() => {
          // Ignore non-fatal IPC error
        });
    }

    const unsubPower = desktop.onPowerTelemetry?.((telemetry) => {
      if (telemetry?.deviceId) {
        setDeviceId(telemetry.deviceId);
      }
      setLivePowerTelemetry(telemetry);
      recordPowerTelemetrySample(telemetry);
    });

    return () => {
      unsubPower?.();
    };
  }, []);

  // Push configurable Desktop Base/Max Wattage profile to Electron main process whenever settings change
  useEffect(() => {
    const desktopIdleWatts = clampNumber(
      Math.round(Number(store.settings.desktopIdleWatts ?? DEFAULT_DESKTOP_IDLE_WATTS)),
      5,
      1000
    );
    const desktopMaxWatts = Math.max(
      desktopIdleWatts + 5,
      clampNumber(
        Math.round(Number(store.settings.desktopMaxWatts ?? DEFAULT_DESKTOP_MAX_WATTS)),
        15,
        2500
      )
    );
    window.cadenceDesktop?.setPowerProfile?.({
      desktopIdleWatts,
      desktopMaxWatts,
    });
  }, [store.settings.desktopIdleWatts, store.settings.desktopMaxWatts]);

  const consumePendingActivity = useCallback((closePartialBucket = true): ActivityMetrics => {
    const useLocalBuckets = !desktopBucketsActiveRef.current;
    if (closePartialBucket && webBucketStartMsRef.current > 0) {
      const elapsedMs = Date.now() - webBucketStartMsRef.current;
      const bucketMs = CONCENTRATION_BUCKET_SECONDS * 1000;
      if (useLocalBuckets && elapsedMs >= bucketMs) {
        const completed = Math.floor(elapsedMs / bucketMs);
        pendingActivityRef.current.totalBuckets =
          (pendingActivityRef.current.totalBuckets ?? 0) + completed;
        if (webBucketHasInputRef.current) {
          pendingActivityRef.current.activeBuckets =
            (pendingActivityRef.current.activeBuckets ?? 0) + 1;
        }
      } else if (elapsedMs >= 1000 || webBucketHasInputRef.current) {
        // Close the final partial 15s bucket immediately on pause/stop/switch so IPC timing never drops it
        pendingActivityRef.current.totalBuckets =
          (pendingActivityRef.current.totalBuckets ?? 0) + 1;
        if (webBucketHasInputRef.current) {
          pendingActivityRef.current.activeBuckets =
            (pendingActivityRef.current.activeBuckets ?? 0) + 1;
        }
      }
      webBucketStartMsRef.current = 0;
      webBucketHasInputRef.current = false;
    }
    const pending = { ...pendingActivityRef.current };
    pendingActivityRef.current = createEmptyActivityMetrics();
    return pending;
  }, []);

  const mergeActivity = mergeActivityMetrics;

  const updateLiveActivityIfChanged = useCallback(
    (base: ActivityMetrics | undefined, pending: ActivityMetrics) => {
      const next = mergeActivity(base, pending);
      setLiveActivity((prev) => {
        if (
          prev.mouseMoves === next.mouseMoves &&
          prev.mouseDistancePx === next.mouseDistancePx &&
          prev.mouseClicks === next.mouseClicks &&
          prev.keyPresses === next.keyPresses &&
          prev.activeSeconds === next.activeSeconds &&
          (prev.activeBuckets ?? 0) === (next.activeBuckets ?? 0) &&
          (prev.totalBuckets ?? 0) === (next.totalBuckets ?? 0)
        ) {
          return prev;
        }
        return next;
      });
    },
    [mergeActivity]
  );

  const dismissReminder = useCallback(() => {
    setActiveReminder(null);
  }, []);

  // Persist changes to localStorage
  useEffect(() => {
    saveWorkspaceToStorage(store);
  }, [store]);

  // Cross-tab synchronization via storage events
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as Partial<WorkspaceStoreData>;
          setStore(normalizeWorkspaceData(parsed));
        } catch {
          // Ignore malformed storage events
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Live 1-second timer ticker (kept stable on activeTimer id/pause/start so intervals never churn)
  useEffect(() => {
    const timer = storeRef.current.activeTimer;
    if (!timer) {
      setElapsedSeconds(0);
      setLiveActivity(createEmptyActivityMetrics());
      pendingActivityRef.current = createEmptyActivityMetrics();
      lastMousePosRef.current = null;
      webBucketStartMsRef.current = 0;
      webBucketHasInputRef.current = false;
      desktopBucketsActiveRef.current = false;
      return;
    }
    setElapsedSeconds(computeElapsedSeconds(timer));
    updateLiveActivityIfChanged(timer.activity, pendingActivityRef.current);
    if (timer.isPaused) {
      webBucketStartMsRef.current = 0;
      webBucketHasInputRef.current = false;
      return;
    }

    if (webBucketStartMsRef.current === 0) {
      webBucketStartMsRef.current = Date.now();
      webBucketHasInputRef.current = false;
    }

    let tickCount = 0;
    const interval = window.setInterval(() => {
      const currentTimer = storeRef.current.activeTimer;
      if (!currentTimer || currentTimer.isPaused) return;
      const nowMs = Date.now();
      tickCount += 1;
      setElapsedSeconds(computeElapsedSeconds(currentTimer));

      // Roll local 15-second concentration buckets & active seconds whenever desktop global buckets aren't driving them
      if (!desktopBucketsActiveRef.current) {
        if (!desktopMouseActiveRef.current && nowMs - lastInputAtMsRef.current <= 5000) {
          pendingActivityRef.current.activeSeconds += 1;
        }
        if (webBucketStartMsRef.current === 0) {
          webBucketStartMsRef.current = nowMs;
        } else {
          const bucketMs = CONCENTRATION_BUCKET_SECONDS * 1000;
          const elapsedBucketMs = nowMs - webBucketStartMsRef.current;
          if (elapsedBucketMs >= bucketMs) {
            const completed = Math.floor(elapsedBucketMs / bucketMs);
            pendingActivityRef.current.totalBuckets =
              (pendingActivityRef.current.totalBuckets ?? 0) + completed;
            if (webBucketHasInputRef.current) {
              pendingActivityRef.current.activeBuckets =
                (pendingActivityRef.current.activeBuckets ?? 0) + 1;
            }
            webBucketStartMsRef.current += completed * bucketMs;
            webBucketHasInputRef.current = false;
          }
        }
      }

      // Push liveActivity snapshot to React UI at most every 2 seconds (and only if values actually changed)
      if (tickCount % 2 === 0) {
        updateLiveActivityIfChanged(currentTimer.activity, pendingActivityRef.current);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [
    store.activeTimer?.id,
    store.activeTimer?.isPaused,
    store.activeTimer?.startedAtMs,
    store.activeTimer?.accumulatedSeconds,
    updateLiveActivityIfChanged,
  ]);

  // Privacy-safe input activity listeners (counts & 15s activity buckets only; never logs keys/content)
  // Pending counts stay strictly in memory (zero per-second setStore / localStorage / Firestore writes)
  // and flush cleanly on pause, stop, switch, or app close.
  useEffect(() => {
    const isRunning = Boolean(store.activeTimer && !store.activeTimer.isPaused);
    if (!isRunning) {
      desktopGlobalClicksKeysRef.current = false;
      desktopMouseActiveRef.current = false;
      desktopBucketsActiveRef.current = false;
      setTelemetryMode(
        typeof window !== 'undefined' && window.cadenceDesktop?.isDesktop ? 'global' : 'window'
      );
      return;
    }

    const isDesktopApp = Boolean(window.cadenceDesktop?.onActivityDelta);
    desktopGlobalClicksKeysRef.current = false;
    desktopMouseActiveRef.current = false;
    desktopBucketsActiveRef.current = false;
    setTelemetryMode(isDesktopApp ? 'global' : 'window');

    const handleMouseMove = (e: MouseEvent) => {
      // Once Electron main confirms global multi-display cursor tracking, let it own mouse moves with zero double-counting
      if (isDesktopApp && desktopMouseActiveRef.current) return;
      const now = Date.now();
      const prev = lastMousePosRef.current;
      if (prev) {
        const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
        if (dist >= 4) {
          pendingActivityRef.current.mouseDistancePx += Math.round(dist);
          if (now - lastMoveSampleMsRef.current >= 150) {
            pendingActivityRef.current.mouseMoves += 1;
            lastMoveSampleMsRef.current = now;
          }
          webBucketHasInputRef.current = true;
          lastInputAtMsRef.current = now;
          lastMousePosRef.current = { x: e.clientX, y: e.clientY };
        }
      } else {
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      }
    };

    const handleWheel = () => {
      if (isDesktopApp && desktopMouseActiveRef.current) return;
      const now = Date.now();
      if (now - lastMoveSampleMsRef.current >= 200) {
        pendingActivityRef.current.mouseMoves += 1;
        lastMoveSampleMsRef.current = now;
      }
      webBucketHasInputRef.current = true;
      lastInputAtMsRef.current = now;
    };

    const handleMouseDown = () => {
      // Avoid double-counting once the desktop OS-wide multi-display counter is active
      if (isDesktopApp && desktopGlobalClicksKeysRef.current) return;
      pendingActivityRef.current.mouseClicks += 1;
      webBucketHasInputRef.current = true;
      lastInputAtMsRef.current = Date.now();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (isDesktopApp && desktopGlobalClicksKeysRef.current) return;
      pendingActivityRef.current.keyPresses += 1;
      webBucketHasInputRef.current = true;
      lastInputAtMsRef.current = Date.now();
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('mousedown', handleMouseDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown, { passive: true });

    const unsubscribeDesktop = window.cadenceDesktop?.onActivityDelta?.((delta) => {
      if (typeof delta.globalMouseActive === 'boolean') {
        desktopMouseActiveRef.current = delta.globalMouseActive;
      } else if ((delta.mouseMoves ?? 0) > 0 || (delta.mouseDistancePx ?? 0) > 0) {
        desktopMouseActiveRef.current = true;
      }

      if (typeof delta.globalClicksKeysActive === 'boolean') {
        desktopGlobalClicksKeysRef.current = delta.globalClicksKeysActive;
        setTelemetryMode(
          delta.globalClicksKeysActive || desktopMouseActiveRef.current ? 'global' : 'window'
        );
      } else if (desktopMouseActiveRef.current) {
        setTelemetryMode('global');
      }

      pendingActivityRef.current.mouseMoves += Math.max(0, Math.round(delta.mouseMoves || 0));
      pendingActivityRef.current.mouseDistancePx += Math.max(
        0,
        Math.round(delta.mouseDistancePx || 0)
      );
      pendingActivityRef.current.mouseClicks += Math.max(0, Math.round(delta.mouseClicks || 0));
      pendingActivityRef.current.keyPresses += Math.max(0, Math.round(delta.keyPresses || 0));
      pendingActivityRef.current.activeSeconds += Math.max(
        0,
        Math.round(delta.activeSeconds || 0)
      );
      if (typeof delta.activeBuckets === 'number' && delta.activeBuckets > 0) {
        pendingActivityRef.current.activeBuckets =
          (pendingActivityRef.current.activeBuckets ?? 0) + Math.round(delta.activeBuckets);
      }
      if (typeof delta.totalBuckets === 'number' && delta.totalBuckets > 0) {
        desktopBucketsActiveRef.current = true;
        webBucketStartMsRef.current = Date.now();
        webBucketHasInputRef.current = false;
        pendingActivityRef.current.totalBuckets =
          (pendingActivityRef.current.totalBuckets ?? 0) + Math.round(delta.totalBuckets);
      }
      if (
        delta.mouseMoves > 0 ||
        delta.mouseClicks > 0 ||
        delta.keyPresses > 0 ||
        delta.activeSeconds > 0
      ) {
        webBucketHasInputRef.current = true;
        lastInputAtMsRef.current = Date.now();
      }
    });

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      unsubscribeDesktop?.();
    };
  }, [store.activeTimer?.id, store.activeTimer?.isPaused]);

  // 1-Minute System-Wide Auto-Pause & Auto-Resume Timer (Electron powerMonitor IPC + web fallback)
  useEffect(() => {
    const autoPauseEnabled = store.settings.autoPauseIdleEnabled !== false;
    const hasTimer = Boolean(store.activeTimer);
    if (!hasTimer || !autoPauseEnabled) return;

    const triggerIdleAutoPause = (subtractSecs = 60) => {
      const flushedDelta = consumePendingActivity();
      setStore((prev) => {
        if (!prev.activeTimer || prev.activeTimer.isPaused) return prev;
        const rawTotal = computeElapsedSeconds(prev.activeTimer);
        const adjustedTotal = clampNumber(
          Math.max(0, rawTotal - subtractSecs),
          0,
          FIELD_LIMITS.MAX_DURATION_SECONDS
        );
        setElapsedSeconds(adjustedTotal);
        return {
          ...prev,
          activeTimer: {
            ...prev.activeTimer,
            isPaused: true,
            autoPausedIdle: true,
            accumulatedSeconds: adjustedTotal,
            activity: mergeActivity(prev.activeTimer.activity, flushedDelta),
            updatedAt: new Date().toISOString(),
          },
        };
      });
    };

    const triggerIdleAutoResume = () => {
      lastInputAtMsRef.current = Date.now();
      setStore((prev) => {
        if (!prev.activeTimer || !prev.activeTimer.isPaused || !prev.activeTimer.autoPausedIdle) {
          return prev;
        }
        return {
          ...prev,
          activeTimer: {
            ...prev.activeTimer,
            isPaused: false,
            autoPausedIdle: false,
            startedAtMs: Date.now(),
            updatedAt: new Date().toISOString(),
          },
        };
      });
    };

    // Always track direct in-app mouse, wheel, pointer, and keyboard interactions
    const handleRendererActivity = () => {
      lastInputAtMsRef.current = Date.now();
      const currentTimer = storeRef.current.activeTimer;
      if (currentTimer?.isPaused && currentTimer.autoPausedIdle) {
        triggerIdleAutoResume();
      }
    };

    window.addEventListener('mousemove', handleRendererActivity, { passive: true });
    window.addEventListener('pointermove', handleRendererActivity, { passive: true });
    window.addEventListener('mousedown', handleRendererActivity, { passive: true });
    window.addEventListener('keydown', handleRendererActivity, { passive: true });
    window.addEventListener('wheel', handleRendererActivity, { passive: true });
    window.addEventListener('touchstart', handleRendererActivity, { passive: true });

    // Electron desktop path: multi-signal system-wide idle (powerMonitor + cursor + global input)
    if (window.cadenceDesktop?.onSystemIdleChange) {
      const unsubIdle = window.cadenceDesktop.onSystemIdleChange((idleState) => {
        const currentTimer = storeRef.current.activeTimer;
        if (!currentTimer) return;
        const idleSecs = Math.max(0, Math.floor(Number(idleState?.idleSeconds) || 0));
        const isSystemLock = idleState?.reason === 'lock';

        if (!currentTimer.isPaused && idleSecs >= 60) {
          const nowMs = Date.now();
          const msSinceLocalInput =
            lastInputAtMsRef.current > 0 ? nowMs - lastInputAtMsRef.current : 60_000;
          const msSinceStarted = nowMs - currentTimer.startedAtMs;

          // Never falsely pause if local/activity-delta input or timer start/resume happened recently
          if (isSystemLock || (msSinceLocalInput >= 55_000 && msSinceStarted >= 55_000)) {
            triggerIdleAutoPause(isSystemLock ? 0 : 60);
          }
        } else if (currentTimer.isPaused && currentTimer.autoPausedIdle && idleSecs < 2) {
          triggerIdleAutoResume();
        }
      });
      return () => {
        unsubIdle();
        window.removeEventListener('mousemove', handleRendererActivity);
        window.removeEventListener('pointermove', handleRendererActivity);
        window.removeEventListener('mousedown', handleRendererActivity);
        window.removeEventListener('keydown', handleRendererActivity);
        window.removeEventListener('wheel', handleRendererActivity);
        window.removeEventListener('touchstart', handleRendererActivity);
      };
    }

    // Browser fallback path when running outside Electron desktop:
    // Browsers cannot observe mouse/keyboard activity in other apps or tabs when hidden,
    // so only auto-pause when Cadence is visible & focused and untouched for 60s.
    const handleVisibilityOrFocus = () => {
      if (!document.hidden) {
        lastInputAtMsRef.current = Date.now();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const webIdleInterval = window.setInterval(() => {
      const currentTimer = storeRef.current.activeTimer;
      if (!currentTimer || currentTimer.isPaused) return;
      // Do not falsely pause in web mode while the user is working in another app or tab
      if (document.hidden || !document.hasFocus()) {
        lastInputAtMsRef.current = Date.now();
        return;
      }
      if (lastInputAtMsRef.current === 0) {
        lastInputAtMsRef.current = Date.now();
        return;
      }
      const idleMs = Date.now() - lastInputAtMsRef.current;
      if (idleMs >= 60_000) {
        triggerIdleAutoPause(60);
      }
    }, 2000);

    return () => {
      window.removeEventListener('mousemove', handleRendererActivity);
      window.removeEventListener('pointermove', handleRendererActivity);
      window.removeEventListener('mousedown', handleRendererActivity);
      window.removeEventListener('keydown', handleRendererActivity);
      window.removeEventListener('wheel', handleRendererActivity);
      window.removeEventListener('touchstart', handleRendererActivity);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.clearInterval(webIdleInterval);
    };
  }, [Boolean(store.activeTimer), store.settings.autoPauseIdleEnabled, consumePendingActivity]);

  // Keep Electron display scanner aware of Auto Meeting Minutes preference
  useEffect(() => {
    const enabled = store.settings.autoMeetingMinutesEnabled !== false;
    window.cadenceDesktop?.setAutoMeetingMinutes?.(enabled);
  }, [store.settings.autoMeetingMinutesEnabled]);

  // Smart Full-Display Auto-Time Tracker (30s Switch Buffer + 1-Minute Idle Guard + Misc Fallback)
  useEffect(() => {
    const enabled = store.settings.autoDisplayTrackingEnabled !== false;
    window.cadenceDesktop?.setAutoDisplayTracking?.(enabled);

    if (!enabled) {
      pendingSwitchRef.current = null;
      setAutoTrackerStatus((prev) => ({
        ...prev,
        enabled: false,
        mode: 'off',
        pendingProjectName: null,
        pendingSwitchRemainingSec: 0,
      }));
      return;
    }

    const AUTO_SWITCH_BUFFER_MS = 30_000;

    const switchOrStartAutoTimer = (params: {
      targetProjectId: string;
      isMiscFallback: boolean;
      matchedWindowTitle: string;
      matchedKeyword: string;
    }) => {
      const flushedDelta = consumePendingActivity();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      let resolvedProjectName = params.isMiscFallback ? 'Misc' : '';
      let resolvedTaskTitle = '';

      setStore((prev) => {
        let nextClients = prev.clients;
        let nextProjects = prev.projects;
        let nextTasks = prev.tasks;
        let nextEntries = prev.timeEntries;

        // 1) Save the currently running session cleanly if >= 10s
        if (prev.activeTimer) {
          const currentSecs = computeElapsedSeconds(prev.activeTimer);
          if (currentSecs >= 10 && prev.activeTimer.projectId) {
            const endDate = new Date(nowMs);
            const startDate = new Date(nowMs - currentSecs * 1000);
            const mergedActivity = cleanActivityMetrics(
              mergeActivity(prev.activeTimer.activity, flushedDelta)
            );
            const finalizedActivity = finalizeActivityWithConcentration(mergedActivity, currentSecs);
            const savedEntry: TimeEntry = {
              id: createValidId('entry'),
              userId: LOCAL_USER_ID,
              projectId: prev.activeTimer.projectId,
              taskId: prev.activeTimer.taskId || '',
              ...(prev.activeTimer.subTaskId ? { subTaskId: prev.activeTimer.subTaskId } : {}),
              description: prev.activeTimer.description || 'Focused work session',
              workType: prev.activeTimer.workType,
              billable: prev.activeTimer.billable,
              dateKey: toDateKey(endDate),
              startTime: startDate.toISOString(),
              endTime: endDate.toISOString(),
              durationSeconds: clampNumber(
                Math.round(currentSecs),
                FIELD_LIMITS.MIN_DURATION_SECONDS,
                FIELD_LIMITS.MAX_DURATION_SECONDS
              ),
              deviceId: getCurrentDeviceId(),
              activity: finalizedActivity,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextEntries = [savedEntry, ...prev.timeEntries].sort((a, b) =>
              b.startTime.localeCompare(a.startTime)
            );
          }
        }

        // 2) Resolve target project & task
        let targetProjectId = params.targetProjectId;
        let targetTaskId = '';
        let targetDescription = '';
        let targetBillable = false;
        let targetWorkType: ActiveTimer['workType'] = 'deep_work';

        if (params.isMiscFallback || targetProjectId === SYSTEM_MISC_PROJECT_ID) {
          targetProjectId = SYSTEM_MISC_PROJECT_ID;
          resolvedProjectName = 'Misc';
          targetWorkType = 'admin';
          targetBillable = false;

          // Ensure deterministic system Misc client & project exist
          let miscClient = nextClients.find((c) => c.id === SYSTEM_MISC_CLIENT_ID);
          if (!miscClient) {
            miscClient = {
              id: SYSTEM_MISC_CLIENT_ID,
              userId: LOCAL_USER_ID,
              name: 'System',
              sortOrder: 9999,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextClients = sortClients([...nextClients, miscClient]);
          }
          let miscProject = nextProjects.find((p) => p.id === SYSTEM_MISC_PROJECT_ID);
          if (!miscProject) {
            miscProject = {
              id: SYSTEM_MISC_PROJECT_ID,
              userId: LOCAL_USER_ID,
              name: 'Misc',
              client: miscClient.name,
              clientId: miscClient.id,
              color: '#64748B',
              billingType: 'hourly',
              hourlyRate: 0,
              fixedAmount: 0,
              budgetHours: 0,
              isSystemMisc: true,
              deadline: '',
              status: 'active',
              lastActivityAt: nowIso,
              sortOrder: 9999,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextProjects = sortProjects([...nextProjects, miscProject]);
          } else {
            nextProjects = nextProjects.map((p) =>
              p.id === SYSTEM_MISC_PROJECT_ID
                ? { ...p, status: 'active', isSystemMisc: true, lastActivityAt: nowIso, updatedAt: nowIso }
                : p
            );
          }

          // Automatically create (or reuse an active / same-day) task named after the tracked tab/window
          const miscTaskTitle = resolveMiscTaskTitle(params.matchedWindowTitle);
          const todayKey = toDateKey(new Date(nowMs));
          let chosenMiscTask = nextTasks.find(
            (t) =>
              t.projectId === SYSTEM_MISC_PROJECT_ID &&
              !t.archived &&
              t.status !== 'done' &&
              t.title.trim().toLowerCase() === miscTaskTitle.toLowerCase()
          );

          if (!chosenMiscTask && prev.settings.autoCompleteArchiveMiscTasksEnabled !== false) {
            const sameDayArchivedMisc = nextTasks.find((t) => {
              if (t.projectId !== SYSTEM_MISC_PROJECT_ID) return false;
              if (t.title.trim().toLowerCase() !== miscTaskTitle.toLowerCase()) return false;
              const ts = t.createdAt || t.updatedAt;
              if (!ts) return false;
              const d = new Date(ts);
              return !Number.isNaN(d.getTime()) && toDateKey(d) === todayKey;
            });
            if (sameDayArchivedMisc) {
              chosenMiscTask = {
                ...sameDayArchivedMisc,
                status: 'in_progress' as TaskStatus,
                archived: false,
                updatedAt: nowIso,
              };
              nextTasks = nextTasks.map((t) =>
                t.id === sameDayArchivedMisc.id ? chosenMiscTask! : t
              );
            }
          }

          if (!chosenMiscTask) {
            const existingOrders = nextTasks
              .filter((t) => t.projectId === SYSTEM_MISC_PROJECT_ID)
              .map((t) => t.sortOrder)
              .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
            const newMiscTask: Task = {
              id: createValidId('task'),
              userId: LOCAL_USER_ID,
              projectId: SYSTEM_MISC_PROJECT_ID,
              title: miscTaskTitle,
              notes: 'Automatically created by Smart Display Auto-Tracker for Misc activity.',
              priority: 'low',
              status: 'in_progress',
              estimatedMinutes: 0,
              billable: false,
              dueDate: '',
              completedAt: '',
              sortOrder: existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : 0,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextTasks = [...nextTasks, newMiscTask];
            chosenMiscTask = newMiscTask;
          } else if (chosenMiscTask.status === 'todo') {
            nextTasks = nextTasks.map((t) =>
              t.id === chosenMiscTask!.id
                ? { ...t, status: 'in_progress' as TaskStatus, updatedAt: nowIso }
                : t
            );
          }

          targetTaskId = chosenMiscTask.id;
          resolvedTaskTitle = chosenMiscTask.title;
          targetDescription = chosenMiscTask.title;
        } else {
          const matchedProj = nextProjects.find(
            (p) => p.id === targetProjectId && !isProjectLockedForTracking(p, nextClients)
          );
          if (!matchedProj) return prev;
          resolvedProjectName = matchedProj.name;

          // Pick the FIRST incomplete non-archived To-Do item in this project
          let chosenTask = findFirstIncompleteTask(matchedProj.id, nextTasks);

          // If all To-Dos are completed or empty, automatically create/use "General Project Work"
          if (!chosenTask) {
            const existingGeneral = nextTasks.find(
              (t) =>
                t.projectId === matchedProj.id &&
                !t.archived &&
                t.status !== 'done' &&
                t.title.trim().toLowerCase() === GENERAL_PROJECT_WORK_TITLE.toLowerCase()
            );
            if (existingGeneral) {
              chosenTask = existingGeneral;
            } else {
              const existingOrders = nextTasks
                .filter((t) => t.projectId === matchedProj.id)
                .map((t) => t.sortOrder)
                .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
              const newGeneralTask: Task = {
                id: createValidId('task'),
                userId: LOCAL_USER_ID,
                projectId: matchedProj.id,
                title: GENERAL_PROJECT_WORK_TITLE,
                notes: 'Automatically created by Smart Display Auto-Tracker.',
                priority: 'medium',
                status: 'in_progress',
                estimatedMinutes: 0,
                billable: true,
                dueDate: '',
                completedAt: '',
                sortOrder: existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : 0,
                createdAt: nowIso,
                updatedAt: nowIso,
              };
              nextTasks = [...nextTasks, newGeneralTask];
              chosenTask = newGeneralTask;
            }
          } else if (chosenTask.status === 'todo') {
            nextTasks = nextTasks.map((t) =>
              t.id === chosenTask!.id
                ? { ...t, status: 'in_progress' as TaskStatus, updatedAt: nowIso }
                : t
            );
          }

          targetTaskId = chosenTask.id;
          resolvedTaskTitle = chosenTask.title;
          targetDescription = chosenTask.title;
          targetBillable = chosenTask.billable !== false;
          targetWorkType = 'deep_work';

          nextProjects = nextProjects.map((p) =>
            p.id === matchedProj.id ? { ...p, lastActivityAt: nowIso, updatedAt: nowIso } : p
          );
        }

        if (
          prev.settings.autoCompleteArchiveMiscTasksEnabled !== false &&
          prev.activeTimer?.taskId &&
          prev.activeTimer.taskId !== targetTaskId
        ) {
          nextTasks = completeAndArchiveSingleMiscTask(
            nextTasks,
            nextProjects,
            prev.activeTimer.taskId,
            nowIso
          );
        }

        const nextTimer: ActiveTimer = {
          id: LOCAL_USER_ID,
          userId: LOCAL_USER_ID,
          projectId: targetProjectId,
          taskId: targetTaskId,
          description: cleanText(targetDescription, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
          workType: targetWorkType,
          billable: targetBillable,
          mode: 'stopwatch',
          isPaused: false,
          autoPausedIdle: false,
          autoTracked: true,
          startedAtMs: nowMs,
          accumulatedSeconds: 0,
          activity: createEmptyActivityMetrics(),
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        return {
          ...prev,
          clients: nextClients,
          projects: nextProjects,
          tasks: nextTasks,
          timeEntries: nextEntries,
          activeTimer: nextTimer,
        };
      });

      if (!params.isMiscFallback && params.targetProjectId !== SYSTEM_MISC_PROJECT_ID) {
        setLastAutoSelectedProject({
          projectId: params.targetProjectId,
          nonce: Date.now(),
        });
      }

      setAutoTrackerStatus({
        enabled: true,
        mode: params.isMiscFallback ? 'tracking_misc' : 'tracking_project',
        projectId: params.targetProjectId,
        projectName: resolvedProjectName || (params.isMiscFallback ? 'Misc' : 'Project'),
        taskTitle: resolvedTaskTitle,
        matchedWindowTitle: params.matchedWindowTitle,
        matchedKeyword: params.matchedKeyword,
        pendingProjectName: null,
        pendingSwitchRemainingSec: 0,
        idleSeconds: 0,
      });
    };

    if (!window.cadenceDesktop?.onDisplayContext) {
      // Web preview fallback: reflect active timer state cleanly in header pill
      const timer = storeRef.current.activeTimer;
      const proj = timer
        ? storeRef.current.projects.find((p) => p.id === timer.projectId)
        : undefined;
      const task = timer?.taskId
        ? storeRef.current.tasks.find((t) => t.id === timer.taskId)
        : undefined;
      setAutoTrackerStatus({
        enabled: true,
        mode: timer?.autoPausedIdle
          ? 'idle_paused'
          : timer
            ? proj?.isSystemMisc
              ? 'tracking_misc'
              : 'tracking_project'
            : 'waiting',
        projectId: timer?.projectId || null,
        projectName: proj?.name || '',
        taskTitle: task?.title || timer?.description || '',
        matchedWindowTitle: '',
        matchedKeyword: '',
        pendingProjectName: null,
        pendingSwitchRemainingSec: 0,
        idleSeconds: 0,
      });
      return;
    }

    const unsubDisplay = window.cadenceDesktop.onDisplayContext((ctx) => {
      const currentStore = storeRef.current;
      const idleSecs = Math.max(0, Math.floor(Number(ctx.idleSeconds) || 0));
      const nowMs = Date.now();
      const activeTimer = currentStore.activeTimer;

      // Configurable Idle Guard (default 60s)
      const idleThresholdSec = clampNumber(
        Math.round(Number(currentStore.settings.autoTrackIdleThresholdSeconds ?? 60)),
        30,
        600
      );
      const idleThresholdMs = idleThresholdSec * 1000;
      const idleGuardMinMs = Math.max(5_000, idleThresholdMs - 5_000);
      if (idleSecs >= idleThresholdSec || (ctx.isIdle && idleThresholdSec <= 60)) {
        autoTrackerIsIdleRef.current = true;
        pendingSwitchRef.current = null;
        if (
          activeTimer &&
          !activeTimer.isPaused &&
          currentStore.settings.autoPauseIdleEnabled !== false
        ) {
          const msSinceLocalInput =
            lastInputAtMsRef.current > 0 ? nowMs - lastInputAtMsRef.current : idleThresholdMs;
          const msSinceStarted = nowMs - activeTimer.startedAtMs;
          if (msSinceLocalInput >= idleGuardMinMs && msSinceStarted >= idleGuardMinMs) {
            const flushedDelta = consumePendingActivity();
            setStore((prev) => {
              if (!prev.activeTimer || prev.activeTimer.isPaused) return prev;
              const rawTotal = computeElapsedSeconds(prev.activeTimer);
              const adjustedTotal = Math.max(0, rawTotal - idleThresholdSec);
              return {
                ...prev,
                activeTimer: {
                  ...prev.activeTimer,
                  isPaused: true,
                  autoPausedIdle: true,
                  accumulatedSeconds: clampNumber(
                    adjustedTotal,
                    0,
                    FIELD_LIMITS.MAX_DURATION_SECONDS
                  ),
                  activity: mergeActivity(prev.activeTimer.activity, flushedDelta),
                  updatedAt: new Date().toISOString(),
                },
              };
            });
          }
        }
        const proj = activeTimer
          ? currentStore.projects.find((p) => p.id === activeTimer.projectId)
          : undefined;
        const task = activeTimer?.taskId
          ? currentStore.tasks.find((t) => t.id === activeTimer.taskId)
          : undefined;
        setAutoTrackerStatus({
          enabled: true,
          mode: 'idle_paused',
          projectId: activeTimer?.projectId || null,
          projectName: proj?.name || '',
          taskTitle: task?.title || activeTimer?.description || '',
          matchedWindowTitle: ctx.focusedWindow?.title || '',
          matchedKeyword: '',
          pendingProjectName: null,
          pendingSwitchRemainingSec: 0,
          idleSeconds: idleSecs,
        });
        return;
      }

      autoTrackerIsIdleRef.current = false;

      // Immediately resume if paused by 1m idle detection and activity returned
      if (activeTimer?.isPaused && activeTimer.autoPausedIdle && idleSecs < 2) {
        lastInputAtMsRef.current = nowMs;
        setStore((prev) => {
          if (!prev.activeTimer || !prev.activeTimer.isPaused || !prev.activeTimer.autoPausedIdle) {
            return prev;
          }
          return {
            ...prev,
            activeTimer: {
              ...prev.activeTimer,
              isPaused: false,
              autoPausedIdle: false,
              startedAtMs: nowMs,
              updatedAt: new Date().toISOString(),
            },
          };
        });
      }

      // Respect manual pause: never hijack a timer the user intentionally paused
      if (activeTimer?.isPaused && !activeTimer.autoPausedIdle) {
        pendingSwitchRef.current = null;
        const proj = currentStore.projects.find((p) => p.id === activeTimer.projectId);
        const task = activeTimer.taskId
          ? currentStore.tasks.find((t) => t.id === activeTimer.taskId)
          : undefined;
        setAutoTrackerStatus({
          enabled: true,
          mode: 'manual',
          projectId: activeTimer.projectId || null,
          projectName: proj?.name || '',
          taskTitle: task?.title || activeTimer.description || '',
          matchedWindowTitle: ctx.focusedWindow?.title || '',
          matchedKeyword: '',
          pendingProjectName: null,
          pendingSwitchRemainingSec: 0,
          idleSeconds: idleSecs,
        });
        return;
      }

      // Match active foreground window FIRST, then fallback to visible non-minimized windows
      const match = matchDisplayToProject(ctx, currentStore.projects, currentStore.clients);
      const newTarget = match.projectId;
      const currentTarget = activeTimer?.projectId || null;
      const desiredMiscTitle = match.isMiscFallback
        ? resolveMiscTaskTitle(match.matchedWindowTitle)
        : '';
      const targetKey = match.isMiscFallback
        ? `${newTarget}::${desiredMiscTitle.toLowerCase()}`
        : newTarget;
      const matchedProjectObj = match.isMiscFallback
        ? null
        : currentStore.projects.find((p) => p.id === newTarget) || null;
      const targetDisplayName = match.isMiscFallback
        ? `Misc › ${desiredMiscTitle}`
        : matchedProjectObj?.name || 'Project';

      const currentTaskForActive = activeTimer?.taskId
        ? currentStore.tasks.find((t) => t.id === activeTimer.taskId)
        : undefined;
      const currentKey =
        currentTarget === null
          ? null
          : currentTarget === SYSTEM_MISC_PROJECT_ID
            ? `${SYSTEM_MISC_PROJECT_ID}::${(
                currentTaskForActive?.title || ''
              )
                .trim()
                .toLowerCase()}`
            : currentTarget;

      // Case A: Already tracking the exact detected target (and same Misc tab task) -> reset pendingTarget cleanly
      if (currentTarget !== null && currentKey === targetKey) {
        pendingSwitchRef.current = null;
        const currentProj = currentStore.projects.find((p) => p.id === currentTarget);

        setAutoTrackerStatus({
          enabled: true,
          mode: match.isMiscFallback ? 'tracking_misc' : 'tracking_project',
          projectId: currentTarget,
          projectName: currentProj?.name || (match.isMiscFallback ? 'Misc' : targetDisplayName),
          taskTitle:
            currentTaskForActive?.title ||
            (match.isMiscFallback ? desiredMiscTitle : activeTimer?.description || ''),
          matchedWindowTitle: match.matchedWindowTitle,
          matchedKeyword: match.matchedKeyword,
          pendingProjectName: null,
          pendingSwitchRemainingSec: 0,
          idleSeconds: idleSecs,
        });
        return;
      }

      // Case B: No active timer yet and an active project matched -> start immediately
      if (currentTarget === null && !match.isMiscFallback) {
        pendingSwitchRef.current = null;
        switchOrStartAutoTimer({
          targetProjectId: newTarget,
          isMiscFallback: false,
          matchedWindowTitle: match.matchedWindowTitle,
          matchedKeyword: match.matchedKeyword,
        });
        return;
      }

      // Case C: targetKey differs from currentKey -> clean 30-second switch buffer state machine
      if (
        !pendingSwitchRef.current ||
        pendingSwitchRef.current.pendingKey !== targetKey
      ) {
        pendingSwitchRef.current = {
          pendingKey: targetKey,
          pendingTarget: newTarget,
          pendingSinceTimestamp: nowMs,
          targetDisplayName,
          matchedWindowTitle: match.matchedWindowTitle,
          matchedKeyword: match.matchedKeyword,
          isMiscFallback: match.isMiscFallback,
        };
      } else {
        // Continuously on the same pendingKey: keep pendingSinceTimestamp intact
        pendingSwitchRef.current.targetDisplayName = targetDisplayName;
        pendingSwitchRef.current.matchedWindowTitle = match.matchedWindowTitle;
        pendingSwitchRef.current.matchedKeyword = match.matchedKeyword;
      }

      const configuredSwitchBufferMs =
        clampNumber(
          Math.round(Number(currentStore.settings.autoTrackSwitchBufferSeconds ?? 30)),
          5,
          180
        ) * 1000;
      const elapsedBufferMs = nowMs - pendingSwitchRef.current.pendingSinceTimestamp;
      if (elapsedBufferMs >= configuredSwitchBufferMs) {
        const ready = pendingSwitchRef.current;
        pendingSwitchRef.current = null;
        switchOrStartAutoTimer({
          targetProjectId: ready.pendingTarget,
          isMiscFallback: ready.isMiscFallback,
          matchedWindowTitle: ready.matchedWindowTitle,
          matchedKeyword: ready.matchedKeyword,
        });
      } else {
        const remainingSec = Math.max(
          1,
          Math.ceil((configuredSwitchBufferMs - elapsedBufferMs) / 1000)
        );
        const currentProj = currentTarget
          ? currentStore.projects.find((p) => p.id === currentTarget)
          : undefined;
        setAutoTrackerStatus({
          enabled: true,
          mode:
            currentTarget === null
              ? 'waiting'
              : currentProj?.isSystemMisc
                ? 'tracking_misc'
                : 'tracking_project',
          projectId: currentTarget,
          projectName: currentProj?.name || '',
          taskTitle:
            currentTaskForActive?.title ||
            (currentTarget === null ? '' : activeTimer?.description || ''),
          matchedWindowTitle: match.matchedWindowTitle,
          matchedKeyword: match.matchedKeyword,
          pendingProjectName: pendingSwitchRef.current.targetDisplayName,
          pendingSwitchRemainingSec: remainingSec,
          idleSeconds: idleSecs,
        });
      }
    });

    // Smooth 1-second countdown & exact 30s commit ticker while a switch buffer is active
    const switchCountdownInterval = window.setInterval(() => {
      const pending = pendingSwitchRef.current;
      if (!pending || autoTrackerIsIdleRef.current) return;

      const currentStore = storeRef.current;
      const activeTimer = currentStore.activeTimer;
      if (activeTimer?.isPaused && !activeTimer.autoPausedIdle) {
        pendingSwitchRef.current = null;
        return;
      }
      if (activeTimer) {
        const activeTask = activeTimer.taskId
          ? currentStore.tasks.find((t) => t.id === activeTimer.taskId)
          : undefined;
        const activeKey =
          activeTimer.projectId === SYSTEM_MISC_PROJECT_ID
            ? `${SYSTEM_MISC_PROJECT_ID}::${(activeTask?.title || '').trim().toLowerCase()}`
            : activeTimer.projectId;
        if (activeKey === pending.pendingKey) {
          pendingSwitchRef.current = null;
          return;
        }
      }

      const configuredSwitchBufferMs =
        clampNumber(
          Math.round(Number(currentStore.settings.autoTrackSwitchBufferSeconds ?? 30)),
          5,
          180
        ) * 1000;
      const elapsedBufferMs = Date.now() - pending.pendingSinceTimestamp;
      if (elapsedBufferMs >= configuredSwitchBufferMs) {
        pendingSwitchRef.current = null;
        switchOrStartAutoTimer({
          targetProjectId: pending.pendingTarget,
          isMiscFallback: pending.isMiscFallback,
          matchedWindowTitle: pending.matchedWindowTitle,
          matchedKeyword: pending.matchedKeyword,
        });
      } else {
        const remainingSec = Math.max(
          1,
          Math.ceil((configuredSwitchBufferMs - elapsedBufferMs) / 1000)
        );
        setAutoTrackerStatus((prev) =>
          prev.pendingProjectName === pending.targetDisplayName &&
          prev.pendingSwitchRemainingSec === remainingSec
            ? prev
            : {
                ...prev,
                pendingProjectName: pending.targetDisplayName,
                pendingSwitchRemainingSec: remainingSec,
              }
        );
      }
    }, 1000);

    return () => {
      unsubDisplay();
      window.clearInterval(switchCountdownInterval);
      pendingSwitchRef.current = null;
      autoTrackerIsIdleRef.current = false;
    };
  }, [store.settings.autoDisplayTrackingEnabled, consumePendingActivity]);

  // Auto-Complete & Archive for System > Misc tasks (runs on startup, toggle-on, and every 15 min when enabled)
  useEffect(() => {
    if (store.settings.autoCompleteArchiveMiscTasksEnabled === false) return;

    const runMiscAutoArchiveSweep = () => {
      setStore((prev) => {
        if (prev.settings.autoCompleteArchiveMiscTasksEnabled === false) return prev;
        const { tasks: nextTasks, archivedCount } = completeAndArchiveMiscTasks(
          prev.tasks,
          prev.projects,
          prev.activeTimer?.taskId
        );
        if (archivedCount === 0) return prev;
        return {
          ...prev,
          tasks: nextTasks,
        };
      });
    };

    runMiscAutoArchiveSweep();
    const interval = window.setInterval(runMiscAutoArchiveSweep, 15 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [store.settings.autoCompleteArchiveMiscTasksEnabled]);

  // Reflect live recording time in browser tab title and dynamic favicon
  useEffect(() => {
    const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');

    if (!store.activeTimer) {
      document.title = 'Cadence — Working Hours & Weekly Reports';
      if (iconLink) {
        iconLink.type = 'image/svg+xml';
        iconLink.href = './icon.svg';
      }
      return;
    }
    const hrs = Math.floor(elapsedSeconds / 3600);
    const mins = Math.floor((elapsedSeconds % 3600) / 60);
    const secs = elapsedSeconds % 60;
    const clock = [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
    const proj = store.projects.find((p) => p.id === store.activeTimer?.projectId);
    const label = store.activeTimer.description || proj?.name || 'Focus Session';
    document.title = store.activeTimer.isPaused
      ? `Paused ${clock} · ${label} — Cadence`
      : `● ${clock} · ${label} — Cadence`;

    if (iconLink) {
      const svg = store.activeTimer.isPaused
        ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#0F172A" stroke="#F59E0B" stroke-width="5"/><rect x="22" y="20" width="7" height="24" rx="2" fill="#FBBF24"/><rect x="35" y="20" width="7" height="24" rx="2" fill="#FBBF24"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#4ADE80" stop-opacity="1"/><stop offset="55%" stop-color="#22C55E" stop-opacity="0.95"/><stop offset="100%" stop-color="#22C55E" stop-opacity="0"/></radialGradient></defs><circle cx="32" cy="32" r="31" fill="url(#g)"/><circle cx="32" cy="32" r="18" fill="#16C458"/><circle cx="26" cy="26" r="5" fill="#DCFCE7" fill-opacity="0.75"/></svg>`;
      iconLink.type = 'image/svg+xml';
      iconLink.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }
  }, [store.activeTimer, store.projects, elapsedSeconds]);

  // Reminder sound & subtle alert watcher (25m Focus end + periodic interval)
  useEffect(() => {
    const timer = store.activeTimer;
    if (!timer || timer.isPaused) return;

    const sessionId = timer.createdAt || String(timer.startedAtMs);
    const proj = store.projects.find((p) => p.id === timer.projectId);
    const subtitle = timer.description || proj?.name || 'Focus session';

    const fireReminder = (title: string) => {
      const shouldPlaySound =
        store.settings.notificationSoundEnabled &&
        store.settings.notificationSoundPreset !== 'none' &&
        store.settings.notificationVolume > 0;
      if (shouldPlaySound) {
        playNotificationSound(
          store.settings.notificationSoundPreset,
          store.settings.notificationVolume
        );
      }
      void window.cadenceDesktop?.showDesktopNotification?.({
        title,
        body: subtitle,
        silent: true,
      });
      setActiveReminder({
        id: `${sessionId}_${Date.now()}`,
        title,
        subtitle,
      });
    };

    // 1) 25-minute Focus countdown completion
    if (
      timer.mode === 'focus_25' &&
      elapsedSeconds >= 25 * 60 &&
      focusNotifiedSessionRef.current !== sessionId
    ) {
      focusNotifiedSessionRef.current = sessionId;
      fireReminder('25m Focus session complete');
      return;
    }

    // 2) Optional periodic reminder interval while tracking
    const intervalMinutes = store.settings.reminderIntervalMinutes;
    if (intervalMinutes > 0 && elapsedSeconds >= intervalMinutes * 60) {
      const step = Math.floor(elapsedSeconds / (intervalMinutes * 60));
      const prev = lastIntervalMarkerRef.current;
      if (prev.sessionId !== sessionId || step > prev.step) {
        lastIntervalMarkerRef.current = { sessionId, step };
        const totalMins = step * intervalMinutes;
        fireReminder(`${totalMins}m reminder`);
      }
    }
  }, [
    store.activeTimer,
    store.projects,
    store.settings.notificationSoundEnabled,
    store.settings.notificationSoundPreset,
    store.settings.notificationVolume,
    store.settings.reminderIntervalMinutes,
    elapsedSeconds,
  ]);

  // Auto-dismiss reminder toast after 12 seconds
  useEffect(() => {
    if (!activeReminder) return;
    const timeout = window.setTimeout(() => setActiveReminder(null), 12000);
    return () => window.clearTimeout(timeout);
  }, [activeReminder]);

  // Timer actions
  const startTimer = useCallback(async (input: StartTimerInput) => {
    // Block tracking on completed, archived, or archived-client projects until reopened/unarchived
    if (input.projectId) {
      const targetProj = storeRef.current.projects.find((p) => p.id === input.projectId);
      if (targetProj && isProjectLockedForTracking(targetProj, storeRef.current.clients)) {
        return;
      }
    }
    const flushedDelta = consumePendingActivity();
    lastMousePosRef.current = null;
    lastInputAtMsRef.current = Date.now();
    pendingSwitchRef.current = null;
    setLastAutoSelectedProject(null);
    setAutoTrackerStatus((prev) =>
      prev.pendingProjectName || prev.pendingSwitchRemainingSec > 0
        ? { ...prev, pendingProjectName: null, pendingSwitchRemainingSec: 0 }
        : prev
    );
    setStore((prev) => {
      if (input.projectId) {
        const targetProj = prev.projects.find((p) => p.id === input.projectId);
        if (targetProj && isProjectLockedForTracking(targetProj, prev.clients)) {
          return prev;
        }
      }

      const nowIso = new Date().toISOString();
      let nextEntries = prev.timeEntries;

      if (prev.activeTimer) {
        const currentSecs = computeElapsedSeconds(prev.activeTimer);
        if (currentSecs >= 30) {
          const targetProjectId =
            prev.activeTimer.projectId ||
            prev.projects.find((p) => !isProjectLockedForTracking(p, prev.clients))?.id ||
            prev.projects[0]?.id ||
            '';
          if (targetProjectId) {
            const endDate = new Date();
            const startDate = new Date(endDate.getTime() - currentSecs * 1000);
            const mergedActivity = cleanActivityMetrics(
              mergeActivity(prev.activeTimer.activity, flushedDelta)
            );
            const finalizedActivity = finalizeActivityWithConcentration(mergedActivity, currentSecs);
            const savedEntry: TimeEntry = {
              id: createValidId('entry'),
              userId: LOCAL_USER_ID,
              projectId: targetProjectId,
              taskId: prev.activeTimer.taskId || '',
              ...(prev.activeTimer.subTaskId ? { subTaskId: prev.activeTimer.subTaskId } : {}),
              description: prev.activeTimer.description || 'Focused work session',
              workType: prev.activeTimer.workType,
              billable: prev.activeTimer.billable,
              dateKey: toDateKey(endDate),
              startTime: startDate.toISOString(),
              endTime: endDate.toISOString(),
              durationSeconds: clampNumber(
                Math.round(currentSecs),
                FIELD_LIMITS.MIN_DURATION_SECONDS,
                FIELD_LIMITS.MAX_DURATION_SECONDS
              ),
              deviceId: getCurrentDeviceId(),
              activity: finalizedActivity,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextEntries = [savedEntry, ...prev.timeEntries].sort((a, b) =>
              b.startTime.localeCompare(a.startTime)
            );
            fastCloudPushRef.current = true;
          }
        }
      }

      const nextTimer: ActiveTimer = {
        id: LOCAL_USER_ID,
        userId: LOCAL_USER_ID,
        projectId: input.projectId || '',
        taskId: input.taskId || '',
        ...(input.subTaskId ? { subTaskId: input.subTaskId } : {}),
        description: cleanText(input.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
        workType: input.workType,
        billable: Boolean(input.billable),
        mode: input.mode,
        isPaused: false,
        autoPausedIdle: false,
        startedAtMs: Date.now(),
        accumulatedSeconds: 0,
        activity: createEmptyActivityMetrics(),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      let nextTasks = input.taskId
        ? prev.tasks.map((t) => {
            if (t.id !== input.taskId) return t;
            let changed = false;
            let nextStatus = t.status;
            if (t.status === 'todo') {
              nextStatus = 'in_progress';
              changed = true;
            }
            let nextSubTasks = t.subTasks;
            if (input.subTaskId && t.subTasks?.length) {
              nextSubTasks = t.subTasks.map((s) => {
                if (s.id !== input.subTaskId) return s;
                const currentSubStatus: TaskStatus =
                  s.status ?? (s.completed ? 'done' : 'todo');
                if (currentSubStatus === 'todo') {
                  changed = true;
                  return {
                    ...s,
                    status: 'in_progress' as TaskStatus,
                    completed: false,
                    updatedAt: nowIso,
                  };
                }
                return s;
              });
            }
            return changed
              ? { ...t, status: nextStatus, subTasks: nextSubTasks, updatedAt: nowIso }
              : t;
          })
        : prev.tasks;

      if (
        prev.settings.autoCompleteArchiveMiscTasksEnabled !== false &&
        prev.activeTimer?.taskId &&
        prev.activeTimer.taskId !== input.taskId
      ) {
        nextTasks = completeAndArchiveSingleMiscTask(
          nextTasks,
          prev.projects,
          prev.activeTimer.taskId,
          nowIso
        );
      }

      const nextProjects = input.projectId
        ? prev.projects.map((p) =>
            p.id === input.projectId ? { ...p, lastActivityAt: nowIso } : p
          )
        : prev.projects;

      return {
        ...prev,
        projects: nextProjects,
        tasks: nextTasks,
        timeEntries: nextEntries,
        activeTimer: nextTimer,
      };
    });
  }, [consumePendingActivity]);

  const pauseTimer = useCallback(async () => {
    const flushedDelta = consumePendingActivity(true);
    setStore((prev) => {
      if (!prev.activeTimer || prev.activeTimer.isPaused) return prev;
      const total = computeElapsedSeconds(prev.activeTimer);
      return {
        ...prev,
        activeTimer: {
          ...prev.activeTimer,
          isPaused: true,
          autoPausedIdle: false,
          accumulatedSeconds: clampNumber(total, 0, FIELD_LIMITS.MAX_DURATION_SECONDS),
          activity: mergeActivity(prev.activeTimer.activity, flushedDelta),
          updatedAt: new Date().toISOString(),
        },
      };
    });
  }, [consumePendingActivity]);

  const resumeTimer = useCallback(async () => {
    lastInputAtMsRef.current = Date.now();
    setStore((prev) => {
      if (!prev.activeTimer || !prev.activeTimer.isPaused) return prev;
      if (prev.activeTimer.projectId) {
        const proj = prev.projects.find((p) => p.id === prev.activeTimer!.projectId);
        if (!proj || isProjectLockedForTracking(proj, prev.clients)) {
          fastCloudPushRef.current = true;
          return finalizeActiveTimerInState(prev, { minSecondsToSave: 1 });
        }
      }
      return {
        ...prev,
        activeTimer: {
          ...prev.activeTimer,
          isPaused: false,
          autoPausedIdle: false,
          startedAtMs: Date.now(),
          updatedAt: new Date().toISOString(),
        },
      };
    });
  }, []);

  const toggleAutoPauseIdle = useCallback(async (enabled?: boolean) => {
    setStore((prev) => {
      const current = prev.settings.autoPauseIdleEnabled !== false;
      const next = typeof enabled === 'boolean' ? enabled : !current;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          autoPauseIdleEnabled: next,
        },
      };
    });
  }, []);

  const toggleAutoDisplayTracking = useCallback(async (enabled?: boolean) => {
    setStore((prev) => {
      const current = prev.settings.autoDisplayTrackingEnabled !== false;
      const next = typeof enabled === 'boolean' ? enabled : !current;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          autoDisplayTrackingEnabled: next,
        },
      };
    });
  }, []);

  const toggleAutoMeetingMinutes = useCallback(async (enabled?: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => {
      const current = prev.settings.autoMeetingMinutesEnabled !== false;
      const next = typeof enabled === 'boolean' ? enabled : !current;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          autoMeetingMinutesEnabled: next,
          updatedAt: nowIso,
        },
      };
    });
  }, []);

  const updateLiveTimer = useCallback(
    async (
      meta: Pick<ActiveTimer, 'projectId' | 'taskId' | 'description' | 'workType' | 'billable' | 'mode'>
    ) => {
      setStore((prev) => {
        if (!prev.activeTimer) return prev;
        let nextProjectId = meta.projectId || '';
        if (nextProjectId) {
          const targetProj = prev.projects.find((p) => p.id === nextProjectId);
          if (targetProj && isProjectLockedForTracking(targetProj, prev.clients)) {
            nextProjectId = prev.activeTimer.projectId;
          }
        }
        return {
          ...prev,
          activeTimer: {
            ...prev.activeTimer,
            projectId: nextProjectId,
            taskId: meta.taskId || '',
            subTaskId:
              meta.taskId && meta.taskId === prev.activeTimer.taskId
                ? prev.activeTimer.subTaskId
                : undefined,
            description: cleanText(meta.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
            workType: meta.workType,
            billable: Boolean(meta.billable),
            mode: meta.mode,
            updatedAt: new Date().toISOString(),
          },
        };
      });
    },
    []
  );

  const stopAndSaveTimer = useCallback(async (overrideProjectId?: string) => {
    const flushedDelta = consumePendingActivity(true);
    lastMousePosRef.current = null;
    fastCloudPushRef.current = true;
    setStore((prev) =>
      finalizeActiveTimerInState(prev, {
        overrideProjectId,
        flushedActivity: flushedDelta,
        minSecondsToSave: 1,
      })
    );
  }, [consumePendingActivity]);

  const discardTimer = useCallback(async () => {
    consumePendingActivity();
    lastMousePosRef.current = null;
    setStore((prev) => {
      if (!prev.activeTimer) return prev;
      const nowIso = new Date().toISOString();
      const nextTasks =
        prev.settings.autoCompleteArchiveMiscTasksEnabled !== false && prev.activeTimer.taskId
          ? completeAndArchiveSingleMiscTask(
              prev.tasks,
              prev.projects,
              prev.activeTimer.taskId,
              nowIso
            )
          : prev.tasks;
      return { ...prev, tasks: nextTasks, activeTimer: null };
    });
  }, [consumePendingActivity]);

  // Client actions
  const createClient = useCallback(
    async (
      rawName: string,
      options?: { timeZone?: string; weeklyHourCap?: number; contextNote?: string }
    ) => {
      const name = cleanText(rawName, FIELD_LIMITS.PROJECT_CLIENT_MAX);
      if (!name) throw new Error('Client name is required.');
      const id = createValidId('client');
      const nowIso = new Date().toISOString();
      const timeZone = cleanTimeZone(options?.timeZone);
      const contextNote =
        typeof options?.contextNote === 'string'
          ? options.contextNote.trim().slice(0, 1200)
          : '';
      const capNum = Number(options?.weeklyHourCap);
      const weeklyHourCap =
        Number.isFinite(capNum) && capNum > 0
          ? clampNumber(Math.round(capNum * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
          : undefined;

      let resolvedId = id;
      setStore((prev) => {
        const existing = prev.clients.find(
          (c) => c.name.toLowerCase() === name.toLowerCase()
        );
        if (existing) {
          resolvedId = existing.id;
          return prev;
        }
        const existingOrders = prev.clients
          .map((c) => c.sortOrder)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        const nextClient: Client = {
          id,
          userId: LOCAL_USER_ID,
          name,
          ...(timeZone ? { timeZone } : {}),
          ...(weeklyHourCap !== undefined ? { weeklyHourCap } : {}),
          ...(contextNote ? { contextNote } : {}),
          ...(existingOrders.length > 0 ? { sortOrder: Math.max(...existingOrders) + 1 } : {}),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return {
          ...prev,
          clients: sortClients([...prev.clients, nextClient]),
        };
      });
      return resolvedId;
    },
    []
  );

  const renameClient = useCallback(async (clientId: string, rawName: string) => {
    const name = cleanText(rawName, FIELD_LIMITS.PROJECT_CLIENT_MAX);
    if (!name) return;
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      clients: sortClients(
        prev.clients.map((c) => (c.id === clientId ? { ...c, name, updatedAt: nowIso } : c))
      ),
      projects: prev.projects.map((p) =>
        p.clientId === clientId ? { ...p, client: name, updatedAt: nowIso } : p
      ),
    }));
  }, []);

  const updateClient = useCallback(
    async (
      clientId: string,
      updates: {
        name?: string;
        timeZone?: string;
        weeklyHourCap?: number | null;
        contextNote?: string | null;
      }
    ) => {
      const nowIso = new Date().toISOString();
      setStore((prev) => {
        let nextName: string | undefined;
        if (updates.name !== undefined) {
          const cleaned = cleanText(updates.name, FIELD_LIMITS.PROJECT_CLIENT_MAX);
          if (cleaned) nextName = cleaned;
        }
        const hasTzUpdate = updates.timeZone !== undefined;
        const cleanedTz = hasTzUpdate ? cleanTimeZone(updates.timeZone) : '';
        const hasCapUpdate = updates.weeklyHourCap !== undefined;
        const capNum = Number(updates.weeklyHourCap);
        const cleanedCap =
          hasCapUpdate && updates.weeklyHourCap !== null && Number.isFinite(capNum) && capNum > 0
            ? clampNumber(Math.round(capNum * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
            : undefined;
        const hasContextUpdate = updates.contextNote !== undefined;
        const cleanedContext =
          hasContextUpdate && typeof updates.contextNote === 'string'
            ? updates.contextNote.trim().slice(0, 1200)
            : '';

        return {
          ...prev,
          clients: sortClients(
            prev.clients.map((c) => {
              if (c.id !== clientId) return c;
              const updated: Client = {
                ...c,
                ...(nextName ? { name: nextName } : {}),
                updatedAt: nowIso,
              };
              if (hasTzUpdate) {
                if (cleanedTz) updated.timeZone = cleanedTz;
                else delete updated.timeZone;
              }
              if (hasCapUpdate) {
                if (cleanedCap !== undefined) updated.weeklyHourCap = cleanedCap;
                else delete updated.weeklyHourCap;
              }
              if (hasContextUpdate) {
                if (cleanedContext) updated.contextNote = cleanedContext;
                else delete updated.contextNote;
              }
              return updated;
            })
          ),
          projects: nextName
            ? prev.projects.map((p) =>
                p.clientId === clientId ? { ...p, client: nextName!, updatedAt: nowIso } : p
              )
            : prev.projects,
        };
      });
    },
    []
  );

  const toggleClientArchived = useCallback(
    async (clientId: string, archived: boolean) => {
      const flushedDelta = archived ? consumePendingActivity() : undefined;
      const nowIso = new Date().toISOString();
      setStore((prev) => {
        let base = prev;
        if (archived && prev.activeTimer?.projectId) {
          const targetClient = prev.clients.find((c) => c.id === clientId);
          const trackedProj = prev.projects.find((p) => p.id === prev.activeTimer!.projectId);
          const belongsToClient =
            trackedProj &&
            (trackedProj.clientId === clientId ||
              (targetClient &&
                trackedProj.client?.trim().toLowerCase() ===
                  targetClient.name.trim().toLowerCase()));
          if (belongsToClient) {
            fastCloudPushRef.current = true;
            base = finalizeActiveTimerInState(prev, {
              flushedActivity: flushedDelta,
              minSecondsToSave: 1,
            });
          }
        }
        return {
          ...base,
          clients: base.clients.map((c) => {
            if (c.id !== clientId) return c;
            const next: Client = { ...c, updatedAt: nowIso };
            if (archived) next.archived = true;
            else delete next.archived;
            return next;
          }),
        };
      });
    },
    [consumePendingActivity]
  );

  const reorderClients = useCallback(async (orderedClientIds: string[]) => {
    if (!orderedClientIds.length) return;
    const orderById = new Map<string, number>();
    orderedClientIds.forEach((id, index) => {
      orderById.set(id, index);
    });
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      clients: sortClients(
        prev.clients.map((c) => {
          const nextOrder = orderById.get(c.id);
          if (nextOrder === undefined) return c;
          return { ...c, sortOrder: nextOrder, updatedAt: nowIso };
        })
      ),
    }));
  }, []);

  const deleteClient = useCallback(async (clientId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      clients: prev.clients.filter((c) => c.id !== clientId),
      projects: prev.projects.map((p) =>
        p.clientId === clientId
          ? { ...p, clientId: undefined, client: 'Unassigned', updatedAt: nowIso }
          : p
      ),
      deletedIds: recordDeletedId(prev.deletedIds, clientId, nowIso),
    }));
  }, []);

  // Project actions
  const createProject = useCallback(async (input: ProjectInput) => {
    const id = createValidId('proj');
    const name = cleanText(input.name, FIELD_LIMITS.PROJECT_NAME_MAX);
    if (!name) throw new Error('Project name is required.');
    const nowIso = new Date().toISOString();
    const billingType: BillingType = input.billingType === 'fixed' ? 'fixed' : 'hourly';

    setStore((prev) => {
      let nextClients = prev.clients;
      let resolvedClient = input.clientId
        ? prev.clients.find((c) => c.id === input.clientId)
        : undefined;

      const requestedClientName =
        cleanText(input.client, FIELD_LIMITS.PROJECT_CLIENT_MAX) ||
        resolvedClient?.name ||
        'Personal';

      if (!resolvedClient) {
        resolvedClient = prev.clients.find(
          (c) => c.name.toLowerCase() === requestedClientName.toLowerCase()
        );
      }

      if (!resolvedClient) {
        const existingOrders = prev.clients
          .map((c) => c.sortOrder)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
        resolvedClient = {
          id: createValidId('client'),
          userId: LOCAL_USER_ID,
          name: requestedClientName,
          ...(existingOrders.length > 0 ? { sortOrder: Math.max(...existingOrders) + 1 } : {}),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextClients = sortClients([...prev.clients, resolvedClient]);
      }

      const rawCap = Number(input.weeklyHourCap);
      const weeklyHourCap =
        Number.isFinite(rawCap) && rawCap > 0
          ? clampNumber(Math.round(rawCap * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
          : undefined;

      const siblingOrders = prev.projects
        .filter((p) => p.clientId === resolvedClient!.id && p.status === 'active')
        .map((p) => p.sortOrder)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      const matchKeywords = parseMatchKeywords(input.matchKeywords);

      const newProj: Project = {
        id,
        userId: LOCAL_USER_ID,
        name,
        client: resolvedClient.name,
        clientId: resolvedClient.id,
        color: cleanHexColor(input.color),
        billingType,
        hourlyRate:
          billingType === 'hourly'
            ? clampNumber(Number(input.hourlyRate), 0, FIELD_LIMITS.MAX_HOURLY_RATE)
            : 0,
        fixedAmount:
          billingType === 'fixed'
            ? clampNumber(Number(input.fixedAmount ?? 0), 0, FIELD_LIMITS.MAX_FIXED_AMOUNT)
            : 0,
        budgetHours: clampNumber(Number(input.budgetHours), 0, FIELD_LIMITS.MAX_BUDGET_HOURS),
        ...(weeklyHourCap !== undefined ? { weeklyHourCap } : {}),
        ...(matchKeywords.length > 0 ? { matchKeywords } : {}),
        lastActivityAt: nowIso,
        deadline: cleanOptionalDateKey(input.deadline || ''),
        ...(input.priority === 'high' || input.priority === 'medium' || input.priority === 'low'
          ? { priority: input.priority }
          : {}),
        ...(input.completed ? { completed: true, completedAt: nowIso } : {}),
        status: 'active',
        ...(siblingOrders.length > 0 ? { sortOrder: Math.max(...siblingOrders) + 1 } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      return {
        ...prev,
        clients: nextClients,
        projects: sortProjects([...prev.projects, newProj]),
      };
    });
    return id;
  }, []);

  const updateProject = useCallback(
    async (projectId: string, input: ProjectInput) => {
      const name = cleanText(input.name, FIELD_LIMITS.PROJECT_NAME_MAX);
      if (!name) throw new Error('Project name is required.');
      const flushedDelta = input.completed ? consumePendingActivity() : undefined;
      const nowIso = new Date().toISOString();
      const billingType: BillingType = input.billingType === 'fixed' ? 'fixed' : 'hourly';

      setStore((prev) => {
        const base =
          input.completed && prev.activeTimer?.projectId === projectId
            ? (() => {
                fastCloudPushRef.current = true;
                return finalizeActiveTimerInState(prev, {
                  flushedActivity: flushedDelta,
                  minSecondsToSave: 1,
                });
              })()
            : prev;

        let nextClients = base.clients;
        let resolvedClient = input.clientId
          ? base.clients.find((c) => c.id === input.clientId)
          : undefined;

        const requestedClientName =
          cleanText(input.client, FIELD_LIMITS.PROJECT_CLIENT_MAX) ||
          resolvedClient?.name ||
          'Personal';

        if (!resolvedClient) {
          resolvedClient = base.clients.find(
            (c) => c.name.toLowerCase() === requestedClientName.toLowerCase()
          );
        }

        if (!resolvedClient) {
          const existingOrders = base.clients
            .map((c) => c.sortOrder)
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          resolvedClient = {
            id: createValidId('client'),
            userId: LOCAL_USER_ID,
            name: requestedClientName,
            ...(existingOrders.length > 0 ? { sortOrder: Math.max(...existingOrders) + 1 } : {}),
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          nextClients = sortClients([...base.clients, resolvedClient]);
        }

        const nextKeywords =
          input.matchKeywords !== undefined ? parseMatchKeywords(input.matchKeywords) : undefined;

        return {
          ...base,
          clients: nextClients,
          projects: sortProjects(
            base.projects.map((p) => {
              if (p.id !== projectId) return p;
              const updated: Project = {
                ...p,
                name,
                client: resolvedClient!.name,
                clientId: resolvedClient!.id,
                color: cleanHexColor(input.color),
                billingType,
                hourlyRate:
                  billingType === 'hourly'
                    ? clampNumber(Number(input.hourlyRate), 0, FIELD_LIMITS.MAX_HOURLY_RATE)
                    : 0,
                fixedAmount:
                  billingType === 'fixed'
                    ? clampNumber(
                        Number(input.fixedAmount ?? 0),
                        0,
                        FIELD_LIMITS.MAX_FIXED_AMOUNT
                      )
                    : 0,
                budgetHours: clampNumber(
                  Number(input.budgetHours),
                  0,
                  FIELD_LIMITS.MAX_BUDGET_HOURS
                ),
                weeklyHourCap:
                  input.weeklyHourCap !== undefined
                    ? Number.isFinite(Number(input.weeklyHourCap)) && Number(input.weeklyHourCap) > 0
                      ? clampNumber(
                          Math.round(Number(input.weeklyHourCap) * 100) / 100,
                          0.5,
                          FIELD_LIMITS.MAX_WEEKLY_HOURS
                        )
                      : undefined
                    : p.weeklyHourCap,
                deadline:
                  input.deadline !== undefined
                    ? cleanOptionalDateKey(input.deadline)
                    : p.deadline || '',
                updatedAt: nowIso,
              };
              if (input.priority !== undefined) {
                if (
                  input.priority === 'high' ||
                  input.priority === 'medium' ||
                  input.priority === 'low'
                ) {
                  updated.priority = input.priority;
                } else {
                  delete updated.priority;
                }
              }
              if (input.completed !== undefined) {
                if (input.completed) {
                  updated.completed = true;
                  updated.completedAt = p.completedAt || nowIso;
                } else {
                  delete updated.completed;
                  delete updated.completedAt;
                }
              }
              if (nextKeywords !== undefined) {
                if (nextKeywords.length > 0) updated.matchKeywords = nextKeywords;
                else delete updated.matchKeywords;
              }
              return updated;
            })
          ),
        };
      });
    },
    [consumePendingActivity]
  );

  const reorderProjects = useCallback(async (orderedProjectIds: string[]) => {
    if (!orderedProjectIds.length) return;
    const orderById = new Map<string, number>();
    orderedProjectIds.forEach((id, index) => {
      orderById.set(id, index);
    });
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: sortProjects(
        prev.projects.map((p) => {
          const nextOrder = orderById.get(p.id);
          if (nextOrder === undefined) return p;
          return { ...p, sortOrder: nextOrder, updatedAt: nowIso };
        })
      ),
    }));
  }, []);

  const updateProjectDeadline = useCallback(async (projectId: string, deadline: string) => {
    const cleaned = cleanOptionalDateKey(deadline);
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, deadline: cleaned, updatedAt: nowIso } : p
      ),
    }));
  }, []);

  const updateProjectWeeklyCap = useCallback(
    async (projectId: string, weeklyHourCap: number | null) => {
      const nowIso = new Date().toISOString();
      const num = Number(weeklyHourCap);
      const validCap =
        weeklyHourCap !== null && Number.isFinite(num) && num > 0
          ? clampNumber(Math.round(num * 100) / 100, 0.5, FIELD_LIMITS.MAX_WEEKLY_HOURS)
          : undefined;
      setStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== projectId) return p;
          const nextProj: Project = { ...p, updatedAt: nowIso };
          if (validCap !== undefined) nextProj.weeklyHourCap = validCap;
          else delete nextProj.weeklyHourCap;
          return nextProj;
        }),
      }));
    },
    []
  );

  const touchProjectActivity = useCallback((projectId: string, atIso?: string) => {
    if (!projectId) return;
    const stamp = atIso && atIso.trim() ? atIso.trim() : new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        if (p.id !== projectId) return p;
        if (p.lastActivityAt && p.lastActivityAt >= stamp) return p;
        return { ...p, lastActivityAt: stamp, updatedAt: stamp };
      }),
    }));
  }, []);

  const toggleProjectStatus = useCallback(
    async (projectId: string, status: ProjectStatus) => {
      const flushedDelta = status === 'archived' ? consumePendingActivity() : undefined;
      const nowIso = new Date().toISOString();
      setStore((prev) => {
        const base =
          status === 'archived' && prev.activeTimer?.projectId === projectId
            ? (() => {
                fastCloudPushRef.current = true;
                return finalizeActiveTimerInState(prev, {
                  flushedActivity: flushedDelta,
                  minSecondsToSave: 1,
                });
              })()
            : prev;
        return {
          ...base,
          projects: base.projects.map((p) =>
            p.id === projectId ? { ...p, status, updatedAt: nowIso } : p
          ),
        };
      });
    },
    [consumePendingActivity]
  );

  const toggleProjectCompleted = useCallback(
    async (projectId: string, completed: boolean) => {
      const flushedDelta = completed ? consumePendingActivity() : undefined;
      const nowIso = new Date().toISOString();
      setStore((prev) => {
        const base =
          completed && prev.activeTimer?.projectId === projectId
            ? (() => {
                fastCloudPushRef.current = true;
                return finalizeActiveTimerInState(prev, {
                  flushedActivity: flushedDelta,
                  minSecondsToSave: 1,
                });
              })()
            : prev;
        return {
          ...base,
          projects: base.projects.map((p) => {
            if (p.id !== projectId) return p;
            const next: Project = { ...p, updatedAt: nowIso };
            if (completed) {
              next.completed = true;
              next.completedAt = nowIso;
            } else {
              delete next.completed;
              delete next.completedAt;
            }
            return next;
          }),
        };
      });
    },
    [consumePendingActivity]
  );

  const updateProjectPriority = useCallback(async (projectId: string, priority: TaskPriority) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, priority, updatedAt: nowIso } : p
      ),
    }));
  }, []);

  const deleteProject = useCallback(
    async (projectId: string) => {
      const flushedDelta = consumePendingActivity();
      const nowIso = new Date().toISOString();
      setStore((prev) => {
        const base =
          prev.activeTimer?.projectId === projectId
            ? (() => {
                fastCloudPushRef.current = true;
                return finalizeActiveTimerInState(prev, {
                  flushedActivity: flushedDelta,
                  minSecondsToSave: 1,
                });
              })()
            : prev;
        return {
          ...base,
          projects: base.projects.filter((p) => p.id !== projectId),
          deletedIds: recordDeletedId(base.deletedIds, projectId, nowIso),
        };
      });
    },
    [consumePendingActivity]
  );

  // Task actions
  const createTask = useCallback(async (input: TaskInput) => {
    const id = createValidId('task');
    const title = cleanText(input.title, FIELD_LIMITS.TASK_TITLE_MAX);
    if (!title) throw new Error('Task title is required.');
    const nowIso = new Date().toISOString();

    const cleanedIssueNumber =
      typeof input.issueNumber === 'string' && input.issueNumber.trim()
        ? cleanText(input.issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
        : undefined;

    const newTask: Task = {
      id,
      userId: LOCAL_USER_ID,
      projectId: input.projectId,
      ...(cleanedIssueNumber ? { issueNumber: cleanedIssueNumber } : {}),
      title,
      notes: cleanText(input.notes, FIELD_LIMITS.TASK_NOTES_MAX),
      priority: input.priority,
      status: input.status,
      estimatedMinutes: clampNumber(
        Math.round(Number(input.estimatedMinutes) || 0),
        0,
        FIELD_LIMITS.MAX_ESTIMATED_MINUTES
      ),
      billable: input.billable !== false,
      dueDate: cleanOptionalDateKey(input.dueDate),
      completedAt: input.status === 'done' ? nowIso : '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setStore((prev) => {
      const existingOrders = prev.tasks
        .map((t) => t.sortOrder)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const nextSortOrder =
        existingOrders.length > 0 ? Math.min(...existingOrders) - 1 : 0;

      return {
        ...prev,
        tasks: [{ ...newTask, sortOrder: nextSortOrder }, ...prev.tasks],
      };
    });
    return id;
  }, []);

  const updateTask = useCallback(
    async (taskId: string, input: TaskInput, existingCompletedAt: string) => {
      const title = cleanText(input.title, FIELD_LIMITS.TASK_TITLE_MAX);
      if (!title) throw new Error('Task title is required.');
      const nowIso = new Date().toISOString();
      const completedAt =
        input.status === 'done' ? existingCompletedAt || nowIso : '';
      const hasIssueNumberField = 'issueNumber' in input;
      const cleanedIssueNumber = hasIssueNumberField
        ? input.issueNumber?.trim()
          ? cleanText(input.issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
          : undefined
        : undefined;

      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                projectId: input.projectId,
                ...(hasIssueNumberField ? { issueNumber: cleanedIssueNumber } : {}),
                title,
                notes: cleanText(input.notes, FIELD_LIMITS.TASK_NOTES_MAX),
                priority: input.priority,
                status: input.status,
                estimatedMinutes: clampNumber(
                  Math.round(Number(input.estimatedMinutes) || 0),
                  0,
                  FIELD_LIMITS.MAX_ESTIMATED_MINUTES
                ),
                billable:
                  input.billable !== undefined ? input.billable : t.billable !== false,
                dueDate: cleanOptionalDateKey(input.dueDate),
                completedAt,
                updatedAt: nowIso,
              }
            : t
        ),
      }));
    },
    []
  );

  const updateTaskEstimate = useCallback(async (taskId: string, estimatedMinutes: number) => {
    const nowIso = new Date().toISOString();
    const clamped = clampNumber(
      Math.round(Number(estimatedMinutes) || 0),
      0,
      FIELD_LIMITS.MAX_ESTIMATED_MINUTES
    );
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, estimatedMinutes: clamped, updatedAt: nowIso } : t
      ),
    }));
  }, []);

  const updateTaskBillable = useCallback(async (taskId: string, billable: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, billable, updatedAt: nowIso } : t
      ),
      activeTimer:
        prev.activeTimer && prev.activeTimer.taskId === taskId
          ? { ...prev.activeTimer, billable, updatedAt: nowIso }
          : prev.activeTimer,
    }));
  }, []);

  const updateTaskTitle = useCallback(async (taskId: string, title: string) => {
    const cleaned = cleanText(title, FIELD_LIMITS.TASK_TITLE_MAX);
    if (!cleaned) return;
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, title: cleaned, updatedAt: nowIso } : t
      ),
    }));
  }, []);

  const updateTaskDueDate = useCallback(async (taskId: string, dueDate: string) => {
    const cleaned = cleanOptionalDateKey(dueDate);
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, dueDate: cleaned, updatedAt: nowIso } : t
      ),
    }));
  }, []);

  const updateTaskPriority = useCallback(async (taskId: string, priority: TaskPriority) => {
    const safePriority: TaskPriority =
      priority === 'high' || priority === 'low' ? priority : 'medium';
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, priority: safePriority, updatedAt: nowIso } : t
      ),
    }));
  }, []);

  const updateTaskCapture = useCallback(
    async (
      taskId: string,
      patch: {
        beforeImagePath?: string | null;
        beforeCaption?: string | null;
        beforeCapturedAt?: string | null;
        afterImagePath?: string | null;
        afterCaption?: string | null;
        afterCapturedAt?: string | null;
      }
    ) => {
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const next = { ...t, updatedAt: nowIso };
          if ('beforeImagePath' in patch) {
            const p = patch.beforeImagePath ? patch.beforeImagePath.trim() : '';
            next.beforeImagePath = p && !/^data:/i.test(p) ? p : undefined;
          }
          if ('beforeCaption' in patch) {
            const c = patch.beforeCaption
              ? cleanText(patch.beforeCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
              : '';
            next.beforeCaption = c || undefined;
          }
          if ('beforeCapturedAt' in patch) {
            const ts = patch.beforeCapturedAt ? patch.beforeCapturedAt.trim() : '';
            next.beforeCapturedAt = ts || undefined;
          }
          if ('afterImagePath' in patch) {
            const p = patch.afterImagePath ? patch.afterImagePath.trim() : '';
            next.afterImagePath = p && !/^data:/i.test(p) ? p : undefined;
          }
          if ('afterCaption' in patch) {
            const c = patch.afterCaption
              ? cleanText(patch.afterCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
              : '';
            next.afterCaption = c || undefined;
          }
          if ('afterCapturedAt' in patch) {
            const ts = patch.afterCapturedAt ? patch.afterCapturedAt.trim() : '';
            next.afterCapturedAt = ts || undefined;
          }
          return next;
        }),
      }));
    },
    []
  );

  const addSubTask = useCallback(
    async (
      taskId: string,
      title: string,
      issueNumber?: string,
      options?: { billable?: boolean }
    ) => {
      const cleaned = cleanText(title, FIELD_LIMITS.TASK_TITLE_MAX);
      if (!cleaned) return '';
      const cleanedIssue = issueNumber?.trim()
        ? cleanText(issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
        : undefined;
      const subId = createValidId('sub');
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const existingSubs = t.subTasks ?? [];
          const maxOrder = existingSubs.reduce(
            (max, s, idx) => Math.max(max, typeof s.sortOrder === 'number' ? s.sortOrder : idx),
            -1
          );
          const newSub: TaskSubItem = {
            id: subId,
            ...(cleanedIssue ? { issueNumber: cleanedIssue } : {}),
            title: cleaned,
            status: 'todo',
            completed: false,
            ...(typeof options?.billable === 'boolean' ? { billable: options.billable } : {}),
            sortOrder: maxOrder + 1,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          return {
            ...t,
            subTasks: [...existingSubs, newSub],
            updatedAt: nowIso,
          };
        }),
      }));
      return subId;
    },
    []
  );

  const updateSubTask = useCallback(
    async (
      taskId: string,
      subTaskId: string,
      updates: {
        issueNumber?: string;
        title?: string;
        notes?: string;
        status?: TaskStatus;
        priority?: TaskPriority;
        estimatedMinutes?: number;
        billable?: boolean;
        dueDate?: string;
        archived?: boolean;
      }
    ) => {
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.subTasks?.length) return t;
          return {
            ...t,
            subTasks: t.subTasks.map((s) => {
              if (s.id !== subTaskId) return s;
              const next: TaskSubItem = { ...s, updatedAt: nowIso };
              if ('issueNumber' in updates) {
                const cleanedIssue = updates.issueNumber
                  ? cleanText(updates.issueNumber, FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX)
                  : '';
                next.issueNumber = cleanedIssue || undefined;
              }
              if (typeof updates.title === 'string') {
                const cleaned = cleanText(updates.title, FIELD_LIMITS.TASK_TITLE_MAX);
                if (cleaned) next.title = cleaned;
              }
              if ('notes' in updates) {
                const cleanedNotes = updates.notes
                  ? cleanText(updates.notes, FIELD_LIMITS.TASK_NOTES_MAX)
                  : '';
                next.notes = cleanedNotes || undefined;
              }
              if (updates.status) {
                const isDone = updates.status === 'done';
                next.status = updates.status;
                next.completed = isDone;
                if (isDone) {
                  next.completedAt = s.completedAt || nowIso;
                } else {
                  next.completedAt = undefined;
                }
              }
              if (updates.priority) {
                next.priority = updates.priority;
              }
              if (typeof updates.estimatedMinutes === 'number' && Number.isFinite(updates.estimatedMinutes)) {
                const mins = clampNumber(
                  Math.round(updates.estimatedMinutes),
                  0,
                  FIELD_LIMITS.MAX_ESTIMATED_MINUTES
                );
                next.estimatedMinutes = mins > 0 ? mins : undefined;
              }
              if (typeof updates.billable === 'boolean') {
                next.billable = updates.billable;
              }
              if ('dueDate' in updates) {
                const cleanedDue = cleanOptionalDateKey(updates.dueDate || '');
                next.dueDate = cleanedDue || undefined;
              }
              if (typeof updates.archived === 'boolean') {
                next.archived = updates.archived ? true : undefined;
              }
              return next;
            }),
            updatedAt: nowIso,
          };
        }),
      }));
    },
    []
  );

  const updateSubTaskTitle = useCallback(
    async (taskId: string, subTaskId: string, title: string) => {
      const cleaned = cleanText(title, FIELD_LIMITS.TASK_TITLE_MAX);
      if (!cleaned) return;
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.subTasks?.length) return t;
          return {
            ...t,
            subTasks: t.subTasks.map((s) =>
              s.id === subTaskId ? { ...s, title: cleaned, updatedAt: nowIso } : s
            ),
            updatedAt: nowIso,
          };
        }),
      }));
    },
    []
  );

  const updateSubTaskPriority = useCallback(
    async (taskId: string, subTaskId: string, priority: TaskPriority) => {
      const safePriority: TaskPriority =
        priority === 'high' || priority === 'low' ? priority : 'medium';
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.subTasks?.length) return t;
          return {
            ...t,
            subTasks: t.subTasks.map((s) =>
              s.id === subTaskId ? { ...s, priority: safePriority, updatedAt: nowIso } : s
            ),
            updatedAt: nowIso,
          };
        }),
      }));
    },
    []
  );

  const setSubTaskStatus = useCallback(
    async (taskId: string, subTaskId: string, status: TaskStatus) => {
      const nowIso = new Date().toISOString();
      const completed = status === 'done';
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.subTasks?.length) return t;
          return {
            ...t,
            subTasks: t.subTasks.map((s) =>
              s.id === subTaskId
                ? {
                    ...s,
                    status,
                    completed,
                    completedAt: completed ? nowIso : undefined,
                    updatedAt: nowIso,
                  }
                : s
            ),
            updatedAt: nowIso,
          };
        }),
      }));
    },
    []
  );

  const toggleSubTaskCompleted = useCallback(
    async (taskId: string, subTaskId: string, completed: boolean) => {
      await setSubTaskStatus(taskId, subTaskId, completed ? 'done' : 'todo');
    },
    [setSubTaskStatus]
  );

  const deleteSubTask = useCallback(async (taskId: string, subTaskId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId || !t.subTasks?.length) return t;
        const remaining = t.subTasks.filter((s) => s.id !== subTaskId);
        return {
          ...t,
          subTasks: remaining.length > 0 ? remaining : undefined,
          updatedAt: nowIso,
        };
      }),
    }));
  }, []);

  const updateSubTaskCapture = useCallback(
    async (
      taskId: string,
      subTaskId: string,
      patch: {
        beforeImagePath?: string | null;
        beforeCaption?: string | null;
        beforeCapturedAt?: string | null;
        afterImagePath?: string | null;
        afterCaption?: string | null;
        afterCapturedAt?: string | null;
      }
    ) => {
      const nowIso = new Date().toISOString();
      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => {
          if (t.id !== taskId || !t.subTasks?.length) return t;
          return {
            ...t,
            subTasks: t.subTasks.map((s) => {
              if (s.id !== subTaskId) return s;
              const next: TaskSubItem = { ...s, updatedAt: nowIso };
              if ('beforeImagePath' in patch) {
                const p = patch.beforeImagePath ? patch.beforeImagePath.trim() : '';
                next.beforeImagePath = p && !/^data:/i.test(p) ? p : undefined;
              }
              if ('beforeCaption' in patch) {
                const c = patch.beforeCaption
                  ? cleanText(patch.beforeCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
                  : '';
                next.beforeCaption = c || undefined;
              }
              if ('beforeCapturedAt' in patch) {
                const ts = patch.beforeCapturedAt ? patch.beforeCapturedAt.trim() : '';
                next.beforeCapturedAt = ts || undefined;
              }
              if ('afterImagePath' in patch) {
                const p = patch.afterImagePath ? patch.afterImagePath.trim() : '';
                next.afterImagePath = p && !/^data:/i.test(p) ? p : undefined;
              }
              if ('afterCaption' in patch) {
                const c = patch.afterCaption
                  ? cleanText(patch.afterCaption, FIELD_LIMITS.CAPTURE_CAPTION_MAX)
                  : '';
                next.afterCaption = c || undefined;
              }
              if ('afterCapturedAt' in patch) {
                const ts = patch.afterCapturedAt ? patch.afterCapturedAt.trim() : '';
                next.afterCapturedAt = ts || undefined;
              }
              return next;
            }),
            updatedAt: nowIso,
          };
        }),
      }));
    },
    []
  );

  const reorderSubTasks = useCallback(async (taskId: string, orderedSubTaskIds: string[]) => {
    if (!orderedSubTaskIds.length) return;
    const orderById = new Map<string, number>();
    orderedSubTaskIds.forEach((id, index) => {
      orderById.set(id, index);
    });
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId || !t.subTasks?.length) return t;
        const nextSubs = [...t.subTasks]
          .sort((a, b) => {
            const aOrd = orderById.get(a.id) ?? Number.POSITIVE_INFINITY;
            const bOrd = orderById.get(b.id) ?? Number.POSITIVE_INFINITY;
            return aOrd - bOrd;
          })
          .map((s, idx) => ({
            ...s,
            sortOrder: idx,
            updatedAt: nowIso,
          }));
        return {
          ...t,
          subTaskSortMode: 'manual' as SubTaskSortMode,
          subTasks: nextSubs,
          updatedAt: nowIso,
        };
      }),
    }));
  }, []);

  const setTaskSubTaskSortMode = useCallback(async (taskId: string, mode: SubTaskSortMode) => {
    const safeMode: SubTaskSortMode =
      mode === 'number' || mode === 'time_desc' || mode === 'title_asc' ? mode : 'manual';
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, subTaskSortMode: safeMode, updatedAt: nowIso } : t
      ),
    }));
  }, []);

  const setTaskStatus = useCallback(async (taskId: string, status: TaskStatus) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status,
              completedAt: status === 'done' ? nowIso : '',
              updatedAt: nowIso,
            }
          : t
      ),
    }));
  }, []);

  const toggleTaskArchived = useCallback(async (taskId: string, archived: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id !== taskId) return t;
        const next: Task = { ...t, updatedAt: nowIso };
        if (archived) next.archived = true;
        else delete next.archived;
        return next;
      }),
    }));
  }, []);

  const reorderTasks = useCallback(async (orderedTaskIds: string[]) => {
    if (!orderedTaskIds.length) return;
    const orderById = new Map<string, number>();
    orderedTaskIds.forEach((id, index) => {
      orderById.set(id, index);
    });
    const nowIso = new Date().toISOString();

    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        const nextOrder = orderById.get(t.id);
        if (nextOrder === undefined) return t;
        return {
          ...t,
          sortOrder: nextOrder,
          updatedAt: nowIso,
        };
      }),
    }));
  }, []);

  const deleteTask = useCallback(async (taskId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
      deletedIds: recordDeletedId(prev.deletedIds, taskId, nowIso),
    }));
  }, []);

  // Time entry actions
  const createManualEntry = useCallback(async (input: TimeEntryInput) => {
    const id = createValidId('entry');
    const nowIso = new Date().toISOString();
    const todayKey = toDateKey(new Date());

    const newEntry: TimeEntry = {
      id,
      userId: LOCAL_USER_ID,
      projectId: input.projectId,
      taskId: input.taskId || '',
      ...(input.subTaskId ? { subTaskId: input.subTaskId } : {}),
      description: cleanText(input.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
      workType: input.workType,
      billable: Boolean(input.billable),
      dateKey: cleanDateKey(input.dateKey, todayKey),
      startTime: input.startTime.slice(0, 40),
      endTime: input.endTime.slice(0, 40),
      durationSeconds: clampNumber(
        Math.round(input.durationSeconds),
        FIELD_LIMITS.MIN_DURATION_SECONDS,
        FIELD_LIMITS.MAX_DURATION_SECONDS
      ),
      deviceId: getCurrentDeviceId(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === input.projectId
          ? {
              ...p,
              lastActivityAt:
                p.lastActivityAt && p.lastActivityAt >= newEntry.endTime
                  ? p.lastActivityAt
                  : newEntry.endTime,
            }
          : p
      ),
      timeEntries: [newEntry, ...prev.timeEntries].sort((a, b) =>
        b.startTime.localeCompare(a.startTime)
      ),
    }));
    return id;
  }, []);

  const updateEntry = useCallback(async (entryId: string, input: TimeEntryInput) => {
    const nowIso = new Date().toISOString();
    const todayKey = toDateKey(new Date());
    const nextDurationSeconds = clampNumber(
      Math.round(input.durationSeconds),
      FIELD_LIMITS.MIN_DURATION_SECONDS,
      FIELD_LIMITS.MAX_DURATION_SECONDS
    );
    const nextEndTime = input.endTime.slice(0, 40);

    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === input.projectId && (!p.lastActivityAt || nextEndTime > p.lastActivityAt)
          ? { ...p, lastActivityAt: nextEndTime }
          : p
      ),
      timeEntries: prev.timeEntries
        .map((e) => {
          if (e.id !== entryId) return e;
          const nextActivity =
            e.activity && nextDurationSeconds !== e.durationSeconds
              ? reconcileActivityWithDuration(e.activity, nextDurationSeconds)
              : e.activity;
          return {
            ...e,
            projectId: input.projectId,
            taskId: input.taskId || '',
            subTaskId:
              input.subTaskId !== undefined
                ? input.subTaskId || undefined
                : input.taskId === e.taskId
                  ? e.subTaskId
                  : undefined,
            description: cleanText(input.description, FIELD_LIMITS.ENTRY_DESCRIPTION_MAX),
            workType: input.workType,
            billable: Boolean(input.billable),
            dateKey: cleanDateKey(input.dateKey, todayKey),
            startTime: input.startTime.slice(0, 40),
            endTime: nextEndTime,
            durationSeconds: nextDurationSeconds,
            ...(nextActivity ? { activity: nextActivity } : {}),
            updatedAt: nowIso,
          };
        })
        .sort((a, b) => b.startTime.localeCompare(a.startTime)),
    }));
  }, []);

  const toggleEntryArchived = useCallback(async (entryId: string, archived: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      timeEntries: prev.timeEntries.map((e) => {
        if (e.id !== entryId) return e;
        const next: TimeEntry = { ...e, updatedAt: nowIso };
        if (archived) next.archived = true;
        else delete next.archived;
        return next;
      }),
    }));
  }, []);

  const deleteEntry = useCallback(async (entryId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      timeEntries: prev.timeEntries.filter((e) => e.id !== entryId),
      deletedIds: recordDeletedId(prev.deletedIds, entryId, nowIso),
    }));
  }, []);

  // Weekly Report Snapshots
  const saveWeeklySnapshot = useCallback(async (input: WeeklySnapshotInput) => {
    const id = createValidId('report');
    const nowIso = new Date().toISOString();
    const todayKey = toDateKey(new Date());

    const snap: WeeklyReportSnapshot = {
      id,
      userId: LOCAL_USER_ID,
      weekStart: cleanDateKey(input.weekStart, todayKey),
      weekEnd: cleanDateKey(input.weekEnd, todayKey),
      totalSeconds: clampNumber(Math.round(input.totalSeconds), 0, 604800),
      deepWorkSeconds: clampNumber(Math.round(input.deepWorkSeconds), 0, 604800),
      billableSeconds: clampNumber(Math.round(input.billableSeconds), 0, 604800),
      billableAmount: clampNumber(Math.round(input.billableAmount * 100) / 100, 0, 10000000),
      tasksCompleted: clampNumber(Math.round(input.tasksCompleted), 0, 10000),
      targetHours: clampNumber(
        Number(input.targetHours),
        FIELD_LIMITS.MIN_WEEKLY_HOURS,
        FIELD_LIMITS.MAX_WEEKLY_HOURS
      ),
      summaryNote: cleanText(input.summaryNote, FIELD_LIMITS.REPORT_SUMMARY_MAX),
      status: 'finalized',
      createdAt: nowIso,
    };

    setStore((prev) => ({
      ...prev,
      weeklySnapshots: [snap, ...prev.weeklySnapshots].sort((a, b) =>
        b.weekStart.localeCompare(a.weekStart)
      ),
    }));
    return id;
  }, []);

  const deleteWeeklySnapshot = useCallback(async (reportId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      weeklySnapshots: prev.weeklySnapshots.filter((s) => s.id !== reportId),
      deletedIds: recordDeletedId(prev.deletedIds, reportId, nowIso),
    }));
  }, []);

  // Settings
  const updateSettings = useCallback(
    async (
      updates: Pick<
        UserSettings,
        | 'displayName'
        | 'weeklyTargetHours'
        | 'dailyTargetHours'
        | 'workweekStart'
        | 'defaultHourlyRate'
        | 'notificationSoundEnabled'
        | 'notificationSoundPreset'
        | 'notificationVolume'
        | 'reminderIntervalMinutes'
        | 'jsonBackupPath'
        | 'jsonBackupFileName'
        | 'jsonAutoSyncEnabled'
      > &
        Partial<
          Pick<
            UserSettings,
            | 'workweekDays'
            | 'autoTrackIdleThresholdSeconds'
            | 'autoTrackSwitchBufferSeconds'
            | 'autoPauseIdleEnabled'
            | 'autoDisplayTrackingEnabled'
            | 'autoMeetingMinutesEnabled'
            | 'autoCompleteArchiveMiscTasksEnabled'
            | 'aiInsightsLanguage'
            | 'desktopIdleWatts'
            | 'desktopMaxWatts'
            | 'electricityRateBdtPerKwh'
          >
        >
    ) => {
      const nowIso = new Date().toISOString();
      const validPresets: NotificationSoundPreset[] = ['chime', 'bell', 'pulse', 'soft', 'none'];
      setStore((prev) => {
        const nextIdleW = clampNumber(
          Math.round(
            Number(
              updates.desktopIdleWatts ??
                prev.settings.desktopIdleWatts ??
                DEFAULT_DESKTOP_IDLE_WATTS
            )
          ),
          5,
          1000
        );
        const nextMaxW = Math.max(
          nextIdleW + 5,
          clampNumber(
            Math.round(
              Number(
                updates.desktopMaxWatts ??
                  prev.settings.desktopMaxWatts ??
                  DEFAULT_DESKTOP_MAX_WATTS
              )
            ),
            15,
            2500
          )
        );
        const nextRate = clampNumber(
          Math.round(
            Number(
              updates.electricityRateBdtPerKwh ??
                prev.settings.electricityRateBdtPerKwh ??
                DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH
            ) * 100
          ) / 100,
          0,
          500
        );
        const nextIdleThreshold = clampNumber(
          Math.round(
            Number(
              updates.autoTrackIdleThresholdSeconds ??
                prev.settings.autoTrackIdleThresholdSeconds ??
                60
            )
          ),
          30,
          600
        );
        const nextSwitchBuffer = clampNumber(
          Math.round(
            Number(
              updates.autoTrackSwitchBufferSeconds ??
                prev.settings.autoTrackSwitchBufferSeconds ??
                30
            )
          ),
          5,
          180
        );

        return {
          ...prev,
          settings: {
            ...prev.settings,
            displayName: cleanText(
              updates.displayName || 'Mirja Riyadh',
              FIELD_LIMITS.DISPLAY_NAME_MAX
            ),
            weeklyTargetHours: clampNumber(
              Number(updates.weeklyTargetHours),
              FIELD_LIMITS.MIN_WEEKLY_HOURS,
              FIELD_LIMITS.MAX_WEEKLY_HOURS
            ),
            dailyTargetHours: clampNumber(
              Number(updates.dailyTargetHours),
              FIELD_LIMITS.MIN_DAILY_HOURS,
              FIELD_LIMITS.MAX_DAILY_HOURS
            ),
            workweekStart: updates.workweekStart === 'sunday' ? 'sunday' : 'monday',
            workweekDays:
              updates.workweekDays !== undefined
                ? cleanWorkweekDays(updates.workweekDays)
                : prev.settings.workweekDays || [1, 2, 3, 4, 5],
            defaultHourlyRate: clampNumber(
              Number(updates.defaultHourlyRate),
              0,
              FIELD_LIMITS.MAX_HOURLY_RATE
            ),
            notificationSoundEnabled: Boolean(updates.notificationSoundEnabled),
            notificationSoundPreset: validPresets.includes(updates.notificationSoundPreset)
              ? updates.notificationSoundPreset
              : 'chime',
            notificationVolume: clampNumber(Math.round(Number(updates.notificationVolume)), 0, 100),
            reminderIntervalMinutes: clampNumber(
              Math.round(Number(updates.reminderIntervalMinutes)),
              0,
              240
            ),
            jsonBackupPath: cleanBackupPath(updates.jsonBackupPath),
            jsonBackupFileName: cleanBackupFileNameTemplate(updates.jsonBackupFileName),
            jsonAutoSyncEnabled: Boolean(updates.jsonAutoSyncEnabled),
            autoPauseIdleEnabled:
              typeof updates.autoPauseIdleEnabled === 'boolean'
                ? updates.autoPauseIdleEnabled
                : prev.settings.autoPauseIdleEnabled ?? true,
            autoDisplayTrackingEnabled:
              typeof updates.autoDisplayTrackingEnabled === 'boolean'
                ? updates.autoDisplayTrackingEnabled
                : prev.settings.autoDisplayTrackingEnabled ?? true,
            autoMeetingMinutesEnabled:
              typeof updates.autoMeetingMinutesEnabled === 'boolean'
                ? updates.autoMeetingMinutesEnabled
                : prev.settings.autoMeetingMinutesEnabled ?? true,
            autoCompleteArchiveMiscTasksEnabled:
              typeof updates.autoCompleteArchiveMiscTasksEnabled === 'boolean'
                ? updates.autoCompleteArchiveMiscTasksEnabled
                : prev.settings.autoCompleteArchiveMiscTasksEnabled ?? true,
            autoTrackIdleThresholdSeconds: nextIdleThreshold,
            autoTrackSwitchBufferSeconds: nextSwitchBuffer,
            aiInsightsLanguage:
              updates.aiInsightsLanguage !== undefined
                ? cleanAiInsightsLanguage(updates.aiInsightsLanguage)
                : prev.settings.aiInsightsLanguage || 'bilingual_bn_en',
            desktopIdleWatts: nextIdleW,
            desktopMaxWatts: nextMaxW,
            electricityRateBdtPerKwh: nextRate,
            updatedAt: nowIso,
          },
        };
      });
    },
    []
  );

  const archiveDataOlderThan6Months = useCallback(async () => {
    const cutoffMs = Date.now() - 183 * 24 * 60 * 60 * 1000;
    const nowIso = new Date().toISOString();
    let archivedEntries = 0;
    let archivedTasks = 0;

    setStore((prev) => {
      const touchedMonths = new Set<string>();
      const nextEntries = prev.timeEntries.map((entry) => {
        if (entry.archived) return entry;
        const entryTimeMs = Date.parse(entry.endTime || entry.startTime || `${entry.dateKey}T00:00:00Z`);
        if (Number.isFinite(entryTimeMs) && entryTimeMs < cutoffMs) {
          archivedEntries += 1;
          touchedMonths.add(extractMonthKey(entry.dateKey));
          return { ...entry, archived: true, updatedAt: nowIso };
        }
        return entry;
      });

      const nextTasks = prev.tasks.map((task) => {
        if (task.archived || task.status !== 'done') return task;
        const refIso = task.completedAt || task.updatedAt || task.createdAt || '';
        const taskTimeMs = Date.parse(refIso);
        if (Number.isFinite(taskTimeMs) && taskTimeMs < cutoffMs) {
          archivedTasks += 1;
          return { ...task, archived: true, updatedAt: nowIso };
        }
        return task;
      });

      if (archivedEntries === 0 && archivedTasks === 0) return prev;
      if (archivedTasks > 0) isCoreDirtyRef.current = true;
      for (const m of touchedMonths) dirtyMonthsRef.current.add(m);
      return {
        ...prev,
        timeEntries: nextEntries,
        tasks: nextTasks,
      };
    });

    return { archivedEntries, archivedTasks };
  }, []);

  const compactOldTimeLogs = useCallback(async (days = 30) => {
    const safeDays = clampNumber(Math.round(days), 7, 365);
    const cutoffMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
    const nowIso = new Date().toISOString();
    let compactedCount = 0;

    setStore((prev) => {
      const touchedMonths = new Set<string>();
      const nextEntries = prev.timeEntries.map((entry) => {
        if (!entry.activity) return entry;
        const entryTimeMs = Date.parse(entry.endTime || entry.startTime || `${entry.dateKey}T00:00:00Z`);
        if (Number.isFinite(entryTimeMs) && entryTimeMs < cutoffMs) {
          compactedCount += 1;
          touchedMonths.add(extractMonthKey(entry.dateKey));
          const { activity: _stripped, ...rest } = entry;
          return { ...rest, updatedAt: nowIso };
        }
        return entry;
      });

      if (compactedCount === 0) return prev;
      for (const m of touchedMonths) dirtyMonthsRef.current.add(m);
      return {
        ...prev,
        timeEntries: nextEntries,
      };
    });

    return { compactedCount };
  }, []);

  const loadSampleWorkspace = useCallback(async () => {
    setStore((prev) => buildSampleWorkspaceData(prev.settings));
  }, []);

  const exportWorkspaceJson = useCallback(() => {
    return buildWorkspaceBackupJson(storeRef.current);
  }, []);

  const exportModularBackupJson = useCallback(() => {
    return buildModularBackupBundleJson(storeRef.current);
  }, []);

  const importWorkspaceJson = useCallback((jsonText: string) => {
    const rawParsed = JSON.parse(jsonText) as Record<string, unknown>;
    const parsed: Partial<WorkspaceStoreData> & Record<string, unknown> = isModularBackupBundle(
      rawParsed
    )
      ? flattenModularBundleToWorkspacePayload(rawParsed)
      : (rawParsed as Partial<WorkspaceStoreData> & Record<string, unknown>);

    const normalized = normalizeWorkspaceData(parsed);
    restoreAiMemoryFromBackup(parsed);
    const remoteUpdatedAt = extractBackupUpdatedAt(parsed);
    if (remoteUpdatedAt) {
      setLastPulledBackupUpdatedAt('json', remoteUpdatedAt);
    }

    // Mark all restored modular partitions dirty so desktop backup folder mirrors the restored state
    isCoreDirtyRef.current = true;
    const restoredMonths = collectAllPresentMonthKeys(normalized, { includeCurrentMonth: true });
    for (const m of restoredMonths) dirtyMonthsRef.current.add(m);
    const restoredYears = collectAllPresentAiYearKeys({ includeCurrentYear: true });
    for (const y of restoredYears) dirtyAiYearsRef.current.add(y);

    suppressAutoSyncRef.current = true;
    setStore((prev) => {
      const nextStore: WorkspaceStoreData = {
        ...normalized,
        activeTimer: prev.activeTimer,
        settings: {
          ...normalized.settings,
          jsonBackupPath:
            parsed.settings?.jsonBackupPath !== undefined &&
            cleanBackupPath(parsed.settings.jsonBackupPath)
              ? normalized.settings.jsonBackupPath
              : prev.settings.jsonBackupPath,
          jsonBackupFileName:
            parsed.settings?.jsonBackupFileName !== undefined &&
            String(parsed.settings.jsonBackupFileName).trim()
              ? normalized.settings.jsonBackupFileName
              : prev.settings.jsonBackupFileName,
          jsonAutoSyncEnabled: prev.settings.jsonAutoSyncEnabled,
          autoPauseIdleEnabled: prev.settings.autoPauseIdleEnabled,
          autoTrackIdleThresholdSeconds: prev.settings.autoTrackIdleThresholdSeconds,
          autoDisplayTrackingEnabled: prev.settings.autoDisplayTrackingEnabled,
          desktopIdleWatts: prev.settings.desktopIdleWatts,
          desktopMaxWatts: prev.settings.desktopMaxWatts,
        },
      };
      storeRef.current = nextStore;
      return nextStore;
    });
  }, []);

  /**
   * Merge-safe import/sync helper used by Google Drive Backup and dual-device sync.
   * Supports both the new structured `CadenceModularBundle` and legacy `cadence-backup.json`.
   */
  const mergeWorkspaceBackupJson = useCallback(
    (jsonText: string, sourceTarget: 'json' | 'drive' = 'drive') => {
      const rawParsed = JSON.parse(jsonText) as Record<string, unknown>;
      const parsed: Partial<WorkspaceStoreData> & Record<string, unknown> = isModularBackupBundle(
        rawParsed
      )
        ? flattenModularBundleToWorkspacePayload(rawParsed)
        : (rawParsed as Partial<WorkspaceStoreData> & Record<string, unknown>);

      const remoteUpdatedAt = extractBackupUpdatedAt(parsed);
      const remoteDeviceId = extractBackupDeviceId(parsed);
      const lastPulledAt = getLastPulledBackupUpdatedAt(sourceTarget);
      const wasRemoteNewer = Boolean(!lastPulledAt || !remoteUpdatedAt || remoteUpdatedAt > lastPulledAt);

      const mergeResult = mergeWorkspaceStores(storeRef.current, parsed);
      const aiMergeResult = mergeAiMemoryFromBackup(parsed, mergeResult.merged.deletedIds);
      const pulledChanges = mergeResult.pulledChanges + aiMergeResult.pulledChanges;

      if (mergeResult.pulledChanges > 0) {
        suppressAutoSyncRef.current = true;
        storeRef.current = mergeResult.merged;
        setStore(mergeResult.merged);
      }

      const freshTimestamp = new Date().toISOString();
      const effectiveUpdatedAt =
        remoteUpdatedAt && remoteUpdatedAt > freshTimestamp ? remoteUpdatedAt : freshTimestamp;
      setLastPulledBackupUpdatedAt(sourceTarget, effectiveUpdatedAt);

      const mergedJson = buildWorkspaceBackupJson(mergeResult.merged, {
        updatedAt: effectiveUpdatedAt,
      });

      return {
        mergedJson,
        pulledChanges,
        remoteDeviceId,
        remoteUpdatedAt,
        wasRemoteNewer,
      };
    },
    []
  );

  /**
   * One-time zero-data-loss migration from legacy monolithic `cadence-backup.json`
   * into the modular `CadenceData/` folder hierarchy, renaming the old file to `cadence-backup.legacy.json`.
   */
  const runLegacyMigrationIfNeeded = useCallback(
    async (targetDir: string, legacyFileName: string): Promise<{ migrated: boolean; legacyRenamedName?: string; error?: string }> => {
      const desktop = window.cadenceDesktop;
      if (
        !desktop?.modularInspect ||
        !desktop?.modularReadFile ||
        !desktop?.modularWriteFile ||
        !desktop?.modularRenameLegacy
      ) {
        return { migrated: false };
      }

      const inspect = await desktop.modularInspect({ defaultDir: targetDir, legacyFileName });
      if (!inspect.ok || inspect.hasModularCore || !inspect.hasLegacyBackup) {
        return { migrated: false };
      }

      const legacyRead = await desktop.modularReadFile({
        defaultDir: targetDir,
        category: 'legacy',
        legacyFileName,
      });
      if (!legacyRead.exists || typeof legacyRead.jsonText !== 'string' || !legacyRead.jsonText.trim()) {
        return { migrated: false };
      }

      let parsedLegacy: Partial<WorkspaceStoreData> & Record<string, unknown>;
      try {
        const raw = JSON.parse(legacyRead.jsonText) as Record<string, unknown>;
        parsedLegacy = isModularBackupBundle(raw)
          ? flattenModularBundleToWorkspacePayload(raw)
          : (raw as Partial<WorkspaceStoreData> & Record<string, unknown>);
      } catch {
        return { migrated: false, error: 'Legacy cadence-backup.json could not be parsed.' };
      }

      // First merge legacy backup safely with any in-memory/localStorage data so zero work is lost
      const mergedStoreRes = mergeWorkspaceStores(storeRef.current, parsedLegacy);
      mergeAiMemoryFromBackup(parsedLegacy, mergedStoreRes.merged.deletedIds);
      const combinedStore = mergedStoreRes.merged;

      if (mergedStoreRes.pulledChanges > 0) {
        suppressAutoSyncRef.current = true;
        storeRef.current = combinedStore;
        setStore(combinedStore);
      }

      const migrationTs = new Date().toISOString();
      const splitFromLegacy = splitLegacyMonolithicBackup(parsedLegacy, {
        updatedAt: migrationTs,
      });

      // Build unified modular files from the merged local + legacy state
      const coreFile = buildCoreStateFile(combinedStore, { updatedAt: migrationTs });
      const monthlyFiles = partitionAllMonthlyLogs(combinedStore, {
        updatedAt: migrationTs,
        includeCurrentMonth: true,
      });
      // Ensure any month present in the legacy file that wasn't already captured is preserved
      for (const [mKey, mFile] of Object.entries(splitFromLegacy.monthlyLogs)) {
        if (!monthlyFiles[mKey]) {
          monthlyFiles[mKey] = mFile;
        }
      }
      const aiFiles = partitionAllAiHistoryByYear({
        updatedAt: migrationTs,
        includeCurrentYear: true,
      });
      for (const [yKey, yFile] of Object.entries(splitFromLegacy.aiHistory)) {
        if (!aiFiles[yKey]) {
          aiFiles[yKey] = yFile;
        }
      }

      // Write all monthly logs & AI history first, then core-state.json last as commit marker
      for (const [mKey, mFile] of Object.entries(monthlyFiles)) {
        const res = await desktop.modularWriteFile({
          defaultDir: targetDir,
          category: 'monthly',
          key: mKey,
          jsonText: JSON.stringify(mFile, null, 2),
        });
        if (!res.ok) {
          return { migrated: false, error: res.error || `Failed migrating logs-${mKey}.json` };
        }
        loadedHistoricalMonthsRef.current.add(mKey);
      }

      for (const [yKey, yFile] of Object.entries(aiFiles)) {
        const res = await desktop.modularWriteFile({
          defaultDir: targetDir,
          category: 'ai',
          key: yKey,
          jsonText: JSON.stringify(yFile, null, 2),
        });
        if (!res.ok) {
          return { migrated: false, error: res.error || `Failed migrating insights-${yKey}.json` };
        }
        loadedHistoricalAiYearsRef.current.add(yKey);
      }

      const coreWrite = await desktop.modularWriteFile({
        defaultDir: targetDir,
        category: 'core',
        jsonText: JSON.stringify(coreFile, null, 2),
      });
      if (!coreWrite.ok) {
        return { migrated: false, error: coreWrite.error || 'Failed writing CadenceData/core-state.json' };
      }

      // Safely rename cadence-backup.json -> cadence-backup.legacy.json as fallback
      const renameRes = await desktop.modularRenameLegacy({
        defaultDir: targetDir,
        legacyFileName,
      });

      isCoreDirtyRef.current = false;
      dirtyMonthsRef.current.clear();
      dirtyAiYearsRef.current.clear();
      setLastPulledBackupUpdatedAt('json', migrationTs);

      const renamedName = renameRes.legacyFileName || 'cadence-backup.legacy.json';
      setMigratedLegacyFileName(renamedName);
      return { migrated: true, legacyRenamedName: renamedName };
    },
    []
  );

  /**
   * Seamlessly loads older historical monthly-logs (`logs-YYYY-MM.json`) and
   * AI history files (`insights-YYYY.json`) on demand when viewing reports, charts, or AI history.
   */
  const loadHistoricalModularData = useCallback(
    async (options?: { force?: boolean }): Promise<number> => {
      const desktop = window.cadenceDesktop;
      const targetDir = cleanBackupPath(storeRef.current.settings.jsonBackupPath);
      if (!desktop?.modularInspect || !desktop?.modularReadFile || !targetDir) {
        return 0;
      }

      const legacyFileName = resolveBackupFileName(storeRef.current.settings.jsonBackupFileName);
      const inspect = await desktop.modularInspect({ defaultDir: targetDir, legacyFileName });
      if (!inspect.ok || !inspect.hasModularCore) return 0;

      let totalPulled = 0;
      let latestStore = storeRef.current;
      let storeEntriesChanged = false;

      for (const monthKey of inspect.months) {
        if (!options?.force && loadedHistoricalMonthsRef.current.has(monthKey)) continue;
        const read = await desktop.modularReadFile({
          defaultDir: targetDir,
          category: 'monthly',
          key: monthKey,
        });
        if (read.exists && typeof read.jsonText === 'string' && read.jsonText.trim()) {
          try {
            const parsed = JSON.parse(read.jsonText) as Partial<MonthlyLogFile> &
              Record<string, unknown>;
            const merged = mergeMonthlyLogIntoLocal(latestStore, parsed);
            totalPulled += merged.pulledChanges;
            if (merged.timeEntriesChanged) {
              latestStore = {
                ...latestStore,
                timeEntries: merged.nextTimeEntries,
              };
              storeEntriesChanged = true;
            }
          } catch {
            // Skip malformed historical file safely
          }
        }
        loadedHistoricalMonthsRef.current.add(monthKey);
      }

      for (const yearKey of inspect.aiYears) {
        if (!options?.force && loadedHistoricalAiYearsRef.current.has(yearKey)) continue;
        const read = await desktop.modularReadFile({
          defaultDir: targetDir,
          category: 'ai',
          key: yearKey,
        });
        if (read.exists && typeof read.jsonText === 'string' && read.jsonText.trim()) {
          try {
            const parsed = JSON.parse(read.jsonText) as Partial<AiHistoryYearFile> &
              Record<string, unknown>;
            const merged = mergeAiHistoryYearIntoLocal(parsed, latestStore.deletedIds);
            totalPulled += merged.pulledChanges;
          } catch {
            // Skip malformed AI history file safely
          }
        }
        loadedHistoricalAiYearsRef.current.add(yearKey);
      }

      if (storeEntriesChanged) {
        suppressAutoSyncRef.current = true;
        storeRef.current = latestStore;
        setStore(latestStore);
      }

      return totalPulled;
    },
    []
  );

  // Two-way modular CadenceData/ sync (dirty-flag per-module pull + merge + push)
  const syncJsonBackup = useCallback(
    async (options?: {
      silent?: boolean;
      promptFolderIfMissing?: boolean;
      dirtyOnly?: boolean;
    }): Promise<JsonSyncResult> => {
      const silent = Boolean(options?.silent);
      const promptFolderIfMissing = options?.promptFolderIfMissing ?? !silent;
      const dirtyOnly = Boolean(options?.dirtyOnly);

      if (syncInFlightRef.current) {
        if (silent) {
          pendingAutoSyncRef.current = true;
        }
        return { ok: false, mode: 'canceled', message: 'Sync already in progress.' };
      }

      syncInFlightRef.current = true;
      pendingAutoSyncRef.current = false;
      if (!silent) setSyncingJson(true);

      try {
        let currentStore = storeRef.current;
        const fileName = resolveBackupFileName(currentStore.settings.jsonBackupFileName);
        const desktop = window.cadenceDesktop;

        // 1) Electron Desktop: Modular CadenceData/ architecture with dirty-flag writes & dual-PC merge guard
        if (
          desktop?.modularInspect &&
          desktop?.modularReadFile &&
          desktop?.modularWriteFile
        ) {
          let targetDir = cleanBackupPath(currentStore.settings.jsonBackupPath);

          if (!targetDir) {
            if (!promptFolderIfMissing || !desktop.pickBackupFolder) {
              return {
                ok: false,
                mode: 'canceled',
                message: 'Set a default folder in Settings & Backup.',
              };
            }
            const picked = await desktop.pickBackupFolder('');
            if (picked.canceled || !picked.path) {
              return { ok: false, mode: 'canceled', message: '' };
            }
            targetDir = cleanBackupPath(picked.path);
            if (!targetDir) {
              return { ok: false, mode: 'canceled', message: '' };
            }
            const nowIso = new Date().toISOString();
            const updatedLocal: WorkspaceStoreData = {
              ...storeRef.current,
              settings: {
                ...storeRef.current.settings,
                jsonBackupPath: targetDir,
                updatedAt: nowIso,
              },
            };
            suppressAutoSyncRef.current = true;
            storeRef.current = updatedLocal;
            setStore(updatedLocal);
            currentStore = updatedLocal;
          }

          // Step A: Automatic one-time safe migration from legacy cadence-backup.json -> CadenceData/
          const migResult = await runLegacyMigrationIfNeeded(targetDir, fileName);
          if (migResult.error) {
            return { ok: false, mode: 'error', message: migResult.error };
          }
          if (migResult.migrated) {
            return {
              ok: true,
              mode: 'synced',
              filePath: `${targetDir}/CadenceData`,
              message: `Migrated to CadenceData/ (saved ${migResult.legacyRenamedName || 'cadence-backup.legacy.json'})`,
            };
          }

          const inspect = await desktop.modularInspect({
            defaultDir: targetDir,
            legacyFileName: fileName,
          });
          if (!inspect.ok) {
            return { ok: false, mode: 'error', message: inspect.error || 'Could not inspect CadenceData folder.' };
          }

          const currentMonth = getCurrentMonthKey();
          const currentYear = getCurrentYearKey();
          const isBootstrap = !inspect.hasModularCore;

          // If brand-new backup folder (no core-state.json yet), mark all local partitions to bootstrap cleanly
          if (isBootstrap) {
            isCoreDirtyRef.current = true;
            for (const m of collectAllPresentMonthKeys(storeRef.current, { includeCurrentMonth: true })) {
              dirtyMonthsRef.current.add(m);
            }
            for (const y of collectAllPresentAiYearKeys({ includeCurrentYear: true })) {
              dirtyAiYearsRef.current.add(y);
            }
          }

          let workingStore = storeRef.current;
          let workingStoreMutated = false;
          let totalPulled = 0;
          let filesWritten = 0;
          const pushTimestamp = new Date().toISOString();

          // Step B: Core state (`CadenceData/core-state.json`)
          // During dirty-only debounced writes, SKIP core-state completely if isCoreDirty is false!
          const shouldTouchCore = !dirtyOnly || isCoreDirtyRef.current || isBootstrap;
          if (shouldTouchCore) {
            const coreRead = await desktop.modularReadFile({
              defaultDir: targetDir,
              category: 'core',
            });
            if (coreRead.error) {
              return { ok: false, mode: 'error', message: coreRead.error };
            }

            if (coreRead.exists && typeof coreRead.jsonText === 'string' && coreRead.jsonText.trim()) {
              let parsedCore: Partial<CoreStateFile> & Record<string, unknown>;
              try {
                parsedCore = JSON.parse(coreRead.jsonText) as Partial<CoreStateFile> &
                  Record<string, unknown>;
              } catch {
                return {
                  ok: false,
                  mode: 'error',
                  message: 'CadenceData/core-state.json is invalid JSON.',
                };
              }
              const coreMerge = mergeCoreStateIntoLocal(workingStore, parsedCore);
              workingStore = coreMerge.mergedStore;
              totalPulled += coreMerge.pulledChanges;
              if (coreMerge.storeChanged) {
                workingStoreMutated = true;
              }
            }

            const nextCoreObj = buildCoreStateFile(workingStore, { updatedAt: pushTimestamp });
            const nextCoreJson = JSON.stringify(nextCoreObj, null, 2);
            const needsCoreWrite =
              !coreRead.exists ||
              typeof coreRead.jsonText !== 'string' ||
              !areCoreStateJsonsEquivalent(nextCoreJson, coreRead.jsonText);

            if (needsCoreWrite) {
              const writeRes = await desktop.modularWriteFile({
                defaultDir: targetDir,
                category: 'core',
                jsonText: nextCoreJson,
              });
              if (!writeRes.ok) {
                return { ok: false, mode: 'error', message: writeRes.error || 'Failed writing core-state.json' };
              }
              filesWritten += 1;
            }
            isCoreDirtyRef.current = false;
          }

          // Step C: Monthly Logs (`CadenceData/monthly-logs/logs-YYYY-MM.json`)
          // In daily work, ONLY touches the current month (and any specifically edited/dirty month)
          const monthsToSync = new Set<string>(dirtyMonthsRef.current);
          if (!dirtyOnly) {
            monthsToSync.add(currentMonth);
          }

          for (const monthKey of monthsToSync) {
            const monthRead = await desktop.modularReadFile({
              defaultDir: targetDir,
              category: 'monthly',
              key: monthKey,
            });
            if (monthRead.error) {
              return { ok: false, mode: 'error', message: monthRead.error };
            }

            if (monthRead.exists && typeof monthRead.jsonText === 'string' && monthRead.jsonText.trim()) {
              try {
                const parsedMonth = JSON.parse(monthRead.jsonText) as Partial<MonthlyLogFile> &
                  Record<string, unknown>;
                const monthMerge = mergeMonthlyLogIntoLocal(workingStore, parsedMonth);
                totalPulled += monthMerge.pulledChanges;
                if (monthMerge.timeEntriesChanged) {
                  workingStore = {
                    ...workingStore,
                    timeEntries: monthMerge.nextTimeEntries,
                  };
                  workingStoreMutated = true;
                }
              } catch {
                // If remote monthly file was corrupted, overwrite safely with clean local partition
              }
            }

            const nextMonthObj = buildMonthlyLogFileForMonth(workingStore, monthKey, {
              updatedAt: pushTimestamp,
            });
            const hasMonthData =
              nextMonthObj.timeLogs.length > 0 ||
              nextMonthObj.bdtTransactions.length > 0 ||
              nextMonthObj.dailyWrapUps.length > 0 ||
              nextMonthObj.dailyEnergyLogs.length > 0;
            const nextMonthJson = JSON.stringify(nextMonthObj, null, 2);

            const shouldWriteMonth =
              (hasMonthData || monthRead.exists || monthKey === currentMonth) &&
              (!monthRead.exists ||
                typeof monthRead.jsonText !== 'string' ||
                !areMonthlyLogJsonsEquivalent(nextMonthJson, monthRead.jsonText));

            if (shouldWriteMonth) {
              const writeRes = await desktop.modularWriteFile({
                defaultDir: targetDir,
                category: 'monthly',
                key: monthKey,
                jsonText: nextMonthJson,
              });
              if (!writeRes.ok) {
                return {
                  ok: false,
                  mode: 'error',
                  message: writeRes.error || `Failed writing logs-${monthKey}.json`,
                };
              }
              filesWritten += 1;
            }
            dirtyMonthsRef.current.delete(monthKey);
            loadedHistoricalMonthsRef.current.add(monthKey);
          }

          // Step D: AI History (`CadenceData/ai-history/insights-YYYY.json`)
          const aiYearsToSync = new Set<string>(dirtyAiYearsRef.current);
          if (!dirtyOnly) {
            aiYearsToSync.add(currentYear);
          }

          for (const yearKey of aiYearsToSync) {
            const aiRead = await desktop.modularReadFile({
              defaultDir: targetDir,
              category: 'ai',
              key: yearKey,
            });
            if (aiRead.error) {
              return { ok: false, mode: 'error', message: aiRead.error };
            }

            if (aiRead.exists && typeof aiRead.jsonText === 'string' && aiRead.jsonText.trim()) {
              try {
                const parsedAi = JSON.parse(aiRead.jsonText) as Partial<AiHistoryYearFile> &
                  Record<string, unknown>;
                const aiMerge = mergeAiHistoryYearIntoLocal(parsedAi, workingStore.deletedIds);
                totalPulled += aiMerge.pulledChanges;
              } catch {
                // Ignore corrupted remote year file
              }
            }

            const nextAiObj = buildAiHistoryFileForYear(yearKey, { updatedAt: pushTimestamp });
            const hasAiData =
              nextAiObj.aiInsightReports.length > 0 || nextAiObj.meetingMinutes.length > 0;
            const nextAiJson = JSON.stringify(nextAiObj, null, 2);

            const shouldWriteAi =
              (hasAiData || aiRead.exists) &&
              (!aiRead.exists ||
                typeof aiRead.jsonText !== 'string' ||
                !areAiHistoryJsonsEquivalent(nextAiJson, aiRead.jsonText));

            if (shouldWriteAi) {
              const writeRes = await desktop.modularWriteFile({
                defaultDir: targetDir,
                category: 'ai',
                key: yearKey,
                jsonText: nextAiJson,
              });
              if (!writeRes.ok) {
                return {
                  ok: false,
                  mode: 'error',
                  message: writeRes.error || `Failed writing insights-${yearKey}.json`,
                };
              }
              filesWritten += 1;
            }
            dirtyAiYearsRef.current.delete(yearKey);
            loadedHistoricalAiYearsRef.current.add(yearKey);
          }

          if (workingStoreMutated) {
            suppressAutoSyncRef.current = true;
            storeRef.current = workingStore;
            setStore(workingStore);
          }

          if (filesWritten > 0 || totalPulled > 0) {
            setLastPulledBackupUpdatedAt('json', pushTimestamp);
          }

          return {
            ok: true,
            mode: filesWritten > 0 && totalPulled === 0 ? 'pushed' : 'synced',
            pulledChanges: totalPulled,
            filePath: `${targetDir}/CadenceData`,
            message:
              totalPulled > 0 && filesWritten > 0
                ? `Pulled ${totalPulled} & updated ${filesWritten} file${filesWritten === 1 ? '' : 's'}`
                : totalPulled > 0
                  ? `Pulled ${totalPulled} update${totalPulled === 1 ? '' : 's'}`
                  : filesWritten > 0
                    ? `Saved ${filesWritten} CadenceData file${filesWritten === 1 ? '' : 's'}`
                    : 'CadenceData up to date',
          };
        }

        // 2) Web Browser: use linked File System Access handle if available
        const syncWithWebHandle = async (
          handle: WebFileSystemFileHandle
        ): Promise<JsonSyncResult> => {
          const file = await handle.getFile();
          const existingText = await file.text();
          let mergedStore = storeRef.current;
          let pulledChanges = 0;

          if (existingText.trim()) {
            let parsed: Partial<WorkspaceStoreData> & Record<string, unknown>;
            try {
              const raw = JSON.parse(existingText) as Record<string, unknown>;
              parsed = isModularBackupBundle(raw)
                ? flattenModularBundleToWorkspacePayload(raw)
                : (raw as Partial<WorkspaceStoreData> & Record<string, unknown>);
            } catch {
              return {
                ok: false,
                mode: 'error',
                message: 'Selected JSON file is invalid.',
              };
            }
            const mergeResult = mergeWorkspaceStores(storeRef.current, parsed);
            const aiMergeResult = mergeAiMemoryFromBackup(parsed, mergeResult.merged.deletedIds);
            mergedStore = mergeResult.merged;
            pulledChanges = mergeResult.pulledChanges + aiMergeResult.pulledChanges;

            if (mergeResult.pulledChanges > 0) {
              suppressAutoSyncRef.current = true;
              storeRef.current = mergedStore;
              setStore(mergedStore);
            }
            const remoteUpdatedAt = extractBackupUpdatedAt(parsed);
            if (remoteUpdatedAt) {
              setLastPulledBackupUpdatedAt('json', remoteUpdatedAt);
            }
          }

          const pushTimestamp = new Date().toISOString();
          const nextJson = buildWorkspaceBackupJson(mergedStore, { updatedAt: pushTimestamp });
          if (!areBackupJsonContentsEquivalent(nextJson, existingText)) {
            const writable = await handle.createWritable();
            await writable.write(nextJson);
            await writable.close();
            setLastPulledBackupUpdatedAt('json', pushTimestamp);
            return {
              ok: true,
              mode: pulledChanges > 0 ? 'synced' : 'pushed',
              pulledChanges,
              filePath: handle.name,
              message:
                pulledChanges > 0
                  ? `Pulled ${pulledChanges} & pushed`
                  : `Synced ${handle.name}`,
            };
          }

          return {
            ok: true,
            mode: 'synced',
            pulledChanges,
            filePath: handle.name,
            message:
              pulledChanges > 0
                ? `Pulled ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}`
                : 'Up to date',
          };
        };

        if (webFileHandleRef.current) {
          try {
            return await syncWithWebHandle(webFileHandleRef.current);
          } catch {
            webFileHandleRef.current = null;
            if (silent) {
              return { ok: false, mode: 'canceled', message: '' };
            }
          }
        }

        if (silent) {
          return { ok: false, mode: 'canceled', message: '' };
        }

        const winWithPicker = window as unknown as {
          showOpenFilePicker?: (opts?: unknown) => Promise<WebFileSystemFileHandle[]>;
        };
        if (window.self === window.top && typeof winWithPicker.showOpenFilePicker === 'function') {
          try {
            const handles = await winWithPicker.showOpenFilePicker({
              multiple: false,
              types: [
                {
                  description: 'Cadence JSON Backup',
                  accept: { 'application/json': ['.json'] },
                },
              ],
            });
            if (handles?.[0]) {
              webFileHandleRef.current = handles[0];
              return await syncWithWebHandle(handles[0]);
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return { ok: false, mode: 'canceled', message: '' };
            }
            // Fall through to standard JSON download when picker is blocked
          }
        }

        // Fallback for browsers without direct file-handle access (or iframe preview)
        const json = buildModularBackupBundleJson(storeRef.current);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return {
          ok: true,
          mode: 'pushed',
          filePath: fileName,
          message: `Exported ${fileName}`,
        };
      } catch (err) {
        return {
          ok: false,
          mode: 'error',
          message: err instanceof Error ? err.message : 'JSON sync failed.',
        };
      } finally {
        syncInFlightRef.current = false;
        if (!silent) setSyncingJson(false);
        if (pendingAutoSyncRef.current && storeRef.current.settings.jsonAutoSyncEnabled) {
          pendingAutoSyncRef.current = false;
          window.setTimeout(() => {
            void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: true });
          }, 5000);
        }
      }
    },
    [runLegacyMigrationIfNeeded]
  );

  /**
   * Forces all present modular partitions (core-state, all monthly-logs, all ai-history)
   * to be written to the configured CadenceData/ folder (used after restoring a full backup).
   */
  const syncAllModularFilesToDisk = useCallback(async (): Promise<JsonSyncResult> => {
    isCoreDirtyRef.current = true;
    for (const m of collectAllPresentMonthKeys(storeRef.current, { includeCurrentMonth: true })) {
      dirtyMonthsRef.current.add(m);
    }
    for (const y of collectAllPresentAiYearKeys({ includeCurrentYear: true })) {
      dirtyAiYearsRef.current.add(y);
    }
    return syncJsonBackup({ silent: false, promptFolderIfMissing: false, dirtyOnly: true });
  }, [syncJsonBackup]);

  // Listen for scoped AI / Finance / Wrap-Up / Energy / Meeting Minutes updates to mark exact dirty module
  useEffect(() => {
    const handleAiMemoryUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<AiMemoryUpdateDetail | undefined>).detail;
      const scope = detail?.scope || 'core';
      if (scope === 'monthly') {
        dirtyMonthsRef.current.add(extractMonthKey(detail?.periodKey, getCurrentMonthKey()));
      } else if (scope === 'ai_history') {
        dirtyAiYearsRef.current.add(
          detail?.periodKey && /^\d{4}$/.test(detail.periodKey)
            ? detail.periodKey
            : getCurrentYearKey()
        );
      } else if (scope === 'all') {
        isCoreDirtyRef.current = true;
        dirtyMonthsRef.current.add(getCurrentMonthKey());
        dirtyAiYearsRef.current.add(getCurrentYearKey());
      } else {
        isCoreDirtyRef.current = true;
      }
      setAiMemoryRevision((rev) => rev + 1);
    };
    window.addEventListener(AI_MEMORY_UPDATED_EVENT, handleAiMemoryUpdate);
    return () => {
      window.removeEventListener(AI_MEMORY_UPDATED_EVENT, handleAiMemoryUpdate);
    };
  }, []);

  // Core state fingerprint (excludes timeEntries, live activeTimer, & volatile project.lastActivityAt)
  const coreSyncFingerprint = useMemo(
    () =>
      JSON.stringify({
        clients: store.clients,
        projects: store.projects.map(({ lastActivityAt: _ignoreLastActivity, ...rest }) => rest),
        tasks: store.tasks,
        weeklySnapshots: store.weeklySnapshots,
        deletedIds: store.deletedIds || {},
        settings: {
          displayName: store.settings.displayName,
          weeklyTargetHours: store.settings.weeklyTargetHours,
          dailyTargetHours: store.settings.dailyTargetHours,
          workweekStart: store.settings.workweekStart,
          defaultHourlyRate: store.settings.defaultHourlyRate,
          notificationSoundEnabled: store.settings.notificationSoundEnabled,
          notificationSoundPreset: store.settings.notificationSoundPreset,
          notificationVolume: store.settings.notificationVolume,
          reminderIntervalMinutes: store.settings.reminderIntervalMinutes,
          autoMeetingMinutesEnabled: store.settings.autoMeetingMinutesEnabled !== false,
          electricityRateBdtPerKwh:
            store.settings.electricityRateBdtPerKwh ?? DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
        },
      }),
    [
      store.clients,
      store.projects,
      store.tasks,
      store.weeklySnapshots,
      store.deletedIds,
      store.settings.displayName,
      store.settings.weeklyTargetHours,
      store.settings.dailyTargetHours,
      store.settings.workweekStart,
      store.settings.defaultHourlyRate,
      store.settings.notificationSoundEnabled,
      store.settings.notificationSoundPreset,
      store.settings.notificationVolume,
      store.settings.reminderIntervalMinutes,
      store.settings.autoMeetingMinutesEnabled,
      store.settings.electricityRateBdtPerKwh,
    ]
  );

  // Per-month TimeEntry map so edits/saves mark ONLY the affected YYYY-MM monthly-log file dirty
  const timeEntriesByMonthMap = useMemo(() => {
    const grouped = new Map<string, TimeEntry[]>();
    for (const entry of store.timeEntries) {
      const mKey = extractMonthKey(entry.dateKey || entry.startTime);
      const list = grouped.get(mKey);
      if (list) list.push(entry);
      else grouped.set(mKey, [entry]);
    }
    const serialized = new Map<string, string>();
    for (const [mKey, list] of grouped.entries()) {
      serialized.set(mKey, JSON.stringify(list));
    }
    return serialized;
  }, [store.timeEntries]);

  // Automatic one-time legacy cadence-backup.json migration on startup whenever a backup folder is configured
  useEffect(() => {
    const targetDir = cleanBackupPath(store.settings.jsonBackupPath);
    if (!targetDir || !window.cadenceDesktop?.modularInspect) return;
    if (hasCheckedLegacyMigrationRef.current === targetDir) return;
    hasCheckedLegacyMigrationRef.current = targetDir;
    const legacyFileName = resolveBackupFileName(store.settings.jsonBackupFileName);
    void runLegacyMigrationIfNeeded(targetDir, legacyFileName);
  }, [
    store.settings.jsonBackupPath,
    store.settings.jsonBackupFileName,
    runLegacyMigrationIfNeeded,
  ]);

  // Auto-sync on startup / toggle enable / target path change + Electron/browser window focus + 60s poll
  useEffect(() => {
    if (!store.settings.jsonAutoSyncEnabled) return;

    void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: false });

    const triggerFocusPull = () => {
      const now = Date.now();
      if (now - lastFocusSyncMsRef.current < 2500) return;
      lastFocusSyncMsRef.current = now;
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: false });
    };

    window.addEventListener('focus', triggerFocusPull);
    const unsubDesktopFocus = window.cadenceDesktop?.onWindowFocus?.(() => {
      triggerFocusPull();
    });

    const interval = window.setInterval(() => {
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: false });
    }, 60_000);

    return () => {
      window.removeEventListener('focus', triggerFocusPull);
      unsubDesktopFocus?.();
      window.clearInterval(interval);
    };
  }, [
    store.settings.jsonAutoSyncEnabled,
    store.settings.jsonBackupPath,
    store.settings.jsonBackupFileName,
    syncJsonBackup,
  ]);

  // Debounced per-module dirty-flag sync whenever local core, monthly logs, or AI history changes
  useEffect(() => {
    const aiRevisionChanged = aiMemoryRevision !== lastHandledAiRevRef.current;
    if (aiRevisionChanged) {
      lastHandledAiRevRef.current = aiMemoryRevision;
    }

    if (!hasMountedAutoSyncRef.current) {
      hasMountedAutoSyncRef.current = true;
      prevCoreFingerprintRef.current = coreSyncFingerprint;
      prevTimeByMonthRef.current = timeEntriesByMonthMap;
      return;
    }

    const coreChanged = prevCoreFingerprintRef.current !== coreSyncFingerprint;
    prevCoreFingerprintRef.current = coreSyncFingerprint;

    const changedMonths: string[] = [];
    const prevMonths = prevTimeByMonthRef.current;
    if (prevMonths) {
      const allMonthKeys = new Set<string>([
        ...prevMonths.keys(),
        ...timeEntriesByMonthMap.keys(),
      ]);
      for (const mKey of allMonthKeys) {
        if (prevMonths.get(mKey) !== timeEntriesByMonthMap.get(mKey)) {
          changedMonths.push(mKey);
        }
      }
    }
    prevTimeByMonthRef.current = timeEntriesByMonthMap;

    // Never let suppressAutoSyncRef (from a store import/pull) swallow a fresh Finance/AI edit
    if (suppressAutoSyncRef.current && !aiRevisionChanged) {
      suppressAutoSyncRef.current = false;
      return;
    }
    if (aiRevisionChanged) {
      suppressAutoSyncRef.current = false;
    }

    if (coreChanged) {
      isCoreDirtyRef.current = true;
    }
    for (const mKey of changedMonths) {
      dirtyMonthsRef.current.add(mKey);
    }

    const hasAnyDirtyModule =
      isCoreDirtyRef.current ||
      dirtyMonthsRef.current.size > 0 ||
      dirtyAiYearsRef.current.size > 0;

    if (!store.settings.jsonAutoSyncEnabled || !hasAnyDirtyModule) return;

    // Debounce disk writes by 5 seconds and ONLY write dirty module files (e.g. logs-YYYY-MM.json)
    const delayMs = 5000;
    const timeout = window.setTimeout(() => {
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: true });
    }, delayMs);

    const flushOnHide = () => {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(timeout);
        void syncJsonBackup({ silent: true, promptFolderIfMissing: false, dirtyOnly: true });
      }
    };
    document.addEventListener('visibilitychange', flushOnHide);

    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', flushOnHide);
    };
  }, [
    coreSyncFingerprint,
    timeEntriesByMonthMap,
    aiMemoryRevision,
    store.settings.jsonAutoSyncEnabled,
    syncJsonBackup,
  ]);

  // Track browser/OS online connectivity for automatic offline queueing & reconnect flush
  useEffect(() => {
    const handleOnline = () => {
      setIsBrowserOnline(true);
    };
    const handleOffline = () => {
      setIsBrowserOnline(false);
      if (auth.currentUser?.emailVerified) {
        setFirestoreSyncStatus('offline');
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // --- Firebase Firestore Cloud Sync Handlers & Effects ---
  const syncFirestoreNow = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      return {
        ok: false,
        message: 'Sign in with a verified Google account to sync with Firestore.',
      };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setFirestorePendingSync(true);
      setFirestoreSyncStatus('offline');
      setFirestoreSyncError(null);
      return {
        ok: false,
        message: 'Offline — changes are saved locally and queued to sync automatically on reconnect.',
      };
    }
    if (firestoreSyncInFlightRef.current) {
      return { ok: true, message: 'Firestore sync already in progress.' };
    }
    firestoreSyncInFlightRef.current = true;
    setFirestoreSyncStatus('syncing');
    setFirestoreSyncError(null);
    try {
      const uid = user.uid;
      const { remoteStore, remoteIndex, hasAnyRemoteData } = await pullWorkspaceFromFirestore(
        uid,
        storeRef.current.settings
      );
      firestoreRemoteIndexRef.current = remoteIndex;

      let effectiveStore = storeRef.current;
      if (hasAnyRemoteData) {
        const merged = mergeWorkspaceStores(storeRef.current, remoteStore);
        effectiveStore = merged.merged;
        applyingRemoteFirestoreRef.current = true;
        suppressAutoSyncRef.current = true;
        setStore(effectiveStore);
        window.setTimeout(() => {
          applyingRemoteFirestoreRef.current = false;
          suppressAutoSyncRef.current = false;
        }, 50);
      }

      const { writtenCount, deletedCount } = await pushWorkspaceDiffToFirestore(
        uid,
        effectiveStore,
        firestoreRemoteIndexRef.current
      );
      firestoreHydratedUidRef.current = uid;
      setFirestoreHydratedUid(uid);
      lastPushedCloudFingerprintRef.current = computeCloudSyncFingerprint(uid, effectiveStore);
      setFirestorePendingSync(false);
      const nowIso = new Date().toISOString();
      setFirestoreLastSyncedAt(nowIso);
      setFirestoreSyncStatus('synced');
      const totalChanges = writtenCount + deletedCount;
      return {
        ok: true,
        message:
          totalChanges > 0
            ? `Synced with Firestore (${writtenCount} updated, ${deletedCount} removed).`
            : 'Workspace is up to date with Firestore.',
      };
    } catch (err) {
      if (isFirestoreOfflineError(err) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        setFirestorePendingSync(true);
        setFirestoreSyncStatus('offline');
        setFirestoreSyncError(null);
        return {
          ok: false,
          message: 'Offline — pending changes saved locally and queued for automatic sync.',
        };
      }
      const msg = formatFirestoreErrorMessage(err);
      setFirestoreSyncError(msg);
      setFirestoreSyncStatus('error');
      return { ok: false, message: msg };
    } finally {
      firestoreSyncInFlightRef.current = false;
    }
  }, [formatFirestoreErrorMessage, setFirestorePendingSync]);

  const setFirestoreAutoSyncEnabled = useCallback(
    (enabled: boolean) => {
      setFirestoreAutoSyncEnabledState(enabled);
      saveStoredFirestoreAutoSyncEnabled(enabled);
      if (enabled && auth.currentUser?.emailVerified) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setFirestoreSyncStatus('offline');
        } else {
          void syncFirestoreNow();
        }
      }
    },
    [syncFirestoreNow]
  );

  const signInFirestore = useCallback(async () => {
    setFirestoreSyncError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = formatFirestoreErrorMessage(err);
      setFirestoreSyncError(msg);
      setFirestoreSyncStatus('error');
      throw err;
    }
  }, [formatFirestoreErrorMessage]);

  const signOutFirestore = useCallback(async () => {
    await signOutFirebase();
    firestoreHydratedUidRef.current = null;
    setFirestoreHydratedUid(null);
    lastPushedCloudFingerprintRef.current = '';
    firestoreRemoteIndexRef.current = createEmptyRemoteIndex();
    setFirestorePendingSync(false);
    setFirestoreSyncStatus('idle');
    setFirestoreLastSyncedAt(null);
    setFirestoreSyncError(null);
  }, [setFirestorePendingSync]);

  // Verified signed-in UID gate
  const verifiedFirebaseUid =
    firebaseAuthReady && firebaseUser && firebaseUser.emailVerified ? firebaseUser.uid : null;

  // Deterministic fingerprint of ONLY meaningful cloud-synced fields (excludes 1s timer ticks,
  // activeTimer.activity mouse/keyboard telemetry, and machine-local wattage/folder settings)
  const cloudSyncFingerprint = useMemo(() => {
    if (!verifiedFirebaseUid) return '';
    return computeCloudSyncFingerprint(verifiedFirebaseUid, store);
  }, [verifiedFirebaseUid, store]);

  // Initial pull/merge on verified sign-in (and automatic flush when connectivity returns)
  useEffect(() => {
    if (!verifiedFirebaseUid) return;
    if (!firestoreAutoSyncEnabled) {
      if (!isBrowserOnline || firestorePendingSync) {
        setFirestoreSyncStatus('offline');
      }
      return;
    }
    if (!isBrowserOnline) {
      setFirestoreSyncStatus('offline');
      return;
    }
    if (
      firestoreHydratedUidRef.current !== verifiedFirebaseUid ||
      firestorePendingSync ||
      firestoreSyncStatus === 'offline'
    ) {
      void syncFirestoreNow();
    }
  }, [
    verifiedFirebaseUid,
    firestoreAutoSyncEnabled,
    isBrowserOnline,
    firestorePendingSync,
    firestoreSyncStatus,
    syncFirestoreNow,
  ]);

  // Real-time Firestore onSnapshot listeners across all workspace collections when signed in & Auto Cloud Sync is ON
  useEffect(() => {
    if (!verifiedFirebaseUid || !firestoreAutoSyncEnabled) return;
    if (firestoreHydratedUid !== verifiedFirebaseUid) return;

    const unsubscribe = subscribeWorkspaceSnapshots(verifiedFirebaseUid, {
      onSettings: (data) => {
        if (firestoreHydratedUidRef.current !== verifiedFirebaseUid) return;
        const { settings: mappedSettings, hash } = mapRemoteSettingsDoc(
          verifiedFirebaseUid,
          data,
          storeRef.current.settings
        );
        firestoreRemoteIndexRef.current.hasSettings = true;
        firestoreRemoteIndexRef.current.settingsHash = hash;

        const localTs =
          storeRef.current.settings.updatedAt || storeRef.current.settings.createdAt || '';
        const remoteTs = mappedSettings.updatedAt || mappedSettings.createdAt || '';
        if (localTs && remoteTs && localTs >= remoteTs) {
          return;
        }

        applyingRemoteFirestoreRef.current = true;
        setStore((prev) => {
          const nextSettings: UserSettings = {
            ...mappedSettings,
            // Never overwrite machine-local preferences
            jsonBackupPath: prev.settings.jsonBackupPath,
            jsonBackupFileName: prev.settings.jsonBackupFileName,
            jsonAutoSyncEnabled: prev.settings.jsonAutoSyncEnabled,
            autoPauseIdleEnabled: prev.settings.autoPauseIdleEnabled,
            autoTrackIdleThresholdSeconds: prev.settings.autoTrackIdleThresholdSeconds,
            autoDisplayTrackingEnabled: prev.settings.autoDisplayTrackingEnabled,
            desktopIdleWatts: prev.settings.desktopIdleWatts,
            desktopMaxWatts: prev.settings.desktopMaxWatts,
            electricityRateBdtPerKwh: prev.settings.electricityRateBdtPerKwh,
          };
          const nextStore = { ...prev, settings: nextSettings };
          lastPushedCloudFingerprintRef.current = computeCloudSyncFingerprint(
            verifiedFirebaseUid,
            nextStore
          );
          return nextStore;
        });
        setFirestoreLastSyncedAt(new Date().toISOString());
        window.setTimeout(() => {
          applyingRemoteFirestoreRef.current = false;
        }, 60);
      },

      onCollectionDelta: ({ collection: colName, upserts, removedIds }) => {
        if (firestoreHydratedUidRef.current !== verifiedFirebaseUid) return;

        const remoteMap =
          colName === 'clients'
            ? firestoreRemoteIndexRef.current.clients
            : colName === 'projects'
              ? firestoreRemoteIndexRef.current.projects
              : colName === 'tasks'
                ? firestoreRemoteIndexRef.current.tasks
                : colName === 'timeEntries'
                  ? firestoreRemoteIndexRef.current.timeEntries
                  : firestoreRemoteIndexRef.current.weeklyReports;

        const mappedUpserts = upserts.map(({ id, data }) =>
          mapRemoteDocByCollection(colName, id, verifiedFirebaseUid, data)
        );

        // Update remoteIndex hashes for incoming server state
        for (const item of mappedUpserts) {
          const entityHash = computeEntityRemoteHash(
            colName,
            verifiedFirebaseUid,
            item,
            storeRef.current
          );
          if (entityHash) {
            remoteMap.set(item.id, entityHash);
          }
        }

        // Only treat removals as genuine remote deletions if the doc was known to exist remotely
        const confirmedRemovals: string[] = [];
        for (const removedId of removedIds) {
          if (remoteMap.has(removedId)) {
            remoteMap.delete(removedId);
            confirmedRemovals.push(removedId);
          }
        }

        if (mappedUpserts.length === 0 && confirmedRemovals.length === 0) return;

        let didMutateStore = false;
        applyingRemoteFirestoreRef.current = true;
        setStore((prev) => {
          type AnyEntity = { id: string; createdAt?: string; updatedAt?: string };
          const storeKey =
            colName === 'weeklyReports' ? 'weeklySnapshots' : colName;
          const prevList = prev[storeKey] as unknown as AnyEntity[];
          const byId = new Map<string, AnyEntity>(prevList.map((item) => [item.id, item]));
          let nextDeletedIds = prev.deletedIds || {};
          let changed = false;

          for (const remoteItem of mappedUpserts as unknown as AnyEntity[]) {
            const remoteTs = remoteItem.updatedAt || remoteItem.createdAt || '';
            const deletedAt = nextDeletedIds[remoteItem.id] || '';
            if (deletedAt && (!remoteTs || deletedAt >= remoteTs)) {
              // Local deletion is newer than incoming remote doc
              continue;
            }
            const localItem = byId.get(remoteItem.id);
            if (!localItem) {
              byId.set(remoteItem.id, remoteItem);
              changed = true;
            } else {
              const localTs = localItem.updatedAt || localItem.createdAt || '';
              if (remoteTs > localTs && JSON.stringify(localItem) !== JSON.stringify(remoteItem)) {
                byId.set(remoteItem.id, remoteItem);
                changed = true;
              }
            }
          }

          const nowIso = new Date().toISOString();
          for (const removedId of confirmedRemovals) {
            if (byId.has(removedId)) {
              byId.delete(removedId);
              nextDeletedIds = recordDeletedId(nextDeletedIds, removedId, nowIso);
              changed = true;
            }
          }

          if (!changed) return prev;
          didMutateStore = true;

          const mergedArray = Array.from(byId.values());
          const nextStore: WorkspaceStoreData = {
            ...prev,
            deletedIds: nextDeletedIds,
            ...(colName === 'clients'
              ? { clients: sortClients(mergedArray as Client[]) }
              : colName === 'projects'
                ? { projects: sortProjects(mergedArray as Project[]) }
                : colName === 'tasks'
                  ? { tasks: mergedArray as Task[] }
                  : colName === 'timeEntries'
                    ? { timeEntries: mergedArray as TimeEntry[] }
                    : { weeklySnapshots: mergedArray as WeeklyReportSnapshot[] }),
          };

          if (!firestorePendingSyncRef.current) {
            lastPushedCloudFingerprintRef.current = computeCloudSyncFingerprint(
              verifiedFirebaseUid,
              nextStore
            );
          }
          return nextStore;
        });

        if (didMutateStore) {
          setFirestoreLastSyncedAt(new Date().toISOString());
          if (isBrowserOnlineRef.current) {
            setFirestoreSyncStatus('synced');
          }
        }
        window.setTimeout(() => {
          applyingRemoteFirestoreRef.current = false;
        }, 60);
      },

      onError: (err) => {
        if (isFirestoreOfflineError(err) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          setFirestoreSyncStatus('offline');
          return;
        }
        setFirestoreSyncError(formatFirestoreErrorMessage(err));
        setFirestoreSyncStatus('error');
      },
    });

    return unsubscribe;
  }, [
    verifiedFirebaseUid,
    firestoreAutoSyncEnabled,
    firestoreHydratedUid,
    formatFirestoreErrorMessage,
  ]);

  // Event-driven debounced incremental push to Firestore (1.8s debounce, ONLY on meaningful cloud changes)
  useEffect(() => {
    if (!verifiedFirebaseUid || !cloudSyncFingerprint) return;
    if (firestoreHydratedUidRef.current !== verifiedFirebaseUid) return;
    if (applyingRemoteFirestoreRef.current) return;
    if (cloudSyncFingerprint === lastPushedCloudFingerprintRef.current) return;

    // If Auto Cloud Sync is OFF or browser is offline, queue locally for later/reconnect flush
    if (!firestoreAutoSyncEnabled || !isBrowserOnline) {
      setFirestorePendingSync(true);
      if (!isBrowserOnline) {
        setFirestoreSyncStatus('offline');
      }
      return;
    }

    const schedulePush = () => {
      if (firestoreSyncInFlightRef.current) {
        pendingCloudPushRetryRef.current = true;
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setFirestorePendingSync(true);
        setFirestoreSyncStatus('offline');
        return;
      }

      const targetFingerprint = computeCloudSyncFingerprint(
        verifiedFirebaseUid,
        storeRef.current
      );
      if (targetFingerprint === lastPushedCloudFingerprintRef.current) {
        setFirestorePendingSync(false);
        return;
      }

      firestoreSyncInFlightRef.current = true;
      setFirestoreSyncStatus('syncing');
      void pushWorkspaceDiffToFirestore(
        verifiedFirebaseUid,
        storeRef.current,
        firestoreRemoteIndexRef.current
      )
        .then(({ writtenCount, deletedCount }) => {
          lastPushedCloudFingerprintRef.current = targetFingerprint;
          setFirestorePendingSync(false);
          if (writtenCount > 0 || deletedCount > 0) {
            setFirestoreLastSyncedAt(new Date().toISOString());
          }
          setFirestoreSyncError(null);
          setFirestoreSyncStatus('synced');
        })
        .catch((err) => {
          if (
            isFirestoreOfflineError(err) ||
            (typeof navigator !== 'undefined' && !navigator.onLine)
          ) {
            setFirestorePendingSync(true);
            setFirestoreSyncStatus('offline');
            setFirestoreSyncError(null);
          } else {
            setFirestoreSyncError(formatFirestoreErrorMessage(err));
            setFirestoreSyncStatus('error');
          }
        })
        .finally(() => {
          firestoreSyncInFlightRef.current = false;
          if (pendingCloudPushRetryRef.current) {
            pendingCloudPushRetryRef.current = false;
            window.setTimeout(() => {
              if (
                auth.currentUser?.uid === verifiedFirebaseUid &&
                firestoreAutoSyncEnabled &&
                (typeof navigator === 'undefined' || navigator.onLine)
              ) {
                schedulePush();
              }
            }, 1500);
          }
        });
    };

    const delayMs = fastCloudPushRef.current ? 350 : 1800;
    fastCloudPushRef.current = false;
    const timeout = window.setTimeout(schedulePush, delayMs);
    return () => window.clearTimeout(timeout);
  }, [
    verifiedFirebaseUid,
    cloudSyncFingerprint,
    firestoreAutoSyncEnabled,
    isBrowserOnline,
    formatFirestoreErrorMessage,
    setFirestorePendingSync,
  ]);

  // Safety guard: automatically stop & save any device timer whose project becomes
  // completed, archived, deleted, or whose client becomes archived (including via remote sync)
  useEffect(() => {
    const activeProjectId = store.activeTimer?.projectId;
    if (!activeProjectId) return;
    const proj = store.projects.find((p) => p.id === activeProjectId);
    if (!proj || isProjectLockedForTracking(proj, store.clients)) {
      const flushedDelta = consumePendingActivity();
      fastCloudPushRef.current = true;
      setStore((prev) => {
        if (!prev.activeTimer || prev.activeTimer.projectId !== activeProjectId) return prev;
        const currentProj = prev.projects.find((p) => p.id === activeProjectId);
        if (currentProj && !isProjectLockedForTracking(currentProj, prev.clients)) {
          return prev;
        }
        return finalizeActiveTimerInState(prev, {
          flushedActivity: flushedDelta,
          minSecondsToSave: 1,
        });
      });
    }
  }, [store.activeTimer?.projectId, store.projects, store.clients, consumePendingActivity]);

  // Device-local active timer heartbeat (never synced to cloud) so unexpected crashes/force-kills
  // auto-stop at the last live tick on restart without phantom hours
  useEffect(() => {
    if (!store.activeTimer) {
      clearStoredActiveTimerHeartbeat();
      return;
    }
    saveStoredActiveTimerHeartbeatMs(Date.now());
    const interval = window.setInterval(() => {
      if (storeRef.current.activeTimer) {
        saveStoredActiveTimerHeartbeatMs(Date.now());
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [store.activeTimer]);

  // Auto-stop any running device timer when closing the web tab or Electron desktop app,
  // persist locally immediately, and push the finalized log to Firestore once stopped.
  useEffect(() => {
    const stopAndPersistForClose = (): WorkspaceStoreData | null => {
      const current = storeRef.current;
      if (!current.activeTimer) {
        clearStoredActiveTimerHeartbeat();
        return null;
      }
      const flushedDelta = consumePendingActivity();
      const finalized = finalizeActiveTimerInState(current, {
        flushedActivity: flushedDelta,
        minSecondsToSave: 1,
      });
      storeRef.current = finalized;
      saveWorkspaceToStorage(finalized);
      clearStoredActiveTimerHeartbeat();
      if (finalized.timeEntries.length > current.timeEntries.length) {
        saveStoredFirestorePendingSync(true);
      }
      setStore(finalized);
      return finalized;
    };

    const handleWebUnload = () => {
      const finalized = stopAndPersistForClose();
      if (!finalized) return;
      if (
        verifiedFirebaseUid &&
        firestoreAutoSyncEnabled &&
        firestoreHydratedUidRef.current === verifiedFirebaseUid &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        void pushWorkspaceDiffToFirestore(
          verifiedFirebaseUid,
          finalized,
          firestoreRemoteIndexRef.current
        )
          .then(() => {
            saveStoredFirestorePendingSync(false);
          })
          .catch(() => {
            // Pending sync flag remains set so next launch pushes the stopped log
          });
      }
    };

    window.addEventListener('pagehide', handleWebUnload);
    window.addEventListener('beforeunload', handleWebUnload);

    const unsubscribeDesktopClose = window.cadenceDesktop?.onAppClosingStopTimer?.(() => {
      void (async () => {
        try {
          const finalized = stopAndPersistForClose();
          if (
            finalized &&
            verifiedFirebaseUid &&
            firestoreAutoSyncEnabled &&
            firestoreHydratedUidRef.current === verifiedFirebaseUid &&
            (typeof navigator === 'undefined' || navigator.onLine)
          ) {
            await Promise.race([
              pushWorkspaceDiffToFirestore(
                verifiedFirebaseUid,
                finalized,
                firestoreRemoteIndexRef.current
              )
                .then(() => {
                  saveStoredFirestorePendingSync(false);
                })
                .catch(() => {
                  // Pending sync flag remains set for next startup
                }),
              new Promise<void>((resolve) => window.setTimeout(resolve, 1800)),
            ]);
          }
        } finally {
          window.cadenceDesktop?.notifyAppClosingReady?.();
        }
      })();
    });

    return () => {
      window.removeEventListener('pagehide', handleWebUnload);
      window.removeEventListener('beforeunload', handleWebUnload);
      unsubscribeDesktopClose?.();
    };
  }, [verifiedFirebaseUid, firestoreAutoSyncEnabled, consumePendingActivity]);

  // Always-on Electron Desktop IPC sync: keeps Main Process global multi-display activity monitor,
  // system-wide idle detector, Tray icon, and native Mini-Timer synchronized even when FloatingTimerOverlay is closed.
  useEffect(() => {
    const desktop = window.cadenceDesktop;
    if (!desktop?.isDesktop || !desktop.syncTimerState) return;

    const timer = store.activeTimer;
    if (!timer) {
      desktop.syncTimerState({
        active: false,
        isPaused: false,
        elapsedSeconds: 0,
        projectName: 'Cadence',
        taskTitle: '',
        projectColor: '#2563EB',
      });
      return;
    }

    const activeProj = store.projects.find((p) => p.id === timer.projectId);
    const activeTask = timer.taskId ? store.tasks.find((t) => t.id === timer.taskId) : undefined;
    const activeSub =
      activeTask && timer.subTaskId
        ? (activeTask.subTasks ?? []).find((s) => s.id === timer.subTaskId)
        : undefined;

    desktop.syncTimerState({
      active: true,
      isPaused: Boolean(timer.isPaused),
      elapsedSeconds,
      projectName: activeProj?.name || 'Active Project',
      taskTitle: activeTask
        ? activeSub
          ? `${activeTask.title} › ${activeSub.title}`
          : activeTask.title
        : timer.description || 'Focused session',
      projectColor: activeProj?.color || '#2563EB',
    });
  }, [
    store.activeTimer?.id,
    store.activeTimer?.isPaused,
    store.activeTimer?.projectId,
    store.activeTimer?.taskId,
    store.activeTimer?.subTaskId,
    store.activeTimer?.description,
    store.projects,
    store.tasks,
    elapsedSeconds,
  ]);

  // Always-on Electron Desktop tray & native mini-timer command listener
  useEffect(() => {
    const desktop = window.cadenceDesktop;
    if (!desktop?.isDesktop || !desktop.onTimerCommand) return;

    return desktop.onTimerCommand((command) => {
      if (!storeRef.current.activeTimer) return;
      if (command === 'pause') {
        void pauseTimer();
      } else if (command === 'resume') {
        void resumeTimer();
      } else if (command === 'stop') {
        void stopAndSaveTimer();
      }
    });
  }, [pauseTimer, resumeTimer, stopAndSaveTimer]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      dataLoading: false,
      settings: store.settings,
      clients: store.clients,
      projects: store.projects,
      tasks: store.tasks,
      timeEntries: store.timeEntries,
      activeTimer: store.activeTimer,
      weeklySnapshots: store.weeklySnapshots,
      elapsedSeconds,
      liveActivity,
      telemetryMode,
      activeReminder,
      syncingJson,
      deviceId,
      livePowerTelemetry,
      autoTrackerStatus,
      lastAutoSelectedProject,
      dismissReminder,
      startTimer,
      pauseTimer,
      resumeTimer,
      toggleAutoPauseIdle,
      toggleAutoDisplayTracking,
      toggleAutoMeetingMinutes,
      updateLiveTimer,
      stopAndSaveTimer,
      discardTimer,
      createClient,
      renameClient,
      updateClient,
      toggleClientArchived,
      reorderClients,
      deleteClient,
      createProject,
      updateProject,
      updateProjectDeadline,
      updateProjectWeeklyCap,
      touchProjectActivity,
      toggleProjectStatus,
      toggleProjectCompleted,
      updateProjectPriority,
      reorderProjects,
      deleteProject,
      createTask,
      updateTask,
      updateTaskEstimate,
      updateTaskBillable,
      updateTaskTitle,
      updateTaskDueDate,
      updateTaskPriority,
      updateTaskCapture,
      addSubTask,
      updateSubTask,
      updateSubTaskTitle,
      updateSubTaskPriority,
      setSubTaskStatus,
      toggleSubTaskCompleted,
      reorderSubTasks,
      setTaskSubTaskSortMode,
      deleteSubTask,
      updateSubTaskCapture,
      setTaskStatus,
      toggleTaskArchived,
      reorderTasks,
      deleteTask,
      createManualEntry,
      updateEntry,
      toggleEntryArchived,
      deleteEntry,
      saveWeeklySnapshot,
      deleteWeeklySnapshot,
      updateSettings,
      archiveDataOlderThan6Months,
      compactOldTimeLogs,
      loadSampleWorkspace,
      exportWorkspaceJson,
      exportModularBackupJson,
      importWorkspaceJson,
      mergeWorkspaceBackupJson,
      syncJsonBackup,
      loadHistoricalModularData,
      syncAllModularFilesToDisk,
      migratedLegacyFileName,
      firebaseUser,
      firebaseAuthReady,
      firestoreSyncStatus,
      firestoreLastSyncedAt,
      firestoreSyncError,
      firestoreAutoSyncEnabled,
      firestorePendingSync,
      setFirestoreAutoSyncEnabled,
      signInFirestore,
      signOutFirestore,
      syncFirestoreNow,
    }),
    [
      store,
      elapsedSeconds,
      liveActivity,
      telemetryMode,
      activeReminder,
      syncingJson,
      deviceId,
      livePowerTelemetry,
      autoTrackerStatus,
      lastAutoSelectedProject,
      dismissReminder,
      startTimer,
      pauseTimer,
      resumeTimer,
      toggleAutoPauseIdle,
      toggleAutoDisplayTracking,
      toggleAutoMeetingMinutes,
      updateLiveTimer,
      stopAndSaveTimer,
      discardTimer,
      createClient,
      renameClient,
      updateClient,
      toggleClientArchived,
      reorderClients,
      deleteClient,
      createProject,
      updateProject,
      updateProjectDeadline,
      updateProjectWeeklyCap,
      touchProjectActivity,
      toggleProjectStatus,
      toggleProjectCompleted,
      updateProjectPriority,
      reorderProjects,
      deleteProject,
      createTask,
      updateTask,
      updateTaskEstimate,
      updateTaskBillable,
      updateTaskTitle,
      updateTaskDueDate,
      updateTaskPriority,
      updateTaskCapture,
      addSubTask,
      updateSubTask,
      updateSubTaskTitle,
      updateSubTaskPriority,
      setSubTaskStatus,
      toggleSubTaskCompleted,
      reorderSubTasks,
      setTaskSubTaskSortMode,
      deleteSubTask,
      updateSubTaskCapture,
      setTaskStatus,
      toggleTaskArchived,
      reorderTasks,
      deleteTask,
      createManualEntry,
      updateEntry,
      toggleEntryArchived,
      deleteEntry,
      saveWeeklySnapshot,
      deleteWeeklySnapshot,
      updateSettings,
      archiveDataOlderThan6Months,
      compactOldTimeLogs,
      loadSampleWorkspace,
      exportWorkspaceJson,
      exportModularBackupJson,
      importWorkspaceJson,
      mergeWorkspaceBackupJson,
      syncJsonBackup,
      loadHistoricalModularData,
      syncAllModularFilesToDisk,
      migratedLegacyFileName,
      firebaseUser,
      firebaseAuthReady,
      firestoreSyncStatus,
      firestoreLastSyncedAt,
      firestoreSyncError,
      firestoreAutoSyncEnabled,
      firestorePendingSync,
      setFirestoreAutoSyncEnabled,
      signInFirestore,
      signOutFirestore,
      syncFirestoreNow,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
