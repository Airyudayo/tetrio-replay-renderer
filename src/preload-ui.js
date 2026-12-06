const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getClientStatus: () => ipcRenderer.invoke('app:client-status'),
  setupClient: (replayPath) => ipcRenderer.invoke('app:setup-client', replayPath),
  pickReplay: () => ipcRenderer.invoke('dialog:pick-replay'),
  pickOutput: (defaultPath) => ipcRenderer.invoke('dialog:pick-output', defaultPath),
  pickAppearance: () => ipcRenderer.invoke('dialog:pick-appearance'),
  inspectReplay: (filePath) => ipcRenderer.invoke('app:inspect-replay', filePath),
  fetchReplayById: (replayId) => ipcRenderer.invoke('app:fetch-replay-by-id', replayId),
  previewRound: (filePath, roundIndex) => ipcRenderer.invoke('app:preview-round', filePath, roundIndex),
  startRender: (options) => ipcRenderer.invoke('app:start-render', options),
  stopRender: () => ipcRenderer.invoke('app:stop-render'),
  openFolder: (filePath) => ipcRenderer.invoke('app:open-folder', filePath),
  onProgress: (cb) => {
    const listener = (_ev, data) => cb(data);
    ipcRenderer.on('app:progress', listener);
    return () => ipcRenderer.removeListener('app:progress', listener);
  },
});

