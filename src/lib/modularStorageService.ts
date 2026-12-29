import type {
  Client,
  DailyEnergyLog,
  DailyWrapUpEntry,
  Project,
  SavedMeetingMinutesRecord,
  Task,
  TimeEntry,
  UserSettings,
  WeeklyReportSnapshot,
  WorkspaceStoreData,
} from '../types/models';
import {
  applySyncedAppPreferences,
  getLocalSyncedAppPreferences,
  mergeAgentSummaries,
  mergeAiInsightReports,
  mergeBdtTransactions,
  mergeCategoryBudgets,
  mergeClientToneMemory,
  mergeDailyWrapUps,
  mergeDeletedIdMaps,
  mergeMeetingMinutesLists,
  mergeProcessedAgentIds,
  mergeProcessedImapIds,
  mergeStyleProfiles,
  sanitizeSyncedAppPreferences,
  type SyncedAppPreferences,
} from './aiBackupSync';
import {
  getStoredAgentSummaries,
  getStoredAgentSummaryDeletedIds,
  getStoredProcessedAgentIds,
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
  getStoredAiInsightDeletedIds,
  getStoredAiInsightReports,
  notifyAiInsightsUpdated,
  sanitizeAiInsightDeletedIds,
  sanitizeAiInsightReportsList,
  saveStoredAiInsightDeletedIds,
  saveStoredAiInsightReports,
  type AiInsightReport,
} from './aiInsightsService';
import {
  getCurrentDeviceId,
  getStoredDailyEnergyLogs,
  mergeDailyEnergyLogs,
  sanitizeDailyEnergyLogs,
  saveStoredDailyEnergyLogs,
} from './energyService';
import {
  getLastBankEmailSyncAt,
  getStoredBdtDeletedIds,
  getStoredBdtTransactions,
  getStoredCategoryBudgets,
  getStoredCategoryBudgetsUpdatedAt,
  getStoredProcessedImapIds,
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
  getAllClientReplyHistory,
  getStoredAppPreferencesUpdatedAt,
  getStoredUserStyleProfile,
  sanitizeClientReplyHistory,
  sanitizeUserStyleProfile,
  saveAllClientReplyHistory,
  saveStoredUserStyleProfile,
  type ClientReplyMemoryItem,
  type UserStyleProfile,
} from './geminiEmailService';
import {
  getStoredMeetingMinutes,
  sanitizeMeetingMinutesList,
  saveStoredMeetingMinutesList,
} from './geminiMeetingService';
import {
  cleanActivityMetrics,
  cleanDeletedIds,
  mergeWorkspaceStores,
  normalizeWorkspaceData,
} from './localStorageService';
import {
  getStoredDailyWrapUpDeletedIds,
  getStoredDailyWrapUps,
  notifyDailyWrapUpsUpdated,
  sanitizeDailyWrapUpDeletedIds,
  sanitizeDailyWrapUpsList,
  saveStoredDailyWrapUpDeletedIds,
  saveStoredDailyWrapUps,
} from './productivityUtils';
import {
  getStoredQuoteDrafts,
  MAX_SAVED_QUOTE_DRAFTS,
  saveStoredQuoteDrafts,
  type SavedQuoteDraft,
} from './quoteEstimatorService';
import {
  getScratchpadDeletedIds,
  getStoredScratchpadNotes,
  MAX_SCRATCHPAD_NOTES,
  notifyScratchpadUpdated,
  sanitizeScratchpadNote,
  saveScratchpadDeletedIds,
  saveStoredScratchpadNotes,
  type ScratchpadNote,
} from './scratchpadService';
import {
  getStoredAiInstructorHistory,
  MAX_AI_INSTRUCTOR_HISTORY,
  notifyAiInstructorUpdated,
  sanitizeAiInstructorHistoryItem,
  saveStoredAiInstructorHistory,
  type AiInstructorHistoryItem,
} from './aiInstructorService';

const PROCESSED_AGENT_ID_DATES_KEY = 'cadence_processed_agent_id_dates_v1';
const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

export type SyncableSettings = Omit<
  UserSettings,
  | 'autoPauseIdleEnabled'
  | 'autoTrackIdleThresholdSeconds'
  | 'autoDisplayTrackingEnabled'
  | 'desktopIdleWatts'
  | 'desktopMaxWatts'
>;

export interface CoreStateFile {
  schemaVersion: 2;
  module: 'core-state';
  deviceId: string;
  updatedAt: string;
  settings: SyncableSettings;
  clients: Client[];
  projects: Project[];
  tasks: Task[];
  weeklySnapshots: WeeklyReportSnapshot[];
  deletedIds: Record<string, string>;
  userStyleProfile: UserStyleProfile;
  clientToneMemory: Record<string, ClientReplyMemoryItem[]>;
  processedAgentIds: string[];
  processedAgentIdDates: Record<string, string>;
  agentSummaries: AgentInboxSummary[];
  agentSummaryDeletedIds: Record<string, string>;
  processedImapIds: string[];
  categoryBudgets: CategoryBudgets;
  categoryBudgetsUpdatedAt?: string;
  bdtDeletedIds: Record<string, string>;
  dailyWrapUpDeletedIds: Record<string, string>;
  aiInsightDeletedIds: Record<string, string>;
  appPreferences: SyncedAppPreferences;
  scratchpadNotes?: ScratchpadNote[];
  scratchpadDeletedIds?: Record<string, string>;
  quoteDrafts?: SavedQuoteDraft[];
  aiInstructorHistory?: AiInstructorHistoryItem[];
}

export interface MonthlyLogFile {
  schemaVersion: 2;
  module: 'monthly-logs';
  month: string; // YYYY-MM
  deviceId: string;
  updatedAt: string;
  timeLogs: TimeEntry[];
  bdtTransactions: BdtTransaction[];
  dailyWrapUps: DailyWrapUpEntry[];
  dailyEnergyLogs: DailyEnergyLog[];
}

export interface AiHistoryYearFile {
  schemaVersion: 2;
  module: 'ai-history';
  year: string; // YYYY
  deviceId: string;
  updatedAt: string;
  aiInsightReports: AiInsightReport[];
  meetingMinutes: SavedMeetingMinutesRecord[];
}

export interface CadenceModularBundle {
  format: 'cadence-modular-bundle';
  schemaVersion: 2;
  exportedAt: string;
  deviceId: string;
  coreState: CoreStateFile;
  monthlyLogs: Record<string, MonthlyLogFile>;
  aiHistory: Record<string, AiHistoryYearFile>;
}

export interface ModularStorageBreakdown {
  source: 'disk' | 'local';
  currentMonth: string;
  coreBytes: number;
  currentMonthBytes: number;
  totalMonthlyBytes: number;
  monthlyFileCount: number;
  totalAiHistoryBytes: number;
  aiHistoryFileCount: number;
  captureFileCount: number;
  captureBytes: number;
  hasModularCore: boolean;
  hasMigratedLegacy: boolean;
}

export function getCurrentMonthKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getCurrentYearKey(date: Date = new Date()): string {
  return String(date.getFullYear());
}

export function extractMonthKey(raw?: string | null, fallback?: string): string {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^(\d{4}-\d{2})/);
  if (match && match[1]) return match[1];
  return fallback || getCurrentMonthKey();
}

