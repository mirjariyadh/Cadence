export interface CadenceDesktopTimerState {
  active: boolean;
  isPaused: boolean;
  elapsedSeconds: number;
  projectName: string;
  taskTitle: string;
  projectColor: string;
}

export type CadenceDesktopCommand = 'pause' | 'resume' | 'stop' | 'focus';

export interface CadenceDesktopActivityDelta {
  mouseMoves: number;
  mouseDistancePx: number;
  mouseClicks: number;
  keyPresses: number;
  activeSeconds: number;
  activeBuckets?: number;
  totalBuckets?: number;
  globalClicksKeysActive?: boolean;
  globalMouseActive?: boolean;
  displayCount?: number;
}

export interface CadenceDesktopIdleState {
  idleSeconds: number;
  isIdle: boolean;
  reason?: 'poll' | 'lock' | 'resume';
}

export interface CadenceDesktopWindowInfo {
  title: string;
  appName: string;
  isFocused?: boolean;
  isMinimized?: boolean;
}

export interface CadenceDesktopDisplayContext {
  focusedWindow: CadenceDesktopWindowInfo | null;
  visibleWindows: CadenceDesktopWindowInfo[];
  idleSeconds: number;
  isIdle: boolean;
  timestampMs: number;
}

export interface CadenceDesktopFolderPickResult {
  canceled: boolean;
  path?: string;
}

export interface CadenceDesktopExportJsonResult {
  canceled?: boolean;
  savedPath?: string;
  error?: string;
}

export interface CadenceDesktopImportJsonResult {
  canceled?: boolean;
  jsonText?: string;
  filePath?: string;
  error?: string;
}

export interface CadenceDesktopReadDefaultJsonResult {
  exists: boolean;
  jsonText?: string;
  filePath?: string;
  mtimeMs?: number;
  error?: string;
}

export type CadenceModularCategory = 'core' | 'monthly' | 'ai' | 'legacy';

export interface CadenceModularInspectResult {
  ok: boolean;
  dataRoot?: string;
  corePath?: string;
  legacyPath?: string;
  hasModularCore: boolean;
  hasLegacyBackup: boolean;
  hasMigratedLegacy: boolean;
  months: string[];
  aiYears: string[];
  error?: string;
}

export interface CadenceModularReadFileResult {
  exists: boolean;
  jsonText?: string;
  filePath?: string;
  mtimeMs?: number;
  byteLength?: number;
  error?: string;
}

export interface CadenceModularWriteFileResult {
  ok: boolean;
  savedPath?: string;
  byteLength?: number;
  error?: string;
}

export interface CadenceModularRenameLegacyResult {
  ok: boolean;
  renamed: boolean;
  legacyPath?: string;
  legacyFileName?: string;
  error?: string;
}

export interface CadenceModularStorageStatsResult {
  ok: boolean;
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
  error?: string;
}

export type CadenceAgentPlatform = 'gmail' | 'zoho' | 'fiverr' | 'upwork';

export interface CadenceInboxHubBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CadenceInboxHubPlatformStatus {
  id: CadenceAgentPlatform;
  label: string;
  url: string;
  title: string;
  externalOnly?: boolean;
  opened: boolean;
  activated: boolean;
  loaded: boolean;
  loggedIn: boolean;
  unreadCount: number;
  lastScannedAt: string | null;
}

export interface CadenceInboxHubStatus {
  isOpen: boolean;
  activePlatform: CadenceAgentPlatform | null;
  partition: string;
  platforms: Record<CadenceAgentPlatform, CadenceInboxHubPlatformStatus>;
}

export interface CadenceScannedInboxMessage {
  platform: CadenceAgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview: string;
  bodyText: string;
  threadKey?: string;
  threadUrl?: string;
  marketplaceUrl?: string;
  timestamp?: string;
  isUnread?: boolean;
  gmailUid?: number;
}

export interface CadenceScannedGmailBankAlert {
  id: string;
  from: string;
  subject: string;
  date: string;
  bankHint: 'Prime Bank' | 'UCB' | 'DBBL';
  text: string;
}

