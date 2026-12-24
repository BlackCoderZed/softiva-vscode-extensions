'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function contains(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

// Review the actual target again after confirmation. Never remove the target
// directory itself or follow symbolic links into another directory.
async function inspect(job, roots) {
  const dir = job.dest;
  const stat = await fs.lstat(dir).catch(err => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  if (!stat) return null;
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(dir, await fs.realpath(dir)))
    throw new Error('Choose a dedicated output directory without symbolic links for cleanup.');
  const protectedPaths = [job.cwd, ...roots, os.homedir(), os.tmpdir(), process.execPath, __dirname];
  for (const item of protectedPaths) {
    if (contains(dir,item) || contains(dir, await fs.realpath(item).catch(() => item)))
      throw new Error('Cannot clean a workspace, project, home, system or parent folder.');
  }
  if (dir === path.parse(dir).root || dir.split(path.sep).some(part => /^\.(git|svn|hg|vscode|ssh)$/i.test(part)))
    throw new Error('This folder is protected. Choose a dedicated publish folder.');
  const entries = (await fs.readdir(dir)).sort();
  if (entries.some(name => /^(\.git|\.hg|\.svn|\.vscode)$|\.(csproj|fsproj|vbproj|sln|slnx)$/i.test(name)))
    throw new Error('The destination contains a project, solution or repository. Choose a dedicated publish folder.');
  return { dev: stat.dev, ino: stat.ino, entries };
}

async function clearOutput(job, roots, confirm) {
  if (!job.settings.deleteExisting) return true;
  const before = await inspect(job, roots);
  if (!before?.entries.length) return true;
  if (!await confirm(job.dest, before.entries.length)) return false;
  const after = await inspect(job, roots);
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error('The target folder changed while waiting for confirmation. Review it and try again.');
  for (const name of after.entries)
    await fs.rm(path.join(job.dest, name), { recursive: true, force: false });
  return true;
}
module.exports = { clearOutput };
