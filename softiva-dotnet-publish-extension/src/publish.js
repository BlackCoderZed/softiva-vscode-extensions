'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { SaxesParser } = require('saxes');

const projectPattern = /\.(cs|fs|vb)proj$/i;
const token = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const fields = ['Configurations', 'TargetFrameworks', 'TargetFramework', 'RuntimeIdentifiers',
  'RuntimeIdentifier', 'SelfContained', 'PublishSelfContained', 'PublishSingleFile', 'PublishTrimmed',
  'PublishReadyToRun', 'IsPublishable', 'PublishAot'];
const flags = { single: 'PublishSingleFile', trim: 'PublishTrimmed', r2r: 'PublishReadyToRun' };
const truth = value => /^true$/i.test(value || '');
const list = (...values) => [...new Set(values.filter(Boolean).flatMap(v => v.split(';'))
  .map(v => v.trim()).filter(v => token.test(v)))];

function properties(xml) {
  const parser = new SaxesParser();
  const data = Object.create(null);
  const stack = [];
  let value = '';
  parser.on('doctype', () => { throw new Error('DOCTYPE is unsupported.'); });
  parser.on('opentag', tag => { stack.push(tag.name); value = ''; });
  parser.on('text', text => { value += text; });
  parser.on('cdata', text => { value += text; });
  parser.on('closetag', () => {
    const key = stack.pop();
    if (stack.length === 2 && stack[0] === 'Project' && stack[1] === 'PropertyGroup')
      data[key] = value.trim();
  });
  parser.write(xml).close();
  return data;
}

async function inspectProject(file) {
  let info, warning;
  try {
    const { stdout } = await promisify(execFile)('dotnet',
      ['msbuild', file, '-nologo', '-p:Configuration=Release', '-getProperty:' + fields.join(',')],
      { cwd: path.dirname(file), windowsHide: true, timeout: 15000,
        env: { ...process.env, DOTNET_NOLOGO: '1' } });
    info = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)).Properties;
    if (!info) throw new Error('No project properties available.');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('Cannot find dotnet. Install the .NET SDK and restart VS Code.');
    info = properties(await fs.readFile(file, 'utf8'));
    warning = 'MSBuild inspection unavailable. Only literal project settings are shown.';
  }
  if (/^false$/i.test(info.IsPublishable)) throw new Error('Publishing is disabled by IsPublishable in this project.');
  if (truth(info.PublishAot)) throw new Error('Native AOT projects require a separate publish configuration and are unsupported.');
  const frameworks = list(info.TargetFrameworks, info.TargetFramework);
  const runtimes = list(info.RuntimeIdentifiers, info.RuntimeIdentifier);
  const defaults = {
    configuration: 'Release', framework: frameworks[0] || '', runtime: list(info.RuntimeIdentifier)[0] || '',
    self: truth(info.PublishSelfContained || info.SelfContained) || truth(info.PublishTrimmed),
    single: truth(info.PublishSingleFile), trim: truth(info.PublishTrimmed), r2r: truth(info.PublishReadyToRun),
    folder: '', deleteExisting: false, skipRestore: false, skipBuild: false
  };
  return { frameworks, runtimes, configurations: list('Release;Debug', info.Configurations), defaults, warning };
}

function profileDirectory(file) {
  return path.join(path.dirname(file), /\.vbproj$/i.test(file) ? 'My Project' : 'Properties', 'PublishProfiles');
}
function readProfile(xml, defaults) {
  const p = properties(xml);
  if (p.PublishProvider && !/^(FileSystem|Folder)$/i.test(p.PublishProvider)) return;
  const method = p.WebPublishMethod || p.PublishProtocol || p._TargetId;
  if ((method && !/^(FileSystem|Folder)$/i.test(method)) || truth(p.PublishAot)) return;
  const folder = p.PublishDir || p.PublishUrl;
  if (!folder && !method) return;
  const runtime = p.RuntimeIdentifier ?? defaults.runtime;
  const settings = { ...defaults, configuration: p.LastUsedBuildConfiguration || p.Configuration || defaults.configuration,
    framework: p.TargetFramework || defaults.framework, runtime,
    folder: (folder || '').replace(/\\/g, '/') };
  for (const [key, prop] of Object.entries({ ...flags, self: 'SelfContained' })) {
    if (p[prop] !== undefined) settings[key] = truth(p[prop]);
  }
  if (p.DeleteExistingFiles !== undefined) settings.deleteExisting = truth(p.DeleteExistingFiles);
  if (p.PublishSelfContained !== undefined) settings.self = truth(p.PublishSelfContained);
  return settings;
}
async function profiles(file, defaults) {
  const dir = profileDirectory(file);
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return [];
  });
  const items = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.pubxml$/i.test(entry.name)) continue;
    const name = entry.name.slice(0, -7);
    try {
      const xml = await fs.readFile(path.join(dir, entry.name), 'utf8');
      const settings = readProfile(xml, defaults);
      if (settings) {
        const legacy = xml === profileXml(settings, true);
        items.push({ name, settings, legacy, editable: legacy || xml === profileXml(settings) });
      }
    } catch { /* A malformed profile must not prevent publishing other profiles. */ }
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