export function extractYearKey(raw?: string | null, fallback?: string): string {
  const trimmed = String(raw || '').trim();
  const match = trimmed.match(/^(\d{4})/);
  if (match && match[1]) return match[1];
  return fallback || getCurrentYearKey();
}

function getStoredProcessedAgentIdDates(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(PROCESSED_AGENT_ID_DATES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
        out[k.trim()] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveStoredProcessedAgentIdDates(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(PROCESSED_AGENT_ID_DATES_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Keeps processedAgentIds trimmed to the last 60 days so core-state.json stays compact under ~100 KB.
 */
export function trimProcessedAgentIdsToLast60Days(
  ids: string[],
  existingDates?: Record<string, string>,
  nowMs: number = Date.now()
): { ids: string[]; dates: Record<string, string> } {
  const cutoffMs = nowMs - SIXTY_DAYS_MS;
  const nowIso = new Date(nowMs).toISOString();
  const dateMap: Record<string, string> = { ...(existingDates || getStoredProcessedAgentIdDates()) };
  const kept: string[] = [];
  const keptDates: Record<string, string> = {};
  const seen = new Set<string>();

  for (const rawId of ids) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const seenAt = dateMap[id] || nowIso;
    const ts = Date.parse(seenAt);
    if (!Number.isNaN(ts) && ts < cutoffMs) {
      continue;
    }
    kept.push(id);
    keptDates[id] = seenAt;
  }

  // Cap defensively at 1500 recent IDs even within 60 days
  const trimmedIds = kept.slice(-1500);
  const trimmedDates: Record<string, string> = {};
  for (const id of trimmedIds) {
    trimmedDates[id] = keptDates[id] || nowIso;
  }
  return { ids: trimmedIds, dates: trimmedDates };
}

function notifyEmailUiRefresh(): void {
  try {
    window.dispatchEvent(new Event('cadence:email-settings-updated'));
  } catch {
    // Ignore non-DOM environment errors
  }
}

/**
 * Builds lightweight CadenceData/core-state.json (Clients, active & archived Projects,
 * To-Dos, weeklySnapshots, userStyleProfile, clientToneMemory, 60-day trimmed processedAgentIds,
 * budgets, tombstones, and syncable settings — NO time-series logs or base64 images).
 */
export function buildCoreStateFile(
  store: WorkspaceStoreData,
  options?: { updatedAt?: string; deviceId?: string }
): CoreStateFile {
  const deviceId = (options?.deviceId || getCurrentDeviceId()).trim();
  const updatedAt = (options?.updatedAt || new Date().toISOString()).trim();
  const categoryBudgetsUpdatedAt = getStoredCategoryBudgetsUpdatedAt();

  const {
    autoPauseIdleEnabled: _omitAutoPauseIdle,
    autoTrackIdleThresholdSeconds: _omitIdleThreshold,
    autoDisplayTrackingEnabled: _omitAutoDisplay,
    desktopIdleWatts: _omitIdleWatts,
    desktopMaxWatts: _omitMaxWatts,
    ...syncableSettings
  } = store.settings;

  const trimmedAgent = trimProcessedAgentIdsToLast60Days(getStoredProcessedAgentIds());
  saveStoredProcessedAgentIdDates(trimmedAgent.dates);

  return {
    schemaVersion: 2,
    module: 'core-state',
    deviceId,
    updatedAt,
    settings: syncableSettings,
    clients: store.clients,
    projects: store.projects,
    tasks: store.tasks,
    weeklySnapshots: store.weeklySnapshots,
    deletedIds: cleanDeletedIds(store.deletedIds),
    userStyleProfile: getStoredUserStyleProfile(),
    clientToneMemory: getAllClientReplyHistory(),
    processedAgentIds: trimmedAgent.ids,
    processedAgentIdDates: trimmedAgent.dates,
    agentSummaries: getStoredAgentSummaries(),
    agentSummaryDeletedIds: getStoredAgentSummaryDeletedIds(),
    processedImapIds: getStoredProcessedImapIds(),
    categoryBudgets: getStoredCategoryBudgets(),
    ...(categoryBudgetsUpdatedAt ? { categoryBudgetsUpdatedAt } : {}),
    bdtDeletedIds: getStoredBdtDeletedIds(),
    dailyWrapUpDeletedIds: getStoredDailyWrapUpDeletedIds(),
    aiInsightDeletedIds: getStoredAiInsightDeletedIds(),
    appPreferences: getLocalSyncedAppPreferences(),
    scratchpadNotes: getStoredScratchpadNotes(),
    scratchpadDeletedIds: getScratchpadDeletedIds(),
    quoteDrafts: getStoredQuoteDrafts(),
    aiInstructorHistory: getStoredAiInstructorHistory(),
  };
}

/**
 * Builds a single monthly partition file CadenceData/monthly-logs/logs-YYYY-MM.json
 * containing ONLY records belonging to `monthKey`.
 */
export function buildMonthlyLogFileForMonth(
  store: WorkspaceStoreData,
  monthKey: string,
  options?: {
    updatedAt?: string;
    deviceId?: string;
    bdtTransactions?: BdtTransaction[];
    dailyWrapUps?: DailyWrapUpEntry[];
    dailyEnergyLogs?: DailyEnergyLog[];
  }
): MonthlyLogFile {
  const cleanMonth = extractMonthKey(monthKey);
  const deviceId = (options?.deviceId || getCurrentDeviceId()).trim();
  const updatedAt = (options?.updatedAt || new Date().toISOString()).trim();

  const allBdt = options?.bdtTransactions ?? getStoredBdtTransactions();
  const allWrapUps = options?.dailyWrapUps ?? getStoredDailyWrapUps();
  const allEnergy = options?.dailyEnergyLogs ?? getStoredDailyEnergyLogs();

  const timeLogs = store.timeEntries
    .filter((entry) => extractMonthKey(entry.dateKey || entry.startTime) === cleanMonth)
    .sort((a, b) => b.startTime.localeCompare(a.startTime));

  const bdtTransactions = allBdt
    .filter((tx) => extractMonthKey(tx.date || tx.createdAt) === cleanMonth)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const dailyWrapUps = allWrapUps
    .filter((w) => extractMonthKey(w.dateKey) === cleanMonth)
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  const dailyEnergyLogs = allEnergy
    .filter((e) => extractMonthKey(e.dateKey) === cleanMonth)
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  return {
    schemaVersion: 2,
    module: 'monthly-logs',
    month: cleanMonth,
    deviceId,
    updatedAt,
    timeLogs,
    bdtTransactions,
    dailyWrapUps,
    dailyEnergyLogs,
  };
}

/**
 * Collects every YYYY-MM key present across time entries, BDT transactions, wrap-ups, and energy logs.
 */
export function collectAllPresentMonthKeys(
  store: WorkspaceStoreData,
  extra?: {
    bdtTransactions?: BdtTransaction[];
    dailyWrapUps?: DailyWrapUpEntry[];
    dailyEnergyLogs?: DailyEnergyLog[];
    includeCurrentMonth?: boolean;
  }
): string[] {
  const months = new Set<string>();
  if (extra?.includeCurrentMonth) {
    months.add(getCurrentMonthKey());
  }
  for (const e of store.timeEntries) {
    months.add(extractMonthKey(e.dateKey || e.startTime));
  }
  for (const tx of extra?.bdtTransactions ?? getStoredBdtTransactions()) {
    months.add(extractMonthKey(tx.date || tx.createdAt));
  }
  for (const w of extra?.dailyWrapUps ?? getStoredDailyWrapUps()) {
    months.add(extractMonthKey(w.dateKey));
  }
  for (const en of extra?.dailyEnergyLogs ?? getStoredDailyEnergyLogs()) {
    months.add(extractMonthKey(en.dateKey));
  }
  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

export function partitionAllMonthlyLogs(
  store: WorkspaceStoreData,
  options?: {
    updatedAt?: string;
    deviceId?: string;
    bdtTransactions?: BdtTransaction[];
    dailyWrapUps?: DailyWrapUpEntry[];
    dailyEnergyLogs?: DailyEnergyLog[];
    includeCurrentMonth?: boolean;
  }
): Record<string, MonthlyLogFile> {
  const allBdt = options?.bdtTransactions ?? getStoredBdtTransactions();
  const allWrapUps = options?.dailyWrapUps ?? getStoredDailyWrapUps();
  const allEnergy = options?.dailyEnergyLogs ?? getStoredDailyEnergyLogs();
  const keys = collectAllPresentMonthKeys(store, {
    bdtTransactions: allBdt,
    dailyWrapUps: allWrapUps,
    dailyEnergyLogs: allEnergy,
    includeCurrentMonth: options?.includeCurrentMonth,
  });

  const out: Record<string, MonthlyLogFile> = {};
  for (const monthKey of keys) {
    out[monthKey] = buildMonthlyLogFileForMonth(store, monthKey, {
      updatedAt: options?.updatedAt,
      deviceId: options?.deviceId,
      bdtTransactions: allBdt,
      dailyWrapUps: allWrapUps,
      dailyEnergyLogs: allEnergy,
    });
  }
  return out;
}

/**
 * Builds a single yearly AI history file CadenceData/ai-history/insights-YYYY.json.
 */
export function buildAiHistoryFileForYear(
  yearKey: string,
  options?: {
    updatedAt?: string;
    deviceId?: string;
    aiInsightReports?: AiInsightReport[];
    meetingMinutes?: SavedMeetingMinutesRecord[];
  }
): AiHistoryYearFile {
  const cleanYear = extractYearKey(yearKey);
  const deviceId = (options?.deviceId || getCurrentDeviceId()).trim();
  const updatedAt = (options?.updatedAt || new Date().toISOString()).trim();

  const allReports = options?.aiInsightReports ?? getStoredAiInsightReports();
  const allMinutes = options?.meetingMinutes ?? getStoredMeetingMinutes();

  const aiInsightReports = allReports
    .filter((r) => extractYearKey(r.generatedAt || r.periodEndKey || r.updatedAt) === cleanYear)
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));

  const meetingMinutes = allMinutes
    .filter((m) => extractYearKey(m.generatedAt || m.updatedAt) === cleanYear)
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));

  return {
    schemaVersion: 2,
    module: 'ai-history',
    year: cleanYear,
    deviceId,
    updatedAt,
    aiInsightReports,
    meetingMinutes,
  };
}