export interface CadenceInboxHubScanResult {
  ok: boolean;
  scannedPlatforms: Array<{
    platform: CadenceAgentPlatform;
    loggedIn: boolean;
    unreadCount: number;
    error?: string;
  }>;
  messages: CadenceScannedInboxMessage[];
  marketplaceMessages?: CadenceScannedInboxMessage[];
  bankAlerts: CadenceScannedGmailBankAlert[];
  statuses: Record<CadenceAgentPlatform, CadenceInboxHubPlatformStatus>;
  error?: string;
}

export interface CadenceOpenThreadReadResult {
  ok: boolean;
  platform: CadenceAgentPlatform;
  url?: string;
  title?: string;
  message?: CadenceScannedInboxMessage;
  error?: string;
}

export interface CadenceInboxHubAuthStatus {
  state: 'google_blocked' | 'browser_open' | 'importing' | 'imported' | 'signed_in' | 'error';
  platform?: CadenceAgentPlatform;
  browserName?: string;
  importedCount?: number;
  message?: string;
  timestampMs?: number;
}

export interface CadenceDesktopPowerTelemetry {
  deviceId: string;
  deviceType: 'laptop' | 'desktop';
  watts: number;
  label: 'Battery Draw' | 'Charging' | 'AC Load Est.' | 'HW Sensor' | 'PC Est.';
  source: 'battery_wmi' | 'ac_est' | 'libre_hw_mon' | 'open_hw_mon' | 'desktop_profile';
  cpuLoadPercent: number;
  batteryPercent: number | null;
  isOnAcPower: boolean;
  isCharging: boolean;
  cpuPackageWatts: number | null;
  gpuPowerWatts: number | null;
  intervalSeconds: number;
  timestampMs: number;
}

export interface CadenceDesktopDeviceInfo {
  deviceId: string;
  platform: string;
  latestPower: CadenceDesktopPowerTelemetry | null;
}

export interface CadenceDesktopWindowFocusPayload {
  deviceId: string;
  timestampMs: number;
}

