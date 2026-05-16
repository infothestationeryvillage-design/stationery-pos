const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  chooseBackupFolder: () => ipcRenderer.invoke('choose-backup-folder'),

  saveFile: (payload) => ipcRenderer.invoke('save-file', payload),

  listAutoBackups: (payload) => ipcRenderer.invoke('list-auto-backups', payload),

  readAutoBackup: (payload) => ipcRenderer.invoke('read-auto-backup', payload),

  ensureFolder: (payload) => ipcRenderer.invoke('ensure-folder', payload)
});