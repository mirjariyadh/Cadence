const { contextBridge, ipcRenderer } = require('electron');

const deviceId = (() => {
  try {
    return String(ipcRenderer.sendSync('cadence:get-device-id') || '').trim() || 'cadence-desktop';
  } catch {
    return 'cadence-desktop';
  }
})();

contextBridge.exposeInMainWorld('cadenceDesktop', {
  isDesktop: true,
  platform: process.platform,
  deviceId,

  getDeviceInfo() {
    return ipcRenderer.invoke('cadence:get-device-info');
  },

  onWindowFocus(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('cadence:window-focus', listener);
    return () => ipcRenderer.removeListener('cadence:window-focus', listener);
  },

  onPowerTelemetry(callback) {
    const listener = (_event, telemetry) => callback(telemetry);
    ipcRenderer.on('cadence:power-telemetry', listener);
    return () => ipcRenderer.removeListener('cadence:power-telemetry', listener);
  },

  setPowerProfile(profile) {
    ipcRenderer.send('cadence:set-power-profile', profile || {});
  },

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

  setAutoMeetingMinutes(enabled) {
    ipcRenderer.send('cadence:set-auto-meeting-minutes', Boolean(enabled));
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

  modularInspect(payload) {
    return ipcRenderer.invoke('cadence:modular-inspect', payload || {});
  },

  modularReadFile(payload) {
    return ipcRenderer.invoke('cadence:modular-read-file', payload || {});
  },

  modularWriteFile(payload) {
    return ipcRenderer.invoke('cadence:modular-write-file', payload || {});
  },

  modularRenameLegacy(payload) {
    return ipcRenderer.invoke('cadence:modular-rename-legacy', payload || {});
  },

  modularStorageStats(payload) {
    return ipcRenderer.invoke('cadence:modular-storage-stats', payload || {});
  },

  inboxHubOpen(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-open', payload || {});
  },

  inboxHubSetBounds(bounds) {
    ipcRenderer.send('cadence:inbox-hub-bounds', bounds || {});
  },

  inboxHubClose() {
    return ipcRenderer.invoke('cadence:inbox-hub-close');
  },

  inboxHubNavigate(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-navigate', payload || {});
  },

  inboxHubStartExternalLogin(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-external-login', payload || {});
  },

  inboxHubFinishExternalLogin(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-finish-external-login', payload || {});
  },

  onInboxHubAuthStatus(callback) {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('cadence:inbox-hub-auth-status', listener);
    return () => ipcRenderer.removeListener('cadence:inbox-hub-auth-status', listener);
  },

  inboxHubGetStatus() {
    return ipcRenderer.invoke('cadence:inbox-hub-status');
  },

  inboxHubScanAll(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-scan-all', payload || {});
  },

  inboxHubFocusThread(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-focus-thread', payload || {});
  },

  inboxHubReadOpenThread(payload) {
    return ipcRenderer.invoke('cadence:inbox-hub-read-open-thread', payload || {});
  },

  openExternalUrl(url) {
    return ipcRenderer.invoke('cadence:open-external-url', url);
  },

  gmailImapGetConfig() {
    return ipcRenderer.invoke('cadence:gmail-imap-get-config');
  },

  gmailImapSaveConfig(payload) {
    return ipcRenderer.invoke('cadence:gmail-imap-save-config', payload || {});
  },

  gmailImapClearConfig() {
    return ipcRenderer.invoke('cadence:gmail-imap-clear-config');
  },

  gmailImapListMessages(payload) {
    return ipcRenderer.invoke('cadence:gmail-imap-list', payload || {});
  },

  gmailImapGetMessage(uid) {
    return ipcRenderer.invoke('cadence:gmail-imap-get-message', uid);
  },

  gmailImapMarkRead(uid) {
    return ipcRenderer.invoke('cadence:gmail-imap-mark-read', uid);
  },

  gmailImapGetAttachmentPreview(payload) {
    return ipcRenderer.invoke('cadence:gmail-imap-get-attachment-preview', payload || {});
  },

  gmailImapDownloadAttachment(payload) {
    return ipcRenderer.invoke('cadence:gmail-imap-download-attachment', payload || {});
  },

  gmailImapDownloadAllAttachments(payload) {
    return ipcRenderer.invoke('cadence:gmail-imap-download-all-attachments', payload || {});
  },

  openSavedAttachment(filePath) {
    return ipcRenderer.invoke('cadence:attachment-open-path', filePath);
  },

  showSavedAttachmentInFolder(filePath) {
    return ipcRenderer.invoke('cadence:attachment-show-in-folder', filePath);
  },

  showDesktopNotification(payload) {
    return ipcRenderer.invoke('cadence:show-desktop-notification', payload || {});
  },

  onOpenAgentInbox(callback) {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('cadence:open-agent-inbox', listener);
    return () => ipcRenderer.removeListener('cadence:open-agent-inbox', listener);
  },

  startRegionSnip() {
    return ipcRenderer.invoke('cadence:start-region-snip');
  },

  readClipboardImage() {
    return ipcRenderer.invoke('cadence:read-clipboard-image');
  },

  saveCaptureImage(payload) {
    return ipcRenderer.invoke('cadence:save-capture-image', payload || {});
  },

  readCaptureImage(payload) {
    return ipcRenderer.invoke('cadence:read-capture-image', payload || {});
  },

  deleteCaptureImage(payload) {
    return ipcRenderer.invoke('cadence:delete-capture-image', payload || {});
  },

  saveScratchpadImage(payload) {
    return ipcRenderer.invoke('cadence:save-scratchpad-image', payload || {});
  },

  readScratchpadImage(payload) {
    return ipcRenderer.invoke('cadence:read-scratchpad-image', payload || {});
  },

  deleteScratchpadImage(payload) {
    return ipcRenderer.invoke('cadence:delete-scratchpad-image', payload || {});
  },

  exportChangeSheetPdf(payload) {
    return ipcRenderer.invoke('cadence:export-change-sheet-pdf', payload || {});
  },

  revealFile(filePath) {
    return ipcRenderer.invoke('cadence:reveal-file', filePath);
  },

  startExternalGoogleAuth(payload) {
    return ipcRenderer.invoke('cadence:start-external-google-auth', payload || {});
  },

  cancelExternalGoogleAuth() {
    return ipcRenderer.invoke('cadence:cancel-external-google-auth');
  },

  getMicAccessStatus() {
    return ipcRenderer.invoke('cadence:get-mic-access-status');
  },

  openMicPrivacySettings() {
    return ipcRenderer.invoke('cadence:open-mic-privacy-settings');
  },

  onAppClosingStopTimer(callback) {
    const listener = () => callback();
    ipcRenderer.on('cadence:app-closing-stop-timer', listener);
    return () => ipcRenderer.removeListener('cadence:app-closing-stop-timer', listener);
  },

  notifyAppClosingReady() {
    ipcRenderer.send('cadence:app-closing-ready');
  },
});