export function collectAllPresentAiYearKeys(extra?: {
  aiInsightReports?: AiInsightReport[];
  meetingMinutes?: SavedMeetingMinutesRecord[];
  includeCurrentYear?: boolean;
}): string[] {
  const years = new Set<string>();
  if (extra?.includeCurrentYear) {
    years.add(getCurrentYearKey());
  }
  for (const r of extra?.aiInsightReports ?? getStoredAiInsightReports()) {
    years.add(extractYearKey(r.generatedAt || r.periodEndKey || r.updatedAt));
  }
  for (const m of extra?.meetingMinutes ?? getStoredMeetingMinutes()) {
    years.add(extractYearKey(m.generatedAt || m.updatedAt));
  }
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

export function partitionAllAiHistoryByYear(options?: {
  updatedAt?: string;
  deviceId?: string;
  aiInsightReports?: AiInsightReport[];
  meetingMinutes?: SavedMeetingMinutesRecord[];
  includeCurrentYear?: boolean;
}): Record<string, AiHistoryYearFile> {
  const allReports = options?.aiInsightReports ?? getStoredAiInsightReports();
  const allMinutes = options?.meetingMinutes ?? getStoredMeetingMinutes();
  const years = collectAllPresentAiYearKeys({
    aiInsightReports: allReports,
    meetingMinutes: allMinutes,
    includeCurrentYear: options?.includeCurrentYear,
  });

  const out: Record<string, AiHistoryYearFile> = {};
  for (const y of years) {
    out[y] = buildAiHistoryFileForYear(y, {
      updatedAt: options?.updatedAt,
      deviceId: options?.deviceId,
      aiInsightReports: allReports,
      meetingMinutes: allMinutes,
    });
  }
  return out;
}

/**
 * Strips volatile sync metadata when comparing two modular files for content equivalence.
 */
function stripCoreVolatile(raw: Record<string, unknown>): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...raw };
  delete clone.deviceId;
  delete clone.updatedAt;
  delete clone.processedAgentIdDates;
  if (clone.settings && typeof clone.settings === 'object' && !Array.isArray(clone.settings)) {
    const s = { ...(clone.settings as Record<string, unknown>) };
    delete s.jsonBackupPath;
    delete s.jsonBackupFileName;
    delete s.jsonAutoSyncEnabled;
    delete s.autoPauseIdleEnabled;
    delete s.autoTrackIdleThresholdSeconds;
    delete s.autoDisplayTrackingEnabled;
    delete s.desktopIdleWatts;
    delete s.desktopMaxWatts;
    clone.settings = s;
  }
  return clone;
}

export function areCoreStateJsonsEquivalent(jsonA: string, jsonB: string): boolean {
  if (jsonA === jsonB) return true;
  try {
    const a = JSON.parse(jsonA) as Record<string, unknown>;
    const b = JSON.parse(jsonB) as Record<string, unknown>;
    return JSON.stringify(stripCoreVolatile(a)) === JSON.stringify(stripCoreVolatile(b));
  } catch {
    return false;
  }
}

