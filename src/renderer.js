'use strict';

const $ = (id) => document.getElementById(id);
const FIELDS = ['src', 'out', 'server', 'product', 'exclude', 'dataExt', 'banner'];

let current = null;      // { dir, name, cfg, projectInfo }
let lastBuild = null;    // result of the last successful build
let saveTimer = null;

function readForm() {
  const cfg = {};
  for (const f of FIELDS) cfg[f] = $(f).value;
  cfg.requireExt = $('requireExt').checked;
  cfg.binary = $('binary').checked;
  cfg.allowChange = $('allowChange').checked;
  return cfg;
}

function setText(el, text) {
  el.textContent = text;
}

async function refreshPreview() {
  setText($('preview'), await window.pyp.preview(readForm()));
}

function scheduleSave() {
  refreshPreview();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => current && window.pyp.saveProject(current.dir, readForm()), 300);
}

function showErrors(errors) {
  const box = $('errors');
  box.replaceChildren();
  for (const e of errors) {
    const p = document.createElement('p');
    setText(p, e);
    box.appendChild(p);
  }
  box.hidden = errors.length === 0;
}

function showProjectFile(info) {
  const el = $('project-file-status');
  el.replaceChildren();
  if (!info) {
    setText(el, 'Noch keine Projektdatei.');
    el.className = '';
    return;
  }
  const strong = document.createElement('strong');
  setText(strong, info.name || info.project);
  el.append(strong, document.createTextNode(` · ${info.project}`));
  el.className = 'ok';
}

function showProject(p) {
  current = p;
  lastBuild = null;
  $('empty').hidden = Boolean(p);
  $('project').hidden = !p;
  setText($('header-project'), p ? p.name : 'Kein Projekt geöffnet');
  if (!p) return;
  setText($('project-name'), p.name);
  setText($('project-dir'), p.dir);
  for (const f of FIELDS) $(f).value = p.cfg[f] || '';
  $('requireExt').checked = Boolean(p.cfg.requireExt);
  $('binary').checked = Boolean(p.cfg.binary);
  $('allowChange').checked = Boolean(p.cfg.allowChange);
  showProjectFile(p.projectInfo);
  showErrors(p.exists ? [] : ['Dieser Ordner existiert nicht mehr.']);
  $('result').hidden = true;
  $('log-box').hidden = true;
  setText($('log'), '');
  refreshPreview();
}

async function refreshSidebar() {
  const state = await window.pyp.getState();
  setText($('app-version'), ` ${state.version}`);
  const list = $('recent');
  list.replaceChildren();
  for (const r of state.recent) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent' + (current && current.dir === r.dir ? ' active' : '') + (r.exists ? '' : ' missing');
    const name = document.createElement('span');
    setText(name, r.name);
    const dir = document.createElement('small');
    setText(dir, r.dir);
    btn.append(name, dir);
    btn.addEventListener('click', async () => {
      showProject(await window.pyp.loadProject(r.dir));
      refreshSidebar();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
  if (state.recent.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    setText(li, 'Noch keine Projekte.');
    list.appendChild(li);
  }
  showPhp(state.php);
  const enc = $('encoder-status');
  setText(enc, state.encoder.ok ? `Encoder ${state.encoder.version || ''}` : 'Encoder fehlt (npm run setup)');
  enc.className = 'status ' + (state.encoder.ok ? 'ok' : 'bad');
}

function showPhp(php) {
  const el = $('php-status');
  setText(el, php.message);
  el.title = php.path || 'php aus dem Suchpfad';
  el.className = 'status ' + (php.ok ? 'ok' : 'bad');
}

async function openProject() {
  const p = await window.pyp.openProject();
  if (p) {
    showProject(p);
    refreshSidebar();
  }
}

async function importProjectFile(file) {
  if (!current) return;
  const r = await window.pyp.importProjectFile(current.dir, file || null);
  if (!r) return;
  if (r.error) {
    showErrors([r.error]);
    return;
  }
  showErrors([]);
  current = r.project;
  showProjectFile(r.project.projectInfo);
  if (!$('product').value && r.project.cfg.product) {
    $('product').value = r.project.cfg.product;
    scheduleSave();
  }
}

async function build(e) {
  e.preventDefault();
  if (!current) return;
  clearTimeout(saveTimer);
  const btn = $('build');
  btn.disabled = true;
  setText(btn, 'Wird verschlüsselt …');
  showErrors([]);
  $('result').hidden = true;
  $('saved').hidden = true;
  setText($('log'), '');
  $('log-box').hidden = false;
  const r = await window.pyp.build(current.dir, readForm());
  btn.disabled = false;
  setText(btn, 'Verschlüsseln und ZIP erstellen');
  if (!r.ok) {
    showErrors(r.errors || []);
    $('log-box').open = !r.cancelled && $('log').textContent.trim() !== '';
    if ($('log').textContent.trim() === '') $('log-box').hidden = true;
    return;
  }
  lastBuild = r;
  setText($('result-text'), `${r.zipName} · ${r.files} Dateien · ${(r.bytes / 1024).toFixed(1)} KB`);
  const note = $('result-note');
  note.hidden = !r.requireExt;
  setText(note, 'Dieser Build läuft nur auf Servern, auf denen die PYP-Extension (pyp 0.3 oder neuer) installiert ist.');
  $('result').hidden = false;
  $('result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

$('open-project').addEventListener('click', openProject);
$('open-project-2').addEventListener('click', openProject);
$('project').addEventListener('submit', build);
$('project').addEventListener('input', scheduleSave);
$('import-project-file').addEventListener('click', () => importProjectFile());

for (const b of document.querySelectorAll('button.pick')) {
  b.addEventListener('click', async () => {
    const field = $(b.dataset.for);
    const rel = await window.pyp.pickSubdir(current.dir, field.value);
    if (rel) {
      field.value = rel;
      scheduleSave();
    }
  });
}

const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
}
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const file = e.dataTransfer.files[0];
  if (file) importProjectFile(window.pyp.pathOfFile(file));
});
// a file dropped next to the drop zone must not replace the app with that file
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

$('forget').addEventListener('click', async () => {
  if (!current) return;
  await window.pyp.forgetProject(current.dir);
  showProject(null);
  refreshSidebar();
});

$('save-zip').addEventListener('click', async () => {
  if (!lastBuild) return;
  const saved = await window.pyp.saveZip(lastBuild.zip);
  if (saved) {
    lastBuild.saved = saved;
    setText($('saved'), `Gespeichert: ${saved}`);
    $('saved').hidden = false;
  }
});
$('reveal-zip').addEventListener('click', () => lastBuild && window.pyp.reveal(lastBuild.saved || lastBuild.zip));
$('reveal-out').addEventListener('click', () => lastBuild && window.pyp.reveal(lastBuild.outDir));

$('php-pick').addEventListener('click', async () => {
  const php = await window.pyp.pickPhp();
  if (php) showPhp(php);
});

window.pyp.onBuildLog((text) => {
  const log = $('log');
  log.textContent += text;
  log.scrollTop = log.scrollHeight;
});

// start with the project that was open last
(async () => {
  const state = await window.pyp.getState();
  if (state.recent[0] && state.recent[0].exists) {
    showProject(await window.pyp.loadProject(state.recent[0].dir));
  }
  refreshSidebar();
})();
