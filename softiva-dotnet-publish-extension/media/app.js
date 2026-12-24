'use strict';
const vscode = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const send = (type, fields = {}) => vscode.postMessage({ type, ...fields });
const runtimeChoices = ['win-x64','win-x86','win-arm64','linux-x64','linux-arm64','linux-arm',
  'linux-musl-x64','linux-musl-arm64','osx-x64','osx-arm64'];
const flags = ['self','single','r2r','trim','deleteExisting','skipBuild','skipRestore'];
let info, profiles = [], autoFolder, revision = 0, valid = false, busy = false, running = false;
function choices(id, items, value, placeholder) {
  const select = $(id);
  select.replaceChildren();
  if (placeholder) select.add(new Option(placeholder, ''));
  for (const item of new Set(items.filter(Boolean))) select.add(new Option(item, item));
  select.value = value;
}
function status(text = '', kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
  $('status').hidden = !text;
}
function lock(value) {
  busy = value;
  $('options').disabled = busy;
  $('refresh').disabled = busy;
  $('project').disabled = busy || !$('project').options.length;
  $('profile').disabled = busy || !info;
  for (const id of ['save','publish','copy']) $(id).disabled = busy || !valid;
  $('publish').hidden = !info || running;
  $('cancel').hidden = !running;
}
function settings() {
  const s = {};
  for (const id of ['configuration','framework','folder']) s[id] = $(id).value;
  s.runtime = $('runtime').value === '*' ? $('custom').value.trim() : $('runtime').value;
  for (const id of flags) s[id] = $(id).checked;
  return s;
}
function payload() { return { settings: settings(), profile: $('profile').value }; }
function preview() {
  valid = false;
  status();
  $('reveal').hidden = true;
  $('customRow').hidden = $('runtime').value !== '*';
  $('cleanupHint').hidden = !$('deleteExisting').checked;
  $('skipRestore').disabled = $('skipBuild').checked;
  const s = settings();
  if (autoFolder) $('folder').value = ['bin',s.configuration,s.framework,s.runtime,'publish'].filter(Boolean).join('/');
  $('hint').textContent = !s.runtime ? 'Single file and ReadyToRun require a specific runtime. Trimming also requires self-contained deployment.'
    : s.trim ? 'Test the published app carefully. Trimming can affect reflection and dynamic code.'
    : s.self ? 'Self-contained builds include the runtime and increase output size.'
    : 'Trimming requires self-contained deployment.';
  lock(false);
  const id = ++revision;
  if ($('runtime').value === '*' && !s.runtime) {
    $('command').textContent = 'Enter a custom runtime identifier.';
    $('command').className = 'error';
    return;
  }
  send('preview', { id, ...payload() });
}
function loadProfile() {
  const selected = profiles.find(p => p.name === $('profile').value);
  const s = selected?.settings || info.defaults;
  const notices = [info.warning];
  if (selected && !selected.editable) notices.push('Imported folder settings only. Custom profile properties and targets are not applied. Save a copy to keep changes.');
  $('notice').textContent = notices.filter(Boolean).join(' ');
  $('notice').hidden = !$('notice').textContent;
  choices('configuration', [...info.configurations,s.configuration], s.configuration);
  choices('framework', [...info.frameworks,s.framework], s.framework, !s.framework && 'Project default');
  choices('runtime', [...info.runtimes,...runtimeChoices,s.runtime], s.runtime, 'Portable');
  $('runtime').add(new Option('Custom…', '*'));
  $('custom').value = '';
  $('folder').value = s.folder;
  autoFolder = !s.folder;
  $('dependent').checked = !s.self;
  for (const key of flags) $(key).checked = s[key];
  preview();
}
function setProfiles(m) {
  profiles = m.profiles;
  const names = profiles.map(p => p.name);
  choices('profile', names, names.includes(m.selected) ? m.selected : '', 'New profile');
}
$('profile').onchange = loadProfile;
$('project').onchange = () => { lock(true); send('project', { index: $('project').selectedIndex }); };
$('refresh').onclick = () => { lock(true); send('refresh'); };
$('options').oninput = event => {
  if (event.target.id === 'folder') autoFolder = false;
  if (event.target.id === 'skipBuild' && $('skipBuild').checked) $('skipRestore').checked = true;
  preview();
};
for (const type of ['browse', 'save', 'publish', 'copy']) {
  $(type).onclick = () => { lock(true); send(type, payload()); };
}
for (const type of ['reveal','log','cancel']) $(type).onclick = () => send(type);
window.addEventListener('message', ({ data: m }) => {
  switch (m.type) {
    case 'focus':
      window.scrollTo(0, 0);
      $('project').focus();
      break;
    case 'loading':
      info = undefined;
      valid = false;
      revision++;
      status();
      $('loading').hidden = false;
      $('editor').hidden = $('notice').hidden = $('reveal').hidden = true;
      $('project').replaceChildren(...m.projects.map((p,i) => new Option(p, i)));
      $('project').selectedIndex = m.index;
      choices('profile', [], '', 'New profile');
      lock(true);
      break;
    case 'loaded':
      info = m.info;
      $('loading').hidden = true;
      $('editor').hidden = false;
      setProfiles(m);
      loadProfile();
      break;
    case 'preview':
      if (m.id !== revision) break;
      valid = !m.error;
      $('command').textContent = m.error || m.command;
      $('command').className = m.error ? 'error' : '';
      lock(busy);
      break;
    case 'folder':
      $('folder').value = m.value;
      autoFolder = false;
      preview();
      break;
    case 'saved':
      setProfiles(m);
      $('notice').hidden = !info.warning;
      $('notice').textContent = info.warning || '';
      autoFolder = false;
      status('Saved ' + m.selected + '.pubxml', 'success');
      break;
    case 'copied':
      $('copy').querySelector('span').textContent = 'Copied';
      setTimeout(() => { $('copy').querySelector('span').textContent = 'Copy'; }, 1600);
      break;
    case 'started':
      running = true;
      $('reveal').hidden = true;
      $('log').hidden = false;
      lock(true);
      status('Publishing…', 'running');
      break;
    case 'line': status(m.text, 'running'); break;
    case 'finished':
      running = false;
      status(m.dest ? 'Published to ' + m.dest : 'Publish cancelled.', m.dest ? 'success' : '');
      $('reveal').hidden = !m.dest;
      break;
    case 'error':
      running = false;
      $('loading').hidden = true;
      status(m.text, 'error');
      lock(false);
      break;
    case 'idle': if (!running) lock(false); break;
  }
});
lock(true);
send('ready');
