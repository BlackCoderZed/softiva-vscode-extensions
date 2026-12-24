'use strict';
const {spawn} = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

class Engine {
    constructor(folder) {
        this.folder = folder;
    }

    start() {
        const root = path.resolve(this.folder, 'runtime');
        const env = {...process.env};
        for (const key of ['JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS','CLASSPATH']) delete env[key];
        const child = spawn(path.join(root, 'jre/bin/java'), [
            '-Xmx400m','-XX:ActiveProcessorCount=2','-Dfile.encoding=UTF-8','-Dsun.java2d.uiScale.enabled=true',
            '-Djava.awt.useSystemAAFontSettings=on','-Drdlc.root=' + root,
            '-cp', path.join(root,'lib','*'), 'dev.rdlc.visual.HostKt'
        ], {cwd: root, env, stdio: ['pipe','pipe','pipe']});
        this.child = child;
        let details = '';
        const fail = err => {
            if (this.child !== child) return;
            this.child = undefined;
            this.pending?.reject(err);
            this.pending = undefined;
            if (child.exitCode === null) child.kill();
        };
        child.stderr.on('data', buf => { details = (details + buf).slice(-1400); });
        child.on('error', fail);
        child.stdin.on('error', fail);
        child.on('exit', () => fail(new Error('Designer closed. ' + details)));
        readline.createInterface({input:child.stdout}).on('line', line => {
            if (!this.pending || this.child !== child) return;
            try {
                this.pending.resolve(JSON.parse(line));
                this.pending = undefined;
            } catch { fail(new Error('Unexpected response from the report designer.')); }
        });
    }

    request(args) {
        if (this.pending) return Promise.reject(new Error('The designer is busy.'));
        if (!this.child) this.start();
        const line = args.map(v => Buffer.from(String(v),'utf8').toString('base64')).join('\t');
        return new Promise((resolve,reject) => {
            this.pending = {resolve,reject};
            this.child.stdin.write(line + '\n');
        });
    }

    close() {
        this.pending?.reject(new Error('Designer stopped.'));
        this.pending = undefined;
        this.child?.kill();
        this.child = undefined;
    }
}

// Keep offsets stable for XML editors, bookmarks and VS Code undo.
function difference(old, next) {
    let from = 0, tail = 0;
    const limit = Math.min(old.length,next.length);
    while (from < limit && old[from] === next[from]) from++;
    while (tail < limit-from && old[old.length-tail-1] === next[next.length-tail-1]) tail++;
    if (from && /[\r\uD800-\uDBFF]/.test(old[from-1])) from--;
    if (tail && /[\n\uDC00-\uDFFF]/.test(old[old.length-tail])) tail--;
    return {from,to:old.length-tail,value:next.slice(from,next.length-tail)};
}

module.exports = {Engine,difference};