export function areMonthlyLogJsonsEquivalent(jsonA: string, jsonB: string): boolean {
  if (jsonA === jsonB) return true;
  try {
    const a = { ...(JSON.parse(jsonA) as Record<string, unknown>) };
    const b = { ...(JSON.parse(jsonB) as Record<string, unknown>) };
    delete a.deviceId;
    delete a.updatedAt;
    delete b.deviceId;
    delete b.updatedAt;
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function areAiHistoryJsonsEquivalent(jsonA: string, jsonB: string): boolean {
  if (jsonA === jsonB) return true;
  try {
    const a = { ...(JSON.parse(jsonA) as Record<string, unknown>) };
    const b = { ...(JSON.parse(jsonB) as Record<string, unknown>) };
    delete a.deviceId;
    delete a.updatedAt;
    delete b.deviceId;
    delete b.updatedAt;
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * Merges a remote CadenceData/core-state.json into the local workspace store & AI core memory.
 * Leaves `localStore.timeEntries` untouched (those live in monthly-logs).
 */
export function mergeCoreStateIntoLocal(
  localStore: WorkspaceStoreData,
  remoteRaw: Partial<CoreStateFile> & Record<string, unknown>
): { mergedStore: WorkspaceStoreData; pulledChanges: number; storeChanged: boolean } {
  // Pass localStore.timeEntries on remote stub so mergeWorkspaceStores never touches timeEntries here
  const remoteStub: Partial<WorkspaceStoreData> = {
    version: 2,
    settings: remoteRaw.settings as UserSettings | undefined,
    clients: Array.isArray(remoteRaw.clients) ? (remoteRaw.clients as Client[]) : [],
    projects: Array.isArray(remoteRaw.projects) ? (remoteRaw.projects as Project[]) : [],
    tasks: Array.isArray(remoteRaw.tasks) ? (remoteRaw.tasks as Task[]) : [],
    weeklySnapshots: Array.isArray(remoteRaw.weeklySnapshots)
      ? (remoteRaw.weeklySnapshots as WeeklyReportSnapshot[])
      : [],
    deletedIds:
      remoteRaw.deletedIds && typeof remoteRaw.deletedIds === 'object'
        ? (remoteRaw.deletedIds as Record<string, string>)
        : {},
    timeEntries: [],
    activeTimer: null,
  };

  // Merge store entities without touching timeEntries (we preserve localStore.timeEntries intact,
  // while still honoring newly pulled deletedIds for timeEntries)
  const localWithoutEntries: WorkspaceStoreData = {
    ...localStore,
    timeEntries: [],
  };
  const storeMerge = mergeWorkspaceStores(localWithoutEntries, remoteStub);
  const mergedDeletedIds = storeMerge.merged.deletedIds || {};

  // Apply any newly merged deletion tombstones to local timeEntries
  const survivingEntries = localStore.timeEntries.filter((entry) => {
    const deletedAt = mergedDeletedIds[entry.id] || '';
    const entryTs = entry.updatedAt || entry.createdAt || '';
    return !(deletedAt && (!entryTs || deletedAt >= entryTs));
  });
  const deletedLocalEntryCount = localStore.timeEntries.length - survivingEntries.length;

  const mergedStore: WorkspaceStoreData = {
    ...storeMerge.merged,
    timeEntries: survivingEntries,
    activeTimer: localStore.activeTimer,
  };

  let pulledChanges = storeMerge.pulledChanges + deletedLocalEntryCount;
  let emailUpdated = false;
  let financeUpdated = false;
  let agentInboxUpdated = false;
  let insightsUpdated = false;

  if (remoteRaw.userStyleProfile !== undefined) {
    const remoteStyle = sanitizeUserStyleProfile(remoteRaw.userStyleProfile);
    if (remoteStyle) {
      const { merged, pulledChanges: p } = mergeStyleProfiles(
        getStoredUserStyleProfile(),
        remoteStyle
      );
      if (p > 0) {
        saveStoredUserStyleProfile(merged, { silent: true });
        pulledChanges += p;
        emailUpdated = true;
      }
    }
  }

  if (remoteRaw.clientToneMemory !== undefined) {
    const remoteClients = sanitizeClientReplyHistory(remoteRaw.clientToneMemory);
    if (remoteClients) {
      const { merged, pulledChanges: p } = mergeClientToneMemory(
        getAllClientReplyHistory(),
        remoteClients
      );
      if (p > 0) {
        saveAllClientReplyHistory(merged, { silent: true });
        pulledChanges += p;
        emailUpdated = true;
      }
    }
  }

  // Merge deletion tombstone maps stored in core-state.json
  if (remoteRaw.bdtDeletedIds !== undefined) {
    const remoteDel = sanitizeBdtDeletedIds(remoteRaw.bdtDeletedIds) || {};
    const res = mergeDeletedIdMaps(getStoredBdtDeletedIds(), remoteDel);
    if (res.changed) {
      saveStoredBdtDeletedIds(res.merged, { silent: true });
      financeUpdated = true;
    }
  }

  if (remoteRaw.dailyWrapUpDeletedIds !== undefined) {
    const remoteDel = sanitizeDailyWrapUpDeletedIds(remoteRaw.dailyWrapUpDeletedIds) || {};
    const res = mergeDeletedIdMaps(getStoredDailyWrapUpDeletedIds(), remoteDel);
    if (res.changed) {
      saveStoredDailyWrapUpDeletedIds(res.merged, { silent: true });
    }
  }

  if (remoteRaw.aiInsightDeletedIds !== undefined) {
    const remoteDel = sanitizeAiInsightDeletedIds(remoteRaw.aiInsightDeletedIds) || {};
    const res = mergeDeletedIdMaps(getStoredAiInsightDeletedIds(), remoteDel);
    if (res.changed) {
      saveStoredAiInsightDeletedIds(res.merged, { silent: true });
      insightsUpdated = true;
    }
  }

  const localAgentDel = getStoredAgentSummaryDeletedIds();
  const remoteAgentDel =
    remoteRaw.agentSummaryDeletedIds !== undefined
      ? sanitizeAgentSummaryDeletedIds(remoteRaw.agentSummaryDeletedIds) || {}
      : {};
  const mergedAgentDel = mergeDeletedIdMaps(localAgentDel, remoteAgentDel);
  if (mergedAgentDel.changed) {
    saveStoredAgentSummaryDeletedIds(mergedAgentDel.merged, { silent: true });
    agentInboxUpdated = true;
  }

  if (remoteRaw.processedAgentIds !== undefined) {
    const remoteIds = sanitizeProcessedAgentIds(remoteRaw.processedAgentIds);
    if (remoteIds) {
      const localIds = getStoredProcessedAgentIds();
      const { merged, pulledChanges: p } = mergeProcessedAgentIds(localIds, remoteIds);
      const localDates = getStoredProcessedAgentIdDates();
      const remoteDates =
        remoteRaw.processedAgentIdDates && typeof remoteRaw.processedAgentIdDates === 'object'
          ? (remoteRaw.processedAgentIdDates as Record<string, string>)
          : {};
      const combinedDates: Record<string, string> = { ...localDates };
      for (const [k, v] of Object.entries(remoteDates)) {
        if (typeof v === 'string' && (!combinedDates[k] || v > combinedDates[k])) {
          combinedDates[k] = v;
        }
      }
      const trimmed = trimProcessedAgentIdsToLast60Days(merged, combinedDates);
      saveStoredProcessedAgentIdDates(trimmed.dates);
      if (p > 0 || trimmed.ids.length !== localIds.length) {
        saveStoredProcessedAgentIds(trimmed.ids, { silent: true });
        pulledChanges += p;
        agentInboxUpdated = true;
      }
    }
  }

  if (remoteRaw.agentSummaries !== undefined) {
    const remoteSummaries = sanitizeAgentSummariesList(remoteRaw.agentSummaries);
    if (remoteSummaries) {
      const { merged, pulledChanges: p } = mergeAgentSummaries(
        getStoredAgentSummaries(),
        remoteSummaries,
        mergedAgentDel.merged
      );
      if (p > 0) {
        saveStoredAgentSummaries(merged, { silent: true });
        pulledChanges += p;
        agentInboxUpdated = true;
      }
    }
  }

  if (remoteRaw.processedImapIds !== undefined) {
    const remoteImap = sanitizeProcessedImapIds(remoteRaw.processedImapIds);
    if (remoteImap) {
      const { merged, pulledChanges: p } = mergeProcessedImapIds(
        getStoredProcessedImapIds(),
        remoteImap
      );
      if (p > 0) {
        saveStoredProcessedImapIds(merged, { silent: true });
        pulledChanges += p;
      }
    }
  }

  if (remoteRaw.categoryBudgets !== undefined) {
    const remoteBudgets = sanitizeCategoryBudgets(remoteRaw.categoryBudgets);
    if (remoteBudgets) {
      const { merged, pulledChanges: p, chosenUpdatedAt } = mergeCategoryBudgets(
        getStoredCategoryBudgets(),
        remoteBudgets,
        getStoredCategoryBudgetsUpdatedAt(),
        typeof remoteRaw.categoryBudgetsUpdatedAt === 'string'
          ? remoteRaw.categoryBudgetsUpdatedAt.trim()
          : ''
      );
      if (p > 0) {
        saveStoredCategoryBudgets(merged, { silent: true });
        if (chosenUpdatedAt) saveStoredCategoryBudgetsUpdatedAt(chosenUpdatedAt);
        pulledChanges += p;
        financeUpdated = true;
      }
    }
  }

  if (remoteRaw.appPreferences !== undefined) {
    const remotePrefs = sanitizeSyncedAppPreferences(remoteRaw.appPreferences);
    if (remotePrefs) {
      const localTs = getStoredAppPreferencesUpdatedAt();
      const remoteTs = remotePrefs.updatedAt || '';
      if (remoteTs && remoteTs > localTs) {
        const applied = applySyncedAppPreferences(remotePrefs);
        if (applied.emailChanged) emailUpdated = true;
        if (applied.financeChanged) financeUpdated = true;
        pulledChanges += 1;
      } else if (remotePrefs.lastBankEmailSyncAt) {
        const localLast = getLastBankEmailSyncAt() || '';
        if (remotePrefs.lastBankEmailSyncAt > localLast) {
          saveLastBankEmailSyncAt(remotePrefs.lastBankEmailSyncAt, { silent: true });
          financeUpdated = true;
          pulledChanges += 1;
        }
      }
    }
  }

  let scratchpadUpdated = false;
  let mergedScratchpadDel = getScratchpadDeletedIds();
  if (
    remoteRaw.scratchpadDeletedIds &&
    typeof remoteRaw.scratchpadDeletedIds === 'object' &&
    !Array.isArray(remoteRaw.scratchpadDeletedIds)
  ) {
    const cleanRemoteDel: Record<string, string> = {};
    for (const [k, v] of Object.entries(remoteRaw.scratchpadDeletedIds as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) cleanRemoteDel[k] = v.trim();
    }
    const delRes = mergeDeletedIdMaps(mergedScratchpadDel, cleanRemoteDel);
    if (delRes.changed) {
      mergedScratchpadDel = delRes.merged;
      saveScratchpadDeletedIds(mergedScratchpadDel);
      scratchpadUpdated = true;
    }
  }
  if (Array.isArray(remoteRaw.scratchpadNotes)) {
    const localNotes = getStoredScratchpadNotes();
    const noteMap = new Map<string, ScratchpadNote>();
    for (const ln of localNotes) {
      if (!mergedScratchpadDel[ln.id]) noteMap.set(ln.id, ln);
    }
    let noteChanges = 0;
    for (const rawNote of remoteRaw.scratchpadNotes) {
      const sanitized = sanitizeScratchpadNote(rawNote);
      if (!sanitized || mergedScratchpadDel[sanitized.id]) continue;
      const existing = noteMap.get(sanitized.id);
      if (!existing || sanitized.updatedAt > existing.updatedAt) {
        noteMap.set(sanitized.id, {
          ...sanitized,
          imageWidth: existing?.imageWidth ?? sanitized.imageWidth,
          imageHeight: existing?.imageHeight ?? sanitized.imageHeight,
        });
        noteChanges += 1;
      }
    }
    if (noteChanges > 0 || noteMap.size !== localNotes.length) {
      const nextNotes = Array.from(noteMap.values())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, MAX_SCRATCHPAD_NOTES);
      saveStoredScratchpadNotes(nextNotes, { silent: true });
      pulledChanges += noteChanges;
      scratchpadUpdated = true;
    }
  }

  if (Array.isArray(remoteRaw.quoteDrafts)) {
    const localDrafts = getStoredQuoteDrafts();
    const draftMap = new Map<string, SavedQuoteDraft>();
    for (const ld of localDrafts) draftMap.set(ld.id, ld);
    let draftChanges = 0;
    for (const rawDraft of remoteRaw.quoteDrafts) {
      if (
        !rawDraft ||
        typeof rawDraft !== 'object' ||
        typeof (rawDraft as SavedQuoteDraft).id !== 'string' ||
        typeof (rawDraft as SavedQuoteDraft).title !== 'string' ||
        !Array.isArray((rawDraft as SavedQuoteDraft).lineItems)
      ) {
        continue;
      }
      const d = rawDraft as SavedQuoteDraft;
      const existing = draftMap.get(d.id);
      if (!existing || (d.updatedAt || '') > (existing.updatedAt || '')) {
        draftMap.set(d.id, d);
        draftChanges += 1;
      }
    }
    if (draftChanges > 0) {
      const nextDrafts = Array.from(draftMap.values())
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
        .slice(0, MAX_SAVED_QUOTE_DRAFTS);
      saveStoredQuoteDrafts(nextDrafts);
      pulledChanges += draftChanges;
    }
  }

  let aiInstructorUpdated = false;
  if (Array.isArray(remoteRaw.aiInstructorHistory)) {
    const localItems = getStoredAiInstructorHistory();
    const itemMap = new Map<string, AiInstructorHistoryItem>();
    for (const li of localItems) itemMap.set(li.id, li);
    let instructorChanges = 0;
    for (const rawItem of remoteRaw.aiInstructorHistory) {
      const sanitized = sanitizeAiInstructorHistoryItem(rawItem);
      if (!sanitized) continue;
      const existing = itemMap.get(sanitized.id);
      if (!existing || sanitized.createdAt > existing.createdAt) {
        itemMap.set(sanitized.id, sanitized);
        instructorChanges += 1;
      }
    }
    if (instructorChanges > 0) {
      const nextHistory = Array.from(itemMap.values())
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, MAX_AI_INSTRUCTOR_HISTORY);
      saveStoredAiInstructorHistory(nextHistory, { silent: true });
      pulledChanges += instructorChanges;
      aiInstructorUpdated = true;
    }
  }

  if (emailUpdated) notifyEmailUiRefresh();
  if (financeUpdated) {
    notifyFinanceDataUpdated();
    notifyFinanceSettingsUpdated();
  }
  if (agentInboxUpdated) notifyAgentInboxUpdated();
  if (insightsUpdated) notifyAiInsightsUpdated();
  if (scratchpadUpdated) notifyScratchpadUpdated();
  if (aiInstructorUpdated) notifyAiInstructorUpdated();

  return {
    mergedStore,
    pulledChanges,
    storeChanged: storeMerge.pulledChanges > 0 || deletedLocalEntryCount > 0,
  };
}

function sanitizeIncomingTimeLogs(raw: unknown): TimeEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is TimeEntry => Boolean(e && typeof e === 'object' && e.id && e.projectId))
    .map((e) => ({
      ...e,
      ...(e.archived ? { archived: true } : { archived: undefined }),
      ...(typeof e.deviceId === 'string' && e.deviceId.trim()
        ? { deviceId: e.deviceId.trim().slice(0, 80) }
        : {}),
      activity: cleanActivityMetrics(e.activity) ?? undefined,
    }));
}

