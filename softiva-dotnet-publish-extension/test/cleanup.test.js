'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { clearOutput } = require('../src/cleanup');
const { plan, readProfile, profileXml } = require('../src/publish');

async function fixture(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'softiva-clean-'));
  t.after(() => fs.rm(cwd, {recursive:true, force:true}));
  const dest = path.join(cwd,'publish');
  await fs.mkdir(path.join(dest,'old'), {recursive:true});
  await fs.writeFile(path.join(dest,'old','stale.txt'),'content');
  await fs.writeFile(path.join(dest,'.hidden'),'content');
  return {cwd,dest,settings:{deleteExisting:true}};
}

test('cleanup defaults off and round-trips through DeleteExistingFiles', () => {
  const file = path.resolve('App.csproj');
  const settings = plan(file, {configuration:'Release',framework:'',runtime:'',folder:'publish'}).settings;
  assert.equal(settings.deleteExisting,false);
  assert.doesNotMatch(profileXml(settings),/DeleteExistingFiles/);
  const xml = profileXml({...settings,deleteExisting:true});
  assert.match(xml,/<DeleteExistingFiles>true<\/DeleteExistingFiles>/);
  assert.equal(readProfile(xml,settings).deleteExisting,true);
});

test('cleanup requires approval and preserves the target folder', async t => {
  const job = await fixture(t);
  job.settings.deleteExisting = false;
  assert.equal(await clearOutput(job,[],assert.fail),true);
  job.settings.deleteExisting = true;
  assert.equal(await clearOutput(job,[],async () => false),false);
  assert.equal((await fs.readdir(job.dest)).length,2);
  assert.equal(await clearOutput(job,[],async (dir,count) => {
    assert.equal(dir,job.dest);
    assert.equal(count,2);
    return true;
  }),true);
  assert.deepEqual(await fs.readdir(job.dest),[]);
  assert.equal(await clearOutput(job,[],assert.fail),true);
});

test('rejects project, workspace, symlink and changed targets', async t => {
  const job = await fixture(t);
  await assert.rejects(clearOutput(job,[job.dest],assert.fail),/workspace/);
  await assert.rejects(clearOutput({...job,dest:job.cwd},[],assert.fail),/workspace/);
  const link = path.join(job.cwd,'link');
  await fs.symlink(job.dest,link,'junction');
  await assert.rejects(clearOutput({...job,dest:link},[],assert.fail),/symbolic/);
  await assert.rejects(clearOutput(job,[],async () => {
    await fs.writeFile(path.join(job.dest, 'new.txt'),'new');
    return true;
  }),/changed/);
  await fs.writeFile(path.join(job.dest,'App.csproj'),'<Project/>');
  await assert.rejects(clearOutput(job,[],assert.fail),/project/);
  assert.equal(await fs.readFile(path.join(job.dest,'.hidden'),'utf8'),'content');
});