export interface CadenceDesktopBridge {
  isDesktop: boolean;
  platform: string;
  deviceId?: string;
  getDeviceInfo?: () => Promise<CadenceDesktopDeviceInfo>;
  onWindowFocus?: (callback: (payload: CadenceDesktopWindowFocusPayload) => void) => () => void;
  onPowerTelemetry?: (callback: (telemetry: CadenceDesktopPowerTelemetry) => void) => () => void;
  setPowerProfile?: (profile: { desktopIdleWatts: number; desktopMaxWatts: number }) => void;
  syncTimerState: (payload: CadenceDesktopTimerState) => void;
  toggleMiniTimer: (open?: boolean) => void;
  sendMiniTimerAction: (action: CadenceDesktopCommand) => void;
  onTimerState: (callback: (state: CadenceDesktopTimerState) => void) => () => void;
  onMiniTimerVisibility: (callback: (isOpen: boolean) => void) => () => void;
  onTimerCommand: (callback: (command: CadenceDesktopCommand) => void) => () => void;
  onActivityDelta?: (callback: (delta: CadenceDesktopActivityDelta) => void) => () => void;
  onSystemIdleChange?: (callback: (idleState: CadenceDesktopIdleState) => void) => () => void;
  onDisplayContext?: (
    callback: (context: CadenceDesktopDisplayContext) => void
  ) => () => void;
  setAutoDisplayTracking?: (enabled: boolean) => void;
  setAutoMeetingMinutes?: (enabled: boolean) => void;
  pickBackupFolder?: (currentPath?: string) => Promise<CadenceDesktopFolderPickResult>;
  exportJsonBackup?: (payload: {
    jsonText: string;
    defaultDir?: string;
    fileName?: string;
    directSave?: boolean;
  }) => Promise<CadenceDesktopExportJsonResult>;
  importJsonBackup?: (payload: {
    defaultDir?: string;
    fileName?: string;
    directLoad?: boolean;
  }) => Promise<CadenceDesktopImportJsonResult>;
  readDefaultJsonBackup?: (payload: {
    defaultDir?: string;
    fileName?: string;
  }) => Promise<CadenceDesktopReadDefaultJsonResult>;
  modularInspect?: (payload: {
    defaultDir?: string;
    legacyFileName?: string;
  }) => Promise<CadenceModularInspectResult>;
  modularReadFile?: (payload: {
    defaultDir?: string;
    category: CadenceModularCategory;
    key?: string;
    legacyFileName?: string;
  }) => Promise<CadenceModularReadFileResult>;
  modularWriteFile?: (payload: {
    defaultDir?: string;
    category: Exclude<CadenceModularCategory, 'legacy'>;
    key?: string;
    jsonText: string;
  }) => Promise<CadenceModularWriteFileResult>;
  modularRenameLegacy?: (payload: {
    defaultDir?: string;
    legacyFileName?: string;
  }) => Promise<CadenceModularRenameLegacyResult>;
  modularStorageStats?: (payload: {
    defaultDir?: string;
    currentMonth?: string;
    legacyFileName?: string;
  }) => Promise<CadenceModularStorageStatsResult>;
  inboxHubOpen?: (payload: {
    platform?: CadenceAgentPlatform;
    bounds?: CadenceInboxHubBounds;
  }) => Promise<CadenceInboxHubStatus>;
  inboxHubSetBounds?: (bounds: CadenceInboxHubBounds) => void;
  inboxHubClose?: () => Promise<CadenceInboxHubStatus>;
  inboxHubNavigate?: (payload: {
    platform?: CadenceAgentPlatform;
    action: 'reload' | 'back' | 'home' | 'open_external' | 'reset_google_auth';
  }) => Promise<{ ok: boolean; url?: string }>;
  inboxHubStartExternalLogin?: (payload?: {
    platform?: CadenceAgentPlatform;
  }) => Promise<{ ok: boolean; browserName?: string; platform?: CadenceAgentPlatform; error?: string }>;
  inboxHubFinishExternalLogin?: (payload?: {
    platform?: CadenceAgentPlatform;
  }) => Promise<{
    ok: boolean;
    importedCount?: number;
    browserName?: string;
    platform?: CadenceAgentPlatform;
    error?: string;
  }>;
  onInboxHubAuthStatus?: (callback: (payload: CadenceInboxHubAuthStatus) => void) => () => void;
  inboxHubGetStatus?: () => Promise<CadenceInboxHubStatus>;
  inboxHubScanAll?: (payload?: {
    platforms?: CadenceAgentPlatform[];
    includeBankAlerts?: boolean;
  }) => Promise<CadenceInboxHubScanResult>;
  inboxHubFocusThread?: (payload: {
    platform: CadenceAgentPlatform;
    sender?: string;
    senderEmail?: string;
    subject?: string;
    preview?: string;
    threadKey?: string;
    threadUrl?: string;
    bounds?: CadenceInboxHubBounds;
  }) => Promise<CadenceInboxHubStatus>;
  inboxHubReadOpenThread?: (payload?: {
    platform?: CadenceAgentPlatform;
  }) => Promise<CadenceOpenThreadReadResult>;
  openExternalUrl?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  gmailImapGetConfig?: () => Promise<CadenceGmailImapConfig>;
  gmailImapSaveConfig?: (payload: {
    email: string;
    appPassword: string;
  }) => Promise<{
    ok: boolean;
    configured?: boolean;
    email?: string;
    encrypted?: boolean;
    error?: string;
  }>;
  gmailImapClearConfig?: () => Promise<{
    ok: boolean;
    configured: boolean;
    email: string;
  }>;
  gmailImapListMessages?: (payload?: {
    limit?: number;
    unreadOnly?: boolean;
  }) => Promise<CadenceGmailImapListResult>;
  gmailImapGetMessage?: (uid: number) => Promise<{
    ok: boolean;
    message?: CadenceGmailImapMessage;
    error?: string;
  }>;
  gmailImapMarkRead?: (uid: number) => Promise<{
    ok: boolean;
    uid?: number;
    error?: string;
  }>;
  gmailImapGetAttachmentPreview?: (payload: {
    uid: number;
    partId: string;
  }) => Promise<CadenceGmailImapAttachmentPreviewResult>;
  gmailImapDownloadAttachment?: (payload: {
    uid: number;
    partId: string;
    useDialog?: boolean;
  }) => Promise<CadenceGmailImapAttachmentDownloadResult>;
  gmailImapDownloadAllAttachments?: (payload: {
    uid: number;
    partIds: string[];
    useDialog?: boolean;
  }) => Promise<CadenceGmailImapAttachmentBatchDownloadResult>;
  openSavedAttachment?: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  showSavedAttachmentInFolder?: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  showDesktopNotification?: (payload: {
    title: string;
    body: string;
    platform?: CadenceAgentPlatform;
    summaryId?: string;
    draftId?: string;
    silent?: boolean;
  }) => Promise<{ ok: boolean }>;
  onOpenAgentInbox?: (
    callback: (payload: {
      platform?: CadenceAgentPlatform | null;
      summaryId?: string | null;
      draftId?: string | null;
    }) => void
  ) => () => void;
  startRegionSnip?: () => Promise<CadenceRegionSnipResult>;
  readClipboardImage?: () => Promise<CadenceClipboardImageResult>;
  saveCaptureImage?: (payload: {
    taskId: string;
    slot: 'before' | 'after';
    dataUrl: string;
    backupDir?: string;
  }) => Promise<CadenceSaveCaptureResult>;
  readCaptureImage?: (payload: {
    imagePath: string;
    backupDir?: string;
  }) => Promise<CadenceReadCaptureResult>;
  deleteCaptureImage?: (payload: {
    imagePath: string;
    backupDir?: string;
  }) => Promise<{ ok: boolean; deleted: boolean; error?: string }>;
  saveScratchpadImage?: (payload: {
    noteId: string;
    dataUrl: string;
    backupDir?: string;
  }) => Promise<CadenceSaveCaptureResult>;
  readScratchpadImage?: (payload: {
    imagePath: string;
    backupDir?: string;
  }) => Promise<CadenceReadCaptureResult>;
  deleteScratchpadImage?: (payload: {
    imagePath: string;
    backupDir?: string;
  }) => Promise<{ ok: boolean; deleted: boolean; error?: string }>;
  exportChangeSheetPdf?: (payload: CadenceExportChangeSheetPdfPayload) => Promise<{
    ok: boolean;
    canceled?: boolean;
    savedPath?: string;
    error?: string;
  }>;
  revealFile?: (filePath: string) => Promise<{ ok: boolean }>;
  startExternalGoogleAuth?: (payload?: {
    mode?: 'firebase' | 'drive';
    scopes?: string[];
    loginHint?: string;
  }) => Promise<CadenceExternalGoogleAuthResult>;
  cancelExternalGoogleAuth?: () => Promise<{ ok: boolean }>;
  getMicAccessStatus?: () => Promise<{ status: string; platform: string }>;
  openMicPrivacySettings?: () => Promise<{ ok: boolean }>;
  onAppClosingStopTimer?: (callback: () => void) => () => void;
  notifyAppClosingReady?: () => void;
}

