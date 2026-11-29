'use strict';
// Build logic of PYP Desktop. No Electron in here, so it can be tested with plain Node.

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const yazl = require('yazl');

/** Written into every output directory this app creates, so it only ever empties its own. */
const MARKER = '.pyp-desktop-build';

const DEFAULTS = {
  src: './app',
  out: './dist',
  server: '',
  product: '',
  requireExt: false,
  exclude: '',
  dataExt: '',
  banner: '',
  binary: false,
  allowChange: false,
  projectFile: '',
};

function resolveIn(projectDir, p) {
  return path.resolve(projectDir, p || '.');
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Validates a pyp.project.json and returns its public facts (never the secrets). */
function readProjectFile(file) {
  let p;
  try {
    p = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error('The file is not valid JSON.');
  }
  const b64len = (v) => (typeof v === 'string' ? Buffer.from(v, 'base64').length : -1);
  if (!p || typeof p !== 'object' || !/^[A-Za-z0-9_-]{4,64}$/.test(String(p.project || ''))
    || b64len(p.secret) !== 32 || b64len(p.sign_public) !== 32) {
    throw new Error('This is not a valid pyp.project.json (project id, secret or signing key missing).');
  }
  return { project: p.project, name: typeof p.name === 'string' ? p.name : '' };
}

/** @returns {string[]} problems that prevent a build (empty = ok) */
function validate(projectDir, cfg) {
  const errors = [];
  if (!projectDir || !fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
    return ['Open a project folder first.'];
  }
  const src = resolveIn(projectDir, cfg.src);
  const out = resolveIn(projectDir, cfg.out);
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
    errors.push(`The source folder does not exist: ${src}`);
  }
  if (!cfg.out || !String(cfg.out).trim()) {
    errors.push('Enter an output folder.');
  } else if (isInside(out, src)) {
    errors.push('The output folder must not be the source folder or one of its parent folders.');
  } else if (path.parse(out).root === out) {
    errors.push('The output folder must not be a drive or root directory.');
  }
  if (!cfg.projectFile || !fs.existsSync(cfg.projectFile)) {
    errors.push('Upload the pyp.project.json of the project.');
  } else {
    try {
      readProjectFile(cfg.projectFile);
    } catch (e) {
      errors.push(e.message);
    }
  }
  if (cfg.server && !/^https?:\/\/[^\s/]+/i.test(cfg.server)) {
    errors.push('The license server URL must start with http:// or https://.');
  }
  return errors;
}

/** Arguments for "php bin/pyp ..." (absolute paths, passed without a shell). */
function buildArgs(projectDir, cfg) {
  const args = [
    'encode',
    `--project-file=${cfg.projectFile}`,
    `--src=${resolveIn(projectDir, cfg.src)}`,
    `--out=${resolveIn(projectDir, cfg.out)}`,
  ];
  if (cfg.server) args.push(`--server=${cfg.server.trim()}`);
  if (cfg.product) args.push(`--product=${cfg.product.trim()}`);
  const list = (v) => String(v || '').split(/[\s,;]+/).filter(Boolean).join(',');
  if (list(cfg.exclude)) args.push(`--exclude=${list(cfg.exclude)}`);
  if (list(cfg.dataExt)) args.push(`--data-ext=${list(cfg.dataExt)}`);
  if (cfg.requireExt) args.push('--require-ext');
  if (cfg.binary) args.push('--binary');
  if (cfg.allowChange) args.push('--allow-change');
  if (String(cfg.banner || '').trim()) args.push(`--banner=${String(cfg.banner).trim()}`);
  return args;
}

