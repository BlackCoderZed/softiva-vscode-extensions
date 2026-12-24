'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { inspectProject, projectPattern, profiles, saveProfile, plan } = require('./publish');

const { window, workspace, Uri } = vscode;
const asLabel = uri => workspace.asRelativePath(uri, true);
const projectGlob = '**/*.{csproj,fsproj,vbproj}';
const excludeGlob = '**/{bin,obj,node_modules,.git,.vs}/**';

async function chooseFolderProject(folder) {
  // Check direct children first, even when excluded by workspace search settings.
  const entries = await workspace.fs.readDirectory(folder);
  let matches = entries
    .filter(([name, type]) => (type & vscode.FileType.File) && projectPattern.test(name))
    .map(([name]) => Uri.joinPath(folder, name));
  if (!matches.length) {
    matches = await workspace.findFiles(new vscode.RelativePattern(folder, projectGlob), excludeGlob);
  }
  if (!matches.length) {
    await window.showInformationMessage('No .NET project found in ' + asLabel(folder) + '.');
    return;
  }
  if (matches.length === 1) return matches[0];
  const items = matches.map(uri => ({ label: path.relative(folder.fsPath, uri.fsPath), uri }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const choice = await window.showQuickPick(items, {
    title: 'Softiva .NET Publish',
    placeHolder: 'Select a project in ' + asLabel(folder)
  });
  return choice?.uri;
}
async function findProjects(requested) {
  const files = await workspace.findFiles(projectGlob, excludeGlob);
  const active = requested || window.activeTextEditor?.document.uri;
  if (active && projectPattern.test(active.fsPath) && !files.some(f => f.fsPath === active.fsPath)) files.push(active);
  const priority = f => {
    if (active?.fsPath === f.fsPath) return Infinity;
    const dir = path.dirname(f.fsPath) + path.sep;
    return active?.fsPath.startsWith(dir) ? dir.length : 0;
  };
  return files.filter(f => f.scheme === 'file' || f.scheme === 'vscode-remote')
    .sort((a,b) => priority(b) - priority(a) || asLabel(a).localeCompare(asLabel(b)));
}

function render(webview, media) {
  const nonce = randomBytes(16).toString('hex');
  return fs.readFileSync(Uri.joinPath(media, 'index.html').fsPath, 'utf8')
    .replaceAll('{{nonce}}', nonce).replaceAll('{{source}}', webview.cspSource)
    .replaceAll('{{media}}', webview.asWebviewUri(media).toString());
}

function runPublish(job, output, send, token) {
  return new Promise((resolve, reject) => {
    output.clear();
    output.appendLine('Working directory: ' + job.cwd + '\n' + job.command + '\n');
    const proc = spawn('dotnet', job.args, { cwd: job.cwd, windowsHide: true, shell: false,
      env: { ...process.env,
        MSBUILDTERMINALLOGGER: 'off' } });
    const cancel = token.onCancellationRequested(() => {
      if (proc.exitCode === null && proc.pid) {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true })
            .on('error', () => proc.kill());
        } else proc.kill('SIGTERM');
      }
    });
    for (const stream of [proc.stdout, proc.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        output.append(chunk);
        const last = chunk.trim().split(/\r?\n/).pop();
        if (last) send({ type: 'line', text: last.trim().slice(-220) });
      });
    }
    proc.once('error', reject);
    proc.once('close', code => {
      cancel.dispose();
      if (token.isCancellationRequested) return resolve(false);
      if (code !== 0) return reject(new Error('Publish failed (exit code ' + code + '). See the output for details.'));
      if (!fs.existsSync(job.dest)) return reject(new Error('No output folder was created. Check the publish log.'));
      resolve(true);
    });
  });
}