export interface CadenceExternalGoogleAuthResult {
  ok: boolean;
  canceled?: boolean;
  idToken?: string;
  accessToken?: string;
  email?: string;
  error?: string;
}

export interface CadenceRegionSnipResult {
  ok: boolean;
  canceled?: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

export interface CadenceClipboardImageResult {
  ok: boolean;
  empty?: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

export interface CadenceSaveCaptureResult {
  ok: boolean;
  relativePath?: string;
  fullPath?: string;
  width?: number;
  height?: number;
  byteLength?: number;
  error?: string;
}

export interface CadenceReadCaptureResult {
  ok: boolean;
  exists: boolean;
  dataUrl?: string;
  fullPath?: string;
  byteLength?: number;
  error?: string;
}

export interface CadenceChangeSheetTaskItem {
  taskTitle: string;
  issueNumber?: string;
  taskNotes?: string;
  timeSpent?: string;
  completedAt?: string;
  status?: string;
  groupKey?: string;
  groupLabel?: string;
  groupTimeTotal?: string;
  groupItemCount?: number;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
}

export type CadenceChangeSheetAccentTheme = 'blue' | 'monochrome' | 'emerald' | 'amber';
export type CadenceChangeSheetImageFit = 'contain' | 'cover';
export type CadenceChangeSheetDensity = 'standard' | 'compact';
export type CadenceChangeSheetTasksPerSheet = 1 | 2;
export type CadenceChangeSheetGroupBy =
  | 'none'
  | 'status'
  | 'parent_task'
  | 'priority'
  | 'logged_date'
  | 'billing';

export interface CadenceChangeSheetDesignConfig {
  tasksPerSheet: CadenceChangeSheetTasksPerSheet;
  groupBy: CadenceChangeSheetGroupBy;
  showCoverSheet: boolean;
  coverTitle: string;
  coverSubtitle: string;
  showCoverClientName: boolean;
  showCoverProjectName: boolean;
  showCoverTaskList: boolean;
  showCoverIssueNumber: boolean;
  showCoverCompletionTime: boolean;
  showCoverTimePerTask: boolean;
  showCoverTotalTime: boolean;
  showCoverNotes: boolean;
  showKicker: boolean;
  sheetHeaderLabel: string;
  showItemCounter: boolean;
  showTaskTitle: boolean;
  showIssueNumber: boolean;
  showClientName: boolean;
  showProjectName: boolean;
  showTimeSpent: boolean;
  showExportDate: boolean;
  showHeaderDivider: boolean;
  showBeforeFrame: boolean;
  showAfterFrame: boolean;
  beforeLabel: string;
  afterLabel: string;
  showFrameLabels: boolean;
  showTimestamps: boolean;
  showCaptions: boolean;
  hideEmptyCaptions: boolean;
  showFrameBorders: boolean;
  showNotes: boolean;
  showFooter: boolean;
  showPreparedBy: boolean;
  showFooterProjectDate: boolean;
  showPageNumbers: boolean;
  accentTheme: CadenceChangeSheetAccentTheme;
  imageFit: CadenceChangeSheetImageFit;
  density: CadenceChangeSheetDensity;
}

export interface CadenceExportChangeSheetPdfPayload {
  projectName: string;
  clientName: string;
  taskTitle: string;
  issueNumber?: string;
  taskNotes?: string;
  timeSpent?: string;
  totalTimeUsed?: string;
  completedAt?: string;
  status?: string;
  exportDate: string;
  orientation?: 'landscape' | 'portrait';
  preparedBy?: string;
  customNotes?: string;
  backupDir?: string;
  fileName?: string;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
  items?: CadenceChangeSheetTaskItem[];
  design?: Partial<CadenceChangeSheetDesignConfig>;
}

export interface CadenceGmailImapConfig {
  configured: boolean;
  email: string;
  encrypted: boolean;
}

export interface CadenceGmailImapAttachment {
  partId: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface CadenceGmailImapAttachmentPreviewResult {
  ok: boolean;
  filename?: string;
  contentType?: string;
  size?: number;
  dataBase64?: string;
  error?: string;
}

export interface CadenceGmailImapAttachmentDownloadResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  filename?: string;
  size?: number;
  contentType?: string;
  error?: string;
}

export interface CadenceGmailImapAttachmentBatchDownloadResult {
  ok: boolean;
  canceled?: boolean;
  files: Array<{
    partId: string;
    filePath: string;
    filename: string;
    size: number;
  }>;
  warning?: string;
  error?: string;
}

export interface CadenceGmailImapMessage {
  uid: number;
  isUnread: boolean;
  sender: string;
  senderEmail: string;
  to?: string;
  subject: string;
  date: string;
  messageId?: string;
  preview: string;
  bodyText: string;
  bodyHtml?: string;
  hasHtml?: boolean;
  threadUrl: string;
  marketplaceUrl?: string;
  hasAttachments?: boolean;
  attachmentCount?: number;
  attachments?: CadenceGmailImapAttachment[];
}

export interface CadenceGmailImapListResult {
  ok: boolean;
  configured: boolean;
  email?: string;
  unreadCount: number;
  messages: CadenceGmailImapMessage[];
  error?: string;
}

declare global {
  interface Window {
    cadenceDesktop?: CadenceDesktopBridge;
  }
}
