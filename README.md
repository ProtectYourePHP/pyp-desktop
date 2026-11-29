# PYP Desktop

Desktop app for [PYP (ProtectYourePHP)](https://github.com/ProtectYourePHP/ProtectYourePHP):
open a project folder, fill in the encoder settings once, press one button and get the
encrypted build as a ZIP file.

![PYP Desktop](docs/screenshot.png)

It runs the same command you would type yourself:

```bash
php bin/pyp encode --project-file=pyp.project.json \
  --src=./app --out=./dist \
  --server=https://license.example.com/api/v1/license \
  --product='OnlineShop'
```

## What it does

* **Open folder** - browse to the project you want to protect. Settings are stored per folder,
  and recently used folders are listed in the sidebar.
* **Source and output folder**, **license server URL** and **product name** as form fields.
* **Upload `pyp.project.json`** (button or drag and drop). The file contains the project
  secrets, so it is kept in the app's data directory - not in your project folder - and never
  ends up in the ZIP.
* **`--require-ext` as an opt-in**: the build then only runs on servers with the native
  [`pyp` extension](https://github.com/ProtectYourePHP/pyp-ext) 0.3 or newer.
* More options: binary format, exclude patterns, encrypted data file extensions and
  `--allow-change` (license change on the activation page; with loader 1.6 the site operator
  needs the activation token `PYP_ACTIVATION_TOKEN` for it).
* **Build** runs the bundled encoder, shows its log and offers the finished ZIP:
  *Save ZIP*, *Show in folder*, *Open output folder*.

The output folder is recreated on every build. If it contains files the app did not create,
the app asks before deleting anything.

The user interface is in English.

## Requirements

* PHP 8.1 or newer with the `sodium` and `tokenizer` extensions (in the `PATH`, or pick the
  PHP program in the sidebar). The PYP encoder itself is bundled with the app.

## Run from source

```bash
npm install
npm run setup     # installs the bundled encoder with Composer into encoder/vendor
npm start
```

`npm test` runs the tests of the build logic, including a real encoder run.
`npm run dist` builds a portable Windows executable into `dist/`.

If the app starts as a plain Node process, the environment variable `ELECTRON_RUN_AS_NODE`
is set (some editor terminals do that). Unset it before `npm start`.

## Layout

```
src/core.js       build logic (arguments, validation, encoder run, ZIP) - no Electron
src/main.js       Electron main process: dialogs, settings, IPC
src/preload.js    the API the window may use
src/index.html, renderer.js, styles.css   the window
encoder/          composer.json of the bundled PYP encoder
test/             node --test
```

## License

MIT