function xmlEscape(s) {
  return String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function profileXml(s, legacy = false) {
  const generator = legacy ? '.NET Publish Dialog' : 'Softiva .NET Publish';
  const props = { WebPublishMethod: 'FileSystem', PublishProvider: 'FileSystem', _TargetId: 'Folder',
    LastUsedBuildConfiguration: s.configuration, Configuration: s.configuration, LastUsedPlatform: 'Any CPU',
    ...(s.framework && { TargetFramework: s.framework }), RuntimeIdentifier: s.runtime,
    SelfContained: s.self, PublishSingleFile: s.single, PublishReadyToRun: s.r2r, PublishTrimmed: s.trim,
    ...(s.deleteExisting && { DeleteExistingFiles: true }),
    PublishDir: s.folder, PublishUrl: s.folder };
  return ['<?xml version="1.0" encoding="utf-8"?>','<Project>', '  <!-- ' + generator + ' -->', '  <PropertyGroup>',
    ...Object.entries(props).map(([k,v]) => '    <' + k + '>' + xmlEscape(v) + '</' + k + '>'),
    '  </PropertyGroup>', '</Project>', ''].join('\n');
}
async function saveProfile(file, name, settings, previous) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_. -]{0,79}$/.test(name) ||
      /[. ]$|\.pubxml$/i.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))
    throw new Error('Enter a profile name using letters, numbers, spaces, dots, hyphens or underscores, without .pubxml.');
  const dir = profileDirectory(file);
  const target = path.join(dir, name + '.pubxml');
  await fs.mkdir(dir, { recursive: true });
  if (previous?.editable && previous.name === name) {
    if (!(await fs.lstat(target)).isFile() || await fs.readFile(target, 'utf8') !== profileXml(previous.settings, previous.legacy))
      throw new Error('Profile changed on disk. Refresh before saving.');
    await fs.writeFile(target, profileXml(settings));
  } else {
    try { await fs.writeFile(target, profileXml(settings), { flag: 'wx' }); }
    catch (err) {
      if (err.code === 'EEXIST') throw new Error('A profile with that name exists. Choose a new name.');
      throw err;
    }
  }
}
function quote(v, windows = process.platform === 'win32') {
  if (/^[\w./:=+@\\-]+$/.test(v) && (windows || !v.includes('\\'))) return v;
  return "'" + v.replaceAll("'", windows ? "''" : "'\\''") + "'";
}
function plan(file, input, defaults = {}) {
  const s = {};
  for (const key of ['configuration', 'framework', 'runtime', 'folder']) {
    if (typeof input[key] !== 'string') throw new Error('Missing ' + key);
    s[key] = input[key].trim();
  }
  for (const key of ['single', 'r2r', 'trim', 'self', 'deleteExisting', 'skipRestore', 'skipBuild']) s[key] = input[key] === true;
  if (!token.test(s.configuration)) throw new Error('Select a build configuration.');
  if (s.framework && !token.test(s.framework)) throw new Error('Enter a valid target framework.');
  if (s.runtime && !token.test(s.runtime)) throw new Error('Enter a runtime identifier, such as linux-x64.');
  if (!s.runtime && (s.self || s.single || s.r2r || s.trim))
    throw new Error('Choose a specific target runtime for these publish options.');
  if (s.trim && !s.self) throw new Error('Trimming requires self-contained deployment.');
  if (!s.folder) throw new Error('Enter an output folder.');
  if (/[$@%]\(|[\x00-\x1f";*?<>|]|^[-~]/.test(s.folder) ||
      (process.platform !== 'win32' && /^(?:[A-Za-z]:|[/\\]{2})/.test(s.folder)))
    throw new Error('Use a literal folder path valid on this computer.');
  const cwd = path.dirname(file);
  if (process.platform === 'win32') s.folder = s.folder.replaceAll('\\', '/');
  const dest = path.resolve(cwd, s.folder);
  const rel = path.relative(dest, cwd);
  if (!rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)))
    throw new Error('Choose a dedicated output folder outside the project root or in a subfolder.');
  const args = ['publish', '.' + path.sep + path.basename(file), '-c', s.configuration];
  if (s.framework) args.push('-f', s.framework);
  if (s.runtime) args.push('-r', s.runtime);
  else if (defaults.runtime) args.push('-p:RuntimeIdentifier=');
  args.push(s.self ? '--self-contained' : '--no-self-contained', '-o', s.folder);
  for (const [key, prop] of Object.entries(flags)) args.push('-p:' + prop + '=' + s[key]);
  if (s.skipBuild) args.push('--no-build');
  else if (s.skipRestore) args.push('--no-restore');
  return { args, cwd, dest, settings: s, command: ['dotnet', ...args].map(v => quote(v)).join(' ') };
}
module.exports = { projectPattern, inspectProject, properties, profiles, saveProfile, profileXml, readProfile, plan, quote };
