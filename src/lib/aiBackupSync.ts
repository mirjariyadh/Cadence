import type {
  DailyEnergyLog,
  DailyWrapUpEntry,
  SavedMeetingMinutesRecord,
  WorkspaceStoreData,
} from '../types/models';
import {
  getCurrentDeviceId,
  getStoredDailyEnergyLogs,
  mergeDailyEnergyLogs,
  sanitizeDailyEnergyLogs,
  saveStoredDailyEnergyLogs,
} from './energyService';
import {
  getStoredThemePreference,
  saveStoredThemePreference,
  type ThemePreference,
} from '../context/ThemeContext';
import {
  cleanGeminiModelName,
  getAllClientReplyHistory,
  getStoredAppPreferencesUpdatedAt,
  getStoredChatMode,
  getStoredEmailSignature,
  getStoredGeminiModel,
  getStoredGeminiTranscribeModel,
  getStoredUserStyleProfile,
  markAppPreferencesUpdated,
  MAX_CLIENT_HISTORY_PER_CLIENT,
  MAX_STYLE_EXAMPLES,
  sanitizeClientReplyHistory,
  sanitizeUserStyleProfile,
  saveAllClientReplyHistory,
  saveStoredChatMode,
  saveStoredEmailSignature,
  saveStoredGeminiModel,
  saveStoredGeminiTranscribeModel,
  saveStoredUserStyleProfile,
  type ClientReplyMemoryItem,
  type FinalizedEmailExample,
  type UserStyleProfile,
} from './geminiEmailService';
import {
  getStoredMeetingMinutes,
  MAX_SAVED_MEETING_MINUTES,
  sanitizeMeetingMinutesList,
  saveStoredMeetingMinutesList,
} from './geminiMeetingService';
import {
  getLastBankEmailSyncAt,
  getStoredBdtDeletedIds,
  getStoredBdtTransactions,
  getStoredCategoryBudgets,
  getStoredCategoryBudgetsUpdatedAt,
  getStoredProcessedImapIds,
  MAX_BDT_TRANSACTIONS,
  MAX_PROCESSED_IMAP_IDS,
  normalizeTransactionId,
  notifyFinanceDataUpdated,
  notifyFinanceSettingsUpdated,
  sanitizeBdtDeletedIds,
  sanitizeBdtTransactionsList,
  sanitizeCategoryBudgets,
  sanitizeProcessedImapIds,
  saveLastBankEmailSyncAt,
  saveStoredBdtDeletedIds,
  saveStoredBdtTransactions,
  saveStoredCategoryBudgets,
  saveStoredCategoryBudgetsUpdatedAt,
  saveStoredProcessedImapIds,
  type BdtTransaction,
  type CategoryBudgets,
} from './financeService';
import {
  getStoredAgentSummaries,
  getStoredAgentSummaryDeletedIds,
  getStoredProcessedAgentIds,
  MAX_AGENT_SUMMARIES,
  MAX_PROCESSED_AGENT_IDS,
  notifyAgentInboxUpdated,
  sanitizeAgentSummariesList,
  sanitizeAgentSummaryDeletedIds,
  sanitizeProcessedAgentIds,
  saveStoredAgentSummaries,
  saveStoredAgentSummaryDeletedIds,
  saveStoredProcessedAgentIds,
  type AgentInboxSummary,
} from './agentInboxService';
import {
  getStoredDailyWrapUpDeletedIds,
  getStoredDailyWrapUps,
  MAX_DAILY_WRAPUPS,
  notifyDailyWrapUpsUpdated,
  sanitizeDailyWrapUpDeletedIds,
  sanitizeDailyWrapUpsList,
  saveStoredDailyWrapUpDeletedIds,
  saveStoredDailyWrapUps,
} from './productivityUtils';
import {
  getStoredAiInsightDeletedIds,
  getStoredAiInsightReports,
  MAX_AI_INSIGHT_REPORTS,
  notifyAiInsightsUpdated,
  sanitizeAiInsightDeletedIds,
  sanitizeAiInsightReportsList,
  saveStoredAiInsightDeletedIds,
  saveStoredAiInsightReports,
  type AiInsightReport,
} from './aiInsightsService';

export interface SyncedAppPreferences {
  theme: ThemePreference;
  geminiModel: string;
  geminiTranscribeModel: string;
  emailSignature: string;
  emailChatMode: boolean;
  lastBankEmailSyncAt: string | null;
  updatedAt?: string;
}

export interface WorkspaceBackupMetadata {
  deviceId: string;
  updatedAt: string;
}

export interface WorkspaceBackupPayload extends WorkspaceStoreData {
  deviceId: string;
  updatedAt: string;
  backupMeta: WorkspaceBackupMetadata;
  userStyleProfile: UserStyleProfile;
  clientToneMemory: Record<string, ClientReplyMemoryItem[]>;
  meetingMinutes: SavedMeetingMinutesRecord[];
  bdtTransactions: BdtTransaction[];
  bdtDeletedIds: Record<string, string>;
  processedImapIds: string[];
  categoryBudgets: CategoryBudgets;
  categoryBudgetsUpdatedAt?: string;
  dailyWrapUps: DailyWrapUpEntry[];
  dailyWrapUpDeletedIds: Record<string, string>;
  dailyEnergyLogs: DailyEnergyLog[];
  processedAgentIds: string[];
  agentSummaries: AgentInboxSummary[];
  agentSummaryDeletedIds: Record<string, string>;
  aiInsightReports: AiInsightReport[];
  aiInsightDeletedIds: Record<string, string>;
  appPreferences: SyncedAppPreferences;
}

function notifyEmailUiRefresh(): void {
  try {
    window.dispatchEvent(new Event('cadence:email-settings-updated'));
  } catch {
    // Ignore non-DOM environment errors
  }
}

