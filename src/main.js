'use strict';

const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const core = require('./core');

// Tests and screenshots use their own data directory.
if (process.env.PYP_DESKTOP_DATA) {
  app.setPath('userData', process.env.PYP_DESKTOP_DATA);
}

let win = null;
let building = false;
/** Paths the renderer may ask to show in the file manager: results of builds and saved ZIP files. */
const revealable = new Set();

const dataDir = () => app.getPath('userData');
const stateFile = () => path.join(dataDir(), 'state.json');
const buildsDir = () => path.join(dataDir(), 'builds');
const projectFilesDir = () => path.join(dataDir(), 'project-files');

function encoderDir() {
  const base = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  return path.join(base, 'encoder', 'vendor', 'protectyourephp', 'protectyourephp');
}

function encoderInfo() {
  const bin = path.join(encoderDir(), 'bin', 'pyp');
  let version = null;
  try {
    const m = /const VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(encoderDir(), 'loader', 'pyp-loader.php'), 'utf8'));
    version = m ? m[1] : null;
  } catch (e) {
    // reported as "missing" below
  }
  return { bin, ok: fs.existsSync(bin), version };
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return { php: '', projects: {}, recent: [], ...s };
  } catch (e) {
    return { php: '', projects: {}, recent: [] };
  }
}

function saveState(state) {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = `${stateFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, stateFile());
}

function projectView(state, dir) {
  const cfg = { ...core.DEFAULTS, ...(state.projects[dir] || {}) };
  if (!state.projects[dir] && !fs.existsSync(path.join(dir, 'app'))) {
    cfg.src = '.';   // no ./app folder: protect the project folder itself
    cfg.out = `../${path.basename(dir)}-dist`;
  }
  let projectInfo = null;
  if (cfg.projectFile) {
    try {
      projectInfo = core.readProjectFile(cfg.projectFile);
    } catch (e) {
      cfg.projectFile = '';
    }
  }
  return { dir, name: path.basename(dir), cfg, projectInfo, exists: fs.existsSync(dir) };
}

function remember(state, dir) {
  state.recent = [dir, ...state.recent.filter((d) => d !== dir)].slice(0, 30);
}

function cleanCfg(cfg) {
  const out = {};
  for (const key of Object.keys(core.DEFAULTS)) {
    const v = cfg ? cfg[key] : undefined;
    out[key] = typeof core.DEFAULTS[key] === 'boolean' ? Boolean(v) : String(v == null ? core.DEFAULTS[key] : v);
  }
  return out;
}

function importProjectFile(state, dir, file) {
  const info = core.readProjectFile(file);
  fs.mkdirSync(projectFilesDir(), { recursive: true });
  const target = path.join(projectFilesDir(), `${info.project}.json`);
  fs.copyFileSync(file, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch (e) {
    // not supported on every file system
  }
  const base = state.projects[dir] ? cleanCfg(state.projects[dir]) : projectView(state, dir).cfg;
  state.projects[dir] = { ...base, projectFile: target };
  if (!state.projects[dir].product && info.name) {
    state.projects[dir].product = info.name;
  }
  saveState(state);
  return projectView(state, dir);
}

function zipName(dir, cfg) {
  const base = (cfg.product || path.basename(dir)).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'build';
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${base}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.zip`;
}

