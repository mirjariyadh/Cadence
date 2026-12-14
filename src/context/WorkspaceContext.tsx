import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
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
import { AI_MEMORY_UPDATED_EVENT } from '../lib/geminiEmailService';
import { cleanTimeZone } from '../lib/productivityUtils';
import type { CadenceDesktopPowerTelemetry } from '../types/desktop';
import {
  buildSampleWorkspaceData,
  clampNumber,
  cleanActivityMetrics,
  cleanBackupFileNameTemplate,
  cleanBackupPath,
  cleanDateKey,
  cleanHexColor,
  cleanOptionalDateKey,
  cleanText,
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
  archivePreviousWeekMiscTasks,
  findFirstIncompleteTask,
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
  type Project,
  type ProjectStatus,
  type Task,
  type TaskPriority,
  type TaskStatus,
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
          'desktopIdleWatts' | 'desktopMaxWatts' | 'electricityRateBdtPerKwh'
        >
      >
  ) => Promise<void>;
  loadSampleWorkspace: () => Promise<void>;
  exportWorkspaceJson: () => string;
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
  }) => Promise<JsonSyncResult>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

function computeElapsedSeconds(timer: ActiveTimer | null): number {
  if (!timer) return 0;
  if (timer.isPaused) return Math.max(0, Math.floor(timer.accumulatedSeconds));
  const runningDelta = Math.max(0, Math.floor((Date.now() - timer.startedAtMs) / 1000));
  return Math.max(0, Math.floor(timer.accumulatedSeconds) + runningDelta);
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<WorkspaceStoreData>(() => loadWorkspaceFromStorage());
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(() =>
    computeElapsedSeconds(loadWorkspaceFromStorage().activeTimer)
  );
  const [liveActivity, setLiveActivity] = useState<ActivityMetrics>(
    () => loadWorkspaceFromStorage().activeTimer?.activity ?? createEmptyActivityMetrics()
  );
  const pendingActivityRef = useRef<ActivityMetrics>(createEmptyActivityMetrics());
  const lastInputAtMsRef = useRef<number>(0);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const lastMoveSampleMsRef = useRef<number>(0);
  const desktopGlobalClicksKeysRef = useRef<boolean>(false);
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
    enabled: loadWorkspaceFromStorage().settings.autoDisplayTrackingEnabled !== false,
    mode:
      loadWorkspaceFromStorage().settings.autoDisplayTrackingEnabled !== false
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

  const consumePendingActivity = useCallback((): ActivityMetrics => {
    const pending = { ...pendingActivityRef.current };
    pendingActivityRef.current = createEmptyActivityMetrics();
    return pending;
  }, []);

  const mergeActivity = (
    base: ActivityMetrics | undefined,
    delta: ActivityMetrics
  ): ActivityMetrics => ({
    mouseMoves: (base?.mouseMoves ?? 0) + delta.mouseMoves,
    mouseDistancePx: (base?.mouseDistancePx ?? 0) + delta.mouseDistancePx,
    mouseClicks: (base?.mouseClicks ?? 0) + delta.mouseClicks,
    keyPresses: (base?.keyPresses ?? 0) + delta.keyPresses,
    activeSeconds: (base?.activeSeconds ?? 0) + delta.activeSeconds,
  });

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

  // Live 1-second timer ticker
  useEffect(() => {
    if (!store.activeTimer) {
      setElapsedSeconds(0);
      setLiveActivity(createEmptyActivityMetrics());
      pendingActivityRef.current = createEmptyActivityMetrics();
      lastMousePosRef.current = null;
      return;
    }
    setElapsedSeconds(computeElapsedSeconds(store.activeTimer));
    setLiveActivity(
      mergeActivity(store.activeTimer.activity, pendingActivityRef.current)
    );
    if (store.activeTimer.isPaused) return;

    const isDesktopApp = Boolean(window.cadenceDesktop?.onActivityDelta);

    const interval = window.setInterval(() => {
      setElapsedSeconds(computeElapsedSeconds(store.activeTimer));
      // In web mode, count 1 active second if any input occurred within the last 5 seconds.
      // In Electron desktop mode, OS-wide powerMonitor tracks activeSeconds across all displays.
      if (!isDesktopApp && Date.now() - lastInputAtMsRef.current <= 5000) {
        pendingActivityRef.current.activeSeconds += 1;
      }
      setLiveActivity(
        mergeActivity(store.activeTimer?.activity, pendingActivityRef.current)
      );
    }, 1000);
    return () => window.clearInterval(interval);
  }, [store.activeTimer]);

  // Privacy-safe input activity listeners (counts & cursor distance only; never logs keys/content)
  useEffect(() => {
    const isRunning = Boolean(store.activeTimer && !store.activeTimer.isPaused);
    if (!isRunning) {
      desktopGlobalClicksKeysRef.current = false;
      return;
    }

    const isDesktopApp = Boolean(window.cadenceDesktop?.onActivityDelta);

    const handleMouseMove = (e: MouseEvent) => {
      // On desktop, Electron's main process tracks cursor motion across ALL displays (1, 2, 3+)
      if (isDesktopApp) return;
      const now = Date.now();
      const prev = lastMousePosRef.current;
      if (prev) {
        const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y);
        if (dist >= 6) {
          pendingActivityRef.current.mouseDistancePx += Math.round(dist);
          if (now - lastMoveSampleMsRef.current >= 150) {
            pendingActivityRef.current.mouseMoves += 1;
            lastMoveSampleMsRef.current = now;
          }
          lastInputAtMsRef.current = now;
          lastMousePosRef.current = { x: e.clientX, y: e.clientY };
        }
      } else {
        lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      }
    };

    const handleMouseDown = () => {
      // Avoid double-counting once the desktop OS-wide multi-display counter is active
      if (isDesktopApp && desktopGlobalClicksKeysRef.current) return;
      pendingActivityRef.current.mouseClicks += 1;
      lastInputAtMsRef.current = Date.now();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (isDesktopApp && desktopGlobalClicksKeysRef.current) return;
      pendingActivityRef.current.keyPresses += 1;
      lastInputAtMsRef.current = Date.now();
    };

    if (!isDesktopApp) {
      window.addEventListener('mousemove', handleMouseMove, { passive: true });
    }
    window.addEventListener('mousedown', handleMouseDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown, { passive: true });

    const unsubscribeDesktop = window.cadenceDesktop?.onActivityDelta?.((delta) => {
      if (typeof delta.globalClicksKeysActive === 'boolean') {
        desktopGlobalClicksKeysRef.current = delta.globalClicksKeysActive;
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
      if (
        delta.mouseMoves > 0 ||
        delta.mouseClicks > 0 ||
        delta.keyPresses > 0 ||
        delta.activeSeconds > 0
      ) {
        lastInputAtMsRef.current = Date.now();
      }
    });

    // Periodically flush pending counts into persisted activeTimer state
    const flushInterval = window.setInterval(() => {
      const p = pendingActivityRef.current;
      if (
        p.mouseMoves === 0 &&
        p.mouseDistancePx === 0 &&
        p.mouseClicks === 0 &&
        p.keyPresses === 0 &&
        p.activeSeconds === 0
      ) {
        return;
      }
      const delta = consumePendingActivity();
      setStore((prev) => {
        if (!prev.activeTimer || prev.activeTimer.isPaused) return prev;
        return {
          ...prev,
          activeTimer: {
            ...prev.activeTimer,
            activity: mergeActivity(prev.activeTimer.activity, delta),
          },
        };
      });
    }, 2500);

    return () => {
      if (!isDesktopApp) {
        window.removeEventListener('mousemove', handleMouseMove);
      }
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      unsubscribeDesktop?.();
      window.clearInterval(flushInterval);
    };
  }, [store.activeTimer?.id, store.activeTimer?.isPaused, consumePendingActivity]);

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
            const finalActivity = cleanActivityMetrics(
              mergeActivity(prev.activeTimer.activity, flushedDelta)
            );
            const savedEntry: TimeEntry = {
              id: createValidId('entry'),
              userId: LOCAL_USER_ID,
              projectId: prev.activeTimer.projectId,
              taskId: prev.activeTimer.taskId || '',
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
              activity: finalActivity
                ? {
                    ...finalActivity,
                    activeSeconds: Math.min(Math.round(currentSecs), finalActivity.activeSeconds),
                  }
                : undefined,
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

          // Automatically create (or reuse an active) task named after the tracked tab/window
          const miscTaskTitle = resolveMiscTaskTitle(params.matchedWindowTitle);
          let chosenMiscTask = nextTasks.find(
            (t) =>
              t.projectId === SYSTEM_MISC_PROJECT_ID &&
              !t.archived &&
              t.status !== 'done' &&
              t.title.trim().toLowerCase() === miscTaskTitle.toLowerCase()
          );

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
            (p) => p.id === targetProjectId && p.status === 'active'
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

      // 1-Minute (60s) Idle Guard
      if (ctx.isIdle || idleSecs >= 60) {
        autoTrackerIsIdleRef.current = true;
        pendingSwitchRef.current = null;
        if (
          activeTimer &&
          !activeTimer.isPaused &&
          currentStore.settings.autoPauseIdleEnabled !== false
        ) {
          const msSinceLocalInput =
            lastInputAtMsRef.current > 0 ? nowMs - lastInputAtMsRef.current : 60_000;
          const msSinceStarted = nowMs - activeTimer.startedAtMs;
          if (msSinceLocalInput >= 55_000 && msSinceStarted >= 55_000) {
            const flushedDelta = consumePendingActivity();
            setStore((prev) => {
              if (!prev.activeTimer || prev.activeTimer.isPaused) return prev;
              const rawTotal = computeElapsedSeconds(prev.activeTimer);
              const adjustedTotal = Math.max(0, rawTotal - 60);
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

      const elapsedBufferMs = nowMs - pendingSwitchRef.current.pendingSinceTimestamp;
      if (elapsedBufferMs >= AUTO_SWITCH_BUFFER_MS) {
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
          Math.ceil((AUTO_SWITCH_BUFFER_MS - elapsedBufferMs) / 1000)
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

      const elapsedBufferMs = Date.now() - pending.pendingSinceTimestamp;
      if (elapsedBufferMs >= AUTO_SWITCH_BUFFER_MS) {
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
          Math.ceil((AUTO_SWITCH_BUFFER_MS - elapsedBufferMs) / 1000)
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

  // Weekly Auto-Complete & Archive for Misc project tasks (runs on startup and every 15 min)
  useEffect(() => {
    const runWeeklyMiscSweep = () => {
      setStore((prev) => {
        const { tasks: nextTasks, archivedCount } = archivePreviousWeekMiscTasks(
          prev.tasks,
          prev.projects,
          prev.settings.workweekStart ?? 'monday',
          prev.activeTimer?.taskId
        );
        if (archivedCount === 0) return prev;
        return {
          ...prev,
          tasks: nextTasks,
        };
      });
    };

    runWeeklyMiscSweep();
    const interval = window.setInterval(runWeeklyMiscSweep, 15 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [store.settings.workweekStart]);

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
    const flushedDelta = consumePendingActivity();
    lastMousePosRef.current = null;
    lastInputAtMsRef.current = Date.now();
    setStore((prev) => {
      const nowIso = new Date().toISOString();
      let nextEntries = prev.timeEntries;

      if (prev.activeTimer) {
        const currentSecs = computeElapsedSeconds(prev.activeTimer);
        if (currentSecs >= 30) {
          const targetProjectId =
            prev.activeTimer.projectId ||
            prev.projects.find((p) => p.status === 'active')?.id ||
            prev.projects[0]?.id ||
            '';
          if (targetProjectId) {
            const endDate = new Date();
            const startDate = new Date(endDate.getTime() - currentSecs * 1000);
            const finalActivity = cleanActivityMetrics(
              mergeActivity(prev.activeTimer.activity, flushedDelta)
            );
            const savedEntry: TimeEntry = {
              id: createValidId('entry'),
              userId: LOCAL_USER_ID,
              projectId: targetProjectId,
              taskId: prev.activeTimer.taskId || '',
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
              activity: finalActivity
                ? {
                    ...finalActivity,
                    activeSeconds: Math.min(Math.round(currentSecs), finalActivity.activeSeconds),
                  }
                : undefined,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            nextEntries = [savedEntry, ...prev.timeEntries].sort((a, b) =>
              b.startTime.localeCompare(a.startTime)
            );
          }
        }
      }

      const nextTimer: ActiveTimer = {
        id: LOCAL_USER_ID,
        userId: LOCAL_USER_ID,
        projectId: input.projectId || '',
        taskId: input.taskId || '',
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

      const nextTasks = input.taskId
        ? prev.tasks.map((t) =>
            t.id === input.taskId && t.status === 'todo'
              ? { ...t, status: 'in_progress' as TaskStatus, updatedAt: nowIso }
              : t
          )
        : prev.tasks;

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
    const flushedDelta = consumePendingActivity();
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
    const nowIso = new Date().toISOString();
    setStore((prev) => {
      const current = prev.settings.autoPauseIdleEnabled !== false;
      const next = typeof enabled === 'boolean' ? enabled : !current;
      return {
        ...prev,
        settings: {
          ...prev.settings,
          autoPauseIdleEnabled: next,
          updatedAt: nowIso,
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
        return {
          ...prev,
          activeTimer: {
            ...prev.activeTimer,
            projectId: meta.projectId || '',
            taskId: meta.taskId || '',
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
    const flushedDelta = consumePendingActivity();
    lastMousePosRef.current = null;
    setStore((prev) => {
      if (!prev.activeTimer) return prev;
      const nowIso = new Date().toISOString();
      const totalSecs = Math.max(1, computeElapsedSeconds(prev.activeTimer));

      let nextProjects = prev.projects;
      let resolvedProjectId =
        overrideProjectId ||
        prev.activeTimer.projectId ||
        prev.projects.find((p) => p.status === 'active')?.id ||
        prev.projects[0]?.id ||
        '';

      let nextClients = prev.clients;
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

      const endDate = new Date();
      const startDate = new Date(endDate.getTime() - totalSecs * 1000);
      const finalActivity = cleanActivityMetrics(
        mergeActivity(prev.activeTimer.activity, flushedDelta)
      );

      const newEntry: TimeEntry = {
        id: createValidId('entry'),
        userId: LOCAL_USER_ID,
        projectId: resolvedProjectId,
        taskId: prev.activeTimer.taskId || '',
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
        activity: finalActivity
          ? {
              ...finalActivity,
              activeSeconds: Math.min(Math.round(totalSecs), finalActivity.activeSeconds),
            }
          : undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      return {
        ...prev,
        clients: nextClients,
        projects: nextProjects.map((p) =>
          p.id === resolvedProjectId ? { ...p, lastActivityAt: nowIso, updatedAt: nowIso } : p
        ),
        timeEntries: [newEntry, ...prev.timeEntries].sort((a, b) =>
          b.startTime.localeCompare(a.startTime)
        ),
        activeTimer: null,
      };
    });
  }, [consumePendingActivity]);

  const discardTimer = useCallback(async () => {
    consumePendingActivity();
    lastMousePosRef.current = null;
    setStore((prev) => ({ ...prev, activeTimer: null }));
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

  const toggleClientArchived = useCallback(async (clientId: string, archived: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      clients: prev.clients.map((c) => {
        if (c.id !== clientId) return c;
        const next: Client = { ...c, updatedAt: nowIso };
        if (archived) next.archived = true;
        else delete next.archived;
        return next;
      }),
    }));
  }, []);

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

  const updateProject = useCallback(async (projectId: string, input: ProjectInput) => {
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

      const nextKeywords =
        input.matchKeywords !== undefined ? parseMatchKeywords(input.matchKeywords) : undefined;

      return {
        ...prev,
        clients: nextClients,
        projects: sortProjects(
          prev.projects.map((p) => {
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
  }, []);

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

  const toggleProjectStatus = useCallback(async (projectId: string, status: ProjectStatus) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, status, updatedAt: nowIso } : p
      ),
    }));
  }, []);

  const toggleProjectCompleted = useCallback(async (projectId: string, completed: boolean) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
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
    }));
  }, []);

  const updateProjectPriority = useCallback(async (projectId: string, priority: TaskPriority) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, priority, updatedAt: nowIso } : p
      ),
    }));
  }, []);

  const deleteProject = useCallback(async (projectId: string) => {
    const nowIso = new Date().toISOString();
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== projectId),
      deletedIds: recordDeletedId(prev.deletedIds, projectId, nowIso),
    }));
  }, []);

  // Task actions
  const createTask = useCallback(async (input: TaskInput) => {
    const id = createValidId('task');
    const title = cleanText(input.title, FIELD_LIMITS.TASK_TITLE_MAX);
    if (!title) throw new Error('Task title is required.');
    const nowIso = new Date().toISOString();

    const newTask: Task = {
      id,
      userId: LOCAL_USER_ID,
      projectId: input.projectId,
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

      setStore((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                projectId: input.projectId,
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
              updatedAt: nowIso,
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

    setStore((prev) => ({
      ...prev,
      timeEntries: prev.timeEntries
        .map((e) =>
          e.id === entryId
            ? {
                ...e,
                projectId: input.projectId,
                taskId: input.taskId || '',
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
                updatedAt: nowIso,
              }
            : e
        )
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
            'desktopIdleWatts' | 'desktopMaxWatts' | 'electricityRateBdtPerKwh'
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

        return {
          ...prev,
          settings: {
            ...prev.settings,
            displayName: cleanText(
              updates.displayName || 'Personal Workspace',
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

  const loadSampleWorkspace = useCallback(async () => {
    setStore((prev) => buildSampleWorkspaceData(prev.settings));
  }, []);

  const exportWorkspaceJson = useCallback(() => {
    return buildWorkspaceBackupJson(storeRef.current);
  }, []);

  const importWorkspaceJson = useCallback((jsonText: string) => {
    const parsed = JSON.parse(jsonText) as Partial<WorkspaceStoreData> & Record<string, unknown>;
    const normalized = normalizeWorkspaceData(parsed);
    restoreAiMemoryFromBackup(parsed);
    const remoteUpdatedAt = extractBackupUpdatedAt(parsed);
    if (remoteUpdatedAt) {
      setLastPulledBackupUpdatedAt('json', remoteUpdatedAt);
    }
    suppressAutoSyncRef.current = true;
    setStore((prev) => ({
      ...normalized,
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
        autoDisplayTrackingEnabled: prev.settings.autoDisplayTrackingEnabled,
        desktopIdleWatts: prev.settings.desktopIdleWatts,
        desktopMaxWatts: prev.settings.desktopMaxWatts,
      },
    }));
  }, []);

  /**
   * Merge-safe import/sync helper used by Google Drive Backup and dual-device sync.
   * Merges all arrays by unique ID (`clients`, `projects`, `tasks`, `timeEntries`,
   * `bdtTransactions`, `processedImapIds`, `meetingMinutes`, `dailyWrapUps`, `dailyEnergyLogs`)
   * without overwriting work logged on another machine.
   */
  const mergeWorkspaceBackupJson = useCallback(
    (jsonText: string, sourceTarget: 'json' | 'drive' = 'drive') => {
      const parsed = JSON.parse(jsonText) as Partial<WorkspaceStoreData> & Record<string, unknown>;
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

  // Two-way JSON sync (pull + smart merge + push) against the configured default path & filename
  const syncJsonBackup = useCallback(
    async (options?: {
      silent?: boolean;
      promptFolderIfMissing?: boolean;
    }): Promise<JsonSyncResult> => {
      const silent = Boolean(options?.silent);
      const promptFolderIfMissing = options?.promptFolderIfMissing ?? !silent;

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

        // 1) Electron Desktop: direct silent read & write to configured default folder
        if (
          window.cadenceDesktop?.readDefaultJsonBackup &&
          window.cadenceDesktop?.exportJsonBackup
        ) {
          let targetDir = cleanBackupPath(currentStore.settings.jsonBackupPath);

          if (!targetDir) {
            if (!promptFolderIfMissing || !window.cadenceDesktop.pickBackupFolder) {
              return {
                ok: false,
                mode: 'canceled',
                message: 'Set a default folder in Settings & Backup.',
              };
            }
            const picked = await window.cadenceDesktop.pickBackupFolder('');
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

          const readRes = await window.cadenceDesktop.readDefaultJsonBackup({
            defaultDir: targetDir,
            fileName,
          });

          if (readRes.error) {
            return { ok: false, mode: 'error', message: readRes.error };
          }

          let mergedStore = storeRef.current;
          let pulledChanges = 0;
          let remoteUpdatedAt = '';
          const lastPulledAt = getLastPulledBackupUpdatedAt('json');

          if (readRes.exists && typeof readRes.jsonText === 'string' && readRes.jsonText.trim()) {
            let parsed: Partial<WorkspaceStoreData> & Record<string, unknown>;
            try {
              parsed = JSON.parse(readRes.jsonText) as Partial<WorkspaceStoreData> &
                Record<string, unknown>;
            } catch {
              return {
                ok: false,
                mode: 'error',
                message: 'Default JSON file is corrupted or invalid.',
              };
            }
            remoteUpdatedAt = extractBackupUpdatedAt(parsed);
            const remoteDeviceId = extractBackupDeviceId(parsed);
            const shouldMergeRemote =
              !lastPulledAt ||
              !remoteUpdatedAt ||
              remoteUpdatedAt > lastPulledAt ||
              (remoteDeviceId && remoteDeviceId !== getCurrentDeviceId());

            if (shouldMergeRemote) {
              const mergeResult = mergeWorkspaceStores(storeRef.current, parsed);
              const aiMergeResult = mergeAiMemoryFromBackup(parsed, mergeResult.merged.deletedIds);
              mergedStore = mergeResult.merged;
              pulledChanges = mergeResult.pulledChanges + aiMergeResult.pulledChanges;

              if (mergeResult.pulledChanges > 0) {
                suppressAutoSyncRef.current = true;
                storeRef.current = mergedStore;
                setStore(mergedStore);
              }
            }
            if (remoteUpdatedAt) {
              setLastPulledBackupUpdatedAt('json', remoteUpdatedAt);
            }
          }

          const pushTimestamp = new Date().toISOString();
          const nextJson = buildWorkspaceBackupJson(mergedStore, { updatedAt: pushTimestamp });
          const needsPush =
            !readRes.exists ||
            typeof readRes.jsonText !== 'string' ||
            !areBackupJsonContentsEquivalent(nextJson, readRes.jsonText);

          if (needsPush) {
            const writeRes = await window.cadenceDesktop.exportJsonBackup({
              jsonText: nextJson,
              defaultDir: targetDir,
              fileName,
              directSave: true,
            });
            if (writeRes.error) {
              return { ok: false, mode: 'error', message: writeRes.error };
            }
            setLastPulledBackupUpdatedAt('json', pushTimestamp);
            return {
              ok: true,
              mode: pulledChanges > 0 ? 'synced' : 'pushed',
              pulledChanges,
              filePath: writeRes.savedPath || readRes.filePath,
              message:
                pulledChanges > 0
                  ? `Pulled ${pulledChanges} & pushed`
                  : 'Synced to JSON',
            };
          }

          return {
            ok: true,
            mode: 'synced',
            pulledChanges,
            filePath: readRes.filePath,
            message:
              pulledChanges > 0
                ? `Pulled ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}`
                : 'Up to date',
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
              parsed = JSON.parse(existingText) as Partial<WorkspaceStoreData> &
                Record<string, unknown>;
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
        const json = buildWorkspaceBackupJson(storeRef.current);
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
            void syncJsonBackup({ silent: true, promptFolderIfMissing: false });
          }, 5000);
        }
      }
    },
    []
  );

  // Listen for AI learning / client tone memory / meeting minutes updates to trigger Auto Sync JSON
  useEffect(() => {
    const handleAiMemoryUpdate = () => {
      setAiMemoryRevision((rev) => rev + 1);
    };
    window.addEventListener(AI_MEMORY_UPDATED_EVENT, handleAiMemoryUpdate);
    return () => {
      window.removeEventListener(AI_MEMORY_UPDATED_EVENT, handleAiMemoryUpdate);
    };
  }, []);

  // Stable fingerprint of syncable workspace data (excludes live timer ticks & local path prefs)
  const syncDataFingerprint = useMemo(
    () =>
      JSON.stringify({
        clients: store.clients,
        projects: store.projects,
        tasks: store.tasks,
        timeEntries: store.timeEntries,
        weeklySnapshots: store.weeklySnapshots,
        deletedIds: store.deletedIds || {},
        aiMemoryRevision,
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
          autoPauseIdleEnabled: store.settings.autoPauseIdleEnabled !== false,
          autoMeetingMinutesEnabled: store.settings.autoMeetingMinutesEnabled !== false,
          electricityRateBdtPerKwh:
            store.settings.electricityRateBdtPerKwh ?? DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
        },
      }),
    [
      store.clients,
      store.projects,
      store.tasks,
      store.timeEntries,
      store.weeklySnapshots,
      store.deletedIds,
      aiMemoryRevision,
      store.settings.displayName,
      store.settings.weeklyTargetHours,
      store.settings.dailyTargetHours,
      store.settings.workweekStart,
      store.settings.defaultHourlyRate,
      store.settings.notificationSoundEnabled,
      store.settings.notificationSoundPreset,
      store.settings.notificationVolume,
      store.settings.reminderIntervalMinutes,
      store.settings.autoPauseIdleEnabled,
      store.settings.autoMeetingMinutesEnabled,
      store.settings.electricityRateBdtPerKwh,
    ]
  );

  // Auto-sync on startup / toggle enable / target path change + Electron/browser window focus + 60s poll
  useEffect(() => {
    if (!store.settings.jsonAutoSyncEnabled) return;

    void syncJsonBackup({ silent: true, promptFolderIfMissing: false });

    const triggerFocusPull = () => {
      const now = Date.now();
      if (now - lastFocusSyncMsRef.current < 2500) return;
      lastFocusSyncMsRef.current = now;
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false });
    };

    window.addEventListener('focus', triggerFocusPull);
    const unsubDesktopFocus = window.cadenceDesktop?.onWindowFocus?.(() => {
      triggerFocusPull();
    });

    const interval = window.setInterval(() => {
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false });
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

  // Debounced auto-sync whenever local workspace or finance/AI data changes
  useEffect(() => {
    const aiRevisionChanged = aiMemoryRevision !== lastHandledAiRevRef.current;
    if (aiRevisionChanged) {
      lastHandledAiRevRef.current = aiMemoryRevision;
    }

    if (!hasMountedAutoSyncRef.current) {
      hasMountedAutoSyncRef.current = true;
      return;
    }

    // Never let suppressAutoSyncRef (from a store import/pull) swallow a fresh Finance/AI edit
    if (suppressAutoSyncRef.current && !aiRevisionChanged) {
      suppressAutoSyncRef.current = false;
      return;
    }
    if (aiRevisionChanged) {
      suppressAutoSyncRef.current = false;
    }

    if (!store.settings.jsonAutoSyncEnabled) return;

    // Debounce disk backup writes by at least 5 seconds so disk I/O stays quiet and never stalls UI
    const delayMs = 5000;
    const timeout = window.setTimeout(() => {
      void syncJsonBackup({ silent: true, promptFolderIfMissing: false });
    }, delayMs);

    const flushOnHide = () => {
      if (document.visibilityState === 'hidden') {
        window.clearTimeout(timeout);
        void syncJsonBackup({ silent: true, promptFolderIfMissing: false });
      }
    };
    document.addEventListener('visibilitychange', flushOnHide);

    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', flushOnHide);
    };
  }, [syncDataFingerprint, aiMemoryRevision, store.settings.jsonAutoSyncEnabled, syncJsonBackup]);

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
      updateTaskCapture,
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
      loadSampleWorkspace,
      exportWorkspaceJson,
      importWorkspaceJson,
      mergeWorkspaceBackupJson,
      syncJsonBackup,
    }),
    [
      store,
      elapsedSeconds,
      liveActivity,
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
      updateTaskCapture,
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
      loadSampleWorkspace,
      exportWorkspaceJson,
      importWorkspaceJson,
      mergeWorkspaceBackupJson,
      syncJsonBackup,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
