const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

function getDefaultBaseDir() {
  return path.join(os.homedir(), 'Documents', 'TSV_POS_System');
}

function getSafeTargetDir(baseSavePath, subDir = '') {
  const baseDir =
    typeof baseSavePath === 'string' && baseSavePath.trim() !== ''
      ? baseSavePath.trim()
      : getDefaultBaseDir();

  const safeSubParts = String(subDir || '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .filter(part => part !== '..' && part !== '.');

  const targetDir = path.join(baseDir, ...safeSubParts);
  fs.mkdirSync(targetDir, { recursive: true });

  return targetDir;
}

function getSafeFileName(fileName) {
  return path.basename(String(fileName || 'file.txt'));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),

      // Electron 打包安全做法
      nodeIntegration: false,
      contextIsolation: true,

      // 你而家係直接用 index.html + App.jsx + Babel Standalone，
      // 暫時保留 false，避免 file:// 載入 App.jsx 白畫面。
      // 日後改成 Vite build 後，可以改返 true。
      webSecurity: false
    }
  });

  win.loadFile(path.join(__dirname, 'index.html'));
  win.setMenu(null);

  // 如果測試有白畫面，先暫時開 DevTools 睇 error
  // win.webContents.openDevTools();
}

app.whenReady().then(() => {
  ipcMain.handle('choose-backup-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose Backup / Save Location',
      properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  });

  ipcMain.handle('ensure-folder', async (event, payload = {}) => {
    const { baseSavePath, subDir } = payload;
    const targetDir = getSafeTargetDir(baseSavePath, subDir);
    return { success: true, path: targetDir };
  });

  ipcMain.handle('save-file', async (event, payload = {}) => {
    const {
      fileName,
      content,
      isBuffer = false,
      subDir = 'Backups',
      baseSavePath = ''
    } = payload;

    if (!fileName) {
      throw new Error('Missing fileName');
    }

    const targetDir = getSafeTargetDir(baseSavePath, subDir);
    const safeFileName = getSafeFileName(fileName);
    const filePath = path.join(targetDir, safeFileName);

    if (isBuffer) {
      let buffer;

      if (content instanceof ArrayBuffer) {
        buffer = Buffer.from(new Uint8Array(content));
      } else if (ArrayBuffer.isView(content)) {
        buffer = Buffer.from(content);
      } else if (Array.isArray(content)) {
        buffer = Buffer.from(content);
      } else {
        buffer = Buffer.from(content || '');
      }

      fs.writeFileSync(filePath, buffer);
    } else {
      fs.writeFileSync(filePath, String(content ?? ''), 'utf8');
    }

    return {
      success: true,
      path: filePath,
      fileName: safeFileName
    };
  });

  ipcMain.handle('list-auto-backups', async (event, payload = {}) => {
    const { baseSavePath = '', subDir = 'Backups/AutoBackups' } = payload;

    const targetDir = getSafeTargetDir(baseSavePath, subDir);

    if (!fs.existsSync(targetDir)) {
      return [];
    }

    return fs
      .readdirSync(targetDir)
      .filter(fileName => fileName.startsWith('AutoBackup_') && fileName.endsWith('.json'))
      .sort()
      .reverse()
      .map(fileName => ({
        fileName,
        path: path.join(targetDir, fileName)
      }));
  });

  ipcMain.handle('read-auto-backup', async (event, payload = {}) => {
    const {
      fileName,
      path: givenPath,
      baseSavePath = '',
      subDir = 'Backups/AutoBackups'
    } = payload;

    let filePath;

    if (givenPath && path.isAbsolute(givenPath)) {
      filePath = givenPath;
    } else {
      const targetDir = getSafeTargetDir(baseSavePath, subDir);
      filePath = path.join(targetDir, getSafeFileName(fileName));
    }

    if (!fs.existsSync(filePath)) {
      throw new Error('Auto backup file not found');
    }

    return fs.readFileSync(filePath, 'utf8');
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});