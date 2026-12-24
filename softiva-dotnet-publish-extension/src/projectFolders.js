'use strict';
const path = require('node:path');
const { projectPattern } = require('./publish');

// Case-insensitive matching on Linux as well as Windows.
const projectGlob = '**/*.{[cC][sS][pP][rR][oO][jJ],[fF][sS][pP][rR][oO][jJ],[vV][bB][pP][rR][oO][jJ]}';
const menuKey = 'softivaDotnetPublish.projectFolders';

async function projectFiles(workspace, exclude = null) {
  const files = await workspace.findFiles(projectGlob, exclude);
  return files.filter(uri => projectPattern.test(uri.fsPath));
}

function watchProjectFolders(vscode, output) {
  const { workspace, commands } = vscode;
  const watcher = workspace.createFileSystemWatcher(projectGlob, false, true, false);
  let files = [];
  let timer, revision = 0, disposed = false;
  async function refresh() {
    const version = ++revision;
    try {
      const projects = await projectFiles(workspace);
      if (disposed || version !== revision) return;
      // Full paths distinguish same-named folders in different workspace roots.
      files = projects;
      const parents = new Set(projects.map(uri => path.dirname(uri.fsPath)));
      await commands.executeCommand('setContext', menuKey, [...parents]);
    } catch (err) {
      output.appendLine('Could not update the Explorer publish menu: ' + err.message);
    }
  }
  function schedule() {
    revision++;
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  }
  const listeners = [
    watcher.onDidCreate(schedule),
    watcher.onDidDelete(schedule),
    workspace.onDidChangeWorkspaceFolders(schedule),
    // Explorer can report a moved directory without individual child events.
    workspace.onDidRenameFiles(schedule),
    workspace.onDidDeleteFiles(schedule),
    workspace.onDidCreateFiles(schedule)
  ];
  void refresh();
  return { get files() { return files; }, dispose() {
    disposed = true;
    clearTimeout(timer);
    for (const listener of listeners) listener.dispose();
    watcher.dispose();
    void commands.executeCommand('setContext', menuKey, []);
  } };
}

module.exports = { projectFiles, watchProjectFolders };
