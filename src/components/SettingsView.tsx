import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Archive,
  BatteryCharging,
  Bell,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  HardDrive,
  KeyRound,
  Laptop,
  LogOut,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  Wrench,
  Zap,
} from 'lucide-react';
import { useAgentInbox } from '../context/AgentInboxContext';
import { useTheme, type ThemePreference } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  areBackupJsonContentsEquivalent,
  extractBackupUpdatedAt,
} from '../lib/aiBackupSync';
import {
  getStoredProcessedAgentIds,
  saveStoredAgentSummaries,
  saveStoredProcessedAgentIds,
  notifyAgentInboxUpdated,
} from '../lib/agentInboxService';
import {
  applyDeviceVisualPrefsToDom,
  clampAgentScanIntervalMinutes,
  clampAgentScanJitterSeconds,
  clampGridIntensity,
  getStoredCompaction30dEnabled,
  getStoredCrewStripEnabled,
  getStoredDesktopNotificationPrefs,
  getStoredDraftingGridIntensity,
  getStoredLastCompactionAt,
  getStoredUiDensity,
  resetDeviceUiPreferences,
  saveStoredCompaction30dEnabled,
  saveStoredCrewStripEnabled,
  saveStoredDesktopNotificationPrefs,
  saveStoredDraftingGridIntensity,
  saveStoredLastCompactionAt,
  saveStoredUiDensity,
  type DesktopNotificationPrefs,
  type UiDensity,
} from '../lib/devicePrefsService';
import {
  DEFAULT_DESKTOP_IDLE_WATTS,
  DEFAULT_DESKTOP_MAX_WATTS,
  DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
  setLastPulledBackupUpdatedAt,
} from '../lib/energyService';
import {
  cleanGeminiModelName,
  DEFAULT_EMAIL_SIGNATURE,
  DEFAULT_GEMINI_EMAIL_MODEL,
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  fetchAvailableGeminiModels,
  fetchAvailableGeminiTranscribeModels,
  getStoredEmailSignature,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  getStoredGeminiTranscribeModel,
  saveStoredEmailSignature,
  saveStoredGeminiApiKey,
  saveStoredGeminiModel,
  saveStoredGeminiTranscribeModel,
  type GeminiModelInfo,
} from '../lib/geminiEmailService';
import { firebaseProjectId, firestoreDatabaseId } from '../lib/firebase';
import {
  BACKUP_FILENAME,
  connectGoogleDrive,
  deleteDriveBackupFile,
  disconnectGoogleDrive,
  downloadDriveBackup,
  findDriveBackupFile,
  initDriveAuth,
  isDriveTokenExpiredError,
  saveBackupToDrive,
  type DriveBackupFile,
} from '../lib/googleDriveService';
import {
  cleanBackupFileNameTemplate,
  cleanBackupPath,
  DEFAULT_JSON_BACKUP_FILENAME,
  resolveBackupFileName,
} from '../lib/localStorageService';
import {
  formatCompactBytes,
  getModularStorageBreakdown,
  trimProcessedAgentIdsToLast60Days,
  type ModularStorageBreakdown,
} from '../lib/modularStorageService';
import {
  NOTIFICATION_SOUND_OPTIONS,
  playNotificationSound,
  REMINDER_INTERVAL_OPTIONS,
} from '../lib/soundService';
import {
  FIELD_LIMITS,
  type AiInsightsLanguage,
  type NotificationSoundPreset,
  type WorkweekStart,
} from '../types/models';

export type SettingsCategoryId =
  | 'workspace'
  | 'device_power'
  | 'appearance'
  | 'notifications'
  | 'sync_backup'
  | 'ai_integrations'
  | 'advanced';

type SyncScopeKind = 'synced' | 'local' | 'hybrid' | 'technical';
type PendingDriveConfirm = 'overwrite' | 'restore' | 'delete' | 'disconnect' | null;
type PendingResetConfirm = 'ui_prefs' | 'ai_cache' | null;

interface SettingsCategoryMeta {
  id: SettingsCategoryId;
  index: string;
  label: string;
  shortLabel: string;
  subtitle: string;
  scope: SyncScopeKind;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    id: 'workspace',
    index: '01',
    label: 'Workspace',
    shortLabel: 'Workspace',
    subtitle: 'Targets, billing rate, workweek & auto-tracking thresholds',
    scope: 'synced',
    icon: SlidersHorizontal,
  },
  {
    id: 'device_power',
    index: '02',
    label: 'Device & Power',
    shortLabel: 'Device & Power',
    subtitle: 'Host wattage sensors, power profile & BDT energy rate',
    scope: 'local',
    icon: Zap,
  },
  {
    id: 'appearance',
    index: '03',
    label: 'Appearance',
    shortLabel: 'Appearance',
    subtitle: 'Theme, interface density & drafting grid intensity',
    scope: 'local',
    icon: Palette,
  },
  {
    id: 'notifications',
    index: '04',
    label: 'Notifications',
    shortLabel: 'Notifications',
    subtitle: 'Desktop alerts, focus reminders & audio cue controls',
    scope: 'local',
    icon: Bell,
  },
  {
    id: 'sync_backup',
    index: '05',
    label: 'Sync & Backup',
    shortLabel: 'Sync & Backup',
    subtitle: 'CadenceData/ modular folder, archives & Google Drive sync',
    scope: 'hybrid',
    icon: HardDrive,
  },
  {
    id: 'ai_integrations',
    index: '06',
    label: 'AI & Integrations',
    shortLabel: 'AI & Integrations',
    subtitle: 'Gemini API engine, Inbox Browser Hub & Insights language',
    scope: 'hybrid',
    icon: Sparkles,
  },
  {
    id: 'advanced',
    index: '07',
    label: 'Advanced',
    shortLabel: 'Advanced',
    subtitle: 'Compaction rules, migration diagnostics & safe resets',
    scope: 'technical',
    icon: Wrench,
  },
];

const WEEKDAY_OPTIONS: Array<{ day: number; label: string }> = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

const SCAN_INTERVAL_OPTIONS = [5, 6, 7, 8, 9, 10];
const SCAN_JITTER_OPTIONS: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 0, label: 'Off (±0s · Fixed)' },
  { seconds: 15, label: '±15 seconds' },
  { seconds: 30, label: '±30 seconds (Recommended)' },
  { seconds: 45, label: '±45 seconds' },
  { seconds: 60, label: '±60 seconds (1 min)' },
  { seconds: 90, label: '±90 seconds (1.5 mins)' },
  { seconds: 120, label: '±120 seconds (2 mins)' },
  { seconds: 180, label: '±180 seconds (3 mins)' },
];

function formatSecondsAsMinSec(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${String(secs).padStart(2, '0')}s`;
}

interface SettingsDraft {
  // 01 Workspace
  displayName: string;
  weeklyTargetHours: string;
  dailyTargetHours: string;
  defaultHourlyRate: string;
  workweekStart: WorkweekStart;
  workweekDays: number[];
  autoTrackIdleThresholdSeconds: string;
  autoTrackSwitchBufferSeconds: string;
  autoPauseIdleEnabled: boolean;
  autoDisplayTrackingEnabled: boolean;
  autoMeetingMinutesEnabled: boolean;
  autoCompleteArchiveMiscTasksEnabled: boolean;
  // 02 Device & Power
  desktopIdleWatts: string;
  desktopMaxWatts: string;
  electricityRateBdtPerKwh: string;
  // 03 Appearance
  theme: ThemePreference;
  uiDensity: UiDensity;
  draftingGridIntensity: number;
  crewStripEnabled: boolean;
  // 04 Notifications
  desktopNotifications: DesktopNotificationPrefs;
  reminderIntervalMinutes: number;
  notificationSoundEnabled: boolean;
  notificationSoundPreset: NotificationSoundPreset;
  notificationVolume: number;
  // 05 Sync & Backup
  jsonBackupPath: string;
  jsonBackupFileName: string;
  jsonAutoSyncEnabled: boolean;
  // 06 AI & Integrations
  geminiApiKey: string;
  geminiModel: string;
  geminiTranscribeModel: string;
  emailSignature: string;
  aiInsightsLanguage: AiInsightsLanguage;
  autoScanEnabled: boolean;
  autoScanIntervalMinutes: number;
  autoScanJitterSeconds: number;
  // 07 Advanced
  compaction30dEnabled: boolean;
}

interface SettingsViewProps {
  initialCategory?: SettingsCategoryId;
  onCategoryChange?: (category: SettingsCategoryId) => void;
  onClose?: () => void;
}

function formatModifiedTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function areArraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.every((val, idx) => val === sb[idx]);
}

function ScopeBadge({ scope, compact = false }: { scope: SyncScopeKind; compact?: boolean }) {
  if (scope === 'synced') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-sky-500/35 dark:border-cadence-cyan/40 bg-sky-500/10 dark:bg-cadence-cyan/10 font-mono text-sky-700 dark:text-cadence-cyan whitespace-nowrap shrink-0 ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-cadence-cyan shrink-0" />
        <span>Workspace (Synced)</span>
      </span>
    );
  }
  if (scope === 'local') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-cadence-border bg-slate-100 dark:bg-cadence-bg font-mono text-slate-600 dark:text-cadence-muted whitespace-nowrap shrink-0 ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-cadence-muted shrink-0" />
        <span>This Device Only (Local)</span>
      </span>
    );
  }
  if (scope === 'hybrid') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded border border-emerald-500/35 dark:border-cadence-success/40 bg-emerald-500/10 dark:bg-cadence-success/10 font-mono text-emerald-700 dark:text-cadence-success whitespace-nowrap shrink-0 ${
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success shrink-0" />
        <span>Hybrid (Synced + Local)</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border border-amber-500/35 dark:border-cadence-warning/40 bg-amber-500/10 dark:bg-cadence-warning/10 font-mono text-amber-700 dark:text-cadence-warning whitespace-nowrap shrink-0 ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-cadence-warning shrink-0" />
      <span>Technical · Diagnostics</span>
    </span>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-cadence-action' : 'bg-slate-300 dark:bg-cadence-border'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-1'
        }`}
      />
    </button>
  );
}

const INPUT_CLASS =
  'w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/65 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan transition-colors';

const MONO_INPUT_CLASS = `${INPUT_CLASS} font-mono tabular-nums`;

