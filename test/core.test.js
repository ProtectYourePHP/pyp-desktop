'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const core = require('../src/core');

const pypBin = path.join(__dirname, '..', 'encoder', 'vendor', 'protectyourephp', 'protectyourephp', 'bin', 'pyp');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pyp-desktop-test-'));
}

function projectFile(dir) {
  const file = path.join(dir, 'pyp.project.json');
  fs.writeFileSync(file, JSON.stringify({
    project: 'prj_0123456789ab', name: 'Test Shop',
    secret: crypto.randomBytes(32).toString('base64'),
    sign_public: crypto.randomBytes(32).toString('base64'),
    sign_secret: crypto.randomBytes(64).toString('base64'),
  }));
  return file;
}

/** Number of entries in a ZIP file, read from its end-of-central-directory record. */
function zipEntries(file) {
  const buf = fs.readFileSync(file);
  const at = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(at >= 0, 'not a zip file');
  return buf.readUInt16LE(at + 10);
}

test('buildArgs: absolute paths, options only when set', () => {
  const dir = path.resolve('/work/shop');
  const args = core.buildArgs(dir, { ...core.DEFAULTS, projectFile: '/data/p.json', server: ' https://l.example/api ', product: 'Online Shop' });
  assert.deepEqual(args, [
    'encode', '--project-file=/data/p.json', `--src=${path.join(dir, 'app')}`, `--out=${path.join(dir, 'dist')}`,
    '--server=https://l.example/api', '--product=Online Shop',
  ]);
  const more = core.buildArgs(dir, { ...core.DEFAULTS, projectFile: 'p', requireExt: true, exclude: 'tests/*, *.md', dataExt: 'xml tpl' });
  assert.deepEqual(more.slice(4), ['--exclude=tests/*,*.md', '--data-ext=xml,tpl', '--require-ext']);
});

test('commandPreview: reads like the documented command', () => {
  const text = core.commandPreview({ ...core.DEFAULTS, server: 'https://pyp.devpage.ch/api/v1/license', product: 'OnlineShop', requireExt: true });
  assert.equal(text, [
    'php bin/pyp encode --project-file=pyp.project.json',
    '--src=./app --out=./dist',
    '--server=https://pyp.devpage.ch/api/v1/license',
    '--product=OnlineShop',
    '--require-ext',
  ].join(' \\\n  '));
  const fmt = { ...core.DEFAULTS, projectFile: 'p', binary: true, banner: ' (c) Example ' };
  assert.deepEqual(core.buildArgs(path.resolve('/w'), fmt).slice(-2), ['--binary', '--banner=(c) Example']);
  assert.match(core.commandPreview(fmt), /--binary --banner='\(c\) Example'/);
  const change = { ...core.DEFAULTS, projectFile: 'p', allowChange: true };
  assert.ok(core.buildArgs(path.resolve('/w'), change).includes('--allow-change'));
  assert.match(core.commandPreview(change), /--allow-change/);
  assert.ok(!core.buildArgs(path.resolve('/w'), { ...core.DEFAULTS, projectFile: 'p' }).includes('--allow-change'));
  assert.match(core.commandPreview({ ...core.DEFAULTS, product: "Bob's Shop" }), /--product='Bob'\\''s Shop'/);
});

test('readProjectFile: accepts a project file, rejects anything else, never returns secrets', () => {
  const dir = tmpDir();
  assert.deepEqual(core.readProjectFile(projectFile(dir)), { project: 'prj_0123456789ab', name: 'Test Shop' });
  fs.writeFileSync(path.join(dir, 'bad.json'), '{"project":"x"}');
  assert.throws(() => core.readProjectFile(path.join(dir, 'bad.json')), /not a valid pyp.project.json/);
  fs.writeFileSync(path.join(dir, 'nojson.json'), 'hello');
  assert.throws(() => core.readProjectFile(path.join(dir, 'nojson.json')), /not valid JSON/);
});

test('validate: source, output and project file', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'app'));
  const ok = { ...core.DEFAULTS, projectFile: projectFile(dir) };
  assert.deepEqual(core.validate(dir, ok), []);
  assert.match(core.validate(dir, { ...ok, src: './missing' })[0], /source folder does not exist/);
  assert.match(core.validate(dir, { ...ok, out: './app' })[0], /must not be the source folder/);
  assert.match(core.validate(dir, { ...ok, out: '.' })[0], /must not be the source folder/);
  assert.match(core.validate(dir, { ...ok, projectFile: '' })[0], /pyp.project.json/);
  assert.match(core.validate(dir, { ...ok, server: 'ftp://x' })[0], /http/);
  assert.match(core.validate(path.join(dir, 'nope'), ok)[0], /project folder/);
});

