const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceSnipOverlay', {
  onInit(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('cadence:snip-init', listener);
    return () => ipcRenderer.removeListener('cadence:snip-init', listener);
  },
  onReset(callback) {
    const listener = () => callback();
    ipcRenderer.on('cadence:snip-reset', listener);
    return () => ipcRenderer.removeListener('cadence:snip-reset', listener);
  },
  notifyReady(displayId) {
    ipcRenderer.send('cadence:snip-ready', displayId);
  },
  completeSelection(payload) {
    ipcRenderer.send('cadence:snip-complete', payload);
  },
  cancel() {
    ipcRenderer.send('cadence:snip-cancel');
  },
});
