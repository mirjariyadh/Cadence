import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Clock,
  Globe,
  Grid3x3,
  HardHat,
  ListPlus,
  Maximize2,
  Minimize2,
  Monitor,
  MonitorOff,
  PictureInPicture2,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { getWeekBounds } from '../lib/analytics';
import {
  DEFAULT_DRAFTING_GRID_INTENSITY,
  DEVICE_PREFS_UPDATED_EVENT,
  getStoredCrewStripEnabled,
  getStoredDraftingGridIntensity,
  saveStoredCrewStripEnabled,
  saveStoredDraftingGridIntensity,
} from '../lib/devicePrefsService';
import { formatDecimalHours, formatTimerClock, toDateKey } from '../lib/formatters';
import { resolveBackupFileName } from '../lib/localStorageService';
import type { CaptureSlot, Task, TaskSubItem } from '../types/models';

export interface BottomCaptureLaunchRequest {
  task: Task;
  subTask?: TaskSubItem;
  slot: CaptureSlot;
}

interface BottomTelemetryBarProps {
  selectedProjectId: string | 'all';
  syncFeedback: { type: 'ok' | 'err'; text: string } | null;
  showFloatingTimer: boolean;
  onToggleFloatingTimer: () => void;
  onQuickSync: () => void;
  onOpenManualEntry: () => void;
  onQuickAddTask: () => void;
  onLaunchRegionCapture: (req: BottomCaptureLaunchRequest) => void;
  onJumpToFocus: () => void;
  onOpenPowerSettings: () => void;
}

