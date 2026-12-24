'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {Engine,difference} = require('./engine');

const viewType = 'softiva.rdlcDesigner';
const filters = { 'Local report': ['rdlc'] };
const active = new Set();
const operations = new Set('insert move resize assign align delete duplicate set section blank table preview database dataset parameter definition visual groups properties expression drill'.split(' '));

function currentUri(uri) {
    return uri || vscode.window.activeTextEditor?.document.uri ||
        vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
}

async function open(uri, type) {
    let report = currentUri(uri);
    if (!report || !/\.rdlc$/i.test(report.path)) {
        report = (await vscode.window.showOpenDialog({filters, canSelectMany:false}))?.[0];
    }
    if (report) return vscode.commands.executeCommand('vscode.openWith',report,type);
}

async function create() {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const uri = await vscode.window.showSaveDialog({filters, defaultUri:folder && vscode.Uri.joinPath(folder,'Report.rdlc')});
    if (!uri) return;
    const dest = /\.rdlc$/i.test(uri.path) ? uri : uri.with({path:uri.path+'.rdlc'});
    const edit = new vscode.WorkspaceEdit();
    edit.createFile(dest,{overwrite:false,ignoreIfExists:false});
    if (!await vscode.workspace.applyEdit(edit)) return vscode.window.showErrorMessage('Choose a new RDLC file name.');
    return open(dest,viewType);
}

function html(context, webview) {
    const base = vscode.Uri.joinPath(context.extensionUri,'media');
    const resource = name => webview.asWebviewUri(vscode.Uri.joinPath(base,name)).toString();
    const nonce = randomBytes(20).toString('hex');
    return fs.readFileSync(path.join(context.extensionPath,'media/index.html'),'utf8')
        .replaceAll('@nonce@',nonce).replaceAll('@origin@',webview.cspSource)
        .replace('@css@',resource('editor.css')).replace('@script@',resource('editor.js'));
}

function resolve(context, document, panel) {
    const web = panel.webview;
    const engine = new Engine(context.extensionPath);
    active.add(engine);
    let version = -1, busy = false, disposed = false, timer, expected;
    web.options = {enableScripts:true, localResourceRoots:[vscode.Uri.joinPath(context.extensionUri,'media')]};
    const post = data => { if (!disposed) void web.postMessage(data); };
    function refresh() {
        clearTimeout(timer);
        if (!disposed) timer = setTimeout(() => run(['load',document.getText()]),90);
    }
    async function run(args) {
        if (disposed || busy) return;
        clearTimeout(timer);
        const start = document.version;
        busy = true;
        try {
            if (args[0] !== 'load' && (version !== start || !engine.child)) {
                version = -1;
                return;
            }
            const response = await engine.request(args);
            if (disposed) return;
            if (start !== document.version) {
                version = -1;
                post({notice:'The XML changed. Reloading the latest version.'});
                return;
            }
            if (response.error) {
                post({error:response.error, fatal:args[0] === 'load'});
                version = start;
                return;
            }
            if (response.xml !== undefined && response.xml !== null) {
                const before = document.getText();
                const after = document.eol === vscode.EndOfLine.CRLF ? response.xml.replace(/\r?\n/g,'\r\n') : response.xml;
                if (before !== after) {
                    const change = difference(before,after);
                    const edit = new vscode.WorkspaceEdit();
                    edit.replace(document.uri,new vscode.Range(document.positionAt(change.from),document.positionAt(change.to)),change.value);
                    expected = after;
                    if (!await vscode.workspace.applyEdit(edit) || document.getText() !== after) {
                        version = -1;
                        post({notice:'Edit could not be applied. Check the file permissions or XML changes.'});
                        return;
                    }
                }
            }
            version = document.version;
            post({version,view:response.view,target:response.target,note:response.note});
        } catch (e) {
            version = document.version;
            post({error:e.message,fatal:true});
        } finally {
            expected = undefined;
            busy = false;
            if (version !== document.version) refresh();
        }
    }
    const sync = vscode.workspace.onDidChangeTextDocument(event => {
        if (event.document !== document || !event.contentChanges.length || document.getText() === expected) return;
        version = -1;
        if (!busy) refresh();
    });
    const listener = web.onDidReceiveMessage(msg => {
        if (disposed || !msg || typeof msg !== 'object') return;
        if (msg.op === 'xml') return open(document.uri,'default');
        if (msg.op === 'restart') {
            engine.close();
            version = -1;
            return refresh();
        }
        if (busy) return;
        if (msg.op === 'ready') return run(['load',document.getText()]);
        if (msg.version !== version || version !== document.version) return refresh();
        if (!operations.has(msg.op) || !Array.isArray(msg.args) || msg.args.length>12 ||
            msg.args.some(v => typeof v!=='string' && typeof v!=='number')) return;
        run([msg.op,...msg.args]);
    });
    panel.onDidDispose(() => {
        disposed = true;
        clearTimeout(timer);
        listener.dispose();
        sync.dispose();
        engine.close();
        active.delete(engine);
    });
    web.html = html(context,web);
}

function activate(context) {
    context.subscriptions.push(
        vscode.commands.registerCommand('softiva.rdlc.open',uri => open(uri,viewType)),
        vscode.commands.registerCommand('softiva.rdlc.xml',uri => open(uri,'default')),
        vscode.commands.registerCommand('softiva.rdlc.new',create),
        vscode.window.registerCustomEditorProvider(viewType,{
            resolveCustomTextEditor(document,panel) { resolve(context,document,panel); }
        },{supportsMultipleEditorsPerDocument:false,webviewOptions:{retainContextWhenHidden:true}})
    );
}

function deactivate() {
    for (const engine of active) engine.close();
    active.clear();
}
module.exports = {activate,deactivate};
