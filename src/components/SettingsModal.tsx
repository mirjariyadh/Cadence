import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bell,
  Cloud,
  CloudDownload,
  CloudUpload,
  Cpu,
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
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Volume2,
  X,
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
  DEFAULT_DESKTOP_IDLE_WATTS,
  DEFAULT_DESKTOP_MAX_WATTS,
  DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
  setLastPulledBackupUpdatedAt,
} from '../lib/energyService';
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
  type ModularStorageBreakdown,
} from '../lib/modularStorageService';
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
import {
  NOTIFICATION_SOUND_OPTIONS,
  playNotificationSound,
  REMINDER_INTERVAL_OPTIONS,
} from '../lib/soundService';
import {
  FIELD_LIMITS,
  type NotificationSoundPreset,
  type WorkweekStart,
} from '../types/models';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

type PendingDriveConfirm = 'overwrite' | 'restore' | 'delete' | null;

function formatModifiedTime(iso?: string): string {
  if (!iso) return 'Unknown time';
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

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const { theme, setTheme } = useTheme();
  const {
    isDesktopHubAvailable,
    autoScanEnabled,
    isBackgroundChecking,
    lastBackgroundCheckAt,
    gmailImapConfig,
    setAutoScanEnabled,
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
    exportWorkspaceJson,
    exportModularBackupJson,
    importWorkspaceJson,
    mergeWorkspaceBackupJson,
    loadHistoricalModularData,
    syncAllModularFilesToDisk,
    migratedLegacyFileName,
  } = useWorkspace();

  const [displayName, setDisplayName] = useState('');
  const [weeklyTargetHours, setWeeklyTargetHours] = useState('40');
  const [dailyTargetHours, setDailyTargetHours] = useState('8');
  const [defaultHourlyRate, setDefaultHourlyRate] = useState('95');
  const [workweekStart, setWorkweekStart] = useState<WorkweekStart>('monday');
  const [desktopIdleWatts, setDesktopIdleWatts] = useState(String(DEFAULT_DESKTOP_IDLE_WATTS));
  const [desktopMaxWatts, setDesktopMaxWatts] = useState(String(DEFAULT_DESKTOP_MAX_WATTS));
  const [electricityRateBdtPerKwh, setElectricityRateBdtPerKwh] = useState(
    String(DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH)
  );
  const [notificationSoundEnabled, setNotificationSoundEnabled] = useState(true);
  const [notificationSoundPreset, setNotificationSoundPreset] =
    useState<NotificationSoundPreset>('chime');
  const [notificationVolume, setNotificationVolume] = useState(70);
  const [reminderIntervalMinutes, setReminderIntervalMinutes] = useState(0);
  const [jsonBackupPath, setJsonBackupPath] = useState('');
  const [jsonBackupFileName, setJsonBackupFileName] = useState(DEFAULT_JSON_BACKUP_FILENAME);
  const [jsonAutoSyncEnabled, setJsonAutoSyncEnabled] = useState(false);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [showGeminiApiKey, setShowGeminiApiKey] = useState(false);
  const [geminiModel, setGeminiModel] = useState(DEFAULT_GEMINI_EMAIL_MODEL);
  const [availableModels, setAvailableModels] = useState<GeminiModelInfo[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsNotice, setModelsNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [geminiTranscribeModel, setGeminiTranscribeModel] = useState(
    DEFAULT_GEMINI_TRANSCRIBE_MODEL
  );
  const [availableTranscribeModels, setAvailableTranscribeModels] = useState<GeminiModelInfo[]>([]);
  const [fetchingTranscribeModels, setFetchingTranscribeModels] = useState(false);
  const [transcribeModelsNotice, setTranscribeModelsNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [emailSignature, setEmailSignature] = useState(DEFAULT_EMAIL_SIGNATURE);
  const [saving, setSaving] = useState(false);
  const [inboxCheckNotice, setInboxCheckNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [gmailAppEmail, setGmailAppEmail] = useState('');
  const [gmailAppPassword, setGmailAppPassword] = useState('');
  const [showGmailAppPassword, setShowGmailAppPassword] = useState(false);
  const [gmailImapBusy, setGmailImapBusy] = useState(false);
  const [gmailImapNotice, setGmailImapNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Local JSON backup notice & modular CadenceData/ storage breakdown
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [storageStats, setStorageStats] = useState<ModularStorageBreakdown | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDesktopBackupSupported = Boolean(window.cadenceDesktop?.exportJsonBackup);

  // Optional Google Drive Backup state
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFile, setDriveFile] = useState<DriveBackupFile | null>(null);
  const [driveNotice, setDriveNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [pendingConfirm, setPendingConfirm] = useState<PendingDriveConfirm>(null);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const closeTimeoutRef = useRef<number | null>(null);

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
    if (!open) return;
    setDisplayName(settings.displayName);
    setWeeklyTargetHours(String(settings.weeklyTargetHours));
    setDailyTargetHours(String(settings.dailyTargetHours));
    setDefaultHourlyRate(String(settings.defaultHourlyRate));
    setWorkweekStart(settings.workweekStart);
    setDesktopIdleWatts(String(settings.desktopIdleWatts ?? DEFAULT_DESKTOP_IDLE_WATTS));
    setDesktopMaxWatts(String(settings.desktopMaxWatts ?? DEFAULT_DESKTOP_MAX_WATTS));
    setElectricityRateBdtPerKwh(
      String(settings.electricityRateBdtPerKwh ?? DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH)
    );
    setNotificationSoundEnabled(settings.notificationSoundEnabled);
    setNotificationSoundPreset(settings.notificationSoundPreset);
    setNotificationVolume(settings.notificationVolume);
    setReminderIntervalMinutes(settings.reminderIntervalMinutes);
    setJsonBackupPath(settings.jsonBackupPath || '');
    setJsonBackupFileName(settings.jsonBackupFileName || DEFAULT_JSON_BACKUP_FILENAME);
    setJsonAutoSyncEnabled(Boolean(settings.jsonAutoSyncEnabled));
    setGeminiApiKey(getStoredGeminiApiKey());
    setShowGeminiApiKey(false);
    setGeminiModel(getStoredGeminiModel());
    setAvailableModels([]);
    setModelsNotice(null);
    setGeminiTranscribeModel(getStoredGeminiTranscribeModel());
    setAvailableTranscribeModels([]);
    setTranscribeModelsNotice(null);
    setEmailSignature(getStoredEmailSignature());
    setInboxCheckNotice(null);
    setGmailAppEmail(gmailImapConfig?.email || '');
    setGmailAppPassword('');
    setShowGmailAppPassword(false);
    setGmailImapNotice(null);
    setBackupNotice(null);
    setDriveNotice(null);
    setPendingConfirm(null);

    if (driveConnected) {
      void (async () => {
        setDriveBusy(true);
        try {
          const found = await findDriveBackupFile();
          setDriveFile(found);
        } catch (err) {
          if (isDriveTokenExpiredError(err)) {
            setDriveConnected(false);
            setDriveFile(null);
          }
          setDriveNotice({
            type: 'err',
            text: err instanceof Error ? err.message : 'Unable to check Google Drive backup.',
          });
        } finally {
          setDriveBusy(false);
        }
      })();
    }

    let statsCanceled = false;
    void getModularStorageBreakdown({
      version: 2,
      settings,
      clients,
      projects,
      tasks,
      timeEntries,
      activeTimer: null,
      weeklySnapshots,
    }).then((stats) => {
      if (!statsCanceled) setStorageStats(stats);
    });
    return () => {
      statsCanceled = true;
    };
  }, [open, settings, driveConnected, clients, projects, tasks, timeEntries, weeklySnapshots]);

  useEffect(() => {
    if (!open) {
      setDrawerVisible(false);
      return;
    }
    const raf = window.requestAnimationFrame(() => setDrawerVisible(true));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleAnimatedClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      if (closeTimeoutRef.current !== null) {
        window.clearTimeout(closeTimeoutRef.current);
        closeTimeoutRef.current = null;
      }
    };
  }, [open]);

  const handleAnimatedClose = () => {
    setDrawerVisible(false);
    if (closeTimeoutRef.current !== null) {
      window.clearTimeout(closeTimeoutRef.current);
    }
    closeTimeoutRef.current = window.setTimeout(() => {
      closeTimeoutRef.current = null;
      onClose();
    }, 200);
  };

  if (!open) return null;

  const buildSettingsPayload = (
    overridePath?: string,
    overrideFileName?: string,
    overrideAutoSync?: boolean
  ) => {
    const parsedIdle = Math.max(10, Math.min(400, Math.round(Number(desktopIdleWatts) || DEFAULT_DESKTOP_IDLE_WATTS)));
    const parsedMax = Math.max(
      parsedIdle + 10,
      Math.min(1500, Math.round(Number(desktopMaxWatts) || DEFAULT_DESKTOP_MAX_WATTS))
    );
    const parsedRate = Math.max(
      0,
      Math.min(500, Math.round((Number(electricityRateBdtPerKwh) || DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH) * 100) / 100)
    );
    return {
      displayName: displayName.trim() || 'Personal Workspace',
      weeklyTargetHours: Number(weeklyTargetHours) || 40,
      dailyTargetHours: Number(dailyTargetHours) || 8,
      defaultHourlyRate: Number(defaultHourlyRate) || 0,
      workweekStart,
      desktopIdleWatts: parsedIdle,
      desktopMaxWatts: parsedMax,
      electricityRateBdtPerKwh: parsedRate,
      notificationSoundEnabled,
      notificationSoundPreset,
      notificationVolume,
      reminderIntervalMinutes,
      jsonBackupPath: cleanBackupPath(overridePath ?? jsonBackupPath),
      jsonBackupFileName: cleanBackupFileNameTemplate(overrideFileName ?? jsonBackupFileName),
      jsonAutoSyncEnabled: overrideAutoSync ?? jsonAutoSyncEnabled,
    };
  };

  const handleToggleAutoSync = async () => {
    const next = !jsonAutoSyncEnabled;
    setJsonAutoSyncEnabled(next);
    await updateSettings(buildSettingsPayload(jsonBackupPath, jsonBackupFileName, next));
  };

  const handleFetchModels = async () => {
    setModelsNotice(null);
    setFetchingModels(true);
    try {
      const models = await fetchAvailableGeminiModels(geminiApiKey);
      setAvailableModels(models);
      if (models.length === 0) {
        setModelsNotice({
          type: 'err',
          text: 'No text Gemini models were returned for this API key.',
        });
      } else {
        setModelsNotice({
          type: 'ok',
          text: `Loaded ${models.length} live Gemini model${models.length === 1 ? '' : 's'} from Google.`,
        });
      }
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
      const models = await fetchAvailableGeminiTranscribeModels(geminiApiKey);
      setAvailableTranscribeModels(models);
      if (models.length === 0) {
        setTranscribeModelsNotice({
          type: 'err',
          text: 'No transcription-capable Gemini models were returned for this API key.',
        });
      } else {
        setTranscribeModelsNotice({
          type: 'ok',
          text: `Loaded ${models.length} live transcription model${models.length === 1 ? '' : 's'} from Google.`,
        });
      }
    } catch (err) {
      setTranscribeModelsNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch models from Google.',
      });
    } finally {
      setFetchingTranscribeModels(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      saveStoredGeminiApiKey(geminiApiKey);
      saveStoredGeminiModel(geminiModel);
      saveStoredGeminiTranscribeModel(geminiTranscribeModel);
      saveStoredEmailSignature(emailSignature);
      window.dispatchEvent(new Event('cadence:email-settings-updated'));
      await updateSettings(buildSettingsPayload());
      handleAnimatedClose();
    } finally {
      setSaving(false);
    }
  };

  const handlePickBackupFolder = async () => {
    if (!window.cadenceDesktop?.pickBackupFolder) return;
    setBackupBusy(true);
    try {
      const result = await window.cadenceDesktop.pickBackupFolder(jsonBackupPath);
      if (!result.canceled && result.path) {
        setJsonBackupPath(result.path);
        await updateSettings(buildSettingsPayload(result.path, jsonBackupFileName));
        await refreshStorageStats(result.path);
        setBackupNotice({
          type: 'ok',
          text: `Default folder set to ${result.path}`,
        });
      }
    } catch {
      setBackupNotice({
        type: 'err',
        text: 'Could not open folder selector.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const refreshStorageStats = async (overridePath?: string) => {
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
  };

  const handleExportBackup = async (forceSaveAs = false) => {
    const cleanPath = cleanBackupPath(jsonBackupPath);
    const cleanTemplate = cleanBackupFileNameTemplate(jsonBackupFileName);
    const baseName = resolveBackupFileName(cleanTemplate);
    const bundleName = baseName.replace(/\.json$/i, '-full-bundle.json');

    setBackupBusy(true);
    try {
      await updateSettings(buildSettingsPayload(cleanPath, cleanTemplate));
      // Ensure any older monthly-logs & AI history files on disk are loaded before bundling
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
      setBackupNotice({ type: 'ok', text: `Full CadenceData bundle downloaded as "${bundleName}".` });
    } catch {
      setBackupNotice({
        type: 'err',
        text: 'Could not export CadenceData backup bundle.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportClick = async () => {
    const cleanPath = cleanBackupPath(jsonBackupPath);
    const cleanTemplate = cleanBackupFileNameTemplate(jsonBackupFileName);
    const resolvedName = resolveBackupFileName(cleanTemplate);

    await updateSettings(buildSettingsPayload(cleanPath, cleanTemplate));

    if (window.cadenceDesktop?.importJsonBackup) {
      setBackupBusy(true);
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

  const handleConnectDrive = async () => {
    setDriveNotice(null);
    setPendingConfirm(null);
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
          ? `Connected as ${user.email || user.displayName || 'Google user'}. Existing backup found.`
          : `Connected as ${user.email || user.displayName || 'Google user'}. Ready to save your first backup.`,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to connect Google Drive.';
      if (rawMsg.includes('popup-closed-by-user')) {
        setDriveNotice(null);
      } else if (rawMsg.includes('unauthorized-domain')) {
        setDriveNotice({
          type: 'err',
          text: `Add "${window.location.hostname}" under Authorized domains in Firebase Console (gen-lang-client-0759407215) to use Google Drive from this URL.`,
        });
      } else {
        setDriveNotice({ type: 'err', text: rawMsg });
      }
    } finally {
      setDriveBusy(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setPendingConfirm(null);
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
      // Mandatory explicit confirmation before overwriting existing Drive file
      setPendingConfirm('overwrite');
      return;
    }
    await executeSaveToDrive();
  };

  const executeSaveToDrive = async () => {
    setPendingConfirm(null);
    setDriveBusy(true);
    setDriveNotice(null);
    try {
      // Check the latest Drive file first so dual-device work (Laptop + Desktop PC) merges safely before upload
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
                ? `Pulled & merged ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}${remoteDeviceId ? ` from ${remoteDeviceId}` : ''} — Google Drive is already up to date.`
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
            ? `Merged ${pulledChanges} update${pulledChanges === 1 ? '' : 's'}${remoteDeviceId ? ` from ${remoteDeviceId}` : ''} & synced "${saved.name}" to Google Drive (${formatModifiedTime(saved.modifiedTime)}).`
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
    setPendingConfirm(null);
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
    setPendingConfirm(null);
    setDriveBusy(true);
    setDriveNotice(null);
    try {
      await deleteDriveBackupFile(driveFile.id);
      setDriveFile(null);
      setDriveNotice({
        type: 'ok',
        text: `Deleted "${BACKUP_FILENAME}" from Google Drive.`,
      });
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

  return (
    <div
      className="fixed inset-0 z-50 flex justify-start no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      {/* Backdrop overlay */}
      <div
        onClick={handleAnimatedClose}
        aria-hidden="true"
        className={`fixed inset-0 bg-slate-900/50 dark:bg-black/75 backdrop-blur-[2px] transition-opacity duration-200 ${
          drawerVisible ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Left-aligned sliding drawer */}
      <div
        className={`relative z-10 h-full w-full max-w-[580px] bg-slate-50 dark:bg-cadence-bg border-r border-slate-200/90 dark:border-cadence-border shadow-2xl flex flex-col text-left transform transition-transform duration-200 ease-out ${
          drawerVisible ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="shrink-0 px-5 sm:px-6 py-4 bg-white dark:bg-cadence-panel border-b border-slate-200/90 dark:border-cadence-border flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10.5px] font-mono uppercase tracking-[0.14em] text-slate-400 dark:text-cadence-cyan">
              SYS · WORKSPACE CONFIGURATION
            </p>
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-cadence-text mt-0.5"
            >
              Settings &amp; Backup
            </h2>
            <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
              Modular CadenceData/ storage, dual-PC telemetry, cloud sync &amp; AI engine
            </p>
          </div>
          <button
            type="button"
            onClick={handleAnimatedClose}
            className="p-1.5 text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-card border border-transparent hover:border-slate-200 dark:hover:border-cadence-border rounded-lg shrink-0 transition-colors"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
            {/* Card 01: Workspace Targets & Appearance */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-cadence-cyan shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    01 · Workspace Targets &amp; Theme
                  </h3>
                </div>
                <span className="text-[10.5px] font-mono text-slate-400 dark:text-cadence-muted uppercase">
                  Core Profile
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                <div>
                  <label
                    htmlFor="settings-name"
                    className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                  >
                    Report Author Name
                  </label>
                  <input
                    id="settings-name"
                    type="text"
                    maxLength={FIELD_LIMITS.DISPLAY_NAME_MAX}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="settings-weekly"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Weekly Goal (Hours)
                    </label>
                    <input
                      id="settings-weekly"
                      type="number"
                      min={FIELD_LIMITS.MIN_WEEKLY_HOURS}
                      max={FIELD_LIMITS.MAX_WEEKLY_HOURS}
                      step="0.5"
                      value={weeklyTargetHours}
                      onChange={(e) => setWeeklyTargetHours(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-daily"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Daily Goal (Hours)
                    </label>
                    <input
                      id="settings-daily"
                      type="number"
                      min={FIELD_LIMITS.MIN_DAILY_HOURS}
                      max={FIELD_LIMITS.MAX_DAILY_HOURS}
                      step="0.5"
                      value={dailyTargetHours}
                      onChange={(e) => setDailyTargetHours(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="settings-rate"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Default Rate (USD/h)
                    </label>
                    <input
                      id="settings-rate"
                      type="number"
                      min={0}
                      max={FIELD_LIMITS.MAX_HOURLY_RATE}
                      step="1"
                      value={defaultHourlyRate}
                      onChange={(e) => setDefaultHourlyRate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-weekstart"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Workweek Starts On
                    </label>
                    <select
                      id="settings-weekstart"
                      value={workweekStart}
                      onChange={(e) => setWorkweekStart(e.target.value as WorkweekStart)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    >
                      <option value="monday">Monday</option>
                      <option value="sunday">Sunday</option>
                    </select>
                  </div>
                </div>

                {/* Appearance Theme Selector */}
                <div className="pt-2 border-t border-slate-200/70 dark:border-cadence-border/70">
                  <span className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-2">
                    Appearance Theme
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-cadence-bg border border-slate-200/80 dark:border-cadence-border rounded-lg">
                    {(
                      [
                        { id: 'light', label: 'Light', icon: Sun },
                        { id: 'dark', label: 'Dark', icon: Moon },
                        { id: 'system', label: 'System', icon: Monitor },
                      ] as Array<{ id: ThemePreference; label: string; icon: typeof Sun }>
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setTheme(opt.id)}
                          className={`min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/90 dark:border-cadence-cyan/40 shadow-xs'
                              : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Card 02: Dual-PC Sync & Workstation Power Profile */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Zap className="w-3.5 h-3.5 text-amber-500 dark:text-cadence-warning shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    02 · Dual-PC Sync &amp; Power Profile
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-50 dark:bg-cadence-success/10 border border-emerald-200/80 dark:border-cadence-success/30 text-[10.5px] font-mono text-emerald-700 dark:text-cadence-success shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success" />
                  <span>HOST</span>
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                <p className="text-[12px] text-slate-500 dark:text-cadence-muted leading-relaxed">
                  Identifies this workstation via <span className="font-mono text-slate-700 dark:text-cadence-text">os.hostname()</span> for conflict-free dual-PC sync and live wattage telemetry.
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-cadence-bg border border-slate-200/90 dark:border-cadence-border text-[12.5px]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-white dark:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border flex items-center justify-center shrink-0">
                      {livePowerTelemetry?.deviceType === 'laptop' ? (
                        <Laptop className="w-4 h-4 text-blue-600 dark:text-cadence-cyan" />
                      ) : (
                        <Cpu className="w-4 h-4 text-emerald-600 dark:text-cadence-success" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-900 dark:text-cadence-text truncate block">
                        {deviceId}
                      </span>
                      <span className="text-[11.5px] text-slate-500 dark:text-cadence-muted block truncate">
                        {livePowerTelemetry
                          ? livePowerTelemetry.deviceType === 'laptop'
                            ? `Laptop · ${livePowerTelemetry.label}${typeof livePowerTelemetry.batteryPercent === 'number' ? ` (${livePowerTelemetry.batteryPercent}%)` : ''}`
                            : `Workstation Desktop PC · ${livePowerTelemetry.label}`
                          : 'Web / Preview mode (Desktop app measures live power)'}
                      </span>
                    </div>
                  </div>
                  {livePowerTelemetry && (
                    <span className="px-2 py-1 rounded bg-white dark:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border font-mono tabular-nums text-[12px] font-semibold text-slate-900 dark:text-cadence-cyan whitespace-nowrap shrink-0">
                      {livePowerTelemetry.watts.toFixed(1)} W · CPU {livePowerTelemetry.cpuLoadPercent}%
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="settings-desktop-idle-w"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      PC Idle (W)
                    </label>
                    <input
                      id="settings-desktop-idle-w"
                      type="number"
                      min={10}
                      max={400}
                      step="5"
                      value={desktopIdleWatts}
                      onChange={(e) => setDesktopIdleWatts(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-desktop-max-w"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      PC Full Load (W)
                    </label>
                    <input
                      id="settings-desktop-max-w"
                      type="number"
                      min={30}
                      max={1500}
                      step="5"
                      value={desktopMaxWatts}
                      onChange={(e) => setDesktopMaxWatts(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-kwh-rate"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Rate (৳/kWh)
                    </label>
                    <input
                      id="settings-kwh-rate"
                      type="number"
                      min={0}
                      max={500}
                      step="0.5"
                      value={electricityRateBdtPerKwh}
                      onChange={(e) => setElectricityRateBdtPerKwh(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    />
                  </div>
                </div>
                <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted">
                  PC Idle &amp; PC Full Load are saved locally on this device only and are not synced in JSON backups.
                </p>
              </div>
            </section>

            {/* Card 03: Reminder Audio & Inbox Hub Background Check */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Bell className="w-3.5 h-3.5 text-blue-600 dark:text-cadence-cyan shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    03 · Alerts, Audio &amp; Inbox Hub
                  </h3>
                </div>
                <span className="text-[10.5px] font-mono text-slate-400 dark:text-cadence-muted uppercase">
                  Telemetry
                </span>
              </div>

              <div className="p-4 space-y-4">
                {/* Reminder & Notification Sound Settings */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[12.5px] font-semibold text-slate-900 dark:text-cadence-text">
                        Reminder &amp; Notification Sound
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Play a sound when 25m Focus finishes or a reminder interval elapses.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notificationSoundEnabled}
                      aria-label="Toggle reminder notification sound"
                      onClick={() => setNotificationSoundEnabled((v) => !v)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        notificationSoundEnabled
                          ? 'bg-cadence-action'
                          : 'bg-slate-300 dark:bg-cadence-border'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          notificationSoundEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="settings-sound-preset"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Notification Sound
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          id="settings-sound-preset"
                          value={notificationSoundPreset}
                          disabled={!notificationSoundEnabled}
                          onChange={(e) => {
                            const next = e.target.value as NotificationSoundPreset;
                            setNotificationSoundPreset(next);
                            playNotificationSound(next, notificationVolume);
                          }}
                          className="flex-1 min-w-0 px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan disabled:opacity-50"
                        >
                          {NOTIFICATION_SOUND_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          disabled={!notificationSoundEnabled || notificationSoundPreset === 'none'}
                          onClick={() =>
                            playNotificationSound(notificationSoundPreset, notificationVolume)
                          }
                          title="Test notification sound"
                          aria-label="Test notification sound"
                          className="h-[38px] px-2.5 inline-flex items-center justify-center gap-1 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Test</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="settings-reminder-interval"
                        className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                      >
                        Reminder Schedule
                      </label>
                      <select
                        id="settings-reminder-interval"
                        value={reminderIntervalMinutes}
                        onChange={(e) => setReminderIntervalMinutes(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      >
                        {REMINDER_INTERVAL_OPTIONS.map((opt) => (
                          <option key={opt.minutes} value={opt.minutes}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[12px] mb-1">
                      <label
                        htmlFor="settings-sound-volume"
                        className="font-medium text-slate-700 dark:text-cadence-muted"
                      >
                        Sound Volume
                      </label>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-cadence-cyan">
                        {notificationVolume}%
                      </span>
                    </div>
                    <input
                      id="settings-sound-volume"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      disabled={!notificationSoundEnabled || notificationSoundPreset === 'none'}
                      value={notificationVolume}
                      onChange={(e) => setNotificationVolume(Number(e.target.value))}
                      className="w-full accent-blue-600 dark:accent-cadence-cyan disabled:opacity-40 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Inbox Hub Background Check (~7 min + jitter) */}
                <div className="pt-3.5 border-t border-slate-200/80 dark:border-cadence-border space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[12.5px] font-semibold text-slate-900 dark:text-cadence-text flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-blue-500 dark:text-cadence-cyan shrink-0" />
                        <span>Inbox Hub Background Check (~7 min + jitter)</span>
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5 leading-relaxed">
                        Automatically checks logged-in Gmail, Zoho Mail, Fiverr, and Upwork tabs every ~7 minutes (with random jitter). Plays a sound, shows a pop-up notification, and glows the Inbox Hub badge when a new email or message arrives.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoScanEnabled}
                      aria-label="Toggle Inbox Hub background check"
                      onClick={() => {
                        setAutoScanEnabled(!autoScanEnabled);
                        setInboxCheckNotice(null);
                      }}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors mt-0.5 ${
                        autoScanEnabled
                          ? 'bg-cadence-action'
                          : 'bg-slate-300 dark:bg-cadence-border'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          autoScanEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-cadence-muted">
                    <span className="font-mono text-[11.5px]">
                      {!isDesktopHubAvailable
                        ? 'Available in the Cadence desktop app (persistent browser session).'
                        : lastBackgroundCheckAt
                          ? `Last checked ${formatModifiedTime(lastBackgroundCheckAt)}`
                          : autoScanEnabled
                            ? 'Active — checking every ~6.5–7.5 min in the background.'
                            : 'Paused — saved locally on this device.'}
                    </span>

                    {isDesktopHubAvailable && (
                      <button
                        type="button"
                        disabled={isBackgroundChecking}
                        onClick={() => {
                          setInboxCheckNotice(null);
                          void runBackgroundInboxCheck().then((res) => {
                            if (res.error) {
                              setInboxCheckNotice({ type: 'err', text: res.error });
                            } else if (res.loggedInCount === 0) {
                              setInboxCheckNotice({
                                type: 'ok',
                                text: 'No logged-in tabs yet — sign into Gmail, Zoho, Fiverr, or Upwork inside Inbox Hub first.',
                              });
                            } else if (res.newCount > 0) {
                              setInboxCheckNotice({
                                type: 'ok',
                                text: `Found ${res.newCount} new message${res.newCount === 1 ? '' : 's'} across ${res.loggedInCount} logged-in inbox${res.loggedInCount === 1 ? '' : 'es'}.`,
                              });
                            } else {
                              setInboxCheckNotice({
                                type: 'ok',
                                text: `Checked ${res.loggedInCount} logged-in inbox${res.loggedInCount === 1 ? '' : 'es'} — no new messages.`,
                              });
                            }
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel text-[12px] font-medium text-slate-700 dark:text-cadence-text hover:bg-slate-50 dark:hover:bg-cadence-bg disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${isBackgroundChecking ? 'animate-spin' : ''}`} />
                        <span>{isBackgroundChecking ? 'Checking...' : 'Check Now'}</span>
                      </button>
                    )}
                  </div>

                  {inboxCheckNotice && (
                    <p
                      className={`text-[12px] leading-snug ${
                        inboxCheckNotice.type === 'err'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-cadence-success'
                      }`}
                    >
                      {inboxCheckNotice.text}
                    </p>
                  )}

                  {/* Gmail App Password (Stays Signed In via IMAP) */}
                  {isDesktopHubAvailable && (
                    <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-cadence-border space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[12.5px] font-semibold text-slate-900 dark:text-cadence-text flex items-center gap-1.5">
                            <KeyRound className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            <span>Gmail App Password (Never Signs Out)</span>
                          </p>
                          <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5 leading-relaxed">
                            Connect Gmail via TLS IMAP using a 16-character{' '}
                            <a
                              href="https://myaccount.google.com/apppasswords"
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-600 dark:text-cadence-cyan underline underline-offset-2"
                            >
                              Google App Password
                            </a>{' '}
                            so Gmail stays signed in permanently. Encrypted locally on this PC only.
                          </p>
                        </div>
                      </div>

                      {gmailImapConfig?.configured ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-50/75 dark:bg-cadence-success/10 border border-emerald-200/80 dark:border-cadence-success/30 text-[12.5px]">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-cadence-success shrink-0" />
                            <span className="font-mono font-medium text-emerald-900 dark:text-cadence-success truncate">
                              Connected: {gmailImapConfig.email}
                            </span>
                          </div>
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
                                  setGmailAppPassword('');
                                  setGmailImapNotice({
                                    type: 'ok',
                                    text: 'Disconnected Gmail App Password.',
                                  });
                                })
                                .finally(() => setGmailImapBusy(false));
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium text-slate-600 dark:text-cadence-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white/70 dark:hover:bg-cadence-panel disabled:opacity-50"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Disconnect</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="email"
                              placeholder="yourname@gmail.com"
                              value={gmailAppEmail}
                              onChange={(e) => setGmailAppEmail(e.target.value)}
                              className="w-full px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                            />
                            <div className="relative">
                              <input
                                type={showGmailAppPassword ? 'text' : 'password'}
                                autoComplete="off"
                                placeholder="16-char App Password"
                                value={gmailAppPassword}
                                onChange={(e) => setGmailAppPassword(e.target.value)}
                                className="w-full pl-3 pr-9 py-1.5 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                              />
                              <button
                                type="button"
                                onClick={() => setShowGmailAppPassword((v) => !v)}
                                aria-label={showGmailAppPassword ? 'Hide App Password' : 'Show App Password'}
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
                            disabled={gmailImapBusy || !gmailAppEmail.trim() || !gmailAppPassword.trim()}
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
                            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-[12px] font-semibold bg-cadence-action hover:bg-blue-500 text-white disabled:opacity-50 transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>{gmailImapBusy ? 'Verifying...' : 'Verify & Connect Gmail'}</span>
                          </button>
                        </div>
                      )}

                      {gmailImapNotice && (
                        <p
                          className={`text-[12px] leading-snug ${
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
                </div>
              </div>
            </section>

            {/* Card 04: Modular Storage & Archive (CadenceData/) */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive className="w-3.5 h-3.5 text-blue-600 dark:text-cadence-cyan shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    04 · Modular Storage &amp; Archive (CadenceData/)
                  </h3>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10.5px] font-mono uppercase shrink-0 border ${
                    jsonAutoSyncEnabled
                      ? 'bg-emerald-50 dark:bg-cadence-success/10 border-emerald-200/80 dark:border-cadence-success/30 text-emerald-700 dark:text-cadence-success'
                      : 'bg-slate-100 dark:bg-cadence-bg border-slate-200 dark:border-cadence-border text-slate-500 dark:text-cadence-muted'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      jsonAutoSyncEnabled
                        ? 'bg-emerald-500 dark:bg-cadence-success'
                        : 'bg-slate-400 dark:bg-cadence-muted'
                    }`}
                  />
                  <span>{jsonAutoSyncEnabled ? 'AUTO-SYNC' : 'MANUAL'}</span>
                </span>
              </div>

              <div className="p-4 space-y-4">
                {storageStats && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/90 dark:bg-cadence-bg px-3 py-2.5">
                        <p className="text-[10px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                          Core State
                        </p>
                        <p className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text mt-1">
                          {formatCompactBytes(storageStats.coreBytes)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/90 dark:bg-cadence-bg px-3 py-2.5">
                        <p className="text-[10px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                          Monthly Logs
                        </p>
                        <p className="text-sm font-mono font-semibold tabular-nums text-blue-700 dark:text-cadence-cyan mt-1">
                          {formatCompactBytes(storageStats.currentMonthBytes)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-slate-50/90 dark:bg-cadence-bg px-3 py-2.5">
                        <p className="text-[10px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                          Captures
                        </p>
                        <p className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text mt-1">
                          {storageStats.captureFileCount}{' '}
                          <span className="text-[11px] font-normal text-slate-500 dark:text-cadence-muted">
                            {storageStats.captureFileCount === 1 ? 'file' : 'files'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200/80 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel/70 px-3 py-2 space-y-1">
                      <p className="text-[11px] text-slate-500 dark:text-cadence-muted font-mono truncate">
                        CadenceData/core-state.json · monthly-logs/logs-{storageStats.currentMonth}.json · captures/{storageStats.currentMonth}/
                      </p>
                      {(migratedLegacyFileName || storageStats.hasMigratedLegacy) && (
                        <p className="text-[11.5px] text-emerald-700 dark:text-cadence-success">
                          Legacy backup migrated safely (archived as {migratedLegacyFileName || 'cadence-backup.legacy.json'}).
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="settings-backup-path"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1.5"
                    >
                      Sync &amp; Backup Folder Path
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="settings-backup-path"
                        type="text"
                        maxLength={FIELD_LIMITS.BACKUP_PATH_MAX}
                        value={jsonBackupPath}
                        onChange={(e) => setJsonBackupPath(e.target.value)}
                        placeholder={
                          isDesktopBackupSupported
                            ? 'Select shared sync folder (e.g. OneDrive/Cadence)'
                            : 'Optional folder path (used on Desktop app)'
                        }
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      />
                      {isDesktopBackupSupported && (
                        <button
                          type="button"
                          disabled={backupBusy}
                          onClick={() => void handlePickBackupFolder()}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Browse</span>
                        </button>
                      )}
                    </div>
                    {!isDesktopBackupSupported && (
                      <p className="mt-1.5 text-[12px] text-slate-500 dark:text-cadence-muted">
                        Desktop app organizes files into <span className="font-mono text-slate-700 dark:text-cadence-text">CadenceData/</span> inside this folder automatically.
                      </p>
                    )}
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
                      value={jsonBackupFileName}
                      onChange={(e) => setJsonBackupFileName(e.target.value)}
                      placeholder={DEFAULT_JSON_BACKUP_FILENAME}
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    />
                    <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-cadence-muted">
                      Bundle:{' '}
                      <span className="font-mono text-slate-700 dark:text-cadence-cyan">
                        {resolveBackupFileName(jsonBackupFileName).replace(/\.json$/i, '-full-bundle.json')}
                      </span>{' '}
                      · Tip: use <span className="font-mono">{'{date}'}</span> for today&apos;s date
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div>
                      <p className="text-[12.5px] font-semibold text-slate-900 dark:text-cadence-text">
                        Auto-Sync Modular Folder
                      </p>
                      <p className="text-[12px] text-slate-500 dark:text-cadence-muted mt-0.5">
                        Writes only changed monthly/core files and merges dual-PC updates safely.
                      </p>
                      {jsonAutoSyncEnabled && isDesktopBackupSupported && !jsonBackupPath.trim() && (
                        <p className="text-[12px] text-amber-600 dark:text-cadence-warning mt-1">
                          Set a Sync &amp; Backup Folder Path above so auto-sync can run automatically.
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={jsonAutoSyncEnabled}
                      aria-label="Toggle Auto-Sync Modular Folder"
                      onClick={() => void handleToggleAutoSync()}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        jsonAutoSyncEnabled
                          ? 'bg-cadence-action'
                          : 'bg-slate-300 dark:bg-cadence-border'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          jsonAutoSyncEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Archive Export / Import Controls */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-cadence-border flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => void handleExportBackup(true)}
                    className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Full Backup
                  </button>
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => void handleImportClick()}
                    className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Import Backup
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
              </div>
            </section>

            {/* Card 05: Optional Google Drive Cloud Backup */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-cadence-cyan shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    05 · Google Drive Cloud Backup
                  </h3>
                </div>
                {driveConnected ? (
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleDisconnectDrive()}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 dark:text-cadence-muted hover:text-rose-600 dark:hover:text-rose-400 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <LogOut className="w-3 h-3" />
                    Disconnect
                  </button>
                ) : (
                  <span className="text-[10.5px] font-mono text-slate-400 dark:text-cadence-muted uppercase">
                    Optional
                  </span>
                )}
              </div>

              <div className="p-4 space-y-3">
                <p className="text-[12px] text-slate-500 dark:text-cadence-muted">
                  Save, merge, or restore{' '}
                  <span className="font-mono text-slate-700 dark:text-cadence-text">
                    {BACKUP_FILENAME}
                  </span>{' '}
                  directly in your Google Drive.
                </p>

                {!driveConnected ? (
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleConnectDrive()}
                    className="w-full min-h-[40px] inline-flex items-center justify-center gap-3 px-4 py-2 text-sm font-medium text-slate-800 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                    <span>{driveBusy ? 'Connecting...' : 'Sign in with Google'}</span>
                  </button>
                ) : (
                  <div className="space-y-3 bg-slate-50 dark:bg-cadence-bg border border-slate-200/90 dark:border-cadence-border rounded-lg p-3.5">
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="font-mono font-medium text-slate-800 dark:text-cadence-text truncate">
                        {driveUser?.email || driveUser?.displayName || 'Connected to Google Drive'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-cadence-muted whitespace-nowrap shrink-0">
                        {driveFile
                          ? `Updated ${formatModifiedTime(driveFile.modifiedTime)}`
                          : 'No backup yet'}
                      </span>
                    </div>

                    {/* Inline explicit confirmation dialog for overwriting, restoring, or deleting */}
                    {pendingConfirm && (
                      <div className="p-3 bg-white dark:bg-cadence-panel border border-amber-300 dark:border-cadence-warning/50 rounded-lg space-y-2.5">
                        <p className="text-[12px] text-slate-800 dark:text-cadence-text leading-[1.55]">
                          {pendingConfirm === 'overwrite' &&
                            `Merge "${BACKUP_FILENAME}" from Google Drive (last updated ${formatModifiedTime(driveFile?.modifiedTime)}) with this device (${deviceId}) and upload the combined backup?`}
                          {pendingConfirm === 'restore' &&
                            `Replace your current browser workspace with "${BACKUP_FILENAME}" from Google Drive (last updated ${formatModifiedTime(driveFile?.modifiedTime)})?`}
                          {pendingConfirm === 'delete' &&
                            `Permanently delete "${BACKUP_FILENAME}" from your Google Drive? This action cannot be undone.`}
                        </p>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPendingConfirm(null)}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-md"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() => {
                              if (pendingConfirm === 'overwrite') void executeSaveToDrive();
                              if (pendingConfirm === 'restore') void executeRestoreFromDrive();
                              if (pendingConfirm === 'delete') void executeDeleteFromDrive();
                            }}
                            className={`px-3 py-1.5 text-xs font-semibold text-white rounded-md whitespace-nowrap ${
                              pendingConfirm === 'delete'
                                ? 'bg-rose-600 hover:bg-rose-700'
                                : 'bg-cadence-action hover:bg-blue-500'
                            }`}
                          >
                            {pendingConfirm === 'overwrite'
                              ? 'Merge & Sync'
                              : pendingConfirm === 'restore'
                                ? 'Confirm Restore'
                                : 'Confirm Delete'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={() => void handleRequestSaveToDrive()}
                        className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <CloudUpload className="w-3.5 h-3.5" />
                        {driveFile ? 'Merge & Sync Drive' : 'Save to Drive'}
                      </button>

                      {driveFile && (
                        <>
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() => setPendingConfirm('restore')}
                            className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-card border border-slate-300 dark:border-cadence-border disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <CloudDownload className="w-3.5 h-3.5" />
                            Restore
                          </button>
                          <button
                            type="button"
                            disabled={driveBusy}
                            onClick={() => setPendingConfirm('delete')}
                            aria-label="Delete Google Drive backup"
                            title="Delete backup file from Google Drive"
                            className="min-h-[36px] px-2.5 py-1.5 text-slate-400 dark:text-cadence-muted hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-slate-200 dark:border-cadence-border bg-white dark:bg-cadence-panel rounded-lg transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {driveNotice && (
                  <p
                    className={`text-[12px] leading-[1.55] ${
                      driveNotice.type === 'ok'
                        ? 'text-emerald-700 dark:text-cadence-success'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {driveNotice.text}
                  </p>
                )}
              </div>
            </section>

            {/* Card 06: Unified AI API (Google AI Studio / Gemini API) */}
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-cadence-cyan shrink-0" />
                  <h3 className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-700 dark:text-cadence-text truncate">
                    06 · Unified Gemini AI Engine
                  </h3>
                </div>
                <span className="text-[10.5px] font-mono text-slate-400 dark:text-cadence-muted uppercase">
                  Device Only
                </span>
              </div>

              <div className="p-4 space-y-3">
                <p className="text-[12px] text-slate-500 dark:text-cadence-muted leading-relaxed">
                  One API key powers Email Reply, Inbox Summaries, AI Insights, Meeting Minutes &amp; Finance. Stored locally on this device only (never included in JSON or Drive backups).
                </p>

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="settings-gemini-key"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1"
                    >
                      Google AI Studio API Key (Used Everywhere)
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="settings-gemini-key"
                        type={showGeminiApiKey ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        value={geminiApiKey}
                        onChange={(e) => setGeminiApiKey(e.target.value)}
                        placeholder="AQ.... or AIza..."
                        className="w-full pl-3 pr-9 py-2 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGeminiApiKey((v) => !v)}
                        aria-label={showGeminiApiKey ? 'Hide API key' : 'Show API key'}
                        title={showGeminiApiKey ? 'Hide API key' : 'Show API key'}
                        className="absolute right-2 p-1 text-slate-400 dark:text-cadence-muted hover:text-slate-600 dark:hover:text-cadence-text rounded"
                      >
                        {showGeminiApiKey ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="settings-gemini-model"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1"
                    >
                      Gemini Model (Email, AI Insights, Minutes &amp; Finance)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="settings-gemini-model"
                        type="text"
                        maxLength={100}
                        spellCheck={false}
                        value={geminiModel}
                        onChange={(e) => setGeminiModel(e.target.value)}
                        onBlur={() =>
                          setGeminiModel((v) => cleanGeminiModelName(v) || DEFAULT_GEMINI_EMAIL_MODEL)
                        }
                        placeholder={DEFAULT_GEMINI_EMAIL_MODEL}
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      />
                      <button
                        type="button"
                        disabled={fetchingModels}
                        onClick={() => void handleFetchModels()}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                        <span>{fetchingModels ? 'Loading...' : 'Refresh Models'}</span>
                      </button>
                    </div>

                    {availableModels.length > 0 && (
                      <select
                        aria-label="Choose from available Google Gemini models"
                        value={
                          availableModels.some((m) => m.id === cleanGeminiModelName(geminiModel))
                            ? cleanGeminiModelName(geminiModel)
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) setGeminiModel(e.target.value);
                        }}
                        className="mt-2 w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      >
                        <option value="">Select a fetched model ({availableModels.length})...</option>
                        {availableModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id}
                            {m.displayName && m.displayName !== m.id ? ` — ${m.displayName}` : ''}
                          </option>
                        ))}
                      </select>
                    )}

                    {modelsNotice && (
                      <p
                        className={`mt-1.5 text-[12px] ${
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
                      htmlFor="settings-gemini-transcribe-model"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1"
                    >
                      Transcript Model (Live Audio)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="settings-gemini-transcribe-model"
                        type="text"
                        maxLength={100}
                        spellCheck={false}
                        value={geminiTranscribeModel}
                        onChange={(e) => setGeminiTranscribeModel(e.target.value)}
                        onBlur={() =>
                          setGeminiTranscribeModel(
                            (v) => cleanGeminiModelName(v) || DEFAULT_GEMINI_TRANSCRIBE_MODEL
                          )
                        }
                        placeholder={DEFAULT_GEMINI_TRANSCRIBE_MODEL}
                        className="flex-1 min-w-0 px-3 py-2 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      />
                      <button
                        type="button"
                        disabled={fetchingTranscribeModels}
                        onClick={() => void handleFetchTranscribeModels()}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${fetchingTranscribeModels ? 'animate-spin' : ''}`}
                        />
                        <span>{fetchingTranscribeModels ? 'Loading...' : 'Refresh Models'}</span>
                      </button>
                    </div>

                    {availableTranscribeModels.length > 0 && (
                      <select
                        aria-label="Choose from available Google Gemini transcription models"
                        value={
                          availableTranscribeModels.some(
                            (m) => m.id === cleanGeminiModelName(geminiTranscribeModel)
                          )
                            ? cleanGeminiModelName(geminiTranscribeModel)
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) setGeminiTranscribeModel(e.target.value);
                        }}
                        className="mt-2 w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                      >
                        <option value="">
                          Select a transcription model ({availableTranscribeModels.length})...
                        </option>
                        {availableTranscribeModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id}
                            {m.displayName && m.displayName !== m.id ? ` — ${m.displayName}` : ''}
                          </option>
                        ))}
                      </select>
                    )}

                    {transcribeModelsNotice && (
                      <p
                        className={`mt-1 text-[12px] ${
                          transcribeModelsNotice.type === 'ok'
                            ? 'text-emerald-700 dark:text-cadence-success'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {transcribeModelsNotice.text}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="settings-email-signature"
                      className="block text-[12px] font-medium text-slate-700 dark:text-cadence-muted mb-1"
                    >
                      Default Email Signature
                    </label>
                    <input
                      id="settings-email-signature"
                      type="text"
                      maxLength={80}
                      value={emailSignature}
                      onChange={(e) => setEmailSignature(e.target.value)}
                      placeholder={DEFAULT_EMAIL_SIGNATURE}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/70 border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:focus:ring-cadence-cyan/20 focus:border-blue-600 dark:focus:border-cadence-cyan"
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div className="shrink-0 px-5 sm:px-6 py-3.5 border-t border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-panel flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={handleAnimatedClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-cadence-muted border border-slate-300 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text rounded-lg transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