/**
 * Dual-PC merge guard for TimeEntry arrays keyed uniquely by `id` (and preserving
 * entries logged on distinct devices (`deviceId` + `id`) without overwriting).
 */
export function mergeTimeEntryLists(
  localEntries: TimeEntry[],
  remoteEntries: TimeEntry[],
  deletedIds?: Record<string, string>
): { merged: TimeEntry[]; pulledChanges: number } {
  const makeKey = (e: TimeEntry): string => {
    // IDs are UUID-based (`entry_<uuid>`). Including deviceId fallback ensures even
    // colliding custom IDs from two machines never overwrite each other.
    return e.id;
  };

  const localMap = new Map<string, TimeEntry>();
  for (const item of localEntries) {
    localMap.set(makeKey(item), item);
  }
  const remoteMap = new Map<string, TimeEntry>();
  for (const item of remoteEntries) {
    const key = makeKey(item);
    const localSameId = localMap.get(key);
    // If two different devices somehow produced the exact same ID for different sessions,
    // disambiguate using deviceId + id so neither PC's logged session is lost.
    if (
      localSameId &&
      localSameId.deviceId &&
      item.deviceId &&
      localSameId.deviceId !== item.deviceId &&
      localSameId.startTime !== item.startTime
    ) {
      const disambiguatedId = `${item.id}_${item.deviceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14)}`;
      remoteMap.set(disambiguatedId, { ...item, id: disambiguatedId });
    } else {
      remoteMap.set(key, item);
    }
  }

  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: TimeEntry[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);
    const deletedAt = deletedIds?.[id] || '';
    const locTs = loc ? loc.updatedAt || loc.createdAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.createdAt || '' : '';

    let chosen: TimeEntry | undefined;
    let fromRemote = false;

    if (loc && rem) {
      if (remTs > locTs) {
        chosen = rem;
        fromRemote = true;
      } else {
        chosen = loc;
      }
    } else if (rem) {
      chosen = rem;
      fromRemote = true;
    } else {
      chosen = loc;
    }

    if (!chosen) continue;

    const chosenTs = chosen.updatedAt || chosen.createdAt || '';
    if (deletedAt && (!chosenTs || deletedAt >= chosenTs)) {
      if (loc && !fromRemote) pulledChanges += 1;
      continue;
    }

    if (fromRemote && (!loc || JSON.stringify(loc) !== JSON.stringify(rem))) {
      pulledChanges += 1;
    }
    merged.push(chosen);
  }

  merged.sort((a, b) => b.startTime.localeCompare(a.startTime));
  return { merged, pulledChanges };
}

