'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { plan, readProfile, profileXml, profiles, saveProfile, inspectProject, properties, quote } = require('../src/publish');

const project = path.resolve('demo app', 'Demo App.csproj');
const base = { configuration:'Release', framework:'net10.0', runtime:'', folder:'bin/QA & release',
  self:false, single:false, trim:false, r2r:false, skipBuild:false, skipRestore:false };

test('CLI receives unsplit arguments and a project-relative directory', () => {
  const result = plan(project, base);
  assert.equal(result.cwd, path.dirname(project));
  assert.equal(result.dest, path.join(result.cwd, base.folder));
  assert.equal(result.args[1], '.' + path.sep + 'Demo App.csproj');
  assert.equal(result.args[result.args.indexOf('-o') + 1], base.folder);
  assert.ok(result.args.includes('--no-self-contained'));
  assert.ok(!result.args.includes('-r'));
  assert.equal(quote("it's here", true), "'it''s here'");
  assert.equal(quote("it's here", false), "'it'\\''s here'");
});
test('runtime-specific flags and build shortcuts', () => {
  const {args} = plan(project, {...base, runtime:'linux-x64', self:true, single:true, trim:true, r2r:true, skipBuild:true, skipRestore:true});
  for (const arg of ['linux-x64','--self-contained','-p:PublishSingleFile=true','-p:PublishTrimmed=true','-p:PublishReadyToRun=true','--no-build'])
    assert.ok(args.includes(arg));
  assert.ok(!args.includes('--no-restore'));
  assert.ok(plan(project,{...base,skipRestore:true}).args.includes('--no-restore'));
});
test('invalid runtime and trim combinations fail before publishing', () => {
  for (const flag of ['single','self','trim','r2r'])
    assert.throws(() => plan(project,{...base,[flag]:true}), /specific target runtime/);
  assert.throws(() => plan(project,{...base,runtime:'osx-arm64',trim:true}), /self-contained/);
});
test('rejects unsafe destinations and injected switches', () => {
  for (const folder of ['.', '..', '', '$(MSBuildProjectDirectory)', 'bin/../..', '--output', 'a;b'])
    assert.throws(() => plan(project,{...base,folder}));
  for (const key of ['runtime','framework','configuration'])
    assert.throws(() => plan(project,{...base,[key]:'--help'}));
});
test('profile XML round-trip escapes special characters and rejects DTDs', () => {
  const xml = profileXml(base);
  assert.match(xml, /QA &amp; release/);
  assert.equal(properties(xml).PublishUrl,base.folder);
  assert.deepEqual(readProfile(xml,base),base);
  assert.throws(() => properties('<!DOCTYPE Project><Project/>'), /DOCTYPE/);
});
test('loads Visual Studio folder settings and ignores other providers', () => {
  const xml = '<Project><PropertyGroup><WebPublishMethod>FileSystem</WebPublishMethod><PublishUrl>bin\\stage</PublishUrl><LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration><RuntimeIdentifier>win-x64</RuntimeIdentifier><SelfContained>True</SelfContained></PropertyGroup></Project>';
  assert.deepEqual(readProfile(xml,base),{...base,folder:'bin/stage',configuration:'Debug',runtime:'win-x64',self:true});
  assert.equal(readProfile(xml.replace('FileSystem','MSDeploy'),base),undefined);
});
async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'Publish Test '));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
test('only updates a previously loaded, unchanged managed profile', async t => {
  const dir = await temporary(t);
  const file = path.join(dir,'App.csproj');
  await saveProfile(file,'Desktop',base);
  const [previous] = await profiles(file,base);
  assert.equal(previous.editable,true);
  await assert.rejects(saveProfile(file,'Desktop',base),/exists/);
  await assert.rejects(saveProfile(file,'../bad',base),/profile name/);
  await saveProfile(file,'Desktop',{...base,configuration:'Debug'},previous);
  assert.equal((await profiles(file,base))[0].settings.configuration,'Debug');
  await assert.rejects(saveProfile(file,'Desktop',base,previous),/changed/);
  await fs.appendFile(path.join(dir,'Properties','PublishProfiles','Desktop.pubxml'),'<!-- custom -->');
  assert.equal((await profiles(file,base))[0].editable,false);
});
test('inspect, publish and run an SDK project in a path with spaces', {skip:!process.env.TEST_DOTNET}, async t => {
  const cwd = await temporary(t);
  const dotnet = args => execFileSync('dotnet', args, {cwd,encoding:'utf8',timeout:90000});
  dotnet(['new','console','--no-restore','--name','App','--output','.']);
  const file = path.join(cwd,'App.csproj');
  const info = await inspectProject(file);
  assert.match(info.defaults.framework,/^net\d+\.\d+/);
  const job = plan(file,{...info.defaults,folder:'bin/test publish'});
  dotnet(job.args);
  assert.match(dotnet([path.join(job.dest,'App.dll')]), /Hello, World!/);
});

test('previous .NET Publish Dialog profiles remain editable after the rename', async t => {
  const dir = await temporary(t);
  const file = path.join(dir, 'App.csproj');
  const target = path.join(dir, 'Properties', 'PublishProfiles', 'QA.pubxml');
  await fs.mkdir(path.dirname(target), {recursive:true});
  await fs.writeFile(target, profileXml(base).replace('Softiva .NET Publish', '.NET Publish Dialog'));
  const [previous] = await profiles(file, base);
  assert.equal(previous.editable, true);
  await saveProfile(file, 'QA', {...base, configuration:'Debug'}, previous);
  assert.match(await fs.readFile(target, 'utf8'), /<!-- Softiva \.NET Publish -->/);
  assert.equal((await profiles(file,base))[0].settings.configuration, 'Debug');
});
