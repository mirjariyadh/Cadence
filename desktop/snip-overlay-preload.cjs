const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceSnipOverlay', {
  onInit(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('cadence:snip-init', listener);
    return () => ipcRenderer.removeListener('cadence:snip-init', listener);
  },
  completeSelection(payload) {
    ipcRenderer.send('cadence:snip-complete', payload);
  },
  cancel() {
    ipcRenderer.send('cadence:snip-cancel');
  },
});