/**
 * Merges a single CadenceData/monthly-logs/logs-YYYY-MM.json into local state
 * without disturbing entries from any other month or another PC.
 */
export function mergeMonthlyLogIntoLocal(
  localStore: WorkspaceStoreData,
  remoteRaw: Partial<MonthlyLogFile> & Record<string, unknown>
): { nextTimeEntries: TimeEntry[]; timeEntriesChanged: boolean; pulledChanges: number } {
  let pulledChanges = 0;
  let financeUpdated = false;
  let wrapUpsUpdated = false;

  const rawTimeLogs = Array.isArray(remoteRaw.timeLogs)
    ? remoteRaw.timeLogs
    : Array.isArray(remoteRaw.timeEntries)
      ? remoteRaw.timeEntries
      : [];
  const remoteTimeLogs = sanitizeIncomingTimeLogs(rawTimeLogs);

  const mergedTime = mergeTimeEntryLists(
    localStore.timeEntries,
    remoteTimeLogs,
    localStore.deletedIds
  );
  const timeEntriesChanged = mergedTime.pulledChanges > 0;
  pulledChanges += mergedTime.pulledChanges;

  if (Array.isArray(remoteRaw.bdtTransactions)) {
    const remoteTxs = sanitizeBdtTransactionsList(remoteRaw.bdtTransactions);
    if (remoteTxs && remoteTxs.length > 0) {
      const combinedDeleted: Record<string, string> = {
        ...(localStore.deletedIds || {}),
        ...getStoredBdtDeletedIds(),
      };
      const { merged, pulledChanges: p } = mergeBdtTransactions(
        getStoredBdtTransactions(),
        remoteTxs,
        combinedDeleted
      );
      if (p > 0) {
        saveStoredBdtTransactions(merged, { silent: true });
        pulledChanges += p;
        financeUpdated = true;
      }
    }
  }

  if (Array.isArray(remoteRaw.dailyWrapUps)) {
    const remoteWrapUps = sanitizeDailyWrapUpsList(remoteRaw.dailyWrapUps);
    if (remoteWrapUps && remoteWrapUps.length > 0) {
      const { merged, pulledChanges: p } = mergeDailyWrapUps(
        getStoredDailyWrapUps(),
        remoteWrapUps,
        getStoredDailyWrapUpDeletedIds()
      );
      if (p > 0) {
        saveStoredDailyWrapUps(merged, { silent: true });
        pulledChanges += p;
        wrapUpsUpdated = true;
      }
    }
  }

  if (Array.isArray(remoteRaw.dailyEnergyLogs)) {
    const remoteEnergy = sanitizeDailyEnergyLogs(remoteRaw.dailyEnergyLogs);
    if (remoteEnergy && remoteEnergy.length > 0) {
      const { merged, pulledChanges: p } = mergeDailyEnergyLogs(
        getStoredDailyEnergyLogs(),
        remoteEnergy
      );
      if (p > 0) {
        saveStoredDailyEnergyLogs(merged, { silent: true });
        pulledChanges += p;
      }
    }
  }

  if (financeUpdated) {
    notifyFinanceDataUpdated();
  }
  if (wrapUpsUpdated) {
    notifyDailyWrapUpsUpdated();
  }

  return {
    nextTimeEntries: mergedTime.merged,
    timeEntriesChanged,
    pulledChanges,
  };
}

/**
 * Merges a single CadenceData/ai-history/insights-YYYY.json into local AI reports & meeting minutes
 * without disturbing records from any other year.
 */
