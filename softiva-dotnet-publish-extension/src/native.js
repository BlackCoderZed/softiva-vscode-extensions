'use strict';
const path = require('node:path');
const { inspectProject, profiles, saveProfile, plan } = require('./publish');

const runtimeIds = ['win-x64','win-x86','win-arm64','linux-x64','linux-arm64','linux-arm',
  'linux-musl-x64','linux-musl-arm64','osx-x64','osx-arm64'];
const toggles = [
  ['self', 'Self-contained'], ['single', 'Produce single file'], ['r2r', 'Enable ReadyToRun'],
  ['trim', 'Trim unused code'], ['deleteExisting', 'Delete existing files'],
  ['skipBuild', 'Skip build'], ['skipRestore', 'Skip restore']
];
const defaultFolder = s => ['bin',s.configuration,s.framework,s.runtime,'publish'].filter(Boolean).join('/');

async function nativePublish(vscode, context, projects, output, publish) {
  const { window, workspace, Uri, ProgressLocation, QuickPickItemKind } = vscode;
  const title = 'Softiva .NET Publish';
  const pick = (items, placeHolder) => window.showQuickPick(items, { title, placeHolder, ignoreFocusOut:true });
  const input = (prompt,value) => window.showInputBox({title,prompt,value,ignoreFocusOut:true});
  const change = async (label,values) => {
    const item = await pick([...new Set(values)].map(value => ({label:value || 'Portable',value})),label);
    return item?.value;
  };
  const chooseProject = () => pick(projects.map(uri => ({label:workspace.asRelativePath(uri,true),uri})), 'Select a project');
  let project = projects[0];
  let settings, saved, info, selected, auto, key;
  function select(profile) {
    selected = profile;
    settings = {...(profile?.settings || info.defaults)};
    auto = !settings.folder;
  }
  async function load() {
    const file = project.fsPath;
    key = 'profile:' + file;
    await window.withProgress({location:ProgressLocation.Window,title:'Reading ' + path.basename(file)},async () => {
      info = await inspectProject(file);
      saved = await profiles(file,info.defaults);
    });
    select(saved.find(p => p.name === context.workspaceState.get(key)));
  }
  await load();
  while (workspace.isTrusted) {
    if (auto) settings.folder = defaultFolder(settings);
    let job, error;
    try { job = plan(project.fsPath,settings,info.defaults); }
    catch (err) { error = err.message; }
    const section = label => ({kind:QuickPickItemKind.Separator,label});
    const row = (id,label,description,detail) => ({id,label,description,detail});
    const menu = [
      ...(job ? [row('publish','$(cloud-upload) Publish',path.basename(project.fsPath),job.dest)] :
        [row('invalid','$(warning) Review settings',undefined,error)]),
      row('folder','$(folder) Target folder',settings.folder),
      row('profile','$(layers) Publish profile',selected?.name || 'New profile',
        selected && !selected.editable ? 'Imported folder settings only. Save a copy to keep changes.' : undefined),
      ...(projects.length > 1 ? [row('project','Change project',workspace.asRelativePath(project,true))] : []),
      section('Target settings'),
      row('configuration','Configuration',settings.configuration),
      row('framework','Target framework',settings.framework || 'Project default'),
      row('runtime','Target runtime',settings.runtime || 'Portable'),
      ...toggles.map(([id,label]) => row(id,(settings[id] ? '$(check) ' : '$(blank) ') + label,
        id === 'skipRestore' && settings.skipBuild ? 'Included with Skip build' : (settings[id] ? 'On' : 'Off'),
        id === 'deleteExisting' && settings[id] ? 'Clears the entire target after confirmation, before publishing.' : undefined)),
      ...(job ? [section('Actions'), row('save','$(save) Save profile'), row('copy','$(copy) Copy publish command',undefined,job.command)] : [])
    ];
    const item = await pick(menu, error || info.warning || 'Choose a setting or publish to the folder shown');
    if (!item) return;
    const id = item.id;
    if (id === 'project') {
      const next = await chooseProject();
      if (next) { project = next.uri; await load(); }
    } else if (id === 'profile') {
      const choice = await pick([{label:'New profile'},...saved.map(p => ({label:p.name,profile:p}))],'Load folder settings');
      if (choice) select(choice.profile);
    } else if (id === 'folder') {
      const choice = await pick([{label:'Enter a path'},{label:'Browse…'},{label:'Use default folder'}],'Target folder');
      if (!choice) continue;
      if (choice.label === 'Use default folder') auto = true;
      else {
        let value;
        if (choice.label === 'Browse…') {
          const dirs = await window.showOpenDialog({defaultUri:Uri.file(path.dirname(project.fsPath)),
            canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Choose output folder'});
          value = dirs?.[0].fsPath;
        } else value = await input('Target folder relative to the project, or an absolute path',settings.folder);
        if (value?.trim()) { settings.folder = value.trim(); auto = false; }
      }
    } else if (id === 'configuration' || id === 'framework') {
      const values = id === 'configuration' ? info.configurations : info.frameworks;
      const next = await change(item.label,[...values,settings[id]].filter(Boolean));
      if (next) settings[id] = next;
    } else if (id === 'runtime') {
      let value = await change('Target runtime',['',...info.runtimes,...runtimeIds,settings.runtime,'Custom…']);
      if (value === 'Custom…') value = await input('Runtime identifier',settings.runtime);
      if (value !== undefined) settings.runtime = value.trim();
    } else if (toggles.some(([name]) => name === id)) {
      if (id !== 'skipRestore' || !settings.skipBuild) settings[id] = !settings[id];
    } else if (id === 'copy' && job) {
      await vscode.env.clipboard.writeText(job.command);
      window.setStatusBarMessage('Publish command copied',2000);
    } else if (id === 'save' && job) {
      const name = (await input('Profile name without .pubxml',selected?.editable ? selected.name : 'FolderProfile'))?.trim();
      if (!name) continue;
      try {
        await saveProfile(project.fsPath,name,job.settings,selected);
        saved = await profiles(project.fsPath,info.defaults);
        selected = saved.find(p => p.name === name);
        await context.workspaceState.update(key,name);
        auto = false;
      } catch (err) { await window.showErrorMessage(err.message,{modal:true}); }
    } else if (id === 'publish' && job) {
      if (!await publish.approve(job)) continue;
      await context.workspaceState.update(key,selected?.name);
      output.show(true);
      const ok = await window.withProgress({location:ProgressLocation.Notification,cancellable:true,
        title:'Publishing ' + path.basename(project.fsPath)}, (progress,token) =>
        publish.run(job,output,message => progress.report({message:message.text}),token));
      if (ok) {
        output.appendLine('Published to ' + job.dest);
        void window.showInformationMessage('Published to ' + job.dest,'Open folder').then(choice => {
          if (choice) return vscode.commands.executeCommand('revealFileInOS',Uri.file(job.dest));
        });
      } else window.setStatusBarMessage('Publish cancelled',3000);
      return;
    }
  }
}
module.exports = { nativePublish };
