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

export interface CadenceDesktopBridge {
  isDesktop: boolean;
  platform: string;
  syncTimerState: (payload: CadenceDesktopTimerState) => void;
  toggleMiniTimer: (open?: boolean) => void;
  sendMiniTimerAction: (action: CadenceDesktopCommand) => void;
  onTimerState: (callback: (state: CadenceDesktopTimerState) => void) => () => void;
  onMiniTimerVisibility: (callback: (isOpen: boolean) => void) => () => void;
  onTimerCommand: (callback: (command: CadenceDesktopCommand) => void) => () => void;
  onActivityDelta?: (callback: (delta: CadenceDesktopActivityDelta) => void) => () => void;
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
}

declare global {
  interface Window {
    cadenceDesktop?: CadenceDesktopBridge;
  }
}