export function getLocalSyncedAppPreferences(): SyncedAppPreferences {
  const updatedAt = getStoredAppPreferencesUpdatedAt();
  return {
    theme: getStoredThemePreference(),
    geminiModel: getStoredGeminiModel(),
    geminiTranscribeModel: getStoredGeminiTranscribeModel(),
    emailSignature: getStoredEmailSignature(),
    emailChatMode: getStoredChatMode(),
    lastBankEmailSyncAt: getLastBankEmailSyncAt(),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function sanitizeSyncedAppPreferences(raw: unknown): Partial<SyncedAppPreferences> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Partial<SyncedAppPreferences> = {};

  if (rec.theme === 'light' || rec.theme === 'dark' || rec.theme === 'system') {
    out.theme = rec.theme;
  }
  if (typeof rec.geminiModel === 'string' && cleanGeminiModelName(rec.geminiModel)) {
    out.geminiModel = cleanGeminiModelName(rec.geminiModel);
  }
  if (
    typeof rec.geminiTranscribeModel === 'string' &&
    cleanGeminiModelName(rec.geminiTranscribeModel)
  ) {
    out.geminiTranscribeModel = cleanGeminiModelName(rec.geminiTranscribeModel);
  }
  if (typeof rec.emailSignature === 'string' && rec.emailSignature.trim()) {
    out.emailSignature = rec.emailSignature.trim().slice(0, 80);
  }
  if (typeof rec.emailChatMode === 'boolean') {
    out.emailChatMode = rec.emailChatMode;
  }
  if (rec.lastBankEmailSyncAt === null || typeof rec.lastBankEmailSyncAt === 'string') {
    out.lastBankEmailSyncAt =
      typeof rec.lastBankEmailSyncAt === 'string' && rec.lastBankEmailSyncAt.trim()
        ? rec.lastBankEmailSyncAt.trim()
        : null;
  }
  if (typeof rec.updatedAt === 'string' && rec.updatedAt.trim()) {
    out.updatedAt = rec.updatedAt.trim();
  }

  return Object.keys(out).length > 0 ? out : null;
}

export function applySyncedAppPreferences(prefs: Partial<SyncedAppPreferences>): {
  emailChanged: boolean;
  financeChanged: boolean;
} {
  let emailChanged = false;
  let financeChanged = false;

  if (prefs.theme !== undefined) {
    saveStoredThemePreference(prefs.theme, { silent: true });
  }
  if (prefs.geminiModel !== undefined) {
    saveStoredGeminiModel(prefs.geminiModel, { silent: true });
    emailChanged = true;
  }
  if (prefs.geminiTranscribeModel !== undefined) {
    saveStoredGeminiTranscribeModel(prefs.geminiTranscribeModel, { silent: true });
    emailChanged = true;
  }
  if (prefs.emailSignature !== undefined) {
    saveStoredEmailSignature(prefs.emailSignature, { silent: true });
    emailChanged = true;
  }
  if (prefs.emailChatMode !== undefined) {
    saveStoredChatMode(prefs.emailChatMode, { silent: true });
    emailChanged = true;
  }
  if (prefs.lastBankEmailSyncAt !== undefined) {
    const localLast = getLastBankEmailSyncAt() || '';
    const incomingLast = prefs.lastBankEmailSyncAt || '';
    if (incomingLast && incomingLast >= localLast) {
      saveLastBankEmailSyncAt(incomingLast, { silent: true });
      financeChanged = true;
    }
  }
  if (prefs.updatedAt) {
    markAppPreferencesUpdated(prefs.updatedAt);
  }

  return { emailChanged, financeChanged };
}

export function extractBackupUpdatedAt(parsed: Record<string, unknown> | null | undefined): string {
  if (!parsed || typeof parsed !== 'object') return '';
  if (typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()) {
    return parsed.updatedAt.trim();
  }
  const meta = parsed.backupMeta as Record<string, unknown> | undefined;
  if (meta && typeof meta.updatedAt === 'string' && meta.updatedAt.trim()) {
    return meta.updatedAt.trim();
  }
  const settings = parsed.settings as Record<string, unknown> | undefined;
  if (settings && typeof settings.updatedAt === 'string' && settings.updatedAt.trim()) {
    return settings.updatedAt.trim();
  }
  return '';
}

export function extractBackupDeviceId(parsed: Record<string, unknown> | null | undefined): string {
  if (!parsed || typeof parsed !== 'object') return '';
  if (typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) {
    return parsed.deviceId.trim();
  }
  const meta = parsed.backupMeta as Record<string, unknown> | undefined;
  if (meta && typeof meta.deviceId === 'string' && meta.deviceId.trim()) {
    return meta.deviceId.trim();
  }
  return '';
}

function stripVolatileBackupFields(raw: Record<string, unknown>): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...raw };
  delete clone.deviceId;
  delete clone.updatedAt;
  delete clone.backupMeta;
  delete clone.activeTimer;
  if (clone.settings && typeof clone.settings === 'object' && !Array.isArray(clone.settings)) {
    const cleanSettings = { ...(clone.settings as Record<string, unknown>) };
    delete cleanSettings.jsonBackupPath;
    delete cleanSettings.jsonBackupFileName;
    delete cleanSettings.jsonAutoSyncEnabled;
    delete cleanSettings.autoPauseIdleEnabled;
    delete cleanSettings.autoTrackIdleThresholdSeconds;
    delete cleanSettings.autoDisplayTrackingEnabled;
    delete cleanSettings.desktopIdleWatts;
    delete cleanSettings.desktopMaxWatts;
    clone.settings = cleanSettings;
  }
  return clone;
}