function formatHoursColonMinutes(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function BottomTelemetryBar({
  selectedProjectId,
  syncFeedback,
  showFloatingTimer,
  onToggleFloatingTimer,
  onQuickSync,
  onOpenManualEntry,
  onQuickAddTask,
  onLaunchRegionCapture,
  onJumpToFocus,
  onOpenPowerSettings,
}: BottomTelemetryBarProps) {
  const {
    settings,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    autoTrackerStatus,
    deviceId,
    livePowerTelemetry,
    syncingJson,
    toggleAutoDisplayTracking,
    firebaseUser,
    firestoreSyncStatus,
    firestorePendingSync,
  } = useWorkspace();

  const { hubOpen, unreadAlertCount, openInboxHub, closeInboxHub } = useAgentInbox();

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [gridIntensity, setGridIntensity] = useState<number>(() =>
    getStoredDraftingGridIntensity()
  );
  const [crewStripEnabled, setCrewStripEnabled] = useState<boolean>(() =>
    getStoredCrewStripEnabled()
  );
  const lastNonZeroGridRef = useRef<number>(
    getStoredDraftingGridIntensity() > 0
      ? getStoredDraftingGridIntensity()
      : DEFAULT_DRAFTING_GRID_INTENSITY
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  // Track online/offline state for Sync Status pill
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Keep Drafting Grid button synced with Settings & Backup slider
  useEffect(() => {
    const syncGrid = () => {
      const next = getStoredDraftingGridIntensity();
      setGridIntensity(next);
      if (next > 0) {
        lastNonZeroGridRef.current = next;
      }
      setCrewStripEnabled(getStoredCrewStripEnabled());
    };
    window.addEventListener(DEVICE_PREFS_UPDATED_EVENT, syncGrid);
    window.addEventListener('storage', syncGrid);
    return () => {
      window.removeEventListener(DEVICE_PREFS_UPDATED_EVENT, syncGrid);
      window.removeEventListener('storage', syncGrid);
    };
  }, []);

  // Track browser/Electron fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const activeProject = useMemo(
    () => (activeTimer?.projectId ? projectMap.get(activeTimer.projectId) || null : null),
    [activeTimer?.projectId, projectMap]
  );

  const activeTask = useMemo(
    () => (activeTimer?.taskId ? tasks.find((t) => t.id === activeTimer.taskId) || null : null),
    [activeTimer?.taskId, tasks]
  );

  const activeSubTask = useMemo(
    () =>
      activeTask && activeTimer?.subTaskId
        ? (activeTask.subTasks ?? []).find((s) => s.id === activeTimer.subTaskId)
        : undefined,
    [activeTask, activeTimer?.subTaskId]
  );

  // Resolve target task & smart Before/After slot for Region Capture quick action
  const captureTarget = useMemo<BottomCaptureLaunchRequest | null>(() => {
    const pickSlot = (beforePath?: string, afterPath?: string): CaptureSlot => {
      if (!beforePath) return 'before';
      if (!afterPath) return 'after';
      return 'after';
    };

    if (activeTask) {
      const targetObj = activeSubTask ?? activeTask;
      return {
        task: activeTask,
        subTask: activeSubTask,
        slot: pickSlot(targetObj.beforeImagePath, targetObj.afterImagePath),
      };
    }

    const openTasks = tasks.filter(
      (t) => !t.archived && t.status !== 'done' && projectMap.get(t.projectId)?.status !== 'archived'
    );
    const scopedTasks =
      selectedProjectId !== 'all'
        ? openTasks.filter((t) => t.projectId === selectedProjectId)
        : openTasks;
    const pool = scopedTasks.length > 0 ? scopedTasks : openTasks;
    const candidate =
      pool.find((t) => t.status === 'in_progress') ||
      pool.find((t) => t.status === 'review') ||
      pool[0] ||
      null;

    if (!candidate) return null;
    return {
      task: candidate,
      slot: pickSlot(candidate.beforeImagePath, candidate.afterImagePath),
    };
  }, [activeTask, activeSubTask, tasks, projectMap, selectedProjectId]);

  const todayKey = toDateKey(new Date());

  // Today & Week total seconds across all non-archived logs + live active timer
  const { todaySeconds, weekSeconds } = useMemo(() => {
    const { startKey, endKey } = getWeekBounds(new Date(), settings.workweekStart ?? 'monday');
    let todaySum = 0;
    let weekSum = 0;
    for (const entry of timeEntries) {
      if (entry.archived) continue;
      if (entry.dateKey === todayKey) {
        todaySum += entry.durationSeconds;
      }
      if (entry.dateKey >= startKey && entry.dateKey <= endKey) {
        weekSum += entry.durationSeconds;
      }
    }
    if (activeTimer && elapsedSeconds > 0) {
      todaySum += elapsedSeconds;
      weekSum += elapsedSeconds;
    }
    return { todaySeconds: todaySum, weekSeconds: weekSum };
  }, [timeEntries, todayKey, settings.workweekStart, activeTimer, elapsedSeconds]);

  const dailyTargetHours = Math.max(1, settings.dailyTargetHours || 8);
  const autoDisplayEnabled = settings.autoDisplayTrackingEnabled !== false;
  const gridEnabled = gridIntensity > 0;

  const handleToggleGrid = () => {
    if (gridEnabled) {
      lastNonZeroGridRef.current = gridIntensity;
      saveStoredDraftingGridIntensity(0);
      setGridIntensity(0);
    } else {
      const restored =
        lastNonZeroGridRef.current > 0
          ? lastNonZeroGridRef.current
          : DEFAULT_DRAFTING_GRID_INTENSITY;
      saveStoredDraftingGridIntensity(restored);
      setGridIntensity(restored);
    }
  };

  const handleToggleCrewStrip = () => {
    const next = !crewStripEnabled;
    saveStoredCrewStripEnabled(next);
    setCrewStripEnabled(next);
  };

  const handleToggleFullscreen = () => {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {
        // Ignore fullscreen permission rejections in embedded preview iframes
      });
    } else {
      void document.exitFullscreen?.().catch(() => {
        // Ignore exit fullscreen errors
      });
    }
  };

  const handleRegionCaptureClick = () => {
    if (captureTarget) {
      onLaunchRegionCapture(captureTarget);
    } else {
      onQuickAddTask();
    }
  };

  // Sync status pill state: Saving.../Syncing... (cyan) / Offline / Pending (amber) / Synced (emerald)
  const cloudSyncing = Boolean(firebaseUser && firestoreSyncStatus === 'syncing');
  const cloudPendingOrOffline = Boolean(
    firebaseUser && (firestoreSyncStatus === 'offline' || firestorePendingSync)
  );
  const syncState: 'saving' | 'offline' | 'synced' =
    syncingJson || cloudSyncing
      ? 'saving'
      : !isOnline || cloudPendingOrOffline || syncFeedback?.type === 'err'
        ? 'offline'
        : 'synced';

  const syncTooltip = useMemo(() => {
    const fileName = resolveBackupFileName(settings.jsonBackupFileName);
    const dir = (settings.jsonBackupPath || '').trim().replace(/[\\/]+$/, '');
    if (cloudSyncing) return 'Syncing workspace changes to Firebase Firestore...';
    if (syncState === 'saving') return `Saving CadenceData backup (${fileName})...`;
    if (syncState === 'offline') {
      if (syncFeedback?.type === 'err') {
        return `Sync issue: ${syncFeedback.text} — Click to retry`;
      }
      if (cloudPendingOrOffline) {
        return 'Offline / Pending — Changes saved locally and queued for Firestore sync on reconnect.';
      }
      return 'Offline — Working from local storage. Click to sync local folder.';
    }
    const cloudSuffix = firebaseUser ? ' · Cloud Sync ON' : '';
    return dir
      ? `CadenceData synced (${dir}/${fileName})${cloudSuffix} — Click to sync now`
      : `Local workspace synced (${fileName})${cloudSuffix} — Click to sync or pick CadenceData folder`;
  }, [
    settings.jsonBackupFileName,
    settings.jsonBackupPath,
    syncState,
    syncFeedback,
    cloudSyncing,
    cloudPendingOrOffline,
    firebaseUser,
  ]);

  const activeLabelTitle = activeTimer
    ? activeTask
      ? activeSubTask
        ? `${activeProject?.name || 'Session'} · ${activeTask.title} › ${activeSubTask.title} (${formatTimerClock(elapsedSeconds)})`
        : `${activeProject?.name || 'Session'} · ${activeTask.title} (${formatTimerClock(elapsedSeconds)})`
      : `${activeProject?.name || activeTimer.description || 'Active Session'} (${formatTimerClock(elapsedSeconds)})`
    : 'No active timer running — Click to open Focus Watch';

  const captureTooltip = captureTarget
    ? `Region Capture (${captureTarget.slot === 'before' ? 'Before' : 'After'}): ${
        captureTarget.subTask
          ? `${captureTarget.task.title} › ${captureTarget.subTask.title}`
          : captureTarget.task.title
      }`
    : 'Region Capture (Before / After) — Add a task first to attach a capture';

  const powerTooltip = livePowerTelemetry
    ? `${livePowerTelemetry.deviceId || deviceId} (${
        livePowerTelemetry.deviceType === 'laptop' ? 'Laptop' : 'Desktop PC'
      }) · ${livePowerTelemetry.label}: ${livePowerTelemetry.watts.toFixed(1)}W · CPU ${
        livePowerTelemetry.cpuLoadPercent
      }% — Click to configure Power Profile`
    : 'PC Power telemetry (live wattage sensors active in Cadence Desktop) — Click to configure';

  const autoTrackTooltip = autoDisplayEnabled
    ? `Auto-Track ON (${
        autoTrackerStatus.pendingProjectName && autoTrackerStatus.pendingSwitchRemainingSec > 0
          ? `Switching → ${autoTrackerStatus.pendingProjectName} in ${autoTrackerStatus.pendingSwitchRemainingSec}s`
          : autoTrackerStatus.projectName
            ? `Tracking ${autoTrackerStatus.projectName}`
            : 'Scanning active display windows'
      }) — Click to turn OFF`
    : 'Auto-Track OFF — Click to enable automatic window tracking';

  const iconBtnBase =
    'relative h-7 w-7 inline-flex items-center justify-center rounded-full transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8A2C46]/40';

  return (
    <footer
      data-cadence-chrome="footer"
      data-cadence-keep-radius="true"
      role="contentinfo"
      aria-label="Workspace telemetry and command bar"
      className="fixed bottom-2 left-3 right-3 z-40 h-9 px-2.5 sm:px-3.5 rounded-full bg-[#FFFAF8]/54 dark:bg-[#2A181E]/50 border border-white/65 dark:border-[#FFE6E1]/18 text-[#5C454A] dark:text-[#D9C7C2] flex items-center justify-between gap-2 select-none backdrop-blur-xl backdrop-saturate-150 shadow-[0_12px_32px_rgba(90,45,55,0.12),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_14px_36px_rgba(10,4,8,0.48),inset_0_1px_0_rgba(255,255,255,0.12)] no-print"
    >
      {/* 1. Left Zone — Quick Action Icon Strip */}
      <div className="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          onClick={handleRegionCaptureClick}
          title={captureTooltip}
          aria-label="Region Capture (Before / After)"
          className={`${iconBtnBase} ${
            captureTarget
              ? 'text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.09]'
              : 'text-[#9E8489] dark:text-[#8F767B] hover:text-[#5C454A] dark:hover:text-[#D9C7C2] hover:bg-[#2B1B1E]/[0.05] dark:hover:bg-white/[0.06]'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          {captureTarget && (
            <span
              aria-hidden="true"
              className={`absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full ${
                captureTarget.slot === 'before'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
            />
          )}
        </button>

        <button
          type="button"
          onClick={onQuickAddTask}
          title="Quick Add Task — Focus quick To-Do input"
          aria-label="Quick Add Task"
          className={`${iconBtnBase} text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.09]`}
        >
          <ListPlus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onOpenManualEntry}
          title="Manual Time Log — Add or record a time entry"
          aria-label="Manual Time Log"
          className={`${iconBtnBase} text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.09]`}
        >
          <Clock className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => (hubOpen ? closeInboxHub() : openInboxHub())}
          aria-pressed={hubOpen}
          data-cadence-keep-bg={hubOpen ? 'true' : undefined}
          title={
            hubOpen
              ? 'Close Inbox Browser Hub'
              : unreadAlertCount > 0
                ? `Inbox Hub — ${unreadAlertCount} unread summary alert${unreadAlertCount === 1 ? '' : 's'}`
                : 'Open Inbox Browser Hub'
          }
          aria-label="Inbox Hub"
          className={`${iconBtnBase} ${
            hubOpen
              ? 'bg-[#8A2C46] text-white shadow-xs'
              : unreadAlertCount > 0
                ? 'text-[#8A2C46] dark:text-[#F09AB0] hover:bg-[#8A2C46]/10'
                : 'text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.09]'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          {unreadAlertCount > 0 && (
            <span
              aria-hidden="true"
              data-cadence-keep-bg="true"
              className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#8A2C46] text-white font-mono tabular-nums text-[8.5px] font-bold leading-none inline-flex items-center justify-center shadow-xs"
            >
              {unreadAlertCount > 9 ? '9+' : unreadAlertCount}
            </span>
          )}
        </button>

        <span
          aria-hidden="true"
          className="mx-1 h-4 w-px bg-[#2B1B1E]/12 dark:bg-white/14"
        />

        <button
          type="button"
          onClick={() => void toggleAutoDisplayTracking()}
          aria-pressed={autoDisplayEnabled}
          data-cadence-keep-bg={autoDisplayEnabled ? 'true' : undefined}
          title={autoTrackTooltip}
          aria-label={`Auto-Track ${autoDisplayEnabled ? 'ON' : 'OFF'}`}
          className={`h-6.5 px-2.5 inline-flex items-center gap-1 rounded-full font-mono text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8A2C46]/40 ${
            autoDisplayEnabled
              ? 'text-[#8A2C46] dark:text-[#F6C4D1] bg-[#8A2C46]/12 dark:bg-[#8A2C46]/35 hover:bg-[#8A2C46]/20'
              : 'text-[#7A6166] dark:text-[#BFA9A4] hover:text-[#2B1B1E] dark:hover:text-white hover:bg-[#2B1B1E]/[0.06] dark:hover:bg-white/[0.08]'
          }`}
        >
          {autoDisplayEnabled ? (
            <Monitor className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <MonitorOff className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="hidden xl:inline tracking-[0.06em] uppercase">
            AUTO {autoDisplayEnabled ? 'ON' : 'OFF'}
          </span>
        </button>
      </div>

      {/* 2. Center Zone — Live Tabular Telemetry Strip */}
      <div className="flex-1 min-w-0 flex items-center justify-center gap-2 sm:gap-2.5 font-mono tabular-nums text-[11px] leading-none overflow-hidden">
        {/* Active Task/Project or IDLE */}
        <button
          type="button"
          onClick={onJumpToFocus}
          title={activeLabelTitle}
          className="inline-flex items-center gap-1.5 min-w-0 max-w-[140px] sm:max-w-[210px] md:max-w-[260px] px-2 h-6.5 rounded-full hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.08] transition-colors truncate"
        >
          {activeTimer ? (
            <>
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  activeTimer.isPaused
                    ? 'bg-amber-500'
                    : 'bg-[#8A2C46] dark:bg-[#F09AB0] animate-pulse'
                }`}
              />
              <span className="hidden sm:inline text-[#7A6166] dark:text-[#BFA9A4] shrink-0">
                {activeTimer.isPaused ? 'PAUSED:' : 'ACTIVE:'}
              </span>
              <span
                className={`truncate font-semibold ${
                  activeTimer.isPaused
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-[#8A2C46] dark:text-[#F6C4D1]'
                }`}
              >
                {activeProject?.name || activeTask?.title || activeTimer.description || 'Session'}
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[#BFA9A4] dark:bg-white/30 shrink-0"
              />
              <span className="text-[#7A6166] dark:text-[#BFA9A4] tracking-[0.08em]">IDLE</span>
            </>
          )}
        </button>

        <span
          aria-hidden="true"
          className="text-[#2B1B1E]/18 dark:text-white/18 shrink-0"
        >
          ·
        </span>

        {/* TODAY: HH:MM / Target */}
        <span
          title={`Logged today: ${formatHoursColonMinutes(todaySeconds)} of ${dailyTargetHours}h daily target`}
          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <span className="text-[#7A6166] dark:text-[#BFA9A4]">TODAY</span>
          <span className="text-[#2B1B1E] dark:text-[#FBF6F4] font-semibold">
            {formatHoursColonMinutes(todaySeconds)}
          </span>
          <span className="hidden sm:inline text-[#7A6166] dark:text-[#BFA9A4]">
            / {dailyTargetHours}h
          </span>
        </span>

        <span
          aria-hidden="true"
          className="hidden md:inline text-[#2B1B1E]/18 dark:text-white/18 shrink-0"
        >
          ·
        </span>

        {/* ALL WEEK: XX.Xh */}
        <span
          title={`Workspace weekly total (all projects): ${formatDecimalHours(weekSeconds, 1)} of ${settings.weeklyTargetHours}h weekly target`}
          className="hidden md:inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <span className="text-[#7A6166] dark:text-[#BFA9A4]">WEEK</span>
          <span className="text-[#2B1B1E] dark:text-[#FBF6F4] font-semibold">
            {formatDecimalHours(weekSeconds, 1)}
          </span>
        </span>

        <span
          aria-hidden="true"
          className="hidden lg:inline text-[#2B1B1E]/18 dark:text-white/18 shrink-0"
        >
          ·
        </span>

        {/* PWR: XXXW */}
        <button
          type="button"
          onClick={onOpenPowerSettings}
          title={powerTooltip}
          className="hidden lg:inline-flex items-center gap-1 px-2 h-6.5 rounded-full hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0"
        >
          <Zap
            className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
            aria-hidden="true"
          />
          <span className="text-[#7A6166] dark:text-[#BFA9A4]">PWR</span>
          <span className="text-[#2B1B1E] dark:text-[#FBF6F4] font-semibold">
            {livePowerTelemetry ? `${Math.round(livePowerTelemetry.watts)}W` : '---W'}
          </span>
        </button>
      </div>

      {/* 3. Right Zone — Sync & Workspace Utilities */}
      <div className="flex items-center gap-1 shrink-0">
        {/* Live Sync Status Pill linked to CadenceData/ sync engine */}
        <button
          type="button"
          disabled={syncingJson}
          onClick={onQuickSync}
          title={syncTooltip}
          aria-label={`Sync status: ${
            syncState === 'saving' ? 'Saving' : syncState === 'offline' ? 'Offline' : 'Synced'
          }`}
          data-cadence-keep-bg="true"
          className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-full border font-mono text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-75 ${
            syncState === 'saving'
              ? 'border-[#8A2C46]/35 bg-[#8A2C46]/12 text-[#8A2C46] dark:text-[#F6C4D1]'
              : syncState === 'offline'
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                : 'border-white/70 dark:border-white/14 bg-white/70 dark:bg-white/[0.08] text-[#2B1B1E] dark:text-[#FBF6F4] hover:bg-white dark:hover:bg-white/[0.14]'
          }`}
        >
          {syncState === 'saving' ? (
            <RefreshCw className="w-2.5 h-2.5 animate-spin text-[#8A2C46] dark:text-[#F09AB0] shrink-0" />
          ) : (
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                syncState === 'offline'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
            />
          )}
          <span className="hidden sm:inline">
            {syncState === 'saving'
              ? cloudSyncing
                ? 'Syncing...'
                : 'Saving...'
              : syncState === 'offline'
                ? cloudPendingOrOffline
                  ? 'Offline / Pending'
                  : 'Offline'
                : 'Synced'}
          </span>
        </button>

        {/* Pop-up Recording Log Overlay Toggle Button */}
        <button
          type="button"
          onClick={onToggleFloatingTimer}
          aria-pressed={showFloatingTimer}
          title={
            showFloatingTimer
              ? 'Pop-up Recording Log: SHOWN — Click to hide'
              : activeTimer
                ? 'Pop-up Recording Log: HIDDEN (timer active) — Click to show'
                : 'Pop-up Recording Log: HIDDEN — Click to show'
          }
          aria-label={
            showFloatingTimer ? 'Hide pop-up recording log' : 'Show pop-up recording log'
          }
          className={`${iconBtnBase} ${
            showFloatingTimer
              ? 'text-[#8A2C46] dark:text-[#F6C4D1] bg-[#8A2C46]/12 dark:bg-[#8A2C46]/35'
              : 'text-[#7A6166] dark:text-[#BFA9A4] hover:text-[#2B1B1E] dark:hover:text-white hover:bg-[#2B1B1E]/[0.06] dark:hover:bg-white/[0.08]'
          }`}
        >
          <PictureInPicture2 className="w-3.5 h-3.5" />
          {activeTimer && (
            <span
              aria-hidden="true"
              className={`absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full ${
                activeTimer.isPaused
                  ? 'bg-amber-500'
                  : 'bg-rose-500 animate-pulse'
              }`}
            />
          )}
        </button>

        {/* Drafting Grid Toggle Icon */}
        <button
          type="button"
          onClick={handleToggleGrid}
          aria-pressed={gridEnabled}
          title={
            gridEnabled
              ? `Drafting Grid: ON (${gridIntensity}%) — Click to hide`
              : 'Drafting Grid: OFF — Click to show 28px drafting grid'
          }
          aria-label={`Drafting Grid ${gridEnabled ? 'ON' : 'OFF'}`}
          className={`${iconBtnBase} ${
            gridEnabled
              ? 'text-[#8A2C46] dark:text-[#F6C4D1] bg-[#8A2C46]/12 dark:bg-[#8A2C46]/35'
              : 'text-[#7A6166] dark:text-[#BFA9A4] hover:text-[#2B1B1E] dark:hover:text-white hover:bg-[#2B1B1E]/[0.06] dark:hover:bg-white/[0.08]'
          }`}
        >
          <Grid3x3 className="w-3.5 h-3.5" />
        </button>

        {/* Animated Stopwatch Engineering Crew Toggle Icon */}
        <button
          type="button"
          onClick={handleToggleCrewStrip}
          aria-pressed={crewStripEnabled}
          title={
            crewStripEnabled
              ? 'Stopwatch Engineering Crew: SHOWN — Click to hide'
              : 'Stopwatch Engineering Crew: HIDDEN — Click to show animated BIM/CAD crew in stopwatch background'
          }
          aria-label={`Stopwatch Engineering Crew ${crewStripEnabled ? 'SHOWN' : 'HIDDEN'}`}
          className={`${iconBtnBase} ${
            crewStripEnabled
              ? 'text-[#8A2C46] dark:text-[#F6C4D1] bg-[#8A2C46]/12 dark:bg-[#8A2C46]/35'
              : 'text-[#7A6166] dark:text-[#BFA9A4] hover:text-[#2B1B1E] dark:hover:text-white hover:bg-[#2B1B1E]/[0.06] dark:hover:bg-white/[0.08]'
          }`}
        >
          <HardHat className="w-3.5 h-3.5" />
        </button>

        {/* Fullscreen Toggle Button */}
        <button
          type="button"
          onClick={handleToggleFullscreen}
          aria-pressed={isFullscreen}
          title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
          className={`${iconBtnBase} ${
            isFullscreen
              ? 'text-[#8A2C46] dark:text-[#F6C4D1] bg-[#8A2C46]/12 dark:bg-[#8A2C46]/35'
              : 'text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:bg-[#8A2C46]/[0.08] dark:hover:bg-white/[0.09]'
          }`}
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    </footer>
  );
}
