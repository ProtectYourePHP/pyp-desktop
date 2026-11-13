'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('pyp', {
  getState: call('state:get'),
  openProject: call('project:open'),
  loadProject: call('project:load'),
  saveProject: call('project:save'),
  forgetProject: call('project:forget'),
  pickSubdir: call('pick:subdir'),
  importProjectFile: call('projectfile:import'),
  preview: call('preview'),
  pickPhp: call('php:pick'),
  resetPhp: call('php:reset'),
  build: call('build:start'),
  saveZip: call('zip:save'),
  reveal: call('reveal'),
  onBuildLog: (fn) => ipcRenderer.on('build:log', (e, text) => fn(text)),
  pathOfFile: (file) => webUtils.getPathForFile(file),
});