function registerIpc() {
  ipcMain.handle('state:get', async () => {
    const state = loadState();
    return {
      recent: state.recent.map((d) => ({ dir: d, name: path.basename(d), exists: fs.existsSync(d) })),
      php: { path: state.php, ...(await core.checkPhp(state.php)) },
      encoder: encoderInfo(),
      version: app.getVersion(),
    };
  });

  ipcMain.handle('project:open', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Projektordner öffnen', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const state = loadState();
    const dir = r.filePaths[0];
    remember(state, dir);
    saveState(state);
    return projectView(state, dir);
  });

  ipcMain.handle('project:load', (e, dir) => {
    const state = loadState();
    if (!state.recent.includes(dir)) return null;
    remember(state, dir);
    saveState(state);
    return projectView(state, dir);
  });

  ipcMain.handle('project:save', (e, dir, cfg) => {
    const state = loadState();
    if (!state.recent.includes(dir)) return false;
    const clean = cleanCfg(cfg);
    clean.projectFile = (state.projects[dir] || {}).projectFile || '';   // only set by an import
    state.projects[dir] = clean;
    saveState(state);
    return true;
  });

  ipcMain.handle('project:forget', (e, dir) => {
    const state = loadState();
    state.recent = state.recent.filter((d) => d !== dir);
    delete state.projects[dir];
    saveState(state);
    return true;
  });

  ipcMain.handle('pick:subdir', async (e, dir, current) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Ordner wählen', defaultPath: core.resolveIn(dir, current), properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const rel = path.relative(dir, r.filePaths[0]).split(path.sep).join('/');
    if (rel === '') return '.';
    return path.isAbsolute(rel) ? r.filePaths[0] : (rel.startsWith('..') ? rel : `./${rel}`);
  });

  ipcMain.handle('projectfile:import', async (e, dir, file) => {
    const state = loadState();
    if (!state.recent.includes(dir)) return { error: 'Bitte zuerst einen Projektordner öffnen.' };
    if (!file) {
      const r = await dialog.showOpenDialog(win, {
        title: 'pyp.project.json auswählen', defaultPath: dir, properties: ['openFile'],
        filters: [{ name: 'PYP-Projektdatei', extensions: ['json'] }],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      file = r.filePaths[0];
    }
    try {
      return { project: importProjectFile(state, dir, file) };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.handle('preview', (e, cfg) => core.commandPreview(cleanCfg(cfg)));

  ipcMain.handle('php:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'PHP-Programmdatei auswählen (php.exe / php)', properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const state = loadState();
    state.php = r.filePaths[0];
    saveState(state);
    return { path: state.php, ...(await core.checkPhp(state.php)) };
  });

  ipcMain.handle('php:reset', async () => {
    const state = loadState();
    state.php = '';
    saveState(state);
    return { path: '', ...(await core.checkPhp('')) };
  });

  ipcMain.handle('build:start', async (e, dir, cfgIn) => {
    if (building) return { ok: false, errors: ['Es läuft bereits ein Build.'] };
    const state = loadState();
    if (!state.recent.includes(dir)) return { ok: false, errors: ['Bitte zuerst einen Projektordner öffnen.'] };
    const cfg = cleanCfg(cfgIn);
    cfg.projectFile = (state.projects[dir] || {}).projectFile || '';
    state.projects[dir] = cfg;
    saveState(state);

    const errors = core.validate(dir, cfg);
    const enc = encoderInfo();
    if (!enc.ok) errors.push('Der mitgelieferte Encoder fehlt. Bitte "npm run setup" ausführen.');
    const php = await core.checkPhp(state.php);
    if (!php.ok) errors.push(php.message);
    if (errors.length) return { ok: false, errors };

    const outDir = core.resolveIn(dir, cfg.out);
    if (core.outputState(outDir) === 'foreign') {
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: ['Abbrechen', 'Inhalt löschen und bauen'], defaultId: 0, cancelId: 0,
        title: 'Ausgabeordner ist nicht leer',
        message: 'Der Ausgabeordner enthält Dateien, die nicht von PYP Desktop stammen.',
        detail: `${outDir}\n\nBeim Bauen wird der gesamte Inhalt dieses Ordners gelöscht.`,
      });
      if (r.response !== 1) return { ok: false, cancelled: true, errors: [] };
    }

    building = true;
    const log = (text) => win && !win.isDestroyed() && win.webContents.send('build:log', text);
    try {
      const zipFile = path.join(buildsDir(), zipName(dir, cfg));
      log(`PHP ${php.version}, Encoder ${enc.version || '?'}\n${core.commandPreview(cfg)}\n\n`);
      const res = await core.build({ phpBin: state.php, pypBin: enc.bin, projectDir: dir, cfg, zipFile, onLog: log });
      if (!res.ok) {
        return { ok: false, errors: [`Der Encoder hat mit Fehlercode ${res.code} abgebrochen. Details stehen im Protokoll.`] };
      }
      log(`\nZIP erstellt: ${res.files} Dateien, ${(res.bytes / 1024).toFixed(1)} KB\n`);
      revealable.add(res.zip).add(outDir);
      return { ok: true, zip: res.zip, zipName: path.basename(res.zip), files: res.files, bytes: res.bytes, outDir, requireExt: cfg.requireExt };
    } catch (err) {
      return { ok: false, errors: [err.message] };
    } finally {
      building = false;
    }
  });

  // Only ZIP files this app has built can be saved or revealed.
  const ownZip = (file) => typeof file === 'string' && path.dirname(path.resolve(file)) === buildsDir() && fs.existsSync(file);

  ipcMain.handle('zip:save', async (e, file) => {
    if (!ownZip(file)) return null;
    const r = await dialog.showSaveDialog(win, {
      title: 'ZIP speichern', defaultPath: path.join(app.getPath('downloads'), path.basename(file)),
      filters: [{ name: 'ZIP-Archiv', extensions: ['zip'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.copyFileSync(file, r.filePath);
    revealable.add(r.filePath);
    return r.filePath;
  });

  ipcMain.handle('reveal', (e, file) => {
    if (!revealable.has(file) || !fs.existsSync(file)) return false;
    if (fs.statSync(file).isDirectory()) shell.openPath(file);
    else shell.showItemInFolder(file);
    return true;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 820, minWidth: 860, minHeight: 600,
    title: 'PYP Desktop', backgroundColor: nativeTheme.shouldUseDarkColors ? '#0d1117' : '#ffffff', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Screenshot mode for automated checks of the UI.
  if (process.env.PYP_DESKTOP_SHOT) {
    win.webContents.once('did-finish-load', () => {
      if (process.env.PYP_DESKTOP_SHOT_JS) {
        setTimeout(() => win.webContents.executeJavaScript(process.env.PYP_DESKTOP_SHOT_JS), 800);
      }
      setTimeout(async () => {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(process.env.PYP_DESKTOP_SHOT, image.toPNG());
        app.quit();
      }, Number(process.env.PYP_DESKTOP_SHOT_DELAY || 1500));
    });
  }
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