/** The command as a person would type it in the project folder (for display only). */
function commandPreview(cfg) {
  const q = (v) => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`);
  const lines = ['php bin/pyp encode --project-file=pyp.project.json', `--src=${q(cfg.src || '.')} --out=${q(cfg.out || '')}`];
  if (cfg.server) lines.push(`--server=${q(cfg.server.trim())}`);
  if (cfg.product) lines.push(`--product=${q(cfg.product.trim())}`);
  const list = (v) => String(v || '').split(/[\s,;]+/).filter(Boolean).join(',');
  const extra = [];
  if (list(cfg.exclude)) extra.push(`--exclude=${q(list(cfg.exclude))}`);
  if (list(cfg.dataExt)) extra.push(`--data-ext=${q(list(cfg.dataExt))}`);
  if (cfg.requireExt) extra.push('--require-ext');
  if (cfg.binary) extra.push('--binary');
  if (cfg.allowChange) extra.push('--allow-change');
  if (String(cfg.banner || '').trim()) extra.push(`--banner=${q(String(cfg.banner).trim())}`);
  if (extra.length) lines.push(extra.join(' '));
  return lines.join(' \\\n  ');
}

/** Checks a PHP binary: version and the extensions the encoder needs. */
function checkPhp(phpBin) {
  return new Promise((resolve) => {
    const code = 'echo PHP_VERSION, "|", (int)extension_loaded("sodium"), "|", (int)extension_loaded("tokenizer");';
    execFile(phpBin || 'php', ['-r', code], { timeout: 15000, windowsHide: true }, (err, stdout) => {
      const m = /^(\d+)\.(\d+)\.[^|]*\|([01])\|([01])$/.exec(String(stdout || '').trim());
      if (err || !m) {
        resolve({ ok: false, message: 'PHP was not found. Install PHP 8.1 or newer, or choose the PHP executable.' });
        return;
      }
      const version = String(stdout).trim().split('|')[0];
      const missing = [m[3] === '1' ? null : 'sodium', m[4] === '1' ? null : 'tokenizer'].filter(Boolean);
      if (Number(m[1]) < 8 || (Number(m[1]) === 8 && Number(m[2]) < 1)) {
        resolve({ ok: false, version, message: `PHP ${version} is too old. The encoder needs PHP 8.1 or newer.` });
      } else if (missing.length) {
        resolve({ ok: false, version, message: `PHP ${version} lacks the extension ${missing.join(' and ')}.` });
      } else {
        resolve({ ok: true, version, message: `PHP ${version}` });
      }
    });
  });
}

/**
 * State of the output directory before a build:
 *   'new'      does not exist or is empty
 *   'ours'     created by this app (safe to empty)
 *   'foreign'  contains files this app did not create - needs the user's consent
 */
function outputState(outDir) {
  if (!fs.existsSync(outDir)) return 'new';
  const entries = fs.readdirSync(outDir);
  if (entries.length === 0) return 'new';
  return entries.includes(MARKER) ? 'ours' : 'foreign';
}

function prepareOutput(outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
}

function runPhp(phpBin, args, cwd, onLog) {
  return new Promise((resolve, reject) => {
    const child = spawn(phpBin || 'php', args, { cwd, windowsHide: true });
    child.stdout.on('data', (d) => onLog(d.toString()));
    child.stderr.on('data', (d) => onLog(d.toString()));
    child.on('error', (e) => reject(new Error(`PHP could not be started: ${e.message}`)));
    child.on('close', (code) => resolve(code));
  });
}

function listFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(full, base, out);
    } else if (entry.isFile() && entry.name !== MARKER) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
  return out;
}

/** Packs the content of dir (not the directory itself) into zipFile. Returns the number of files. */
function zipDir(dir, zipFile) {
  return new Promise((resolve, reject) => {
    const files = listFiles(dir).sort();
    const zip = new yazl.ZipFile();
    for (const rel of files) {
      zip.addFile(path.join(dir, rel), rel);
    }
    fs.mkdirSync(path.dirname(zipFile), { recursive: true });
    const stream = fs.createWriteStream(zipFile);
    stream.on('error', reject);
    stream.on('close', () => resolve(files.length));
    zip.outputStream.on('error', reject).pipe(stream);
    zip.end();
  });
}

/**
 * Encode + zip. The caller has already validated the config and settled what happens to a
 * non-empty output directory (see outputState).
 * @returns {Promise<{ok:boolean, code:number, zip?:string, files?:number, bytes?:number}>}
 */
async function build({ phpBin, pypBin, projectDir, cfg, zipFile, onLog }) {
  const outDir = resolveIn(projectDir, cfg.out);
  prepareOutput(outDir);
  const code = await runPhp(phpBin, [pypBin, ...buildArgs(projectDir, cfg)], projectDir, onLog);
  if (code !== 0) {
    return { ok: false, code };
  }
  const files = await zipDir(outDir, zipFile);
  fs.writeFileSync(path.join(outDir, MARKER), 'Created by PYP Desktop. This folder is replaced on every build.\n');
  return { ok: true, code, zip: zipFile, files, bytes: fs.statSync(zipFile).size };
}

module.exports = {
  DEFAULTS, MARKER, resolveIn, readProjectFile, validate, buildArgs, commandPreview, checkPhp,
  outputState, prepareOutput, zipDir, listFiles, build,
};
