const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceDesktop', {
  isDesktop: true,
  platform: process.platform,

  syncTimerState(payload) {
    ipcRenderer.send('cadence:timer-state', payload);
  },

  toggleMiniTimer(open) {
    ipcRenderer.send('cadence:mini-timer-toggle', typeof open === 'boolean' ? open : null);
  },

  sendMiniTimerAction(action) {
    ipcRenderer.send('cadence:mini-timer-action', action);
  },

  onTimerState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('cadence:timer-state-update', listener);
    return () => ipcRenderer.removeListener('cadence:timer-state-update', listener);
  },

  onMiniTimerVisibility(callback) {
    const listener = (_event, isOpen) => callback(Boolean(isOpen));
    ipcRenderer.on('cadence:mini-timer-visibility', listener);
    return () => ipcRenderer.removeListener('cadence:mini-timer-visibility', listener);
  },

  onTimerCommand(callback) {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('cadence:timer-command', listener);
    return () => ipcRenderer.removeListener('cadence:timer-command', listener);
  },

  onActivityDelta(callback) {
    const listener = (_event, delta) => callback(delta);
    ipcRenderer.on('cadence:activity-delta', listener);
    return () => ipcRenderer.removeListener('cadence:activity-delta', listener);
  },

  onSystemIdleChange(callback) {
    const listener = (_event, idleState) => callback(idleState);
    ipcRenderer.on('cadence:system-idle-change', listener);
    return () => ipcRenderer.removeListener('cadence:system-idle-change', listener);
  },

  onDisplayContext(callback) {
    const listener = (_event, context) => callback(context);
    ipcRenderer.on('cadence:display-context-update', listener);
    return () => ipcRenderer.removeListener('cadence:display-context-update', listener);
  },

  setAutoDisplayTracking(enabled) {
    ipcRenderer.send('cadence:set-auto-display-tracking', Boolean(enabled));
  },

  pickBackupFolder(currentPath) {
    return ipcRenderer.invoke('cadence:pick-backup-folder', currentPath || '');
  },

  exportJsonBackup(payload) {
    return ipcRenderer.invoke('cadence:export-json-backup', payload);
  },

  importJsonBackup(payload) {
    return ipcRenderer.invoke('cadence:import-json-backup', payload);
  },

  readDefaultJsonBackup(payload) {
    return ipcRenderer.invoke('cadence:read-default-json-backup', payload);
  },

  syncGmailBankEmails(payload) {
    return ipcRenderer.invoke('cadence:sync-gmail-bank-emails', payload);
  },
});
