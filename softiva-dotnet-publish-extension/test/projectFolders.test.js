'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { watchProjectFolders } = require('../src/projectFolders');

test('Explorer restricts the folder action to indexed project folders', () => {
  const pkg = require('../package.json');
  assert.ok(pkg.activationEvents.includes('onStartupFinished'));
  const entries = pkg.contributes.menus['explorer/context'];
  assert.equal(entries.length, 2);
  assert.equal(entries[0].when, 'explorerResourceIsFolder && resourcePath in softivaDotnetPublish.projectFolders');
});

test('Explorer also offers Publish on C#, F# and VB project files', () => {
  const entry = require('../package.json').contributes.menus['explorer/context'][1];
  assert.equal(entry.command, 'softivaDotnetPublish.open');
  const prefix = '!explorerResourceIsFolder && resourceExtname =~ /';
  assert.ok(entry.when.startsWith(prefix));
  const end = entry.when.lastIndexOf('/');
  const pattern = new RegExp(entry.when.slice(prefix.length, end), entry.when.slice(end + 1));
  for (const ext of ['.csproj', '.fsproj', '.vbproj', '.CSPROJ']) assert.ok(pattern.test(ext));
  for (const ext of ['.cs', '.fs', '.vb', '.sln', '.csproj.user', '.vcxproj']) assert.ok(!pattern.test(ext));
});

test('folder index uses direct parents and follows changes across roots', async t => {
  const events = {};
  const subscribe = name => fn => {
    events[name] = fn;
    return {dispose() { delete events[name]; }};
  };
  const watcher = {onDidCreate:subscribe('add'), onDidDelete:subscribe('remove'), dispose() {}};
  let files = ['root/App/X.csproj','root/App/Y.fsproj','second/App/data.VBPROJ','root/Empty/File.cs'];
  let paths;
  const workspace = {
    createFileSystemWatcher: () => watcher,
    onDidRenameFiles: subscribe('rename'),
    onDidCreateFiles: subscribe('create'),
    onDidDeleteFiles: subscribe('delete'),
    onDidChangeWorkspaceFolders: subscribe('roots'),
    findFiles: async () => files.map(file => ({fsPath:path.resolve(file)}))
  };
  const commands = { executeCommand: async (action,key,value) => {
    assert.equal(action,'setContext');
    assert.equal(key,'softivaDotnetPublish.projectFolders');
    paths = value;
  }};
  const handle = watchProjectFolders({commands,workspace},{appendLine:assert.fail});
  t.after(() => handle.dispose());
  await delay(1);
  assert.deepEqual(paths,[path.resolve('root/App'),path.resolve('second/App')]);
  files.shift();
  events.remove();
  await delay(200);
  assert.equal(paths.length,2);
  files.shift();
  events.remove();
  await delay(200);
  assert.deepEqual(paths,[path.resolve('second/App')]);
  files.push('new/Another/Folder/App.csproj');
  events.add();
  await delay(200);
  assert.deepEqual(paths,[path.resolve('second/App'),path.resolve('new/Another/Folder')]);
});