/**
 * Compares two backup JSON strings ignoring volatile sync metadata (`deviceId`, `updatedAt`,
 * `backupMeta`, live `activeTimer`, and local-only backup folder path settings) so two devices
 * do not ping-pong identical writes back and forth.
 */
export function areBackupJsonContentsEquivalent(jsonA: string, jsonB: string): boolean {
  if (jsonA === jsonB) return true;
  try {
    const a = JSON.parse(jsonA) as Record<string, unknown>;
    const b = JSON.parse(jsonB) as Record<string, unknown>;
    return (
      JSON.stringify(stripVolatileBackupFields(a)) ===
      JSON.stringify(stripVolatileBackupFields(b))
    );
  } catch {
    return false;
  }
}

/**
 * Serializes the full workspace backup payload for `cadence-backup.json`
 * (Auto Sync JSON, Export JSON, and Google Drive Backup).
 * Includes `deviceId` (`os.hostname()`) and `updatedAt` timestamp metadata for merge-safe dual-device sync.
 * Explicitly NEVER includes Gmail Address, Gmail App Password, or Google AI Studio API Key.
 */
export function buildWorkspaceBackupJson(
  store: WorkspaceStoreData,
  options?: { updatedAt?: string; deviceId?: string }
): string {
  const categoryBudgetsUpdatedAt = getStoredCategoryBudgetsUpdatedAt();
  const deviceId = (options?.deviceId || getCurrentDeviceId()).trim();
  const updatedAt = (options?.updatedAt || new Date().toISOString()).trim();

  const {
    autoPauseIdleEnabled: _omitLocalAutoPauseIdle,
    autoTrackIdleThresholdSeconds: _omitLocalIdleThreshold,
    autoDisplayTrackingEnabled: _omitLocalAutoTracking,
    desktopIdleWatts: _omitLocalDesktopIdleWatts,
    desktopMaxWatts: _omitLocalDesktopMaxWatts,
    ...syncableSettings
  } = store.settings;

  const payload: WorkspaceBackupPayload = {
    ...store,
    activeTimer: null,
    settings: syncableSettings,
    deviceId,
    updatedAt,
    backupMeta: {
      deviceId,
      updatedAt,
    },
    userStyleProfile: getStoredUserStyleProfile(),
    clientToneMemory: getAllClientReplyHistory(),
    meetingMinutes: getStoredMeetingMinutes(),
    bdtTransactions: getStoredBdtTransactions(),
    bdtDeletedIds: getStoredBdtDeletedIds(),
    processedImapIds: getStoredProcessedImapIds(),
    categoryBudgets: getStoredCategoryBudgets(),
    ...(categoryBudgetsUpdatedAt ? { categoryBudgetsUpdatedAt } : {}),
    dailyWrapUps: getStoredDailyWrapUps(),
    dailyWrapUpDeletedIds: getStoredDailyWrapUpDeletedIds(),
    dailyEnergyLogs: getStoredDailyEnergyLogs(),
    processedAgentIds: getStoredProcessedAgentIds(),
    agentSummaries: getStoredAgentSummaries(),
    agentSummaryDeletedIds: getStoredAgentSummaryDeletedIds(),
    aiInsightReports: getStoredAiInsightReports(),
    aiInsightDeletedIds: getStoredAiInsightDeletedIds(),
    appPreferences: getLocalSyncedAppPreferences(),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Safely restores AI learning, meeting minutes, BDT finance data, and non-secret app preferences
 * from an imported backup JSON (Import JSON / Google Drive restore).
 * If an older backup file does not include these keys, existing local data is preserved.
 * NEVER overwrites local Gmail Address, Gmail App Password, or Google AI Studio API Key.
 */
export function restoreAiMemoryFromBackup(parsed: Record<string, unknown>): void {
  let emailUpdated = false;
  let financeUpdated = false;

  if (parsed.userStyleProfile !== undefined) {
    const sanitizedStyle = sanitizeUserStyleProfile(parsed.userStyleProfile);
    if (sanitizedStyle) {
      saveStoredUserStyleProfile(sanitizedStyle, { silent: true });
      emailUpdated = true;
    }
  }

  if (parsed.clientToneMemory !== undefined) {
    const sanitizedClients = sanitizeClientReplyHistory(parsed.clientToneMemory);
    if (sanitizedClients) {
      saveAllClientReplyHistory(sanitizedClients, { silent: true });
      emailUpdated = true;
    }
  }

  if (parsed.meetingMinutes !== undefined) {
    const sanitizedMinutes = sanitizeMeetingMinutesList(parsed.meetingMinutes);
    if (sanitizedMinutes) {
      saveStoredMeetingMinutesList(sanitizedMinutes, { silent: true });
    }
  }

  if (parsed.bdtDeletedIds !== undefined) {
    const sanitizedDeleted = sanitizeBdtDeletedIds(parsed.bdtDeletedIds);
    if (sanitizedDeleted) {
      saveStoredBdtDeletedIds(sanitizedDeleted, { silent: true });
    }
  }

  if (parsed.bdtTransactions !== undefined) {
    const sanitizedTxs = sanitizeBdtTransactionsList(parsed.bdtTransactions);
    if (sanitizedTxs) {
      saveStoredBdtTransactions(sanitizedTxs, { silent: true });
      financeUpdated = true;
    }
  }

  const rawProcessedEmailIds =
    parsed.processedImapIds !== undefined ? parsed.processedImapIds : parsed.processedEmailIds;
  if (rawProcessedEmailIds !== undefined) {
    const sanitizedIds = sanitizeProcessedImapIds(rawProcessedEmailIds);
    if (sanitizedIds) {
      saveStoredProcessedImapIds(sanitizedIds, { silent: true });
      financeUpdated = true;
    }
  }

  if (parsed.categoryBudgets !== undefined) {
    const sanitizedBudgets = sanitizeCategoryBudgets(parsed.categoryBudgets);
    if (sanitizedBudgets) {
      saveStoredCategoryBudgets(sanitizedBudgets, { silent: true });
      if (typeof parsed.categoryBudgetsUpdatedAt === 'string' && parsed.categoryBudgetsUpdatedAt.trim()) {
        saveStoredCategoryBudgetsUpdatedAt(parsed.categoryBudgetsUpdatedAt.trim());
      }
      financeUpdated = true;
    }
  }

  if (parsed.dailyWrapUpDeletedIds !== undefined) {
    const sanitizedDeletedWrapUps = sanitizeDailyWrapUpDeletedIds(parsed.dailyWrapUpDeletedIds);
    if (sanitizedDeletedWrapUps) {
      saveStoredDailyWrapUpDeletedIds(sanitizedDeletedWrapUps, { silent: true });
    }
  }

  if (parsed.dailyWrapUps !== undefined) {
    const sanitizedWrapUps = sanitizeDailyWrapUpsList(parsed.dailyWrapUps);
    if (sanitizedWrapUps) {
      saveStoredDailyWrapUps(sanitizedWrapUps, { silent: true });
      notifyDailyWrapUpsUpdated();
    }
  }

  if (parsed.dailyEnergyLogs !== undefined) {
    const sanitizedEnergy = sanitizeDailyEnergyLogs(parsed.dailyEnergyLogs);
    if (sanitizedEnergy) {
      saveStoredDailyEnergyLogs(sanitizedEnergy, { silent: true });
      financeUpdated = true;
    }
  }

  let agentInboxUpdated = false;
  if (parsed.agentSummaryDeletedIds !== undefined) {
    const sanitizedDeletedAgent = sanitizeAgentSummaryDeletedIds(parsed.agentSummaryDeletedIds);
    if (sanitizedDeletedAgent) {
      saveStoredAgentSummaryDeletedIds(sanitizedDeletedAgent, { silent: true });
      agentInboxUpdated = true;
    }
  }

  if (parsed.processedAgentIds !== undefined) {
    const sanitizedProcessedAgent = sanitizeProcessedAgentIds(parsed.processedAgentIds);
    if (sanitizedProcessedAgent) {
      saveStoredProcessedAgentIds(sanitizedProcessedAgent, { silent: true });
      agentInboxUpdated = true;
    }
  }

  if (parsed.agentSummaries !== undefined) {
    const sanitizedAgentSummaries = sanitizeAgentSummariesList(parsed.agentSummaries);
    if (sanitizedAgentSummaries) {
      saveStoredAgentSummaries(sanitizedAgentSummaries, { silent: true });
      agentInboxUpdated = true;
    }
  }

  let insightsUpdated = false;
  if (parsed.aiInsightDeletedIds !== undefined) {
    const sanitizedDeletedInsights = sanitizeAiInsightDeletedIds(parsed.aiInsightDeletedIds);
    if (sanitizedDeletedInsights) {
      saveStoredAiInsightDeletedIds(sanitizedDeletedInsights, { silent: true });
      insightsUpdated = true;
    }
  }

  if (parsed.aiInsightReports !== undefined) {
    const sanitizedInsights = sanitizeAiInsightReportsList(parsed.aiInsightReports);
    if (sanitizedInsights) {
      saveStoredAiInsightReports(sanitizedInsights, { silent: true });
      insightsUpdated = true;
    }
  }

  if (parsed.appPreferences !== undefined) {
    const sanitizedPrefs = sanitizeSyncedAppPreferences(parsed.appPreferences);
    if (sanitizedPrefs) {
      const applied = applySyncedAppPreferences(sanitizedPrefs);
      if (applied.emailChanged) emailUpdated = true;
      if (applied.financeChanged) financeUpdated = true;
    }
  }

  if (emailUpdated) {
    notifyEmailUiRefresh();
  }
  if (financeUpdated) {
    notifyFinanceDataUpdated();
    notifyFinanceSettingsUpdated();
  }
  if (agentInboxUpdated) {
    notifyAgentInboxUpdated();
  }
  if (insightsUpdated) {
    notifyAiInsightsUpdated();
  }
}

export function mergeStyleProfiles(
  local: UserStyleProfile,
  remote: UserStyleProfile
): { merged: UserStyleProfile; pulledChanges: number } {
  const exampleMap = new Map<string, FinalizedEmailExample>();
  for (const ex of [...local.recentExamples, ...remote.recentExamples]) {
    const key = ex.text.replace(/\s+/g, ' ').trim();
    if (!key) continue;
    const prev = exampleMap.get(key);
    if (!prev || ex.copiedAt > prev.copiedAt) {
      exampleMap.set(key, ex);
    }
  }
  const mergedExamples = Array.from(exampleMap.values())
    .sort((a, b) => b.copiedAt.localeCompare(a.copiedAt))
    .slice(0, MAX_STYLE_EXAMPLES);

  const localTs = local.updatedAt || local.lastLearnedAt || local.recentExamples[0]?.copiedAt || '';
  const remoteTs =
    remote.updatedAt || remote.lastLearnedAt || remote.recentExamples[0]?.copiedAt || '';

  let chosenRules = local.rules;
  if (remoteTs > localTs) {
    chosenRules = remote.rules;
  } else if (!localTs && remote.rules.length > 0 && local.rules.length === 0) {
    chosenRules = remote.rules;
  } else if (remoteTs === localTs && local.rules.length === 0 && remote.rules.length > 0) {
    chosenRules = remote.rules;
  }

  const chosenLastLearnedAt =
    (remote.lastLearnedAt || '') > (local.lastLearnedAt || '')
      ? remote.lastLearnedAt
      : local.lastLearnedAt;

  const chosenUpdatedAt = remoteTs > localTs ? remoteTs : localTs || undefined;

  const merged: UserStyleProfile = {
    rules: chosenRules,
    recentExamples: mergedExamples,
    totalCopiedCount: Math.max(local.totalCopiedCount, remote.totalCopiedCount),
    lastLearnedAt: chosenLastLearnedAt,
    ...(chosenUpdatedAt ? { updatedAt: chosenUpdatedAt } : {}),
  };

  const changed = JSON.stringify(merged) !== JSON.stringify(local);
  return { merged, pulledChanges: changed ? 1 : 0 };
}

export function mergeClientToneMemory(
  local: Record<string, ClientReplyMemoryItem[]>,
  remote: Record<string, ClientReplyMemoryItem[]>
): { merged: Record<string, ClientReplyMemoryItem[]>; pulledChanges: number } {
  const allClientIds = new Set<string>([...Object.keys(local), ...Object.keys(remote)]);
  const merged: Record<string, ClientReplyMemoryItem[]> = {};
  let pulledChanges = 0;

  for (const clientId of allClientIds) {
    const localItems = local[clientId] || [];
    const remoteItems = remote[clientId] || [];
    const dedupeMap = new Map<string, ClientReplyMemoryItem>();

    for (const item of [...localItems, ...remoteItems]) {
      const key = item.text.replace(/\s+/g, ' ').trim();
      if (!key) continue;
      const prev = dedupeMap.get(key);
      if (!prev || item.copiedAt > prev.copiedAt) {
        dedupeMap.set(key, item);
      }
    }

    const combined = Array.from(dedupeMap.values())
      .sort((a, b) => b.copiedAt.localeCompare(a.copiedAt))
      .slice(0, MAX_CLIENT_HISTORY_PER_CLIENT);

    if (combined.length > 0) {
      merged[clientId] = combined;
      if (JSON.stringify(combined) !== JSON.stringify(localItems)) {
        pulledChanges += 1;
      }
    }
  }

  return { merged, pulledChanges };
}

export function mergeMeetingMinutesLists(
  local: SavedMeetingMinutesRecord[],
  remote: SavedMeetingMinutesRecord[],
  deletedIds?: Record<string, string>
): { merged: SavedMeetingMinutesRecord[]; pulledChanges: number } {
  const localMap = new Map(local.map((item) => [item.id, item]));
  const remoteMap = new Map(remote.map((item) => [item.id, item]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: SavedMeetingMinutesRecord[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);
    const deletedAt = deletedIds?.[id] || '';
    const locTs = loc ? loc.updatedAt || loc.generatedAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.generatedAt || '' : '';
    const newestItemTs = locTs >= remTs ? locTs : remTs;

    if (deletedAt && (!newestItemTs || deletedAt >= newestItemTs)) {
      if (loc) pulledChanges += 1;
      continue;
    }

    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      if (remTs > locTs) {
        merged.push(rem);
        pulledChanges += 1;
      } else {
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return {
    merged: merged.slice(0, MAX_SAVED_MEETING_MINUTES),
    pulledChanges,
  };
}

export function mergeDeletedIdMaps(
  local: Record<string, string>,
  remote: Record<string, string>
): { merged: Record<string, string>; changed: boolean } {
  const merged: Record<string, string> = { ...local };
  let changed = false;
  for (const [k, ts] of Object.entries(remote)) {
    if (!merged[k] || ts > merged[k]) {
      merged[k] = ts;
      changed = true;
    }
  }
  return { merged, changed };
}

function getBdtDeletionTs(tx: BdtTransaction, deletedIds?: Record<string, string>): string {
  if (!deletedIds) return '';
  const byId = deletedIds[tx.id] || '';
  const normTx = normalizeTransactionId(tx.transactionId);
  const byTx = normTx ? deletedIds[`tx:${normTx}`] || '' : '';
  return byId >= byTx ? byId : byTx;
}

export function mergeBdtTransactions(
  local: BdtTransaction[],
  remote: BdtTransaction[],
  deletedIds?: Record<string, string>
): { merged: BdtTransaction[]; pulledChanges: number } {
  const byKey = new Map<string, BdtTransaction>();
  const localTxIds = new Set<string>(
    local.map((t) => normalizeTransactionId(t.transactionId) || t.id)
  );
  let pulledChanges = 0;

  for (const tx of local) {
    const deletedAt = getBdtDeletionTs(tx, deletedIds);
    const ts = tx.updatedAt || tx.createdAt || '';
    if (deletedAt && (!ts || deletedAt >= ts)) {
      pulledChanges += 1;
      continue;
    }
    const key = normalizeTransactionId(tx.transactionId) || tx.id;
    byKey.set(key, tx);
  }

  for (const tx of remote) {
    const deletedAt = getBdtDeletionTs(tx, deletedIds);
    const remTs = tx.updatedAt || tx.createdAt || '';
    if (deletedAt && (!remTs || deletedAt >= remTs)) {
      continue;
    }
    const key = normalizeTransactionId(tx.transactionId) || tx.id;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, tx);
      if (!localTxIds.has(key)) {
        pulledChanges += 1;
      }
    } else {
      const locTs = existing.updatedAt || existing.createdAt || '';
      const locSplitsCount = existing.splits?.length || 0;
      const remSplitsCount = tx.splits?.length || 0;
      const splitsDiffer =
        JSON.stringify(existing.splits || []) !== JSON.stringify(tx.splits || []);

      if (remTs > locTs) {
        byKey.set(key, tx);
        pulledChanges += 1;
      } else if (remTs === locTs && splitsDiffer && remSplitsCount > locSplitsCount) {
        byKey.set(key, tx);
        pulledChanges += 1;
      }
    }
  }

  const merged = Array.from(byKey.values())
    .sort((a, b) => {
      const diff = b.date.localeCompare(a.date);
      if (diff !== 0) return diff;
      return b.createdAt.localeCompare(a.createdAt);
    })
    .slice(0, MAX_BDT_TRANSACTIONS);

  return { merged, pulledChanges };
}

export function mergeProcessedImapIds(
  local: string[],
  remote: string[]
): { merged: string[]; pulledChanges: number } {
  const localSet = new Set(local);
  let pulledChanges = 0;
  for (const id of remote) {
    if (!localSet.has(id)) {
      pulledChanges += 1;
    }
  }
  const merged = Array.from(new Set([...local, ...remote])).slice(-MAX_PROCESSED_IMAP_IDS);
  return { merged, pulledChanges };
}

export function mergeCategoryBudgets(
  local: CategoryBudgets,
  remote: CategoryBudgets,
  localUpdatedAt: string,
  remoteUpdatedAt: string
): { merged: CategoryBudgets; pulledChanges: number; chosenUpdatedAt: string } {
  if (remoteUpdatedAt && remoteUpdatedAt > localUpdatedAt) {
    const changed = JSON.stringify(remote) !== JSON.stringify(local);
    return {
      merged: { ...remote },
      pulledChanges: changed ? 1 : 0,
      chosenUpdatedAt: remoteUpdatedAt,
    };
  }

  const merged: CategoryBudgets = { ...local };
  let pulledChanges = 0;
  for (const [cat, amount] of Object.entries(remote)) {
    if (merged[cat] === undefined && amount > 0) {
      merged[cat] = amount;
      pulledChanges += 1;
    }
  }
  return {
    merged,
    pulledChanges,
    chosenUpdatedAt: localUpdatedAt || remoteUpdatedAt,
  };
}

export function mergeDailyWrapUps(
  local: DailyWrapUpEntry[],
  remote: DailyWrapUpEntry[],
  deletedIds?: Record<string, string>
): { merged: DailyWrapUpEntry[]; pulledChanges: number } {
  const localMap = new Map(local.map((item) => [item.dateKey, item]));
  const remoteMap = new Map(remote.map((item) => [item.dateKey, item]));
  const allKeys = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: DailyWrapUpEntry[] = [];
  let pulledChanges = 0;

  for (const dateKey of allKeys) {
    const loc = localMap.get(dateKey);
    const rem = remoteMap.get(dateKey);
    const deletedAt = deletedIds?.[dateKey] || '';
    const locTs = loc ? loc.updatedAt || loc.savedAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.savedAt || '' : '';
    const newestTs = locTs >= remTs ? locTs : remTs;

    if (deletedAt && (!newestTs || deletedAt >= newestTs)) {
      if (loc) pulledChanges += 1;
      continue;
    }

    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      if (remTs > locTs) {
        merged.push(rem);
        pulledChanges += 1;
      } else {
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  return {
    merged: merged.slice(0, MAX_DAILY_WRAPUPS),
    pulledChanges,
  };
}

export function mergeProcessedAgentIds(
  local: string[],
  remote: string[]
): { merged: string[]; pulledChanges: number } {
  const localSet = new Set(local);
  let pulledChanges = 0;
  for (const id of remote) {
    if (!localSet.has(id)) {
      pulledChanges += 1;
    }
  }
  const merged = Array.from(new Set([...local, ...remote])).slice(-MAX_PROCESSED_AGENT_IDS);
  return { merged, pulledChanges };
}

export function mergeAgentSummaries(
  local: AgentInboxSummary[],
  remote: AgentInboxSummary[],
  deletedIds?: Record<string, string>
): { merged: AgentInboxSummary[]; pulledChanges: number } {
  const localMap = new Map(local.map((s) => [s.id, s]));
  const remoteMap = new Map(remote.map((s) => [s.id, s]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: AgentInboxSummary[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);
    const deletedAt = deletedIds?.[id] || '';
    const locTs = loc ? loc.updatedAt || loc.detectedAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.detectedAt || '' : '';
    const newestTs = locTs >= remTs ? locTs : remTs;

    if (deletedAt && (!newestTs || deletedAt >= newestTs)) {
      if (loc) pulledChanges += 1;
      continue;
    }

    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      if (remTs > locTs) {
        merged.push(rem);
        pulledChanges += 1;
      } else {
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  return {
    merged: merged.slice(0, MAX_AGENT_SUMMARIES),
    pulledChanges,
  };
}

export function mergeAiInsightReports(
  local: AiInsightReport[],
  remote: AiInsightReport[],
  deletedIds?: Record<string, string>
): { merged: AiInsightReport[]; pulledChanges: number } {
  const localMap = new Map(local.map((item) => [item.id, item]));
  const remoteMap = new Map(remote.map((item) => [item.id, item]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: AiInsightReport[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);
    const deletedAt = deletedIds?.[id] || '';
    const locTs = loc ? loc.updatedAt || loc.generatedAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.generatedAt || '' : '';
    const newestTs = locTs >= remTs ? locTs : remTs;

    if (deletedAt && (!newestTs || deletedAt >= newestTs)) {
      if (loc) pulledChanges += 1;
      continue;
    }

    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      if (remTs > locTs) {
        merged.push(rem);
        pulledChanges += 1;
      } else {
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return {
    merged: merged.slice(0, MAX_AI_INSIGHT_REPORTS),
    pulledChanges,
  };
}

/**
 * Two-way smart merge of AI learning, meeting minutes, BDT finance data, and app preferences
 * during Auto Sync / Sync JSON.
 * Never overwrites local data with empty defaults if an older backup lacks these keys.
 * NEVER touches local Gmail Address, Gmail App Password, or Google AI Studio API Key.
 */
export function mergeAiMemoryFromBackup(
  parsed: Record<string, unknown>,
  deletedIds?: Record<string, string>
): { pulledChanges: number } {
  let totalPulled = 0;
  let emailUpdated = false;
  let financeUpdated = false;

  if (parsed.userStyleProfile !== undefined) {
    const remoteStyle = sanitizeUserStyleProfile(parsed.userStyleProfile);
    if (remoteStyle) {
      const localStyle = getStoredUserStyleProfile();
      const { merged, pulledChanges } = mergeStyleProfiles(localStyle, remoteStyle);
      if (pulledChanges > 0) {
        saveStoredUserStyleProfile(merged, { silent: true });
        totalPulled += pulledChanges;
        emailUpdated = true;
      }
    }
  }

  if (parsed.clientToneMemory !== undefined) {
    const remoteClients = sanitizeClientReplyHistory(parsed.clientToneMemory);
    if (remoteClients) {
      const localClients = getAllClientReplyHistory();
      const { merged, pulledChanges } = mergeClientToneMemory(localClients, remoteClients);
      if (pulledChanges > 0) {
        saveAllClientReplyHistory(merged, { silent: true });
        totalPulled += pulledChanges;
        emailUpdated = true;
      }
    }
  }

  if (parsed.meetingMinutes !== undefined) {
    const remoteMinutes = sanitizeMeetingMinutesList(parsed.meetingMinutes);
    if (remoteMinutes) {
      const localMinutes = getStoredMeetingMinutes();
      const { merged, pulledChanges } = mergeMeetingMinutesLists(
        localMinutes,
        remoteMinutes,
        deletedIds
      );
      if (pulledChanges > 0) {
        saveStoredMeetingMinutesList(merged, { silent: true });
        totalPulled += pulledChanges;
      }
    }
  }

  // Merge BDT deletion tombstones first so deleted BDT transactions stay deleted across devices
  const localBdtDeleted = getStoredBdtDeletedIds();
  const remoteBdtDeleted =
    parsed.bdtDeletedIds !== undefined
      ? sanitizeBdtDeletedIds(parsed.bdtDeletedIds) || {}
      : {};
  const mergedBdtDeletedRes = mergeDeletedIdMaps(localBdtDeleted, remoteBdtDeleted);
  if (mergedBdtDeletedRes.changed) {
    saveStoredBdtDeletedIds(mergedBdtDeletedRes.merged, { silent: true });
  }
  const combinedBdtDeletedIds: Record<string, string> = {
    ...(deletedIds || {}),
    ...mergedBdtDeletedRes.merged,
  };

  if (parsed.bdtTransactions !== undefined) {
    const remoteTxs = sanitizeBdtTransactionsList(parsed.bdtTransactions);
    if (remoteTxs) {
      const localTxs = getStoredBdtTransactions();
      const { merged, pulledChanges } = mergeBdtTransactions(
        localTxs,
        remoteTxs,
        combinedBdtDeletedIds
      );
      if (pulledChanges > 0) {
        saveStoredBdtTransactions(merged, { silent: true });
        totalPulled += pulledChanges;
        financeUpdated = true;
      }
    }
  }

  const rawProcessedMergeIds =
    parsed.processedImapIds !== undefined ? parsed.processedImapIds : parsed.processedEmailIds;
  if (rawProcessedMergeIds !== undefined) {
    const remoteIds = sanitizeProcessedImapIds(rawProcessedMergeIds);
    if (remoteIds) {
      const localIds = getStoredProcessedImapIds();
      const { merged, pulledChanges } = mergeProcessedImapIds(localIds, remoteIds);
      if (pulledChanges > 0) {
        saveStoredProcessedImapIds(merged, { silent: true });
        totalPulled += pulledChanges;
      }
    }
  }

  if (parsed.categoryBudgets !== undefined) {
    const remoteBudgets = sanitizeCategoryBudgets(parsed.categoryBudgets);
    if (remoteBudgets) {
      const localBudgets = getStoredCategoryBudgets();
      const localBudgetsTs = getStoredCategoryBudgetsUpdatedAt();
      const remoteBudgetsTs =
        typeof parsed.categoryBudgetsUpdatedAt === 'string'
          ? parsed.categoryBudgetsUpdatedAt.trim()
          : '';
      const { merged, pulledChanges, chosenUpdatedAt } = mergeCategoryBudgets(
        localBudgets,
        remoteBudgets,
        localBudgetsTs,
        remoteBudgetsTs
      );
      if (pulledChanges > 0) {
        saveStoredCategoryBudgets(merged, { silent: true });
        if (chosenUpdatedAt) saveStoredCategoryBudgetsUpdatedAt(chosenUpdatedAt);
        totalPulled += pulledChanges;
        financeUpdated = true;
      }
    }
  }

  // Merge Daily Wrap-Up Journal entries & deletion tombstones
  const localWrapUpDeleted = getStoredDailyWrapUpDeletedIds();
  const remoteWrapUpDeleted =
    parsed.dailyWrapUpDeletedIds !== undefined
      ? sanitizeDailyWrapUpDeletedIds(parsed.dailyWrapUpDeletedIds) || {}
      : {};
  const mergedWrapUpDeletedRes = mergeDeletedIdMaps(localWrapUpDeleted, remoteWrapUpDeleted);
  if (mergedWrapUpDeletedRes.changed) {
    saveStoredDailyWrapUpDeletedIds(mergedWrapUpDeletedRes.merged, { silent: true });
  }

  if (parsed.dailyWrapUps !== undefined) {
    const remoteWrapUps = sanitizeDailyWrapUpsList(parsed.dailyWrapUps);
    if (remoteWrapUps) {
      const localWrapUps = getStoredDailyWrapUps();
      const { merged, pulledChanges } = mergeDailyWrapUps(
        localWrapUps,
        remoteWrapUps,
        mergedWrapUpDeletedRes.merged
      );
      if (pulledChanges > 0) {
        saveStoredDailyWrapUps(merged, { silent: true });
        totalPulled += pulledChanges;
      }
    }
  }

  // Merge per-device Daily Energy Logs keyed by dateKey + deviceId
  if (parsed.dailyEnergyLogs !== undefined) {
    const remoteEnergy = sanitizeDailyEnergyLogs(parsed.dailyEnergyLogs);
    if (remoteEnergy) {
      const localEnergy = getStoredDailyEnergyLogs();
      const { merged, pulledChanges } = mergeDailyEnergyLogs(localEnergy, remoteEnergy);
      if (pulledChanges > 0) {
        saveStoredDailyEnergyLogs(merged, { silent: true });
        totalPulled += pulledChanges;
      }
    }
  }

  // Merge unified Agent Inbox processed thread hashes, summaries & deletion tombstones
  let agentInboxUpdated = false;
  const localAgentDeleted = getStoredAgentSummaryDeletedIds();
  const remoteAgentDeleted =
    parsed.agentSummaryDeletedIds !== undefined
      ? sanitizeAgentSummaryDeletedIds(parsed.agentSummaryDeletedIds) || {}
      : {};
  const mergedAgentDeletedRes = mergeDeletedIdMaps(localAgentDeleted, remoteAgentDeleted);
  if (mergedAgentDeletedRes.changed) {
    saveStoredAgentSummaryDeletedIds(mergedAgentDeletedRes.merged, { silent: true });
    agentInboxUpdated = true;
  }

  if (parsed.processedAgentIds !== undefined) {
    const remoteAgentIds = sanitizeProcessedAgentIds(parsed.processedAgentIds);
    if (remoteAgentIds) {
      const localAgentIds = getStoredProcessedAgentIds();
      const { merged, pulledChanges } = mergeProcessedAgentIds(localAgentIds, remoteAgentIds);
      if (pulledChanges > 0) {
        saveStoredProcessedAgentIds(merged, { silent: true });
        totalPulled += pulledChanges;
        agentInboxUpdated = true;
      }
    }
  }

  if (parsed.agentSummaries !== undefined) {
    const remoteSummaries = sanitizeAgentSummariesList(parsed.agentSummaries);
    if (remoteSummaries) {
      const localSummaries = getStoredAgentSummaries();
      const { merged, pulledChanges } = mergeAgentSummaries(
        localSummaries,
        remoteSummaries,
        mergedAgentDeletedRes.merged
      );
      if (pulledChanges > 0) {
        saveStoredAgentSummaries(merged, { silent: true });
        totalPulled += pulledChanges;
        agentInboxUpdated = true;
      }
    }
  }

  // Merge saved AI Insight Reports & deletion tombstones
  let insightsUpdated = false;
  const localInsightDeleted = getStoredAiInsightDeletedIds();
  const remoteInsightDeleted =
    parsed.aiInsightDeletedIds !== undefined
      ? sanitizeAiInsightDeletedIds(parsed.aiInsightDeletedIds) || {}
      : {};
  const mergedInsightDeletedRes = mergeDeletedIdMaps(localInsightDeleted, remoteInsightDeleted);
  if (mergedInsightDeletedRes.changed) {
    saveStoredAiInsightDeletedIds(mergedInsightDeletedRes.merged, { silent: true });
    insightsUpdated = true;
  }

  if (parsed.aiInsightReports !== undefined) {
    const remoteInsights = sanitizeAiInsightReportsList(parsed.aiInsightReports);
    if (remoteInsights) {
      const localInsights = getStoredAiInsightReports();
      const { merged, pulledChanges } = mergeAiInsightReports(
        localInsights,
        remoteInsights,
        mergedInsightDeletedRes.merged
      );
      if (pulledChanges > 0) {
        saveStoredAiInsightReports(merged, { silent: true });
        totalPulled += pulledChanges;
        insightsUpdated = true;
      }
    }
  }

  if (parsed.appPreferences !== undefined) {
    const remotePrefs = sanitizeSyncedAppPreferences(parsed.appPreferences);
    if (remotePrefs) {
      const localTs = getStoredAppPreferencesUpdatedAt();
      const remoteTs = remotePrefs.updatedAt || '';

      if (remoteTs && remoteTs > localTs) {
        const applied = applySyncedAppPreferences(remotePrefs);
        if (applied.emailChanged) emailUpdated = true;
        if (applied.financeChanged) financeUpdated = true;
        totalPulled += 1;
      } else if (remotePrefs.lastBankEmailSyncAt) {
        // Always pull newer lastBankEmailSyncAt even if other preferences didn't change
        const localLast = getLastBankEmailSyncAt() || '';
        if (remotePrefs.lastBankEmailSyncAt > localLast) {
          saveLastBankEmailSyncAt(remotePrefs.lastBankEmailSyncAt, { silent: true });
          financeUpdated = true;
          totalPulled += 1;
        }
      }
    }
  }

  if (emailUpdated) {
    notifyEmailUiRefresh();
  }
  if (financeUpdated) {
    notifyFinanceDataUpdated();
    notifyFinanceSettingsUpdated();
  }
  if (agentInboxUpdated) {
    notifyAgentInboxUpdated();
  }
  if (insightsUpdated) {
    notifyAiInsightsUpdated();
  }

  return { pulledChanges: totalPulled };
}
