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
}

declare global {
  interface Window {
    cadenceDesktop?: CadenceDesktopBridge;
  }
}
