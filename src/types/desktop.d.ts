export interface CadenceDesktopTimerState {
  active: boolean;
  isPaused: boolean;
  elapsedSeconds: number;
  projectName: string;
  taskTitle: string;
  projectColor: string;
}

export type CadenceDesktopCommand = 'pause' | 'resume' | 'stop' | 'focus';

export interface CadenceDesktopBridge {
  isDesktop: boolean;
  platform: string;
  syncTimerState: (payload: CadenceDesktopTimerState) => void;
  toggleMiniTimer: (open?: boolean) => void;
  sendMiniTimerAction: (action: CadenceDesktopCommand) => void;
  onTimerState: (callback: (state: CadenceDesktopTimerState) => void) => () => void;
  onMiniTimerVisibility: (callback: (isOpen: boolean) => void) => () => void;
  onTimerCommand: (callback: (command: CadenceDesktopCommand) => void) => () => void;
}

declare global {
  interface Window {
    cadenceDesktop?: CadenceDesktopBridge;
  }
}