function activate(context) {
  const output = window.createOutputChannel('Softiva .NET Publish');
  let panel, currentSession;
  const open = vscode.commands.registerCommand('softivaDotnetPublish.open', async requested => {
    if (!workspace.isTrusted) return window.showErrorMessage('Publishing requires a trusted workspace.');
    if (requested?.fsPath) {
      try {
        const { type } = await workspace.fs.stat(requested);
        if (type & vscode.FileType.Directory) {
          requested = await chooseFolderProject(requested);
          if (!requested) return;
        }
      } catch (err) {
        return window.showErrorMessage('Cannot open the selected project: ' + err.message);
      }
    }
    if (panel) {
      panel.reveal();
      if (requested && currentSession.busy && currentSession.file !== requested.fsPath)
        return window.showInformationMessage('Wait for the current operation to finish before switching projects.');
      if (requested?.fsPath && requested.fsPath !== currentSession.file && !currentSession.busy)
        await currentSession.reload(requested);
      return;
    }
    const projects = await findProjects(requested);
    if (!projects.length) return window.showInformationMessage('Open a folder containing a .csproj, .fsproj or .vbproj to publish.');
    if (panel) return panel.reveal();
    const media = Uri.joinPath(context.extensionUri, 'media');
    panel = window.createWebviewPanel('softivaDotnetPublish.dialog', 'Softiva .NET Publish', vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    panel.iconPath = Uri.joinPath(media, 'publish.svg');
    const instance = panel;
    const session = currentSession = { projects, busy: false };
    let info, saved, lastOutput, cancellation, closed = false;
    const send = message => { if (!closed) void instance.webview.postMessage(message); };
    const fail = err => send({ type: 'error', text: err.message || String(err) });
    const load = async index => {
      const project = session.projects[index];
      if (!project) throw new Error('No project found. Refresh the project list.');
      info = undefined;
      session.file = project.fsPath;
      lastOutput = undefined;
      send({ type: 'loading', projects: session.projects.map(asLabel), index });
      info = await inspectProject(session.file);
      saved = await profiles(session.file, info.defaults);
      send({ type: 'loaded', info, profiles: saved, selected: context.workspaceState.get('profile:' + session.file) });
    };
    session.reload = async uri => {
      if (session.busy) return;
      session.busy = true;
      try {
        session.projects = await findProjects(uri);
        await load(0);
      } catch (err) { fail(err); }
      finally { session.busy = false; }
    };
    instance.onDidDispose(() => {
      closed = true;
      cancellation?.cancel();
      panel = currentSession = undefined;
    });
    instance.webview.onDidReceiveMessage(async m => {
      if (closed || !workspace.isTrusted) return;
      if (m.type === 'cancel') return cancellation?.cancel();
      if (m.type === 'log') return output.show(true);
      if (m.type === 'reveal' && lastOutput)
        return vscode.commands.executeCommand('revealFileInOS', Uri.file(lastOutput));
      if (session.busy) return;
      if (m.type === 'refresh') return session.reload(session.projects.find(p => p.fsPath === session.file));
      session.busy = true;
      try {
        if (m.type === 'ready' || m.type === 'project') return await load(m.index || 0);
        if (!info) throw new Error('Refresh to load project settings.');
        if (m.type === 'browse') {
          const choice = await window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false,
            canSelectMany: false, defaultUri: Uri.file(path.dirname(session.file)), openLabel: 'Choose output folder' });
          if (choice?.length) {
            const relative = path.relative(path.dirname(session.file), choice[0].fsPath);
            send({ type: 'folder', value: relative && !relative.startsWith('..') ? relative : choice[0].fsPath });
          }
          return;
        }
        const job = plan(session.file, m.settings, info.defaults);
        if (m.type === 'preview') return send({ type: 'preview', id: m.id, command: job.command });
        if (m.type === 'copy') {
          await vscode.env.clipboard.writeText(job.command);
          return send({ type: 'copied' });
        }
        const previous = saved.find(p => p.name === m.profile);
        const key = 'profile:' + session.file;
        if (m.type === 'save') {
          const name = await window.showInputBox({
            title: 'Save folder publish profile', prompt: 'Profile name without .pubxml. Build and restore shortcuts are session only.',
            value: previous?.editable ? previous.name : (previous ? previous.name + ' copy' : 'FolderProfile'),
            ignoreFocusOut: true
          });
          if (!name || closed) return;
          await saveProfile(session.file, name.trim(), job.settings, previous);
          saved = await profiles(session.file, info.defaults);
          await context.workspaceState.update(key, name.trim());
          return send({ type: 'saved', profiles: saved, selected: name.trim() });
        }
        if (m.type !== 'publish') return;
        await context.workspaceState.update(key, previous?.name);
        cancellation = new vscode.CancellationTokenSource();
        send({ type: 'started' });
        try {
          const ok = await runPublish(job, output, send, cancellation.token);
          if (ok) lastOutput = job.dest;
          output.appendLine(ok ? '\nPublished to ' + job.dest : '\nPublish cancelled.');
          send({ type: 'finished', dest: ok ? job.dest : '' });
        } catch (err) {
          output.appendLine(err.message);
          if (!closed) output.show(true);
          throw err;
        } finally { cancellation.dispose(); cancellation = undefined; }
      } catch (err) {
        if (m.type === 'preview') send({ type: 'preview', id: m.id, error: err.message });
        else fail(err);
      } finally { session.busy = false; send({ type: 'idle' }); }
    });
    instance.webview.html = render(instance.webview, media);
  });
  context.subscriptions.push(open, output, { dispose() { panel?.dispose(); } });
}
module.exports = { activate };