export function mergeAiHistoryYearIntoLocal(
  remoteRaw: Partial<AiHistoryYearFile> & Record<string, unknown>,
  deletedIds?: Record<string, string>
): { pulledChanges: number } {
  let pulledChanges = 0;
  let insightsUpdated = false;

  if (Array.isArray(remoteRaw.aiInsightReports)) {
    const remoteReports = sanitizeAiInsightReportsList(remoteRaw.aiInsightReports);
    if (remoteReports && remoteReports.length > 0) {
      const { merged, pulledChanges: p } = mergeAiInsightReports(
        getStoredAiInsightReports(),
        remoteReports,
        getStoredAiInsightDeletedIds()
      );
      if (p > 0) {
        saveStoredAiInsightReports(merged, { silent: true });
        pulledChanges += p;
        insightsUpdated = true;
      }
    }
  }

  if (Array.isArray(remoteRaw.meetingMinutes)) {
    const remoteMinutes = sanitizeMeetingMinutesList(remoteRaw.meetingMinutes);
    if (remoteMinutes && remoteMinutes.length > 0) {
      const { merged, pulledChanges: p } = mergeMeetingMinutesLists(
        getStoredMeetingMinutes(),
        remoteMinutes,
        deletedIds
      );
      if (p > 0) {
        saveStoredMeetingMinutesList(merged, { silent: true });
        pulledChanges += p;
      }
    }
  }

  if (insightsUpdated) {
    notifyAiInsightsUpdated();
  }

  return { pulledChanges };
}

/**
 * Splits a legacy monolithic `cadence-backup.json` object into the new modular
 * `CadenceData/` hierarchy (zero data loss).
 */
export function splitLegacyMonolithicBackup(
  parsed: Partial<WorkspaceStoreData> & Record<string, unknown>,
  options?: { deviceId?: string; updatedAt?: string }
): {
  coreState: CoreStateFile;
  monthlyLogs: Record<string, MonthlyLogFile>;
  aiHistory: Record<string, AiHistoryYearFile>;
} {
  const normalized = normalizeWorkspaceData(parsed);
  const deviceId =
    (options?.deviceId ||
      (typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) ||
      getCurrentDeviceId()).trim();
  const updatedAt =
    (options?.updatedAt ||
      (typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()) ||
      new Date().toISOString()).trim();

  const {
    autoPauseIdleEnabled: _omitAutoPauseIdle,
    autoTrackIdleThresholdSeconds: _omitIdleThreshold,
    autoDisplayTrackingEnabled: _omitAutoDisplay,
    desktopIdleWatts: _omitIdleWatts,
    desktopMaxWatts: _omitMaxWatts,
    ...syncableSettings
  } = normalized.settings;

  const userStyleProfile =
    sanitizeUserStyleProfile(parsed.userStyleProfile) || getStoredUserStyleProfile();
  const clientToneMemory =
    sanitizeClientReplyHistory(parsed.clientToneMemory) || getAllClientReplyHistory();
  const rawAgentIds = sanitizeProcessedAgentIds(parsed.processedAgentIds) || [];
  const trimmedAgent = trimProcessedAgentIdsToLast60Days(rawAgentIds);
  const agentSummaries = sanitizeAgentSummariesList(parsed.agentSummaries) || [];
  const agentSummaryDeletedIds = sanitizeAgentSummaryDeletedIds(parsed.agentSummaryDeletedIds) || {};
  const processedImapIds =
    sanitizeProcessedImapIds(
      parsed.processedImapIds !== undefined ? parsed.processedImapIds : parsed.processedEmailIds
    ) || [];
  const categoryBudgets = sanitizeCategoryBudgets(parsed.categoryBudgets) || {};
  const categoryBudgetsUpdatedAt =
    typeof parsed.categoryBudgetsUpdatedAt === 'string' && parsed.categoryBudgetsUpdatedAt.trim()
      ? parsed.categoryBudgetsUpdatedAt.trim()
      : undefined;
  const bdtDeletedIds = sanitizeBdtDeletedIds(parsed.bdtDeletedIds) || {};
  const dailyWrapUpDeletedIds = sanitizeDailyWrapUpDeletedIds(parsed.dailyWrapUpDeletedIds) || {};
  const aiInsightDeletedIds = sanitizeAiInsightDeletedIds(parsed.aiInsightDeletedIds) || {};
  const appPreferences: SyncedAppPreferences = {
    ...getLocalSyncedAppPreferences(),
    ...(sanitizeSyncedAppPreferences(parsed.appPreferences) || {}),
  };

  const coreState: CoreStateFile = {
    schemaVersion: 2,
    module: 'core-state',
    deviceId,
    updatedAt,
    settings: syncableSettings,
    clients: normalized.clients,
    projects: normalized.projects,
    tasks: normalized.tasks,
    weeklySnapshots: normalized.weeklySnapshots,
    deletedIds: cleanDeletedIds(normalized.deletedIds),
    userStyleProfile,
    clientToneMemory,
    processedAgentIds: trimmedAgent.ids,
    processedAgentIdDates: trimmedAgent.dates,
    agentSummaries,
    agentSummaryDeletedIds,
    processedImapIds,
    categoryBudgets,
    ...(categoryBudgetsUpdatedAt ? { categoryBudgetsUpdatedAt } : {}),
    bdtDeletedIds,
    dailyWrapUpDeletedIds,
    aiInsightDeletedIds,
    appPreferences,
  };

  const bdtTransactions = sanitizeBdtTransactionsList(parsed.bdtTransactions) || [];
  const dailyWrapUps = sanitizeDailyWrapUpsList(parsed.dailyWrapUps) || [];
  const dailyEnergyLogs = sanitizeDailyEnergyLogs(parsed.dailyEnergyLogs) || [];

  const monthlyLogs = partitionAllMonthlyLogs(normalized, {
    deviceId,
    updatedAt,
    bdtTransactions,
    dailyWrapUps,
    dailyEnergyLogs,
    includeCurrentMonth: true,
  });

  const aiInsightReports = sanitizeAiInsightReportsList(parsed.aiInsightReports) || [];
  const meetingMinutes = sanitizeMeetingMinutesList(parsed.meetingMinutes) || [];

  const aiHistory = partitionAllAiHistoryByYear({
    deviceId,
    updatedAt,
    aiInsightReports,
    meetingMinutes,
    includeCurrentYear: aiInsightReports.length === 0 && meetingMinutes.length === 0,
  });

  return { coreState, monthlyLogs, aiHistory };
}

/**
 * Builds a structured CadenceData backup bundle JSON for Export Full Backup.
 */
export function buildModularBackupBundleJson(
  store: WorkspaceStoreData,
  options?: { updatedAt?: string; deviceId?: string }
): string {
  const deviceId = (options?.deviceId || getCurrentDeviceId()).trim();
  const exportedAt = (options?.updatedAt || new Date().toISOString()).trim();

  const bundle: CadenceModularBundle = {
    format: 'cadence-modular-bundle',
    schemaVersion: 2,
    exportedAt,
    deviceId,
    coreState: buildCoreStateFile(store, { deviceId, updatedAt: exportedAt }),
    monthlyLogs: partitionAllMonthlyLogs(store, {
      deviceId,
      updatedAt: exportedAt,
      includeCurrentMonth: true,
    }),
    aiHistory: partitionAllAiHistoryByYear({
      deviceId,
      updatedAt: exportedAt,
      includeCurrentYear: true,
    }),
  };

  return JSON.stringify(bundle, null, 2);
}

export function isModularBackupBundle(raw: unknown): raw is CadenceModularBundle {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const rec = raw as Record<string, unknown>;
  return (
    rec.format === 'cadence-modular-bundle' &&
    Boolean(rec.coreState && typeof rec.coreState === 'object')
  );
}

