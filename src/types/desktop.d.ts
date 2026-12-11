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
  globalClicksKeysActive?: boolean;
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

export interface CadenceGmailBankEmailItem {
  uid: string;
  messageId: string;
  from: string;
  subject: string;
  date: string;
  bankHint: 'Prime Bank' | 'UCB' | 'DBBL';
  text: string;
}

export interface CadenceSyncGmailBankEmailsResult {
  ok: boolean;
  emails?: CadenceGmailBankEmailItem[];
  checkedIds?: string[];
  totalMatchedInboxCount?: number;
  error?: string;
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
  syncGmailBankEmails?: (payload: {
    email: string;
    appPassword: string;
    processedIds: string[];
  }) => Promise<CadenceSyncGmailBankEmailsResult>;
}

declare global {
  interface Window {
    cadenceDesktop?: CadenceDesktopBridge;
  }
}