export function SettingsView({
  initialCategory = 'workspace',
  onCategoryChange,
}: SettingsViewProps) {
  const { theme, setTheme, previewTheme } = useTheme();
  const {
    isDesktopHubAvailable,
    autoScanEnabled,
    autoScanIntervalMinutes,
    autoScanJitterSeconds,
    isBackgroundChecking,
    lastBackgroundCheckAt,
    gmailImapConfig,
    setAutoScanEnabled,
    setAutoScanIntervalMinutes,
    setAutoScanJitterSeconds,
    runBackgroundInboxCheck,
    refreshGmailImapConfig,
    refreshHubStatus,
  } = useAgentInbox();
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    weeklySnapshots,
    deviceId,
    livePowerTelemetry,
    updateSettings,
    archiveDataOlderThan6Months,
    compactOldTimeLogs,
    exportWorkspaceJson,
    exportModularBackupJson,
    importWorkspaceJson,
    mergeWorkspaceBackupJson,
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
  } = useWorkspace();

  const [firestoreBusy, setFirestoreBusy] = useState(false);
  const [firestoreNotice, setFirestoreNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(initialCategory);

  useEffect(() => {
    setActiveCategory(initialCategory);
  }, [initialCategory]);

  const selectCategory = useCallback(
    (category: SettingsCategoryId) => {
      setActiveCategory(category);
      onCategoryChange?.(category);
    },
    [onCategoryChange]
  );

  const buildBaselineDraft = useCallback((): SettingsDraft => {
    return {
      displayName: settings.displayName || 'Mirja Riyadh',
      weeklyTargetHours: String(settings.weeklyTargetHours),
      dailyTargetHours: String(settings.dailyTargetHours),
      defaultHourlyRate: String(settings.defaultHourlyRate),
      workweekStart: settings.workweekStart,
      workweekDays:
        Array.isArray(settings.workweekDays) && settings.workweekDays.length > 0
          ? [...settings.workweekDays]
          : [1, 2, 3, 4, 5],
      autoTrackIdleThresholdSeconds: String(settings.autoTrackIdleThresholdSeconds ?? 60),
      autoTrackSwitchBufferSeconds: String(settings.autoTrackSwitchBufferSeconds ?? 30),
      autoPauseIdleEnabled: settings.autoPauseIdleEnabled !== false,
      autoDisplayTrackingEnabled: settings.autoDisplayTrackingEnabled !== false,
      autoMeetingMinutesEnabled: settings.autoMeetingMinutesEnabled !== false,
      autoCompleteArchiveMiscTasksEnabled: settings.autoCompleteArchiveMiscTasksEnabled !== false,
      desktopIdleWatts: String(settings.desktopIdleWatts ?? DEFAULT_DESKTOP_IDLE_WATTS),
      desktopMaxWatts: String(settings.desktopMaxWatts ?? DEFAULT_DESKTOP_MAX_WATTS),
      electricityRateBdtPerKwh: String(
        settings.electricityRateBdtPerKwh ?? DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH
      ),
      theme,
      uiDensity: getStoredUiDensity(),
      draftingGridIntensity: getStoredDraftingGridIntensity(),
      crewStripEnabled: getStoredCrewStripEnabled(),
      desktopNotifications: getStoredDesktopNotificationPrefs(),
      reminderIntervalMinutes: settings.reminderIntervalMinutes,
      notificationSoundEnabled: settings.notificationSoundEnabled,
      notificationSoundPreset: settings.notificationSoundPreset,
      notificationVolume: settings.notificationVolume,
      jsonBackupPath: settings.jsonBackupPath || '',
      jsonBackupFileName: settings.jsonBackupFileName || DEFAULT_JSON_BACKUP_FILENAME,
      jsonAutoSyncEnabled: Boolean(settings.jsonAutoSyncEnabled),
      geminiApiKey: getStoredGeminiApiKey(),
      geminiModel: getStoredGeminiModel(),
      geminiTranscribeModel: getStoredGeminiTranscribeModel(),
      emailSignature: getStoredEmailSignature(),
      aiInsightsLanguage: settings.aiInsightsLanguage || 'bilingual_bn_en',
      autoScanEnabled,
      autoScanIntervalMinutes,
      autoScanJitterSeconds,
      compaction30dEnabled: getStoredCompaction30dEnabled(),
    };
  }, [settings, theme, autoScanEnabled, autoScanIntervalMinutes, autoScanJitterSeconds]);

  const [baseline, setBaseline] = useState<SettingsDraft>(() => buildBaselineDraft());
  const [draft, setDraft] = useState<SettingsDraft>(() => buildBaselineDraft());
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Sync baseline cleanly if external persisted settings change while user has NO unsaved edits
  const dirtyCategories = useMemo<SettingsCategoryId[]>(() => {
    const dirty: SettingsCategoryId[] = [];
    // 01 Workspace
    if (
      draft.displayName !== baseline.displayName ||
      draft.weeklyTargetHours !== baseline.weeklyTargetHours ||
      draft.dailyTargetHours !== baseline.dailyTargetHours ||
      draft.defaultHourlyRate !== baseline.defaultHourlyRate ||
      draft.workweekStart !== baseline.workweekStart ||
      !areArraysEqual(draft.workweekDays, baseline.workweekDays) ||
      draft.autoTrackIdleThresholdSeconds !== baseline.autoTrackIdleThresholdSeconds ||
      draft.autoTrackSwitchBufferSeconds !== baseline.autoTrackSwitchBufferSeconds ||
      draft.autoPauseIdleEnabled !== baseline.autoPauseIdleEnabled ||
      draft.autoDisplayTrackingEnabled !== baseline.autoDisplayTrackingEnabled ||
      draft.autoMeetingMinutesEnabled !== baseline.autoMeetingMinutesEnabled ||
      draft.autoCompleteArchiveMiscTasksEnabled !== baseline.autoCompleteArchiveMiscTasksEnabled
    ) {
      dirty.push('workspace');
    }
    // 02 Device & Power
    if (
      draft.desktopIdleWatts !== baseline.desktopIdleWatts ||
      draft.desktopMaxWatts !== baseline.desktopMaxWatts ||
      draft.electricityRateBdtPerKwh !== baseline.electricityRateBdtPerKwh
    ) {
      dirty.push('device_power');
    }
    // 03 Appearance
    if (
      draft.theme !== baseline.theme ||
      draft.uiDensity !== baseline.uiDensity ||
      draft.draftingGridIntensity !== baseline.draftingGridIntensity ||
      draft.crewStripEnabled !== baseline.crewStripEnabled
    ) {
      dirty.push('appearance');
    }
    // 04 Notifications
    if (
      draft.desktopNotifications.autoTrackSwitch !== baseline.desktopNotifications.autoTrackSwitch ||
      draft.desktopNotifications.inboxAgentSummary !==
        baseline.desktopNotifications.inboxAgentSummary ||
      draft.desktopNotifications.lateNightHealth !== baseline.desktopNotifications.lateNightHealth ||
      draft.reminderIntervalMinutes !== baseline.reminderIntervalMinutes ||
      draft.notificationSoundEnabled !== baseline.notificationSoundEnabled ||
      draft.notificationSoundPreset !== baseline.notificationSoundPreset ||
      draft.notificationVolume !== baseline.notificationVolume
    ) {
      dirty.push('notifications');
    }
    // 05 Sync & Backup
    if (
      draft.jsonBackupPath !== baseline.jsonBackupPath ||
      draft.jsonBackupFileName !== baseline.jsonBackupFileName ||
      draft.jsonAutoSyncEnabled !== baseline.jsonAutoSyncEnabled
    ) {
      dirty.push('sync_backup');
    }
    // 06 AI & Integrations
    if (
      draft.geminiApiKey !== baseline.geminiApiKey ||
      draft.geminiModel !== baseline.geminiModel ||
      draft.geminiTranscribeModel !== baseline.geminiTranscribeModel ||
      draft.emailSignature !== baseline.emailSignature ||
      draft.aiInsightsLanguage !== baseline.aiInsightsLanguage ||
      draft.autoScanEnabled !== baseline.autoScanEnabled ||
      draft.autoScanIntervalMinutes !== baseline.autoScanIntervalMinutes ||
      draft.autoScanJitterSeconds !== baseline.autoScanJitterSeconds
    ) {
      dirty.push('ai_integrations');
    }
    // 07 Advanced
    if (draft.compaction30dEnabled !== baseline.compaction30dEnabled) {
      dirty.push('advanced');
    }
    return dirty;
  }, [draft, baseline]);

  const hasUnsavedChanges = dirtyCategories.length > 0;
  const hasUnsavedRef = useRef(hasUnsavedChanges);
  hasUnsavedRef.current = hasUnsavedChanges;

  useEffect(() => {
    if (!hasUnsavedRef.current) {
      const fresh = buildBaselineDraft();
      setBaseline(fresh);
      setDraft(fresh);
    }
  }, [buildBaselineDraft]);

  // Live preview for Appearance category; always revert preview cleanly on unmount if unsaved
  useEffect(() => {
    if (draft.theme !== baseline.theme) {
      previewTheme(draft.theme);
    } else {
      previewTheme(null);
    }
    applyDeviceVisualPrefsToDom(draft.uiDensity, draft.draftingGridIntensity);
  }, [draft.theme, draft.uiDensity, draft.draftingGridIntensity, baseline.theme, previewTheme]);

  useEffect(() => {
    return () => {
      previewTheme(null);
      applyDeviceVisualPrefsToDom(getStoredUiDensity(), getStoredDraftingGridIntensity());
    };
  }, [previewTheme]);

  // Ephemeral UI state for interactive tools inside categories
  const [showGeminiApiKey, setShowGeminiApiKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestNotice, setKeyTestNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [availableModels, setAvailableModels] = useState<GeminiModelInfo[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsNotice, setModelsNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [availableTranscribeModels, setAvailableTranscribeModels] = useState<GeminiModelInfo[]>([]);
  const [fetchingTranscribeModels, setFetchingTranscribeModels] = useState(false);
  const [transcribeModelsNotice, setTranscribeModelsNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [inboxCheckNotice, setInboxCheckNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Gmail IMAP state
  const [gmailAppEmail, setGmailAppEmail] = useState(gmailImapConfig?.email || '');
  const [gmailAppPassword, setGmailAppPassword] = useState('');
  const [showGmailAppPassword, setShowGmailAppPassword] = useState(false);
  const [gmailImapBusy, setGmailImapBusy] = useState(false);
  const [gmailImapNotice, setGmailImapNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (gmailImapConfig?.email && !gmailAppEmail) {
      setGmailAppEmail(gmailImapConfig.email);
    }
  }, [gmailImapConfig?.email, gmailAppEmail]);

  // Storage & Backup state
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveNotice, setArchiveNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [storageStats, setStorageStats] = useState<ModularStorageBreakdown | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktopBackupSupported = Boolean(window.cadenceDesktop?.exportJsonBackup);

  // Google Drive state
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFile, setDriveFile] = useState<DriveBackupFile | null>(null);
  const [driveNotice, setDriveNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingDriveConfirm, setPendingDriveConfirm] = useState<PendingDriveConfirm>(null);

  // Advanced maintenance state
  const [processedAgentCount, setProcessedAgentCount] = useState<number>(
    () => getStoredProcessedAgentIds().length
  );
  const [lastCompactionAt, setLastCompactionAt] = useState<string | null>(() =>
    getStoredLastCompactionAt()
  );
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [maintenanceNotice, setMaintenanceNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pendingResetConfirm, setPendingResetConfirm] = useState<PendingResetConfirm>(null);

  const refreshStorageStats = useCallback(
    async (overridePath?: string) => {
      const stats = await getModularStorageBreakdown({
        version: 2,
        settings: {
          ...settings,
          ...(overridePath !== undefined ? { jsonBackupPath: cleanBackupPath(overridePath) } : {}),
        },
        clients,
        projects,
        tasks,
        timeEntries,
        activeTimer: null,
        weeklySnapshots,
      });
      setStorageStats(stats);
    },
    [settings, clients, projects, tasks, timeEntries, weeklySnapshots]
  );

  useEffect(() => {
    void refreshStorageStats();
  }, [refreshStorageStats]);

  useEffect(() => {
    const unsubscribe = initDriveAuth(
      (user) => {
        setDriveUser(user);
        setDriveConnected(true);
      },
      () => {
        setDriveUser(null);
        setDriveConnected(false);
        setDriveFile(null);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!driveConnected) return;
    let canceled = false;
    setDriveBusy(true);
    void findDriveBackupFile()
      .then((found) => {
        if (!canceled) setDriveFile(found);
      })
      .catch((err) => {
        if (canceled) return;
        if (isDriveTokenExpiredError(err)) {
          setDriveConnected(false);
          setDriveFile(null);
        }
        setDriveNotice({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to check Google Drive backup.',
        });
      })
      .finally(() => {
        if (!canceled) setDriveBusy(false);
      });
    return () => {
      canceled = true;
    };
  }, [driveConnected]);

  // Derived metrics for Advanced compaction preview
  const compactableEntryCount = useMemo(() => {
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    return timeEntries.filter((entry) => {
      if (!entry.activity) return false;
      const ts = Date.parse(entry.endTime || entry.startTime || `${entry.dateKey}T00:00:00Z`);
      return Number.isFinite(ts) && ts < cutoffMs;
    }).length;
  }, [timeEntries]);

  const archivableCount = useMemo(() => {
    const cutoffMs = Date.now() - 183 * 24 * 60 * 60 * 1000;
    const oldEntries = timeEntries.filter((e) => {
      if (e.archived) return false;
      const ts = Date.parse(e.endTime || e.startTime || `${e.dateKey}T00:00:00Z`);
      return Number.isFinite(ts) && ts < cutoffMs;
    }).length;
    const oldTasks = tasks.filter((t) => {
      if (t.archived || t.status !== 'done') return false;
      const ts = Date.parse(t.completedAt || t.updatedAt || t.createdAt || '');
      return Number.isFinite(ts) && ts < cutoffMs;
    }).length;
    return { entries: oldEntries, tasks: oldTasks };
  }, [timeEntries, tasks]);

  const updateDraft = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    setSaveFeedback(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleToggleWorkweekDay = (day: number) => {
    setSaveFeedback(null);
    setDraft((prev) => {
      const exists = prev.workweekDays.includes(day);
      if (exists && prev.workweekDays.length === 1) return prev; // Keep at least 1 active day
      const next = exists
        ? prev.workweekDays.filter((d) => d !== day)
        : [...prev.workweekDays, day].sort((a, b) => a - b);
      return { ...prev, workweekDays: next };
    });
  };

  const handleCancelChanges = () => {
    setDraft(baseline);
    setSaveFeedback(null);
    previewTheme(null);
    applyDeviceVisualPrefsToDom(baseline.uiDensity, baseline.draftingGridIntensity);
  };

  const buildSettingsPayloadFromDraft = (
    source: SettingsDraft,
    overrides?: { path?: string; fileName?: string; autoSync?: boolean }
  ) => {
    const parsedIdle = Math.max(
      10,
      Math.min(400, Math.round(Number(source.desktopIdleWatts) || DEFAULT_DESKTOP_IDLE_WATTS))
    );
    const parsedMax = Math.max(
      parsedIdle + 10,
      Math.min(1500, Math.round(Number(source.desktopMaxWatts) || DEFAULT_DESKTOP_MAX_WATTS))
    );
    const parsedRate = Math.max(
      0,
      Math.min(
        500,
        Math.round(
          (Number(source.electricityRateBdtPerKwh) || DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH) * 100
        ) / 100
      )
    );
    const parsedIdleThreshold = Math.max(
      30,
      Math.min(600, Math.round(Number(source.autoTrackIdleThresholdSeconds) || 60))
    );
    const parsedSwitchBuffer = Math.max(
      5,
      Math.min(180, Math.round(Number(source.autoTrackSwitchBufferSeconds) || 30))
    );

    return {
      displayName: source.displayName.trim() || 'Mirja Riyadh',
      weeklyTargetHours: Math.max(
        FIELD_LIMITS.MIN_WEEKLY_HOURS,
        Math.min(FIELD_LIMITS.MAX_WEEKLY_HOURS, Number(source.weeklyTargetHours) || 40)
      ),
      dailyTargetHours: Math.max(
        FIELD_LIMITS.MIN_DAILY_HOURS,
        Math.min(FIELD_LIMITS.MAX_DAILY_HOURS, Number(source.dailyTargetHours) || 8)
      ),
      defaultHourlyRate: Math.max(
        0,
        Math.min(FIELD_LIMITS.MAX_HOURLY_RATE, Number(source.defaultHourlyRate) || 0)
      ),
      workweekStart: source.workweekStart,
      workweekDays: source.workweekDays.length > 0 ? source.workweekDays : [1, 2, 3, 4, 5],
      autoTrackIdleThresholdSeconds: parsedIdleThreshold,
      autoTrackSwitchBufferSeconds: parsedSwitchBuffer,
      autoPauseIdleEnabled: source.autoPauseIdleEnabled,
      autoDisplayTrackingEnabled: source.autoDisplayTrackingEnabled,
      autoMeetingMinutesEnabled: source.autoMeetingMinutesEnabled,
      autoCompleteArchiveMiscTasksEnabled: source.autoCompleteArchiveMiscTasksEnabled,
      aiInsightsLanguage: source.aiInsightsLanguage,
      desktopIdleWatts: parsedIdle,
      desktopMaxWatts: parsedMax,
      electricityRateBdtPerKwh: parsedRate,
      notificationSoundEnabled: source.notificationSoundEnabled,
      notificationSoundPreset: source.notificationSoundPreset,
      notificationVolume: source.notificationVolume,
      reminderIntervalMinutes: source.reminderIntervalMinutes,
      jsonBackupPath: cleanBackupPath(overrides?.path ?? source.jsonBackupPath),
      jsonBackupFileName: cleanBackupFileNameTemplate(
        overrides?.fileName ?? source.jsonBackupFileName
      ),
      jsonAutoSyncEnabled: overrides?.autoSync ?? source.jsonAutoSyncEnabled,
    };
  };

  const handleSaveAll = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setSaveFeedback(null);
    try {
      const payload = buildSettingsPayloadFromDraft(draft);
      const cleanedModel = cleanGeminiModelName(draft.geminiModel) || DEFAULT_GEMINI_EMAIL_MODEL;
      const cleanedTranscribe =
        cleanGeminiModelName(draft.geminiTranscribeModel) || DEFAULT_GEMINI_TRANSCRIBE_MODEL;
      const safeScanInterval = clampAgentScanIntervalMinutes(draft.autoScanIntervalMinutes);
      const safeScanJitter = clampAgentScanJitterSeconds(draft.autoScanJitterSeconds);
      const safeGrid = clampGridIntensity(draft.draftingGridIntensity);

      // Persist Workspace & Syncable settings
      await updateSettings(payload);

      // Persist Device-Local Appearance
      setTheme(draft.theme);
      saveStoredUiDensity(draft.uiDensity);
      saveStoredDraftingGridIntensity(safeGrid);
      saveStoredCrewStripEnabled(draft.crewStripEnabled);

      // Persist Device-Local Notifications & Compaction
      saveStoredDesktopNotificationPrefs(draft.desktopNotifications);
      saveStoredCompaction30dEnabled(draft.compaction30dEnabled);

      // Persist AI & Inbox Hub settings
      saveStoredGeminiApiKey(draft.geminiApiKey);
      saveStoredGeminiModel(cleanedModel);
      saveStoredGeminiTranscribeModel(cleanedTranscribe);
      saveStoredEmailSignature(draft.emailSignature);
      window.dispatchEvent(new Event('cadence:email-settings-updated'));
      setAutoScanEnabled(draft.autoScanEnabled);
      setAutoScanIntervalMinutes(safeScanInterval);
      setAutoScanJitterSeconds(safeScanJitter);

      const normalizedSaved: SettingsDraft = {
        ...draft,
        displayName: payload.displayName,
        weeklyTargetHours: String(payload.weeklyTargetHours),
        dailyTargetHours: String(payload.dailyTargetHours),
        defaultHourlyRate: String(payload.defaultHourlyRate),
        autoTrackIdleThresholdSeconds: String(payload.autoTrackIdleThresholdSeconds),
        autoTrackSwitchBufferSeconds: String(payload.autoTrackSwitchBufferSeconds),
        desktopIdleWatts: String(payload.desktopIdleWatts),
        desktopMaxWatts: String(payload.desktopMaxWatts),
        electricityRateBdtPerKwh: String(payload.electricityRateBdtPerKwh),
        draftingGridIntensity: safeGrid,
        jsonBackupPath: payload.jsonBackupPath,
        jsonBackupFileName: payload.jsonBackupFileName,
        geminiModel: cleanedModel,
        geminiTranscribeModel: cleanedTranscribe,
        autoScanIntervalMinutes: safeScanInterval,
        autoScanJitterSeconds: safeScanJitter,
      };
      setBaseline(normalizedSaved);
      setDraft(normalizedSaved);
      setSaveFeedback({ type: 'ok', text: 'All settings saved.' });
      await refreshStorageStats(payload.jsonBackupPath);
    } catch (err) {
      setSaveFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save settings. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  // --- Backup & Sync Handlers ---
  const handlePickBackupFolder = async () => {
    if (!window.cadenceDesktop?.pickBackupFolder) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const result = await window.cadenceDesktop.pickBackupFolder(draft.jsonBackupPath);
      if (!result.canceled && result.path) {
        updateDraft('jsonBackupPath', result.path);
        await refreshStorageStats(result.path);
        setBackupNotice({
          type: 'ok',
          text: `Selected folder: ${result.path}. Click Save Changes to apply.`,
        });
      }
    } catch {
      setBackupNotice({ type: 'err', text: 'Could not open folder selector.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportBackup = async (forceSaveAs = true) => {
    const cleanPath = cleanBackupPath(draft.jsonBackupPath);
    const cleanTemplate = cleanBackupFileNameTemplate(draft.jsonBackupFileName);
    const baseName = resolveBackupFileName(cleanTemplate);
    const bundleName = baseName.replace(/\.json$/i, '-full-bundle.json');

    setBackupBusy(true);
    setBackupNotice(null);
    try {
      await loadHistoricalModularData();
      const json = exportModularBackupJson();

      if (window.cadenceDesktop?.exportJsonBackup) {
        const res = await window.cadenceDesktop.exportJsonBackup({
          jsonText: json,
          defaultDir: cleanPath,
          fileName: bundleName,
          directSave: Boolean(!forceSaveAs && cleanPath),
        });
        if (res.canceled) return;
        if (res.error) {
          setBackupNotice({ type: 'err', text: res.error });
          return;
        }
        setBackupNotice({
          type: 'ok',
          text: res.savedPath
            ? `Full CadenceData bundle saved to ${res.savedPath}`
            : `Full CadenceData bundle saved as ${bundleName}.`,
        });
        await refreshStorageStats(cleanPath);
        return;
      }

      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = bundleName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupNotice({
        type: 'ok',
        text: `Full CadenceData bundle downloaded as "${bundleName}".`,
      });
    } catch {
      setBackupNotice({ type: 'err', text: 'Could not export CadenceData backup bundle.' });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportClick = async () => {
    const cleanPath = cleanBackupPath(draft.jsonBackupPath);
    const cleanTemplate = cleanBackupFileNameTemplate(draft.jsonBackupFileName);
    const resolvedName = resolveBackupFileName(cleanTemplate);

    if (window.cadenceDesktop?.importJsonBackup) {
      setBackupBusy(true);
      setBackupNotice(null);
      try {
        const res = await window.cadenceDesktop.importJsonBackup({
          defaultDir: cleanPath,
          fileName: resolvedName,
          directLoad: false,
        });
        if (res.canceled) return;
        if (res.error || typeof res.jsonText !== 'string') {
          setBackupNotice({
            type: 'err',
            text: res.error || 'Could not read selected backup file.',
          });
          return;
        }
        importWorkspaceJson(res.jsonText);
        if (cleanPath && window.cadenceDesktop?.modularWriteFile) {
          await syncAllModularFilesToDisk();
        }
        await refreshStorageStats(cleanPath);
        setBackupNotice({
          type: 'ok',
          text: res.filePath
            ? `Workspace restored to CadenceData/ from ${res.filePath}`
            : 'Workspace restored from backup bundle.',
        });
      } catch {
        setBackupNotice({
          type: 'err',
          text: 'Could not import file. Select a valid Cadence backup bundle or legacy JSON.',
        });
      } finally {
        setBackupBusy(false);
      }
      return;
    }

    fileInputRef.current?.click();
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      importWorkspaceJson(text);
      await refreshStorageStats();
      setBackupNotice({ type: 'ok', text: `Workspace restored from "${file.name}".` });
    } catch {
      setBackupNotice({
        type: 'err',
        text: 'Could not import file. Select a valid Cadence backup bundle or legacy JSON.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleArchiveOlderThan6Months = async () => {
    setArchiveBusy(true);
    setArchiveNotice(null);
    try {
      const { archivedEntries, archivedTasks } = await archiveDataOlderThan6Months();
      if (archivedEntries === 0 && archivedTasks === 0) {
        setArchiveNotice({
          type: 'ok',
          text: 'No unarchived time logs or completed tasks older than 6 months were found.',
        });
      } else {
        setArchiveNotice({
          type: 'ok',
          text: `Archived ${archivedEntries} time log${archivedEntries === 1 ? '' : 's'} and ${archivedTasks} completed task${archivedTasks === 1 ? '' : 's'} older than 6 months (zero records deleted).`,
        });
        await refreshStorageStats();
      }
    } catch {
      setArchiveNotice({ type: 'err', text: 'Could not archive older workspace records.' });
    } finally {
      setArchiveBusy(false);
    }
  };

  // --- Google Drive Handlers ---
  const handleConnectDrive = async () => {
    setDriveNotice(null);
    setPendingDriveConfirm(null);
    setDriveBusy(true);
    try {
      const { user } = await connectGoogleDrive(driveUser?.email);
      setDriveUser(user);
      setDriveConnected(true);
      const existing = await findDriveBackupFile();
      setDriveFile(existing);
      setDriveNotice({
        type: 'ok',
        text: existing
          ? `Connected as ${user.email || user.displayName || 'Google user'}. Existing backup detected.`
          : `Connected as ${user.email || user.displayName || 'Google user'}. Ready for first sync.`,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to connect Google Drive.';
      if (rawMsg.includes('popup-closed-by-user')) {
        setDriveNotice(null);
      } else if (rawMsg.includes('unauthorized-domain')) {
        setDriveNotice({
          type: 'err',
          text: `Add "${window.location.hostname}" under Authorized domains in Firebase Console to use Google Drive from this URL.`,
        });
      } else {
        setDriveNotice({ type: 'err', text: rawMsg });
      }
    } finally {
      setDriveBusy(false);
    }
  };

  const executeDisconnectDrive = async () => {
    setPendingDriveConfirm(null);
    setDriveBusy(true);
    try {
      await disconnectGoogleDrive();
      setDriveUser(null);
      setDriveConnected(false);
      setDriveFile(null);
      setDriveNotice({ type: 'ok', text: 'Disconnected from Google Drive.' });
    } finally {
      setDriveBusy(false);
    }
  };

  const handleRequestSaveToDrive = async () => {
    setDriveNotice(null);
    if (driveFile) {
      setPendingDriveConfirm('overwrite');
      return;
    }
    await executeSaveToDrive();
  };

  const executeSaveToDrive = async () => {
    setPendingDriveConfirm(null);
    setDriveBusy(true);
    setDriveNotice(null);
    try {
      const latestFile = (await findDriveBackupFile()) || driveFile;
      let payloadToUpload = exportWorkspaceJson();
      let pulledChanges = 0;
      let remoteDeviceId = '';

      if (latestFile?.id) {
        const remoteText = await downloadDriveBackup(latestFile.id);
        const mergeResult = mergeWorkspaceBackupJson(remoteText, 'drive');
        pulledChanges = mergeResult.pulledChanges;
        remoteDeviceId = mergeResult.remoteDeviceId;

        if (areBackupJsonContentsEquivalent(remoteText, mergeResult.mergedJson)) {
          setDriveFile(latestFile);
          setDriveNotice({
            type: 'ok',
            text:
              pulledChanges > 0
                ? `Merged ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}${remoteDeviceId ? ` from ${remoteDeviceId}` : ''} — Google Drive is up to date.`
                : `Google Drive "${latestFile.name}" is already up to date.`,
          });
          return;
        }
        payloadToUpload = mergeResult.mergedJson;
      }

      const saved = await saveBackupToDrive(payloadToUpload, latestFile?.id);
      setDriveFile(saved);
      let uploadedUpdatedAt = saved.modifiedTime || new Date().toISOString();
      try {
        const parsedUploaded = JSON.parse(payloadToUpload) as Record<string, unknown>;
        uploadedUpdatedAt = extractBackupUpdatedAt(parsedUploaded) || uploadedUpdatedAt;
      } catch {
        // Keep Drive modifiedTime fallback
      }
      setLastPulledBackupUpdatedAt('drive', uploadedUpdatedAt);
      setDriveNotice({
        type: 'ok',
        text:
          pulledChanges > 0
            ? `Merged ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}${remoteDeviceId ? ` from ${remoteDeviceId}` : ''} & synced "${saved.name}" (${formatModifiedTime(saved.modifiedTime)}).`
            : `Synced "${saved.name}" to Google Drive (${formatModifiedTime(saved.modifiedTime)}).`,
      });
    } catch (err) {
      if (isDriveTokenExpiredError(err)) {
        setDriveConnected(false);
        setDriveFile(null);
      }
      setDriveNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to sync backup with Google Drive.',
      });
    } finally {
      setDriveBusy(false);
    }
  };

  const executeRestoreFromDrive = async () => {
    if (!driveFile) return;
    setPendingDriveConfirm(null);
    setDriveBusy(true);
    setDriveNotice(null);
    try {
      const jsonText = await downloadDriveBackup(driveFile.id);
      importWorkspaceJson(jsonText);
      let restoredUpdatedAt = driveFile.modifiedTime || new Date().toISOString();
      try {
        const parsedRestored = JSON.parse(jsonText) as Record<string, unknown>;
        restoredUpdatedAt = extractBackupUpdatedAt(parsedRestored) || restoredUpdatedAt;
      } catch {
        // Keep Drive modifiedTime fallback
      }
      setLastPulledBackupUpdatedAt('drive', restoredUpdatedAt);
      setDriveNotice({
        type: 'ok',
        text: `Workspace restored from "${driveFile.name}" on Google Drive.`,
      });
    } catch (err) {
      if (isDriveTokenExpiredError(err)) {
        setDriveConnected(false);
        setDriveFile(null);
      }
      setDriveNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to restore backup from Google Drive.',
      });
    } finally {
      setDriveBusy(false);
    }
  };

  const executeDeleteFromDrive = async () => {
    if (!driveFile) return;
    setPendingDriveConfirm(null);
    setDriveBusy(true);
    setDriveNotice(null);
    try {
      await deleteDriveBackupFile(driveFile.id);
      setDriveFile(null);
      setDriveNotice({ type: 'ok', text: `Deleted "${BACKUP_FILENAME}" from Google Drive.` });
    } catch (err) {
      if (isDriveTokenExpiredError(err)) {
        setDriveConnected(false);
        setDriveFile(null);
      }
      setDriveNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete backup from Google Drive.',
      });
    } finally {
      setDriveBusy(false);
    }
  };

  // --- AI & Model Handlers ---
  const handleTestGeminiKey = async () => {
    setKeyTestNotice(null);
    if (!draft.geminiApiKey.trim()) {
      setKeyTestNotice({ type: 'err', text: 'Enter a Gemini API key first to test connectivity.' });
      return;
    }
    setTestingKey(true);
    try {
      const models = await fetchAvailableGeminiModels(draft.geminiApiKey.trim(), {
        forceRefresh: true,
      });
      setAvailableModels(models);
      setKeyTestNotice({
        type: 'ok',
        text: `Key verified — ${models.length} Gemini model${models.length === 1 ? '' : 's'} reachable.`,
      });
    } catch (err) {
      setKeyTestNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'API key validation failed.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const handleFetchModels = async () => {
    setModelsNotice(null);
    setFetchingModels(true);
    try {
      const models = await fetchAvailableGeminiModels(draft.geminiApiKey);
      setAvailableModels(models);
      setModelsNotice(
        models.length === 0
          ? { type: 'err', text: 'No text Gemini models were returned for this API key.' }
          : {
              type: 'ok',
              text: `Loaded ${models.length} live Gemini model${models.length === 1 ? '' : 's'} from Google.`,
            }
      );
    } catch (err) {
      setModelsNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch models from Google.',
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleFetchTranscribeModels = async () => {
    setTranscribeModelsNotice(null);
    setFetchingTranscribeModels(true);
    try {
      const models = await fetchAvailableGeminiTranscribeModels(draft.geminiApiKey);
      setAvailableTranscribeModels(models);
      setTranscribeModelsNotice(
        models.length === 0
          ? {
              type: 'err',
              text: 'No transcription-capable Gemini models were returned for this API key.',
            }
          : {
              type: 'ok',
              text: `Loaded ${models.length} live transcription model${models.length === 1 ? '' : 's'} from Google.`,
            }
      );
    } catch (err) {
      setTranscribeModelsNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch models from Google.',
      });
    } finally {
      setFetchingTranscribeModels(false);
    }
  };

  // --- Advanced Maintenance Handlers ---
  const handleRunCompactionNow = async () => {
    setMaintenanceBusy(true);
    setMaintenanceNotice(null);
    try {
      const { compactedCount } = await compactOldTimeLogs(30);
      const nowIso = new Date().toISOString();
      saveStoredLastCompactionAt(nowIso);
      setLastCompactionAt(nowIso);
      await refreshStorageStats();
      setMaintenanceNotice({
        type: 'ok',
        text:
          compactedCount > 0
            ? `Compacted verbose telemetry from ${compactedCount} time log${compactedCount === 1 ? '' : 's'} older than 30 days.`
            : 'All time logs older than 30 days are already compacted.',
      });
    } catch {
      setMaintenanceNotice({ type: 'err', text: 'Failed to compact older time logs.' });
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const handlePruneAgentIdsNow = () => {
    setMaintenanceNotice(null);
    const currentIds = getStoredProcessedAgentIds();
    const { ids: trimmed } = trimProcessedAgentIdsToLast60Days(currentIds);
    const removed = Math.max(0, currentIds.length - trimmed.length);
    saveStoredProcessedAgentIds(trimmed);
    setProcessedAgentCount(trimmed.length);
    setMaintenanceNotice({
      type: 'ok',
      text:
        removed > 0
          ? `Pruned ${removed} stale agent ID${removed === 1 ? '' : 's'} older than 60 days (${trimmed.length} active retained).`
          : `All ${trimmed.length} processed agent IDs are within the active 60-day rolling window.`,
    });
  };

  const handleForceResyncModular = async () => {
    setMaintenanceBusy(true);
    setMaintenanceNotice(null);
    try {
      const res = await syncAllModularFilesToDisk();
      await refreshStorageStats();
      setMaintenanceNotice({
        type: res.ok ? 'ok' : 'err',
        text: res.message || (res.ok ? 'Re-synced all CadenceData/ modular files.' : 'Sync failed.'),
      });
    } catch {
      setMaintenanceNotice({ type: 'err', text: 'Could not re-sync CadenceData/ files.' });
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const executeSafeReset = (kind: PendingResetConfirm) => {
    setPendingResetConfirm(null);
    if (kind === 'ui_prefs') {
      resetDeviceUiPreferences();
      setTheme('dark');
      const refreshed = buildBaselineDraft();
      setBaseline(refreshed);
      setDraft(refreshed);
      setMaintenanceNotice({
        type: 'ok',
        text: 'Device UI preferences (Theme, Density, Grid Intensity, Desktop Alerts) reset to defaults.',
      });
    } else if (kind === 'ai_cache') {
      saveStoredProcessedAgentIds([]);
      saveStoredAgentSummaries([]);
      notifyAgentInboxUpdated();
      setProcessedAgentCount(0);
      setMaintenanceNotice({
        type: 'ok',
        text: 'Cleared local Inbox Agent cache and processed message IDs. Tasks, projects & time logs remain untouched.',
      });
    }
  };

  const activeCategoryMeta =
    SETTINGS_CATEGORIES.find((c) => c.id === activeCategory) || SETTINGS_CATEGORIES[0];

  const dirtyCategoryNames = useMemo(
    () =>
      dirtyCategories
        .map((id) => SETTINGS_CATEGORIES.find((c) => c.id === id)?.label || id)
        .join(', '),
    [dirtyCategories]
  );

  const isLaptopDetected = livePowerTelemetry?.deviceType === 'laptop';
  const hasGeminiKeyConfigured = draft.geminiApiKey.trim().length > 0;

  return (
    <form
      onSubmit={(e) => void handleSaveAll(e)}
      className="flex-1 min-h-0 flex flex-col lg:flex-row w-full"
    >
      {/* Desktop Left Category Navigation Rail (240px fixed) */}
      <aside
        aria-label="Settings categories"
        className="hidden lg:flex lg:flex-col w-[240px] shrink-0 bg-white dark:bg-cadence-panel border-r border-slate-200/90 dark:border-cadence-border"
      >
        <div className="px-4 py-4 border-b border-slate-200/80 dark:border-cadence-border">
          <p className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-sky-600 dark:text-cadence-cyan">
            System Configuration
          </p>
          <h1 className="text-[15px] font-semibold text-slate-900 dark:text-cadence-text mt-0.5">
            Settings &amp; Backup
          </h1>
          <p className="text-[11.5px] font-mono text-slate-500 dark:text-cadence-muted mt-1 truncate">
            Host: {deviceId}
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
          {SETTINGS_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            const isDirty = dirtyCategories.includes(cat.id);
            const scopeShort =
              cat.scope === 'synced'
                ? 'Synced'
                : cat.scope === 'local'
                  ? 'This Device'
                  : cat.scope === 'hybrid'
                    ? 'Hybrid'
                    : 'Technical';

            return (
              <button
                key={cat.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectCategory(cat.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors border ${
                  isActive
                    ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-900 dark:text-cadence-text border-sky-200/90 dark:border-cadence-cyan/45'
                    : 'bg-transparent text-slate-600 dark:text-cadence-muted border-transparent hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <span
                  className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                    isActive
                      ? 'text-sky-600 dark:text-cadence-cyan'
                      : 'text-slate-400 dark:text-cadence-muted/70'
                  }`}
                >
                  {cat.index}
                </span>
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? 'text-sky-600 dark:text-cadence-cyan'
                      : 'text-slate-400 dark:text-cadence-muted'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[13px] font-medium truncate">{cat.label}</span>
                    {isDirty && (
                      <span
                        title="Unsaved changes"
                        className="w-2 h-2 rounded-full bg-amber-500 dark:bg-cadence-warning shrink-0"
                      />
                    )}
                  </div>
                  <p className="text-[10.5px] font-mono text-slate-400 dark:text-cadence-muted/80 truncate">
                    {scopeShort}
                  </p>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200/80 dark:border-cadence-border space-y-1.5 text-[11px] text-slate-500 dark:text-cadence-muted">
          <div className="flex items-center justify-between">
            <span>Synced settings</span>
            <span className="font-mono text-sky-600 dark:text-cadence-cyan">core-state.json</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Local settings</span>
            <span className="font-mono">{isLaptopDetected ? 'Laptop' : 'Desktop PC'}</span>
          </div>
        </div>
      </aside>

      {/* Narrow / Responsive Horizontal Category Selector Pill Bar (< lg) */}
      <div className="lg:hidden sticky top-[52px] z-20 bg-white/95 dark:bg-cadence-panel/95 backdrop-blur-sm border-b border-slate-200/90 dark:border-cadence-border px-3 py-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {SETTINGS_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            const isDirty = dirtyCategories.includes(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => selectCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'bg-sky-50 dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan border-sky-300 dark:border-cadence-cyan/50'
                    : 'bg-slate-50 dark:bg-cadence-bg text-slate-600 dark:text-cadence-muted border-slate-200 dark:border-cadence-border hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <span className="font-mono text-[10.5px] opacity-75">{cat.index}</span>
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{cat.shortLabel}</span>
                {isDirty && (
                  <span
                    aria-label="Unsaved edits"
                    className="w-1.5 h-1.5 rounded-full bg-amber-500 dark:bg-cadence-warning shrink-0"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right-Hand Settings Workspace + Sticky Bottom Save Bar */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto px-4 sm:px-7 lg:px-9 py-6 pb-10">
          <div className="max-w-[860px] mx-auto space-y-5">
            {/* Active Category Header */}
            <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/90 dark:border-cadence-border">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-sky-600 dark:text-cadence-cyan">
                    {activeCategoryMeta.index}
                  </span>
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-cadence-text tracking-tight">
                    {activeCategoryMeta.label}
                  </h2>
                </div>
                <p className="text-[13px] text-slate-500 dark:text-cadence-muted mt-1">
                  {activeCategoryMeta.subtitle}
                </p>
              </div>
              <ScopeBadge scope={activeCategoryMeta.scope} />
            </header>

            {/* ==================== 01 WORKSPACE ==================== */}
            {activeCategory === 'workspace' && (
              <div className="space-y-4">
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Profile &amp; Productivity Targets
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Used on weekly PDF submittals, KPI progress gauges, and default project billing.
                      </p>
                    </div>
                    <ScopeBadge scope="synced" compact />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="settings-author-name"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Report Author Name
                      </label>
                      <input
                        id="settings-author-name"
                        type="text"
                        maxLength={FIELD_LIMITS.DISPLAY_NAME_MAX}
                        value={draft.displayName}
                        onChange={(e) => updateDraft('displayName', e.target.value)}
                        placeholder="Mirja Riyadh"
                        className={INPUT_CLASS}
                        required
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-weekly-target"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Weekly Target Hours
                      </label>
                      <input
                        id="settings-weekly-target"
                        type="number"
                        min={FIELD_LIMITS.MIN_WEEKLY_HOURS}
                        max={FIELD_LIMITS.MAX_WEEKLY_HOURS}
                        step="0.5"
                        value={draft.weeklyTargetHours}
                        onChange={(e) => updateDraft('weeklyTargetHours', e.target.value)}
                        className={MONO_INPUT_CLASS}
                        required
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-daily-target"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Daily Target Hours
                      </label>
                      <input
                        id="settings-daily-target"
                        type="number"
                        min={FIELD_LIMITS.MIN_DAILY_HOURS}
                        max={FIELD_LIMITS.MAX_DAILY_HOURS}
                        step="0.5"
                        value={draft.dailyTargetHours}
                        onChange={(e) => updateDraft('dailyTargetHours', e.target.value)}
                        className={MONO_INPUT_CLASS}
                        required
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-hourly-rate"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Default Hourly Rate ($/hr)
                      </label>
                      <input
                        id="settings-hourly-rate"
                        type="number"
                        min={0}
                        max={FIELD_LIMITS.MAX_HOURLY_RATE}
                        step="1"
                        value={draft.defaultHourlyRate}
                        onChange={(e) => updateDraft('defaultHourlyRate', e.target.value)}
                        className={MONO_INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-workweek-start"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Workweek Starts On
                      </label>
                      <select
                        id="settings-workweek-start"
                        value={draft.workweekStart}
                        onChange={(e) =>
                          updateDraft('workweekStart', e.target.value as WorkweekStart)
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="monday">Monday</option>
                        <option value="sunday">Sunday</option>
                      </select>
                    </div>
                  </div>

                  <div className="pt-1">
                    <span className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-2">
                      Workweek Days ({draft.workweekDays.length} active)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {WEEKDAY_OPTIONS.map((item) => {
                        const selected = draft.workweekDays.includes(item.day);
                        return (
                          <button
                            key={item.day}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => handleToggleWorkweekDay(item.day)}
                            className={`h-8 px-3 rounded-lg border font-mono text-xs font-medium transition-colors ${
                              selected
                                ? 'bg-sky-500/12 dark:bg-cadence-cyan/15 border-sky-500/50 dark:border-cadence-cyan/50 text-sky-700 dark:text-cadence-cyan'
                                : 'bg-slate-50 dark:bg-cadence-bg border-slate-200 dark:border-cadence-border text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Auto-Track Thresholds &amp; Automation
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Configure idle detection guard, window switch confirmation buffer, and desktop automation.
                      </p>
                    </div>
                    <ScopeBadge scope="hybrid" compact />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="settings-idle-threshold"
                          className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted"
                        >
                          Idle Auto-Pause Threshold (seconds)
                        </label>
                        <ScopeBadge scope="local" compact />
                      </div>
                      <input
                        id="settings-idle-threshold"
                        type="number"
                        min={30}
                        max={600}
                        step={5}
                        value={draft.autoTrackIdleThresholdSeconds}
                        onChange={(e) =>
                          updateDraft('autoTrackIdleThresholdSeconds', e.target.value)
                        }
                        className={MONO_INPUT_CLASS}
                      />
                      <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted mt-1">
                        Range 30s–600s (default 60s) on this machine only. Idle duration is deducted automatically.
                      </p>
                    </div>

                    <div>
                      <label
                        htmlFor="settings-switch-buffer"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Task Switch Buffer Threshold (seconds)
                      </label>
                      <input
                        id="settings-switch-buffer"
                        type="number"
                        min={5}
                        max={180}
                        step={5}
                        value={draft.autoTrackSwitchBufferSeconds}
                        onChange={(e) =>
                          updateDraft('autoTrackSwitchBufferSeconds', e.target.value)
                        }
                        className={MONO_INPUT_CLASS}
                      />
                      <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted mt-1">
                        Range 5s–180s (default 30s). Prevents timer thrashing on brief window peeks.
                      </p>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200/80 dark:divide-cadence-border pt-1">
                    <div className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                            Auto-Pause Timer When System Is Idle
                          </p>
                          <ScopeBadge scope="local" compact />
                        </div>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Automatically pauses active tracking after the idle threshold and resumes on input on this machine only.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.autoPauseIdleEnabled}
                        onChange={(v) => updateDraft('autoPauseIdleEnabled', v)}
                        label="Toggle idle auto-pause"
                      />
                    </div>

                    <div className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                            Full-Display Window Auto-Time Tracker
                          </p>
                          <ScopeBadge scope="local" compact />
                        </div>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Scans active display windows to auto-match projects on this machine only.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.autoDisplayTrackingEnabled}
                        onChange={(v) => updateDraft('autoDisplayTrackingEnabled', v)}
                        label="Toggle full-display auto tracking"
                      />
                    </div>

                    <div className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Auto-Start Meeting Minutes on Active Calls
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Detects Teams, Zoom, and Google Meet sessions to launch live transcription.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.autoMeetingMinutesEnabled}
                        onChange={(v) => updateDraft('autoMeetingMinutesEnabled', v)}
                        label="Toggle automatic meeting minutes"
                      />
                    </div>

                    <div className="pt-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                            Auto-Complete &amp; Archive System › Misc Tasks
                          </p>
                          <ScopeBadge scope="synced" compact />
                        </div>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Automatically marks System › Misc tasks as completed and archived when tracking stops or switches away.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.autoCompleteArchiveMiscTasksEnabled}
                        onChange={(v) => updateDraft('autoCompleteArchiveMiscTasksEnabled', v)}
                        label="Toggle auto-complete and archive for System Misc tasks"
                      />
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* ==================== 02 DEVICE & POWER ==================== */}
            {activeCategory === 'device_power' && (
              <div className="space-y-4">
                {/* Machine Detection & Live Telemetry Banner */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border flex items-center justify-center shrink-0">
                        {isLaptopDetected ? (
                          <Laptop className="w-4 h-4 text-sky-600 dark:text-cadence-cyan" />
                        ) : (
                          <Cpu className="w-4 h-4 text-sky-600 dark:text-cadence-cyan" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text truncate">
                          {isLaptopDetected
                            ? 'Laptop (Battery Detected)'
                            : 'Workstation Desktop PC (AC Only)'}
                        </p>
                        <p className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted truncate">
                          Hostname: {livePowerTelemetry?.deviceId || deviceId}
                        </p>
                      </div>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  {/* Context-aware live telemetry cards: Laptop WMI vs Desktop LibreHardwareMonitor */}
                  {isLaptopDetected ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          WMI Draw
                        </p>
                        <p className="text-lg font-mono font-semibold tabular-nums text-sky-600 dark:text-cadence-cyan mt-0.5">
                          {livePowerTelemetry ? `${livePowerTelemetry.watts.toFixed(1)}W` : '—W'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          Battery Level
                        </p>
                        <p className="text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text mt-0.5 flex items-center gap-1.5">
                          <BatteryCharging className="w-4 h-4 text-emerald-500 dark:text-cadence-success shrink-0" />
                          <span>
                            {typeof livePowerTelemetry?.batteryPercent === 'number'
                              ? `${livePowerTelemetry.batteryPercent}%`
                              : '—%'}
                          </span>
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          Power State
                        </p>
                        <p className="text-sm font-mono font-semibold text-slate-900 dark:text-cadence-text mt-1.5">
                          {livePowerTelemetry?.isOnAcPower
                            ? livePowerTelemetry.isCharging
                              ? 'AC · Charging'
                              : 'AC · Plugged In'
                            : 'Battery Discharge'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          CPU Load
                        </p>
                        <p className="text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text mt-0.5">
                          {livePowerTelemetry ? `${livePowerTelemetry.cpuLoadPercent}%` : '—%'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          Live Draw
                        </p>
                        <p className="text-lg font-mono font-semibold tabular-nums text-amber-600 dark:text-cadence-warning mt-0.5">
                          {livePowerTelemetry ? `${livePowerTelemetry.watts.toFixed(1)}W` : '—W'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          Sensor Feed
                        </p>
                        <p className="text-[13px] font-mono font-semibold text-slate-900 dark:text-cadence-text mt-1.5 truncate">
                          {livePowerTelemetry?.source === 'libre_hw_mon'
                            ? 'LibreHardwareMon'
                            : livePowerTelemetry?.source === 'open_hw_mon'
                              ? 'OpenHardwareMon'
                              : 'Wattage Profile'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          CPU / GPU
                        </p>
                        <p className="text-[13px] font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text mt-1.5">
                          {typeof livePowerTelemetry?.cpuPackageWatts === 'number' ||
                          typeof livePowerTelemetry?.gpuPowerWatts === 'number'
                            ? `${Math.round(livePowerTelemetry.cpuPackageWatts ?? 0)}W / ${Math.round(livePowerTelemetry.gpuPowerWatts ?? 0)}W`
                            : `Load ${livePowerTelemetry?.cpuLoadPercent ?? 0}%`}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3.5 py-2.5">
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                          Sensor Status
                        </p>
                        <p className="text-[12.5px] font-mono font-medium mt-1.5 flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              livePowerTelemetry?.source === 'libre_hw_mon' ||
                              livePowerTelemetry?.source === 'open_hw_mon'
                                ? 'bg-emerald-500 dark:bg-cadence-success'
                                : 'bg-amber-500 dark:bg-cadence-warning'
                            }`}
                          />
                          <span className="text-slate-800 dark:text-cadence-text">
                            {livePowerTelemetry?.source === 'libre_hw_mon' ||
                            livePowerTelemetry?.source === 'open_hw_mon'
                              ? 'Hardware Active'
                              : 'Profile Estimate'}
                          </span>
                        </p>
                      </div>
                    </div>
                  )}

                  <p className="text-[12px] text-slate-500 dark:text-cadence-muted leading-relaxed">
                    {isLaptopDetected
                      ? 'BatteryStatus WMI telemetry is active on this laptop. When plugged into AC power and discharge rate reads 0W, Cadence uses the AC Load Estimation profile below.'
                      : 'Battery-only fields are hidden because this machine is detected as an AC-only Workstation Desktop PC. Run LibreHardwareMonitor for direct CPU/GPU wattage or calibrate the PC Idle / Max Wattage Profile below.'}
                  </p>
                </section>

                {/* Context-aware Wattage Profile & Electricity Rate Card */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        {isLaptopDetected
                          ? 'AC Load Estimation & Electricity Rate'
                          : 'PC Idle / Max Wattage Profile & Electricity Rate'}
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Stored strictly on this device ({deviceId}) so Desktop PC and Laptop hardware profiles never overwrite each other.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label
                        htmlFor="settings-idle-watts"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        {isLaptopDetected ? 'AC Idle Estimate (W)' : 'PC Idle Wattage (W)'}
                      </label>
                      <input
                        id="settings-idle-watts"
                        type="number"
                        min={10}
                        max={400}
                        step={5}
                        value={draft.desktopIdleWatts}
                        onChange={(e) => updateDraft('desktopIdleWatts', e.target.value)}
                        className={MONO_INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-max-watts"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        {isLaptopDetected ? 'AC Peak Load (W)' : 'PC Max Load Wattage (W)'}
                      </label>
                      <input
                        id="settings-max-watts"
                        type="number"
                        min={20}
                        max={1500}
                        step={5}
                        value={draft.desktopMaxWatts}
                        onChange={(e) => updateDraft('desktopMaxWatts', e.target.value)}
                        className={MONO_INPUT_CLASS}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="settings-bdt-kwh"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Electricity Rate (BDT / kWh)
                      </label>
                      <input
                        id="settings-bdt-kwh"
                        type="number"
                        min={0}
                        max={500}
                        step="0.5"
                        value={draft.electricityRateBdtPerKwh}
                        onChange={(e) => updateDraft('electricityRateBdtPerKwh', e.target.value)}
                        className={MONO_INPUT_CLASS}
                      />
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* ==================== 03 APPEARANCE ==================== */}
            {activeCategory === 'appearance' && (
              <div className="space-y-4">
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Color Theme (Instant Live Preview)
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Preview applies immediately. Click Save Changes to keep or Cancel to revert.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {(
                      [
                        {
                          id: 'dark' as ThemePreference,
                          title: 'Engineering Graphite v2',
                          subtitle: 'Low-glare dark CAD surface (#0B0F14)',
                          icon: Moon,
                          swatchBg: '#0B0F14',
                          swatchCard: '#151E28',
                          swatchAccent: '#42D5F5',
                        },
                        {
                          id: 'light' as ThemePreference,
                          title: 'Light Drafting',
                          subtitle: 'High-contrast daylight workspace',
                          icon: Sun,
                          swatchBg: '#F8FAFC',
                          swatchCard: '#FFFFFF',
                          swatchAccent: '#2563EB',
                        },
                        {
                          id: 'system' as ThemePreference,
                          title: 'Follow System',
                          subtitle: 'Matches OS dark/light preference',
                          icon: Monitor,
                          swatchBg: '#1E293B',
                          swatchCard: '#F1F5F9',
                          swatchAccent: '#3B82F6',
                        },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const selected = draft.theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => updateDraft('theme', opt.id)}
                          className={`p-3.5 rounded-xl border text-left transition-all ${
                            selected
                              ? 'border-sky-500 dark:border-cadence-cyan bg-sky-50/70 dark:bg-cadence-cyan/10 ring-1 ring-sky-500/30 dark:ring-cadence-cyan/30'
                              : 'border-slate-200 dark:border-cadence-border bg-slate-50/60 dark:bg-cadence-bg hover:border-slate-300 dark:hover:border-cadence-muted/60'
                          }`}
                        >
                          <div
                            className="h-10 rounded-lg border border-slate-300/60 dark:border-cadence-border mb-3 p-2 flex items-center justify-between"
                            style={{ backgroundColor: opt.swatchBg }}
                          >
                            <span
                              className="w-12 h-3 rounded"
                              style={{ backgroundColor: opt.swatchCard }}
                            />
                            <span
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: opt.swatchAccent }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900 dark:text-cadence-text">
                              <Icon className="w-3.5 h-3.5 shrink-0" />
                              {opt.title}
                            </span>
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan shrink-0" />
                            )}
                          </div>
                          <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted mt-1">
                            {opt.subtitle}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Density &amp; Drafting Grid Intensity
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Tune visual rhythm and the subtle 28px canvas grid independently on this display.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                        Interface Density
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Switch between spacious engineering cards or tighter high-density rows.
                      </p>
                    </div>
                    <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border self-start sm:self-auto">
                      {(['comfortable', 'compact'] as UiDensity[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={draft.uiDensity === mode}
                          onClick={() => updateDraft('uiDensity', mode)}
                          className={`h-7 px-3 rounded-md text-[12px] font-medium capitalize transition-colors ${
                            draft.uiDensity === mode
                              ? 'bg-white dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan border border-slate-200/90 dark:border-cadence-cyan/40'
                              : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="settings-grid-intensity"
                        className="text-[13px] font-medium text-slate-900 dark:text-cadence-text"
                      >
                        Drafting Grid Intensity
                      </label>
                      <span className="font-mono text-xs font-semibold tabular-nums text-sky-600 dark:text-cadence-cyan">
                        {draft.draftingGridIntensity}%
                      </span>
                    </div>
                    <input
                      id="settings-grid-intensity"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={draft.draftingGridIntensity}
                      onChange={(e) =>
                        updateDraft('draftingGridIntensity', clampGridIntensity(Number(e.target.value)))
                      }
                      className="w-full accent-cadence-action"
                    />
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 dark:text-cadence-muted">
                      <span>0% Off</span>
                      <span>50% Standard (0.03)</span>
                      <span>100% Crisp</span>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                        Stopwatch Engineering Crew Background
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Show a lightweight animated BIM/CAD engineering crew inside the Stopwatch background. Movement stays active continuously, responds to mouse movement and clicks when paused or stopped, tracks live Work Concentration while running, and pauses automatically when minimized.
                      </p>
                    </div>
                    <ToggleSwitch
                      label="Stopwatch Engineering Crew Background"
                      checked={draft.crewStripEnabled}
                      onChange={(v) => {
                        updateDraft('crewStripEnabled', v);
                        setBaseline((prev) => ({ ...prev, crewStripEnabled: v }));
                        saveStoredCrewStripEnabled(v);
                      }}
                    />
                  </div>
                </section>
              </div>
            )}

            {/* ==================== 04 NOTIFICATIONS ==================== */}
            {activeCategory === 'notifications' && (
              <div className="space-y-4">
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-200/80 dark:border-cadence-border">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Desktop Notification Channels
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Choose which live desktop alerts surface on this workstation.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div className="divide-y divide-slate-200/80 dark:divide-cadence-border">
                    <div className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Auto-Track Project Switch Alerts
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Notify when display auto-tracking switches active project after the buffer period.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.desktopNotifications.autoTrackSwitch}
                        onChange={(v) =>
                          updateDraft('desktopNotifications', {
                            ...draft.desktopNotifications,
                            autoTrackSwitch: v,
                          })
                        }
                        label="Toggle Auto-Track switch desktop notifications"
                      />
                    </div>

                    <div className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Inbox Agent Summaries &amp; New Messages
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Alert on new unread Gmail, Zoho Mail, and Gmail-detected Upwork or Fiverr client messages.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.desktopNotifications.inboxAgentSummary}
                        onChange={(v) =>
                          updateDraft('desktopNotifications', {
                            ...draft.desktopNotifications,
                            inboxAgentSummary: v,
                          })
                        }
                        label="Toggle Inbox Agent desktop notifications"
                      />
                    </div>

                    <div className="pt-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Late-Night Health &amp; Break Alerts
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Gentle reminders for extended 90m+ continuous sessions or late-night tracking.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={draft.desktopNotifications.lateNightHealth}
                        onChange={(v) =>
                          updateDraft('desktopNotifications', {
                            ...draft.desktopNotifications,
                            lateNightHealth: v,
                          })
                        }
                        label="Toggle late-night health notifications"
                      />
                    </div>
                  </div>
                </section>

                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Focus Reminder Schedule &amp; Audio Cue
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Configure timed check-ins and sound playback for 25m focus blocks.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-reminder-interval"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Check-In Reminder Interval
                    </label>
                    <select
                      id="settings-reminder-interval"
                      value={draft.reminderIntervalMinutes}
                      onChange={(e) =>
                        updateDraft('reminderIntervalMinutes', Number(e.target.value))
                      }
                      className={INPUT_CLASS}
                    >
                      {REMINDER_INTERVAL_OPTIONS.map((opt) => (
                        <option key={opt.minutes} value={opt.minutes}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pt-3 border-t border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                        Reminder Sound
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Play an audio chime when a focus block finishes or a timed reminder fires.
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={draft.notificationSoundEnabled}
                      onChange={(v) => updateDraft('notificationSoundEnabled', v)}
                      label="Toggle reminder sound"
                    />
                  </div>

                  {/* Context-Aware Rule: Show Sound Selection, Volume Slider, and Test Sound ONLY when Reminder Sound is enabled */}
                  {draft.notificationSoundEnabled && (
                    <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                        <div>
                          <label
                            htmlFor="settings-sound-preset"
                            className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                          >
                            Sound Selection
                          </label>
                          <select
                            id="settings-sound-preset"
                            value={draft.notificationSoundPreset}
                            onChange={(e) =>
                              updateDraft(
                                'notificationSoundPreset',
                                e.target.value as NotificationSoundPreset
                              )
                            }
                            className={INPUT_CLASS}
                          >
                            {NOTIFICATION_SOUND_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center justify-start sm:justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              playNotificationSound(
                                draft.notificationSoundPreset,
                                draft.notificationVolume
                              )
                            }
                            className="h-[38px] inline-flex items-center gap-2 px-4 rounded-lg text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border transition-colors whitespace-nowrap"
                          >
                            <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan" />
                            <span>Test Sound</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[12px]">
                          <label
                            htmlFor="settings-sound-volume"
                            className="font-medium text-slate-700 dark:text-cadence-muted"
                          >
                            Playback Volume
                          </label>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text">
                            {draft.notificationVolume}%
                          </span>
                        </div>
                        <input
                          id="settings-sound-volume"
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={draft.notificationVolume}
                          onChange={(e) =>
                            updateDraft('notificationVolume', Number(e.target.value))
                          }
                          className="w-full accent-cadence-action"
                        />
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ==================== 05 SYNC & BACKUP ==================== */}
            {activeCategory === 'sync_backup' && (
              <div className="space-y-4">
                {/* Local Modular Folder (CadenceData/) */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Local Modular Folder (CadenceData/)
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Partitions workspace data into compact core-state, monthly logs, and Before/After captures.
                      </p>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  {/* Live Modular Storage Breakdown */}
                  {storageStats && (
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-4 py-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-mono tabular-nums">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-800 dark:text-cadence-text">
                          <span>
                            Core:{' '}
                            <strong className="text-slate-900 dark:text-cadence-text">
                              {formatCompactBytes(storageStats.coreBytes)}
                            </strong>
                          </span>
                          <span className="text-slate-300 dark:text-cadence-border">·</span>
                          <span>
                            This Month:{' '}
                            <strong className="text-sky-600 dark:text-cadence-cyan">
                              {formatCompactBytes(storageStats.currentMonthBytes)}
                            </strong>
                          </span>
                          <span className="text-slate-300 dark:text-cadence-border">·</span>
                          <span>
                            Captures:{' '}
                            <strong className="text-slate-900 dark:text-cadence-text">
                              {storageStats.captureFileCount}{' '}
                              {storageStats.captureFileCount === 1 ? 'file' : 'files'}
                            </strong>
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-cadence-muted">
                          {storageStats.monthlyFileCount} mo logs · {storageStats.aiHistoryFileCount}{' '}
                          AI yr
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-cadence-muted truncate">
                        CadenceData/core-state.json · monthly-logs/logs-{storageStats.currentMonth}
                        .json · captures/{storageStats.currentMonth}/
                      </p>
                    </div>
                  )}

                  <div className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="settings-backup-path"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Backup Directory Path
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="settings-backup-path"
                          type="text"
                          maxLength={FIELD_LIMITS.BACKUP_PATH_MAX}
                          value={draft.jsonBackupPath}
                          onChange={(e) => updateDraft('jsonBackupPath', e.target.value)}
                          placeholder={
                            isDesktopBackupSupported
                              ? 'Select shared sync folder (e.g. OneDrive/Cadence)'
                              : 'Optional folder path (used on Desktop app)'
                          }
                          className={`${MONO_INPUT_CLASS} flex-1 min-w-0`}
                        />
                        {isDesktopBackupSupported && (
                          <button
                            type="button"
                            disabled={backupBusy}
                            onClick={() => void handlePickBackupFolder()}
                            className="h-[38px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Change Folder</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="settings-backup-filename"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Export Bundle Base Name
                      </label>
                      <input
                        id="settings-backup-filename"
                        type="text"
                        maxLength={FIELD_LIMITS.BACKUP_FILENAME_MAX}
                        value={draft.jsonBackupFileName}
                        onChange={(e) => updateDraft('jsonBackupFileName', e.target.value)}
                        placeholder={DEFAULT_JSON_BACKUP_FILENAME}
                        className={MONO_INPUT_CLASS}
                      />
                      <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-cadence-muted">
                        Resolved bundle:{' '}
                        <span className="font-mono text-sky-700 dark:text-cadence-cyan">
                          {resolveBackupFileName(draft.jsonBackupFileName).replace(
                            /\.json$/i,
                            '-full-bundle.json'
                          )}
                        </span>{' '}
                        · Supports <span className="font-mono">{'{date}'}</span>
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-4">
                      <div>
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Auto-Sync JSON Modular Folder
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Automatically writes changed monthly/core files and merges dual-PC updates.
                        </p>
                        {draft.jsonAutoSyncEnabled &&
                          isDesktopBackupSupported &&
                          !draft.jsonBackupPath.trim() && (
                            <p className="text-[12px] text-amber-600 dark:text-cadence-warning mt-1">
                              Select a Backup Directory Path above so auto-sync can run.
                            </p>
                          )}
                      </div>
                      <ToggleSwitch
                        checked={draft.jsonAutoSyncEnabled}
                        onChange={(v) => updateDraft('jsonAutoSyncEnabled', v)}
                        label="Toggle Auto-Sync JSON"
                      />
                    </div>
                  </div>

                  {/* Export / Import / Archive >6 Months */}
                  <div className="pt-3 border-t border-slate-200/80 dark:border-cadence-border flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => void handleExportBackup(true)}
                      className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Full Backup</span>
                    </button>

                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => void handleImportClick()}
                      className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Import Backup</span>
                    </button>

                    <button
                      type="button"
                      disabled={archiveBusy}
                      onClick={() => void handleArchiveOlderThan6Months()}
                      className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-amber-800 dark:text-cadence-warning bg-amber-50 dark:bg-cadence-warning/10 hover:bg-amber-100 dark:hover:bg-cadence-warning/15 border border-amber-300/80 dark:border-cadence-warning/40 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>
                        {archiveBusy
                          ? 'Archiving...'
                          : `Archive Data Older Than 6 Months (${archivableCount.entries + archivableCount.tasks})`}
                      </span>
                    </button>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json,.json"
                      onChange={(e) => void handleImportFile(e)}
                      className="hidden"
                    />
                  </div>

                  {backupNotice && (
                    <p
                      className={`text-[12px] break-all ${
                        backupNotice.type === 'ok'
                          ? 'text-emerald-700 dark:text-cadence-success'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {backupNotice.text}
                    </p>
                  )}

                  {archiveNotice && (
                    <p
                      className={`text-[12px] ${
                        archiveNotice.type === 'ok'
                          ? 'text-emerald-700 dark:text-cadence-success'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {archiveNotice.text}
                    </p>
                  )}
                </section>

                {/* Firebase Firestore Cloud Database Sync */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Firebase Firestore Cloud Sync
                      </h3>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[10.5px] ${
                        firebaseUser
                          ? firestoreSyncStatus === 'error'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : firestoreSyncStatus === 'syncing'
                              ? 'border-sky-500/40 dark:border-cadence-cyan/40 bg-sky-500/10 text-sky-700 dark:text-cadence-cyan'
                              : firestoreSyncStatus === 'offline' || firestorePendingSync
                                ? 'border-amber-500/45 dark:border-amber-400/45 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : !firestoreAutoSyncEnabled
                                  ? 'border-slate-300 dark:border-cadence-border bg-slate-100 dark:bg-cadence-bg text-slate-600 dark:text-cadence-muted'
                                  : 'border-emerald-500/40 dark:border-cadence-success/40 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success'
                          : 'border-slate-300 dark:border-cadence-border bg-slate-100 dark:bg-cadence-bg text-slate-500 dark:text-cadence-muted'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          firebaseUser
                            ? firestoreSyncStatus === 'error'
                              ? 'bg-rose-500'
                              : firestoreSyncStatus === 'syncing'
                                ? 'bg-sky-500 dark:bg-cadence-cyan animate-pulse'
                                : firestoreSyncStatus === 'offline' || firestorePendingSync
                                  ? 'bg-amber-500 dark:bg-amber-400'
                                  : !firestoreAutoSyncEnabled
                                    ? 'bg-slate-400 dark:bg-cadence-muted'
                                    : 'bg-emerald-500 dark:bg-cadence-success'
                            : 'bg-slate-400 dark:bg-cadence-muted'
                        }`}
                      />
                      <span>
                        {!firebaseAuthReady
                          ? 'Checking...'
                          : !firebaseUser
                            ? 'Signed Out'
                            : firestoreSyncStatus === 'syncing'
                              ? 'Syncing...'
                              : firestoreSyncStatus === 'error'
                                ? 'Sync Error'
                                : firestoreSyncStatus === 'offline' || firestorePendingSync
                                  ? 'Offline / Pending'
                                  : !firestoreAutoSyncEnabled
                                    ? 'Manual Only'
                                    : 'Synced'}
                      </span>
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-200/80 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono tabular-nums text-slate-600 dark:text-cadence-muted">
                    <span>Project: {firebaseProjectId}</span>
                    <span>Database: {firestoreDatabaseId}</span>
                  </div>

                  {!firebaseUser ? (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <p className="text-[12.5px] text-slate-600 dark:text-cadence-muted">
                        Sign in with Google to automatically sync clients, projects, tasks, sub-tasks, time logs, and your live timer across devices via Firestore.
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        {firestoreBusy && window.cadenceDesktop?.cancelExternalGoogleAuth && (
                          <button
                            type="button"
                            onClick={() => void window.cadenceDesktop?.cancelExternalGoogleAuth?.()}
                            className="h-9 px-3 rounded-lg border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-card text-slate-600 dark:text-cadence-muted text-[12px] font-medium transition-colors whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={firestoreBusy || !firebaseAuthReady}
                          onClick={async () => {
                            setFirestoreBusy(true);
                            setFirestoreNotice(null);
                            try {
                              await signInFirestore();
                              setFirestoreNotice({
                                type: 'ok',
                                text: 'Signed in with Google — syncing workspace with Firestore.',
                              });
                            } catch (err) {
                              setFirestoreNotice({
                                type: 'err',
                                text:
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to sign in with Google.',
                              });
                            } finally {
                              setFirestoreBusy(false);
                            }
                          }}
                          className="h-9 px-3.5 rounded-lg bg-cadence-action hover:bg-blue-600 disabled:opacity-50 text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors whitespace-nowrap"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          <span>
                            {firestoreBusy
                              ? window.cadenceDesktop?.isDesktop
                                ? 'Finish in browser...'
                                : 'Signing in...'
                              : 'Sign in with Google'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-slate-900 dark:text-cadence-text truncate">
                            {firebaseUser.displayName || firebaseUser.email}
                          </div>
                          <div className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted truncate">
                            {firebaseUser.email}
                            {firestoreLastSyncedAt
                              ? ` · Last synced ${new Date(firestoreLastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                              : ''}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={firestoreBusy || firestoreSyncStatus === 'syncing'}
                            onClick={async () => {
                              setFirestoreBusy(true);
                              setFirestoreNotice(null);
                              try {
                                const res = await syncFirestoreNow();
                                setFirestoreNotice({
                                  type: res.ok ? 'ok' : 'err',
                                  text: res.message,
                                });
                              } finally {
                                setFirestoreBusy(false);
                              }
                            }}
                            className="h-8 px-3 rounded-lg border border-sky-500/45 dark:border-cadence-cyan/45 bg-sky-500/10 dark:bg-cadence-cyan/12 hover:bg-sky-500/20 dark:hover:bg-cadence-cyan/20 disabled:opacity-50 text-[12px] font-medium text-sky-700 dark:text-cadence-cyan inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                firestoreBusy || firestoreSyncStatus === 'syncing'
                                  ? 'animate-spin'
                                  : ''
                              }`}
                            />
                            <span>Sync Now</span>
                          </button>

                          <button
                            type="button"
                            disabled={firestoreBusy}
                            onClick={async () => {
                              setFirestoreBusy(true);
                              setFirestoreNotice(null);
                              try {
                                await signOutFirestore();
                                setFirestoreNotice({
                                  type: 'ok',
                                  text: 'Signed out of Firestore cloud sync. Local workspace data remains intact.',
                                });
                              } finally {
                                setFirestoreBusy(false);
                              }
                            }}
                            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg disabled:opacity-50 text-[12px] font-medium text-slate-700 dark:text-cadence-text inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Sign Out</span>
                          </button>
                        </div>
                      </div>

                      {/* Auto Cloud Sync toggle (Default ON — event-driven writes & real-time pull) */}
                      <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200/80 dark:border-cadence-border bg-slate-50/60 dark:bg-cadence-panel/70 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[12.5px] font-medium text-slate-900 dark:text-cadence-text">
                              Auto Cloud Sync
                            </span>
                            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border border-slate-200 dark:border-cadence-border text-slate-500 dark:text-cadence-muted">
                              Event-Driven
                            </span>
                          </div>
                          <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted mt-0.5 leading-snug">
                            Automatically syncs tasks, projects, clients, completed time logs (once tracking stops), manual logs, and global settings across your Workstation PC and Laptop. Running timers stay local to each device until stopped, and skips raw images and device-local settings.
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={firestoreAutoSyncEnabled}
                          aria-label="Toggle Auto Cloud Sync"
                          onClick={() => setFirestoreAutoSyncEnabled(!firestoreAutoSyncEnabled)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                            firestoreAutoSyncEnabled
                              ? 'bg-sky-500 dark:bg-cadence-cyan'
                              : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                              firestoreAutoSyncEnabled ? 'translate-x-4.5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  )}

                  {(firestoreSyncError || firestoreNotice) && (
                    <p
                      className={`text-[12px] break-words ${
                        firestoreSyncError || firestoreNotice?.type === 'err'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-cadence-success'
                      }`}
                    >
                      {firestoreSyncError || firestoreNotice?.text}
                    </p>
                  )}
                </section>

                {/* Google Drive Cloud Sync (Context-Aware: Disconnected vs Connected) */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Cloud className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Google Drive Cloud Sync
                      </h3>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[10.5px] ${
                        driveConnected
                          ? 'border-emerald-500/40 dark:border-cadence-success/40 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success'
                          : 'border-slate-300 dark:border-cadence-border bg-slate-100 dark:bg-cadence-bg text-slate-500 dark:text-cadence-muted'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          driveConnected
                            ? 'bg-emerald-500 dark:bg-cadence-success'
                            : 'bg-slate-400 dark:bg-cadence-muted'
                        }`}
                      />
                      <span>{driveConnected ? 'Connected' : 'Not Connected'}</span>
                    </span>
                  </div>

                  {/* Context-Aware: If disconnected, show ONLY Connect Google Drive setup card */}
                  {!driveConnected ? (
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-bg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          Connect Google Drive for Dual-PC Cloud Backup
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted leading-relaxed">
                          Stores an encrypted personal backup (<span className="font-mono">{BACKUP_FILENAME}</span>) in your private Drive app space and safely merges Workstation PC and Laptop updates.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => void handleConnectDrive()}
                        className="h-9 px-4 inline-flex items-center justify-center gap-2 rounded-lg text-xs font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <Cloud className="w-3.5 h-3.5" />
                        <span>{driveBusy ? 'Connecting...' : 'Connect Google Drive'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-bg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[13px] font-semibold text-slate-900 dark:text-cadence-text truncate">
                            {driveUser?.email || driveUser?.displayName || 'Google Account'}
                          </p>
                          <p className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted">
                            {driveFile
                              ? `${driveFile.name} · Last synced ${formatModifiedTime(driveFile.modifiedTime)}`
                              : 'Connected — no cloud backup file uploaded yet'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => setPendingDriveConfirm('disconnect')}
                          className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-cadence-muted hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-cadence-border bg-white dark:bg-cadence-panel transition-colors whitespace-nowrap self-start sm:self-auto"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Disconnect</span>
                        </button>
                      </div>

                      {pendingDriveConfirm && (
                        <div className="p-3.5 rounded-lg border border-amber-300 dark:border-cadence-warning/50 bg-amber-50/60 dark:bg-cadence-panel space-y-2.5">
                          <p className="text-[12.5px] text-slate-800 dark:text-cadence-text leading-relaxed">
                            {pendingDriveConfirm === 'overwrite' &&
                              `Merge "${BACKUP_FILENAME}" from Google Drive (last updated ${formatModifiedTime(driveFile?.modifiedTime)}) with this device (${deviceId}) and upload the combined backup?`}
                            {pendingDriveConfirm === 'restore' &&
                              `Replace your current workspace with "${BACKUP_FILENAME}" from Google Drive (last updated ${formatModifiedTime(driveFile?.modifiedTime)})?`}
                            {pendingDriveConfirm === 'delete' &&
                              `Permanently delete "${BACKUP_FILENAME}" from your Google Drive? This cannot be undone.`}
                            {pendingDriveConfirm === 'disconnect' &&
                              `Disconnect ${driveUser?.email || 'your Google account'} from Cadence? Your local files remain untouched.`}
                          </p>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setPendingDriveConfirm(null)}
                              className="h-8 px-3 text-xs font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-md"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={driveBusy}
                              onClick={() => {
                                if (pendingDriveConfirm === 'overwrite') void executeSaveToDrive();
                                if (pendingDriveConfirm === 'restore') void executeRestoreFromDrive();
                                if (pendingDriveConfirm === 'delete') void executeDeleteFromDrive();
                                if (pendingDriveConfirm === 'disconnect') void executeDisconnectDrive();
                              }}
                              className={`h-8 px-3 text-xs font-semibold text-white rounded-md whitespace-nowrap ${
                                pendingDriveConfirm === 'delete' ||
                                pendingDriveConfirm === 'disconnect'
                                  ? 'bg-rose-600 hover:bg-rose-700'
                                  : 'bg-cadence-action hover:bg-blue-500'
                              }`}
                            >
                              {pendingDriveConfirm === 'overwrite'
                                ? 'Merge & Sync Now'
                                : pendingDriveConfirm === 'restore'
                                  ? 'Confirm Restore'
                                  : pendingDriveConfirm === 'delete'
                                    ? 'Confirm Delete'
                                    : 'Confirm Disconnect'}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => void handleRequestSaveToDrive()}
                          className="h-9 px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          <span>{driveFile ? 'Sync Now' : 'Save First Backup'}</span>
                        </button>

                        {driveFile && (
                          <>
                            <button
                              type="button"
                              disabled={driveBusy}
                              onClick={() => setPendingDriveConfirm('restore')}
                              className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <CloudDownload className="w-3.5 h-3.5" />
                              <span>Restore</span>
                            </button>

                            <button
                              type="button"
                              disabled={driveBusy}
                              onClick={() => setPendingDriveConfirm('delete')}
                              className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 bg-white dark:bg-cadence-panel hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-slate-200 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete Backup</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {driveNotice && (
                    <p
                      className={`text-[12px] leading-relaxed ${
                        driveNotice.type === 'ok'
                          ? 'text-emerald-700 dark:text-cadence-success'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {driveNotice.text}
                    </p>
                  )}
                </section>
              </div>
            )}

            {/* ==================== 06 AI & INTEGRATIONS ==================== */}
            {activeCategory === 'ai_integrations' && (
              <div className="space-y-4">
                {/* Gemini Engine Card */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Unified Gemini AI Engine
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Powers Email Reply, Inbox Summaries, AI Insights, Meeting Minutes &amp; Finance. API key stays strictly local on this device.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[10.5px] ${
                          hasGeminiKeyConfigured
                            ? 'border-emerald-500/40 dark:border-cadence-success/40 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success'
                            : 'border-amber-500/40 dark:border-cadence-warning/40 bg-amber-500/10 text-amber-700 dark:text-cadence-warning'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            hasGeminiKeyConfigured
                              ? 'bg-emerald-500 dark:bg-cadence-success'
                              : 'bg-amber-500 dark:bg-cadence-warning'
                          }`}
                        />
                        <span>{hasGeminiKeyConfigured ? 'Configured' : 'Missing'}</span>
                      </span>
                      <ScopeBadge scope="local" compact />
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label
                        htmlFor="settings-gemini-key"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Google AI Studio API Key
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <input
                            id="settings-gemini-key"
                            type={showGeminiApiKey ? 'text' : 'password'}
                            autoComplete="off"
                            spellCheck={false}
                            value={draft.geminiApiKey}
                            onChange={(e) => {
                              setKeyTestNotice(null);
                              updateDraft('geminiApiKey', e.target.value);
                            }}
                            placeholder="AQ.... or AIza..."
                            className={`${MONO_INPUT_CLASS} pr-9`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowGeminiApiKey((v) => !v)}
                            aria-label={showGeminiApiKey ? 'Hide API key' : 'Show API key'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text rounded"
                          >
                            {showGeminiApiKey ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={testingKey || !draft.geminiApiKey.trim()}
                          onClick={() => void handleTestGeminiKey()}
                          className="h-[38px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan" />
                          <span>{testingKey ? 'Testing...' : 'Test Key'}</span>
                        </button>
                      </div>
                      {keyTestNotice && (
                        <p
                          className={`mt-1.5 text-[12px] ${
                            keyTestNotice.type === 'ok'
                              ? 'text-emerald-700 dark:text-cadence-success'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {keyTestNotice.text}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="settings-gemini-model"
                          className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                        >
                          Active Gemini Model
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="settings-gemini-model"
                            type="text"
                            maxLength={100}
                            spellCheck={false}
                            value={draft.geminiModel}
                            onChange={(e) => updateDraft('geminiModel', e.target.value)}
                            onBlur={() =>
                              updateDraft(
                                'geminiModel',
                                cleanGeminiModelName(draft.geminiModel) || DEFAULT_GEMINI_EMAIL_MODEL
                              )
                            }
                            placeholder={DEFAULT_GEMINI_EMAIL_MODEL}
                            className={`${MONO_INPUT_CLASS} flex-1 min-w-0`}
                          />
                          <button
                            type="button"
                            disabled={fetchingModels}
                            onClick={() => void handleFetchModels()}
                            title="Fetch live text models from Google"
                            className="h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`}
                            />
                            <span>Refresh</span>
                          </button>
                        </div>
                        {availableModels.length > 0 && (
                          <select
                            aria-label="Choose from fetched Gemini models"
                            value={
                              availableModels.some(
                                (m) => m.id === cleanGeminiModelName(draft.geminiModel)
                              )
                                ? cleanGeminiModelName(draft.geminiModel)
                                : ''
                            }
                            onChange={(e) => {
                              if (e.target.value) updateDraft('geminiModel', e.target.value);
                            }}
                            className={`${MONO_INPUT_CLASS} mt-2`}
                          >
                            <option value="">
                              Select a fetched model ({availableModels.length})...
                            </option>
                            {availableModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.id}
                                {m.displayName && m.displayName !== m.id
                                  ? ` — ${m.displayName}`
                                  : ''}
                              </option>
                            ))}
                          </select>
                        )}
                        {modelsNotice && (
                          <p
                            className={`mt-1.5 text-[11.5px] ${
                              modelsNotice.type === 'ok'
                                ? 'text-emerald-700 dark:text-cadence-success'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {modelsNotice.text}
                          </p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="settings-transcribe-model"
                          className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                        >
                          Live Audio Transcript Model
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id="settings-transcribe-model"
                            type="text"
                            maxLength={100}
                            spellCheck={false}
                            value={draft.geminiTranscribeModel}
                            onChange={(e) => updateDraft('geminiTranscribeModel', e.target.value)}
                            onBlur={() =>
                              updateDraft(
                                'geminiTranscribeModel',
                                cleanGeminiModelName(draft.geminiTranscribeModel) ||
                                  DEFAULT_GEMINI_TRANSCRIBE_MODEL
                              )
                            }
                            placeholder={DEFAULT_GEMINI_TRANSCRIBE_MODEL}
                            className={`${MONO_INPUT_CLASS} flex-1 min-w-0`}
                          />
                          <button
                            type="button"
                            disabled={fetchingTranscribeModels}
                            onClick={() => void handleFetchTranscribeModels()}
                            title="Fetch live transcription models from Google"
                            className="h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                fetchingTranscribeModels ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Refresh</span>
                          </button>
                        </div>
                        {availableTranscribeModels.length > 0 && (
                          <select
                            aria-label="Choose from fetched Gemini transcription models"
                            value={
                              availableTranscribeModels.some(
                                (m) => m.id === cleanGeminiModelName(draft.geminiTranscribeModel)
                              )
                                ? cleanGeminiModelName(draft.geminiTranscribeModel)
                                : ''
                            }
                            onChange={(e) => {
                              if (e.target.value)
                                updateDraft('geminiTranscribeModel', e.target.value);
                            }}
                            className={`${MONO_INPUT_CLASS} mt-2`}
                          >
                            <option value="">
                              Select transcription model ({availableTranscribeModels.length})...
                            </option>
                            {availableTranscribeModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.id}
                                {m.displayName && m.displayName !== m.id
                                  ? ` — ${m.displayName}`
                                  : ''}
                              </option>
                            ))}
                          </select>
                        )}
                        {transcribeModelsNotice && (
                          <p
                            className={`mt-1.5 text-[11.5px] ${
                              transcribeModelsNotice.type === 'ok'
                                ? 'text-emerald-700 dark:text-cadence-success'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {transcribeModelsNotice.text}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200/80 dark:border-cadence-border">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label
                            htmlFor="settings-insights-lang"
                            className="text-[12px] font-medium text-slate-700 dark:text-cadence-muted"
                          >
                            AI Insights Language Preference
                          </label>
                          <ScopeBadge scope="synced" compact />
                        </div>
                        <select
                          id="settings-insights-lang"
                          value={draft.aiInsightsLanguage}
                          onChange={(e) =>
                            updateDraft('aiInsightsLanguage', e.target.value as AiInsightsLanguage)
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="bilingual_bn_en">
                            Bengali + English Mixed Bullets (Default)
                          </option>
                          <option value="english">English Only</option>
                          <option value="bengali">Bengali Only</option>
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label
                            htmlFor="settings-email-signature"
                            className="text-[12px] font-medium text-slate-700 dark:text-cadence-muted"
                          >
                            Default Email Signature
                          </label>
                          <ScopeBadge scope="synced" compact />
                        </div>
                        <input
                          id="settings-email-signature"
                          type="text"
                          maxLength={80}
                          value={draft.emailSignature}
                          onChange={(e) => updateDraft('emailSignature', e.target.value)}
                          placeholder={DEFAULT_EMAIL_SIGNATURE}
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  </div>
                </section>

                {/* Inbox Browser Hub Background Monitoring & Gmail IMAP */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
                      <div>
                        <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                          Inbox Browser Hub (Gmail, Zoho Mail &amp; Client Messages)
                        </h3>
                      </div>
                    </div>
                    <ScopeBadge scope="local" compact />
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                        Background Unread Monitoring
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Checks Gmail and Zoho Mail quietly in the background and tags Upwork &amp; Fiverr notifications from Gmail (never polls Upwork/Fiverr directly).
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={draft.autoScanEnabled}
                      onChange={(v) => updateDraft('autoScanEnabled', v)}
                      label="Toggle Inbox Browser Hub background check"
                    />
                  </div>

                  <div className="space-y-3 pt-2 border-t border-slate-200/80 dark:border-cadence-border">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                      <div>
                        <label
                          htmlFor="settings-inbox-interval"
                          className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                        >
                          Background Check Interval (5–10 mins)
                        </label>
                        <select
                          id="settings-inbox-interval"
                          disabled={!draft.autoScanEnabled}
                          value={draft.autoScanIntervalMinutes}
                          onChange={(e) =>
                            updateDraft('autoScanIntervalMinutes', Number(e.target.value))
                          }
                          className={`${MONO_INPUT_CLASS} disabled:opacity-50`}
                        >
                          {SCAN_INTERVAL_OPTIONS.map((mins) => (
                            <option key={mins} value={mins}>
                              Every {mins} minutes{mins === 7 ? ' (Recommended)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="settings-inbox-jitter"
                          className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                        >
                          Random Jitter Window
                        </label>
                        <select
                          id="settings-inbox-jitter"
                          disabled={!draft.autoScanEnabled}
                          value={draft.autoScanJitterSeconds}
                          onChange={(e) =>
                            updateDraft('autoScanJitterSeconds', Number(e.target.value))
                          }
                          className={`${MONO_INPUT_CLASS} disabled:opacity-50`}
                        >
                          {SCAN_JITTER_OPTIONS.map((opt) => (
                            <option key={opt.seconds} value={opt.seconds}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                        <span>
                          {draft.autoScanJitterSeconds > 0
                            ? `Effective window: ${formatSecondsAsMinSec(
                                Math.max(
                                  60,
                                  draft.autoScanIntervalMinutes * 60 - draft.autoScanJitterSeconds
                                )
                              )} – ${formatSecondsAsMinSec(
                                draft.autoScanIntervalMinutes * 60 + draft.autoScanJitterSeconds
                              )}`
                            : `Effective window: Fixed every ${draft.autoScanIntervalMinutes}m`}
                        </span>
                        {lastBackgroundCheckAt && (
                          <span>· Last check: {formatModifiedTime(lastBackgroundCheckAt)}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={!isDesktopHubAvailable || isBackgroundChecking}
                        onClick={() => {
                          setInboxCheckNotice(null);
                          void runBackgroundInboxCheck().then((res) => {
                            if (res.error) {
                              setInboxCheckNotice({ type: 'err', text: res.error });
                            } else {
                              setInboxCheckNotice({
                                type: 'ok',
                                text:
                                  res.newCount > 0
                                    ? `Detected ${res.newCount} new message${res.newCount === 1 ? '' : 's'} across ${res.loggedInCount} connected inbox${res.loggedInCount === 1 ? '' : 'es'}.`
                                    : `Checked ${res.loggedInCount} connected inbox${res.loggedInCount === 1 ? '' : 'es'} — no new unread messages.`,
                              });
                            }
                          });
                        }}
                        className="h-[36px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${isBackgroundChecking ? 'animate-spin' : ''}`}
                        />
                        <span>{isBackgroundChecking ? 'Checking...' : 'Check Now'}</span>
                      </button>
                    </div>
                  </div>

                  {inboxCheckNotice && (
                    <p
                      className={`text-[12px] ${
                        inboxCheckNotice.type === 'ok'
                          ? 'text-emerald-700 dark:text-cadence-success'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {inboxCheckNotice.text}
                    </p>
                  )}

                  {/* Gmail App Password (IMAP) Read-Only Connector */}
                  {isDesktopHubAvailable && (
                    <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[13px] font-semibold text-slate-900 dark:text-cadence-text">
                            Gmail App Password (Encrypted Read-Only IMAP)
                          </p>
                          <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                            Enables instant background Gmail alerts and bank transaction email parsing without browser cookie timeouts.
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-[10.5px] ${
                            gmailImapConfig?.configured
                              ? 'border-emerald-500/40 dark:border-cadence-success/40 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success'
                              : 'border-slate-300 dark:border-cadence-border bg-slate-100 dark:bg-cadence-bg text-slate-500 dark:text-cadence-muted'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              gmailImapConfig?.configured
                                ? 'bg-emerald-500 dark:bg-cadence-success'
                                : 'bg-slate-400 dark:bg-cadence-muted'
                            }`}
                          />
                          <span>{gmailImapConfig?.configured ? 'Connected' : 'Optional'}</span>
                        </span>
                      </div>

                      {gmailImapConfig?.configured ? (
                        <div className="rounded-lg border border-slate-200 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-bg px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <span className="text-[12.5px] font-mono text-slate-800 dark:text-cadence-text truncate">
                            {gmailImapConfig.email}
                          </span>
                          <button
                            type="button"
                            disabled={gmailImapBusy}
                            onClick={() => {
                              if (!window.cadenceDesktop?.gmailImapClearConfig) return;
                              setGmailImapBusy(true);
                              setGmailImapNotice(null);
                              void window.cadenceDesktop
                                .gmailImapClearConfig()
                                .then(async () => {
                                  await refreshGmailImapConfig();
                                  await refreshHubStatus();
                                  setGmailImapNotice({
                                    type: 'ok',
                                    text: 'Disconnected Gmail App Password (IMAP).',
                                  });
                                })
                                .finally(() => setGmailImapBusy(false));
                            }}
                            className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-slate-200 dark:border-cadence-border"
                          >
                            <LogOut className="w-3 h-3" />
                            <span>Disconnect</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="email"
                              autoComplete="off"
                              placeholder="yourname@gmail.com"
                              value={gmailAppEmail}
                              onChange={(e) => setGmailAppEmail(e.target.value)}
                              className={INPUT_CLASS}
                            />
                            <div className="relative">
                              <input
                                type={showGmailAppPassword ? 'text' : 'password'}
                                autoComplete="off"
                                placeholder="16-char App Password"
                                value={gmailAppPassword}
                                onChange={(e) => setGmailAppPassword(e.target.value)}
                                className={`${MONO_INPUT_CLASS} pr-9`}
                              />
                              <button
                                type="button"
                                onClick={() => setShowGmailAppPassword((v) => !v)}
                                aria-label={
                                  showGmailAppPassword ? 'Hide App Password' : 'Show App Password'
                                }
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text"
                              >
                                {showGmailAppPassword ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={
                              gmailImapBusy || !gmailAppEmail.trim() || !gmailAppPassword.trim()
                            }
                            onClick={() => {
                              if (!window.cadenceDesktop?.gmailImapSaveConfig) return;
                              setGmailImapBusy(true);
                              setGmailImapNotice(null);
                              void window.cadenceDesktop
                                .gmailImapSaveConfig({
                                  email: gmailAppEmail.trim(),
                                  appPassword: gmailAppPassword.trim(),
                                })
                                .then(async (res) => {
                                  if (!res.ok) {
                                    setGmailImapNotice({
                                      type: 'err',
                                      text: res.error || 'Could not verify Gmail App Password.',
                                    });
                                    return;
                                  }
                                  setGmailAppPassword('');
                                  await refreshGmailImapConfig();
                                  await refreshHubStatus();
                                  setGmailImapNotice({
                                    type: 'ok',
                                    text: `Connected ${res.email || gmailAppEmail.trim()} via encrypted Gmail App Password.`,
                                  });
                                })
                                .catch((err) => {
                                  setGmailImapNotice({
                                    type: 'err',
                                    text:
                                      err instanceof Error
                                        ? err.message
                                        : 'Could not verify Gmail App Password.',
                                  });
                                })
                                .finally(() => setGmailImapBusy(false));
                            }}
                            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold bg-cadence-action hover:bg-blue-500 text-white disabled:opacity-50 transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>
                              {gmailImapBusy ? 'Verifying...' : 'Verify & Connect Gmail'}
                            </span>
                          </button>
                        </div>
                      )}

                      {gmailImapNotice && (
                        <p
                          className={`text-[12px] ${
                            gmailImapNotice.type === 'err'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-cadence-success'
                          }`}
                        >
                          {gmailImapNotice.text}
                        </p>
                      )}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ==================== 07 ADVANCED ==================== */}
            {activeCategory === 'advanced' && (
              <div className="space-y-4">
                {/* Compaction & Rolling Cache Rules */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-sky-600 dark:text-cadence-cyan shrink-0" />
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Data Compaction &amp; Rolling Cache Cleanup
                      </h3>
                    </div>
                    <ScopeBadge scope="technical" compact />
                  </div>

                  <div className="divide-y divide-slate-200/80 dark:divide-cadence-border">
                    <div className="pb-4 space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                            30-Day Time-Log Telemetry Compaction
                          </p>
                          <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                            Strips verbose per-session mouse/key telemetry from logs older than 30 days while preserving durations, billing, and notes.
                          </p>
                        </div>
                        <ToggleSwitch
                          checked={draft.compaction30dEnabled}
                          onChange={(v) => updateDraft('compaction30dEnabled', v)}
                          label="Toggle 30-day time-log compaction"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono text-slate-500 dark:text-cadence-muted">
                        <span>
                          Eligible logs (&gt;30d):{' '}
                          <strong className="text-slate-900 dark:text-cadence-text">
                            {compactableEntryCount}
                          </strong>{' '}
                          · Last run: {formatModifiedTime(lastCompactionAt)}
                        </span>
                        <button
                          type="button"
                          disabled={maintenanceBusy}
                          onClick={() => void handleRunCompactionNow()}
                          className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-sans font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border transition-colors disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Compact Now</span>
                        </button>
                      </div>
                    </div>

                    <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-[13px] font-medium text-slate-900 dark:text-cadence-text">
                          60-Day Processed Agent ID Pruning
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                          Trims historical Inbox Agent deduplication hashes older than 60 days to keep{' '}
                          <span className="font-mono">core-state.json</span> under ~100 KB.
                        </p>
                        <p className="text-[11.5px] font-mono text-slate-500 dark:text-cadence-muted mt-1">
                          Active tracked IDs:{' '}
                          <strong className="text-sky-600 dark:text-cadence-cyan">
                            {processedAgentCount}
                          </strong>{' '}
                          / 1,500 cap
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handlePruneAgentIdsNow}
                        className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border transition-colors whitespace-nowrap self-start sm:self-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Prune 60d Cache</span>
                      </button>
                    </div>
                  </div>
                </section>

                {/* Legacy Migration & Modular Diagnostics */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Legacy Migration &amp; Modular Diagnostics
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Read-only schema and CadenceData/ partition health on {deviceId}.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={maintenanceBusy}
                      onClick={() => void handleForceResyncModular()}
                      className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${maintenanceBusy ? 'animate-spin' : ''}`}
                      />
                      <span>Force Re-Sync Modular Files</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                        Storage Source
                      </p>
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-cadence-text mt-1 uppercase">
                        {storageStats?.source || 'local'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                        Core Schema v2
                      </p>
                      <p className="text-[13px] font-semibold text-emerald-700 dark:text-cadence-success mt-1">
                        {storageStats?.hasModularCore ? 'Active' : 'Local Only'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                        Legacy Migration
                      </p>
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-cadence-text mt-1 truncate">
                        {migratedLegacyFileName || storageStats?.hasMigratedLegacy
                          ? 'Completed'
                          : 'Clean v2'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/80 dark:bg-cadence-bg px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                        Partitions
                      </p>
                      <p className="text-[13px] font-semibold tabular-nums text-sky-600 dark:text-cadence-cyan mt-1">
                        {storageStats
                          ? `${storageStats.monthlyFileCount} mo · ${storageStats.aiHistoryFileCount} AI`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  {(migratedLegacyFileName || storageStats?.hasMigratedLegacy) && (
                    <p className="text-[12px] text-emerald-700 dark:text-cadence-success">
                      Legacy monolithic JSON was archived safely as{' '}
                      <span className="font-mono">
                        {migratedLegacyFileName || 'cadence-backup.legacy.json'}
                      </span>
                      .
                    </p>
                  )}

                  {maintenanceNotice && (
                    <p
                      className={`text-[12px] ${
                        maintenanceNotice.type === 'ok'
                          ? 'text-emerald-700 dark:text-cadence-success'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {maintenanceNotice.text}
                    </p>
                  )}
                </section>

                {/* Confirmation-Guarded Safe Reset Options */}
                <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                    <div>
                      <h3 className="text-[14px] font-semibold text-slate-900 dark:text-cadence-text">
                        Safe Local Resets (Confirmation Guarded)
                      </h3>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Resets never delete projects, tasks, time entries, or CadenceData/ backups.
                      </p>
                    </div>
                  </div>

                  {pendingResetConfirm && (
                    <div className="p-3.5 rounded-lg border border-amber-300 dark:border-cadence-warning/50 bg-amber-50/70 dark:bg-cadence-panel space-y-2.5">
                      <p className="text-[12.5px] text-slate-800 dark:text-cadence-text">
                        {pendingResetConfirm === 'ui_prefs'
                          ? 'Reset Theme, UI Density, Drafting Grid Intensity, and Desktop Notification toggles back to Engineering Graphite v2 defaults on this device?'
                          : 'Clear the local Inbox Agent cache and processed message IDs on this device? All tasks, projects, and time logs stay completely intact.'}
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingResetConfirm(null)}
                          className="h-8 px-3 text-xs font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-md"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => executeSafeReset(pendingResetConfirm)}
                          className="h-8 px-3 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md whitespace-nowrap"
                        >
                          Confirm Reset
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPendingResetConfirm('ui_prefs')}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-slate-700 dark:text-cadence-text bg-slate-100 dark:bg-cadence-panel hover:bg-slate-200/80 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Device UI Preferences</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingResetConfirm('ai_cache')}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-rose-700 dark:text-rose-400 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100/80 dark:hover:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Local AI &amp; Inbox Cache</span>
                    </button>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Save Bar */}
        <footer
          className={`sticky bottom-0 z-20 shrink-0 px-4 sm:px-7 lg:px-9 py-3.5 border-t transition-colors ${
            saveFeedback?.type === 'err'
              ? 'bg-rose-50/95 dark:bg-cadence-panel border-rose-300 dark:border-rose-500/50'
              : hasUnsavedChanges
                ? 'bg-amber-50/95 dark:bg-cadence-panel border-amber-300/90 dark:border-cadence-warning/60'
                : 'bg-white/95 dark:bg-cadence-panel/95 border-slate-200/90 dark:border-cadence-border'
          } backdrop-blur-sm`}
        >
          <div className="max-w-[860px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2 text-[12.5px]">
              {saveFeedback?.type === 'err' ? (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="font-medium text-rose-700 dark:text-rose-300 truncate">
                    {saveFeedback.text}
                  </span>
                </>
              ) : hasUnsavedChanges ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-amber-500 dark:bg-cadence-warning animate-pulse shrink-0" />
                  <span className="font-medium text-amber-900 dark:text-cadence-warning truncate">
                    Unsaved changes in {dirtyCategoryNames}
                  </span>
                </>
              ) : saveFeedback?.type === 'ok' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-cadence-success shrink-0" />
                  <span className="font-medium text-emerald-700 dark:text-cadence-success">
                    {saveFeedback.text}
                  </span>
                </>
              ) : (
                <span className="text-slate-500 dark:text-cadence-muted font-mono text-[12px]">
                  All changes saved · {deviceId}
                </span>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={!hasUnsavedChanges || saving}
                onClick={handleCancelChanges}
                className="h-9 px-4 text-xs font-semibold text-slate-700 dark:text-cadence-muted border border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text rounded-lg transition-colors whitespace-nowrap disabled:opacity-45"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!hasUnsavedChanges || saving}
                className="h-9 px-4 text-xs font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </form>
  );
}