/**
 * Flattens a structured `CadenceModularBundle` into a unified WorkspaceBackupPayload-compatible
 * object so existing restore/merge pipelines accept both structured bundles and legacy backups cleanly.
 */
export function flattenModularBundleToWorkspacePayload(
  bundle: CadenceModularBundle
): Partial<WorkspaceStoreData> & Record<string, unknown> {
  const core = bundle.coreState;
  const timeEntries: TimeEntry[] = [];
  const bdtTransactions: BdtTransaction[] = [];
  const dailyWrapUps: DailyWrapUpEntry[] = [];
  const dailyEnergyLogs: DailyEnergyLog[] = [];

  if (bundle.monthlyLogs && typeof bundle.monthlyLogs === 'object') {
    for (const monthFile of Object.values(bundle.monthlyLogs)) {
      if (!monthFile || typeof monthFile !== 'object') continue;
      if (Array.isArray(monthFile.timeLogs)) timeEntries.push(...monthFile.timeLogs);
      if (Array.isArray(monthFile.bdtTransactions)) bdtTransactions.push(...monthFile.bdtTransactions);
      if (Array.isArray(monthFile.dailyWrapUps)) dailyWrapUps.push(...monthFile.dailyWrapUps);
      if (Array.isArray(monthFile.dailyEnergyLogs)) dailyEnergyLogs.push(...monthFile.dailyEnergyLogs);
    }
  }

  const aiInsightReports: AiInsightReport[] = [];
  const meetingMinutes: SavedMeetingMinutesRecord[] = [];
  if (bundle.aiHistory && typeof bundle.aiHistory === 'object') {
    for (const yearFile of Object.values(bundle.aiHistory)) {
      if (!yearFile || typeof yearFile !== 'object') continue;
      if (Array.isArray(yearFile.aiInsightReports)) aiInsightReports.push(...yearFile.aiInsightReports);
      if (Array.isArray(yearFile.meetingMinutes)) meetingMinutes.push(...yearFile.meetingMinutes);
    }
  }

  return {
    version: 2,
    deviceId: bundle.deviceId || core.deviceId,
    updatedAt: bundle.exportedAt || core.updatedAt,
    backupMeta: {
      deviceId: bundle.deviceId || core.deviceId,
      updatedAt: bundle.exportedAt || core.updatedAt,
    },
    settings: core.settings as UserSettings,
    clients: core.clients || [],
    projects: core.projects || [],
    tasks: core.tasks || [],
    timeEntries,
    activeTimer: null,
    weeklySnapshots: core.weeklySnapshots || [],
    deletedIds: core.deletedIds || {},
    userStyleProfile: core.userStyleProfile,
    clientToneMemory: core.clientToneMemory,
    processedAgentIds: core.processedAgentIds || [],
    agentSummaries: core.agentSummaries || [],
    agentSummaryDeletedIds: core.agentSummaryDeletedIds || {},
    processedImapIds: core.processedImapIds || [],
    categoryBudgets: core.categoryBudgets || {},
    ...(core.categoryBudgetsUpdatedAt
      ? { categoryBudgetsUpdatedAt: core.categoryBudgetsUpdatedAt }
      : {}),
    bdtTransactions,
    bdtDeletedIds: core.bdtDeletedIds || {},
    dailyWrapUps,
    dailyWrapUpDeletedIds: core.dailyWrapUpDeletedIds || {},
    dailyEnergyLogs,
    aiInsightReports,
    aiInsightDeletedIds: core.aiInsightDeletedIds || {},
    meetingMinutes,
    appPreferences: core.appPreferences,
  };
}

/**
 * Formats byte count cleanly for compact storage breakdown (e.g. "24 KB", "1.4 MB").
 */
export function formatCompactBytes(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe === 0) return '0 KB';
  if (safe < 1024 * 1024) {
    const kb = Math.max(1, Math.round(safe / 1024));
    return `${kb} KB`;
  }
  const mb = safe / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

function utf8ByteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length;
  }
}

/**
 * Computes storage breakdown (Core / This Month / Captures) from on-disk CadenceData/ when running
 * in Electron, or from live local partition byte estimates in browser preview.
 */
export async function getModularStorageBreakdown(
  store: WorkspaceStoreData
): Promise<ModularStorageBreakdown> {
  const currentMonth = getCurrentMonthKey();

  if (window.cadenceDesktop?.modularStorageStats && store.settings.jsonBackupPath.trim()) {
    try {
      const disk = await window.cadenceDesktop.modularStorageStats({
        defaultDir: store.settings.jsonBackupPath.trim(),
        currentMonth,
        legacyFileName: store.settings.jsonBackupFileName,
      });
      if (disk.ok) {
        // If modular core hasn't been written to disk yet, show live estimate for Core & This Month
        if (disk.hasModularCore || disk.monthlyFileCount > 0) {
          return {
            source: 'disk',
            currentMonth: disk.currentMonth || currentMonth,
            coreBytes: disk.coreBytes,
            currentMonthBytes: disk.currentMonthBytes,
            totalMonthlyBytes: disk.totalMonthlyBytes,
            monthlyFileCount: disk.monthlyFileCount,
            totalAiHistoryBytes: disk.totalAiHistoryBytes,
            aiHistoryFileCount: disk.aiHistoryFileCount,
            captureFileCount: disk.captureFileCount,
            captureBytes: disk.captureBytes,
            hasModularCore: disk.hasModularCore,
            hasMigratedLegacy: disk.hasMigratedLegacy,
          };
        }
      }
    } catch {
      // Fall back to local estimate
    }
  }

  const coreJson = JSON.stringify(buildCoreStateFile(store), null, 2);
  const allMonths = partitionAllMonthlyLogs(store, { includeCurrentMonth: true });
  const currentMonthJson = JSON.stringify(
    allMonths[currentMonth] || buildMonthlyLogFileForMonth(store, currentMonth),
    null,
    2
  );
  let totalMonthlyBytes = 0;
  for (const mf of Object.values(allMonths)) {
    totalMonthlyBytes += utf8ByteLength(JSON.stringify(mf, null, 2));
  }
  const allAi = partitionAllAiHistoryByYear();
  let totalAiHistoryBytes = 0;
  for (const af of Object.values(allAi)) {
    totalAiHistoryBytes += utf8ByteLength(JSON.stringify(af, null, 2));
  }

  const capturePaths = new Set<string>();
  for (const t of store.tasks) {
    if (t.beforeImagePath) capturePaths.add(t.beforeImagePath);
    if (t.afterImagePath) capturePaths.add(t.afterImagePath);
    if (Array.isArray(t.subTasks)) {
      for (const sub of t.subTasks) {
        if (sub.beforeImagePath) capturePaths.add(sub.beforeImagePath);
        if (sub.afterImagePath) capturePaths.add(sub.afterImagePath);
      }
    }
  }

  return {
    source: 'local',
    currentMonth,
    coreBytes: utf8ByteLength(coreJson),
    currentMonthBytes: utf8ByteLength(currentMonthJson),
    totalMonthlyBytes,
    monthlyFileCount: Object.keys(allMonths).length,
    totalAiHistoryBytes,
    aiHistoryFileCount: Object.keys(allAi).length,
    captureFileCount: capturePaths.size,
    captureBytes: 0,
    hasModularCore: false,
    hasMigratedLegacy: false,
  };
}