test('outputState: only folders created by the app count as its own', () => {
  const dir = tmpDir();
  const out = path.join(dir, 'dist');
  assert.equal(core.outputState(out), 'new');
  fs.mkdirSync(out);
  assert.equal(core.outputState(out), 'new');
  fs.writeFileSync(path.join(out, 'important.txt'), 'x');
  assert.equal(core.outputState(out), 'foreign');
  fs.writeFileSync(path.join(out, core.MARKER), '');
  assert.equal(core.outputState(out), 'ours');
});

test('zipDir: packs the folder content without the marker', async () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'd', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'd', 'a.php'), '<?php');
  fs.writeFileSync(path.join(dir, 'd', 'sub', 'b.txt'), 'b');
  fs.writeFileSync(path.join(dir, 'd', core.MARKER), '');
  const zip = path.join(dir, 'out', 'x.zip');
  assert.equal(await core.zipDir(path.join(dir, 'd'), zip), 2);
  assert.equal(zipEntries(zip), 2);
  assert.deepEqual(core.listFiles(path.join(dir, 'd')).sort(), ['a.php', 'sub/b.txt']);
});

test('build: encodes a project with the bundled encoder and produces the ZIP', async (t) => {
  const php = await core.checkPhp('');
  if (!php.ok || !fs.existsSync(pypBin)) {
    t.skip('needs PHP 8.1+ and "npm run setup"');
    return;
  }
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, 'app', 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app', 'index.php'), "<?php require __DIR__ . '/src/Secret.php'; echo secret_answer(), \"\\n\";\n");
  fs.writeFileSync(path.join(dir, 'app', 'src', 'Secret.php'), '<?php function secret_answer(): int { $topSecretValue = 41; return $topSecretValue + 1; }\n');
  fs.writeFileSync(path.join(dir, 'app', 'style.css'), 'body{}');
  execFileSync('php', [pypBin, 'init', `--project-file=${path.join(dir, 'pyp.project.json')}`, '--name=Demo']);
  const cfg = { ...core.DEFAULTS, projectFile: path.join(dir, 'pyp.project.json'), product: 'Demo' };
  assert.deepEqual(core.validate(dir, cfg), []);

  let log = '';
  const zip = path.join(dir, 'builds', 'demo.zip');
  const res = await core.build({ phpBin: '', pypBin, projectDir: dir, cfg, zipFile: zip, onLog: (s) => { log += s; } });
  assert.equal(res.ok, true, log);
  assert.match(log, /Encoded 2 PHP file/);
  const encoded = fs.readFileSync(path.join(dir, 'dist', 'src', 'Secret.php'), 'latin1');
  assert.ok(!encoded.includes('topSecretValue'), 'source must not be readable');
  assert.ok(fs.existsSync(path.join(dir, 'dist', 'pyp', 'pyp-loader.php')));
  assert.equal(core.outputState(path.join(dir, 'dist')), 'ours');
  assert.equal(res.files, zipEntries(zip));
  assert.ok(!core.listFiles(path.join(dir, 'dist')).includes('pyp.project.json'), 'project secrets must not be in the build');
  // without a license server the encoded app simply runs
  assert.equal(execFileSync('php', [path.join(dir, 'dist', 'index.php')]).toString().trim(), '42');

  // a second build replaces the output; --require-ext builds refuse to run without the extension
  const res2 = await core.build({ phpBin: '', pypBin, projectDir: dir, cfg: { ...cfg, requireExt: true }, zipFile: zip, onLog: () => {} });
  assert.equal(res2.ok, true);
  assert.throws(() => execFileSync('php', [path.join(dir, 'dist', 'index.php')], { stdio: 'pipe' }), /requires the PYP PHP extension/);

  // a failing encode is reported, no ZIP is claimed
  const bad = await core.build({ phpBin: '', pypBin, projectDir: dir, cfg: { ...cfg, projectFile: path.join(dir, 'app', 'style.css') }, zipFile: zip, onLog: () => {} });
  assert.equal(bad.ok, false);
});
