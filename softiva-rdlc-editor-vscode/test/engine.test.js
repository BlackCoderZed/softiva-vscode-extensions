'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {Engine,difference} = require('../engine');
const path = require('node:path');

test('minimal XML edits preserve CRLFs, unicode, insertions and deletions',()=>{
    for(const [a,b] of [['a🐱b','a🐶b'],['a\r\nb','a\r\nc\r\nb'],['a\nb','a\r\nb'],['','x'],['xyz','']]){
        const {from,to,value}=difference(a,b);
        assert.equal(a.slice(0,from)+value+a.slice(to),b);
    }
});

test('model bridge and transactional editing', async t => {
    const e = new Engine(path.resolve(__dirname,'..'));
    t.after(()=>e.close());
    assert.ok((await e.request(['load',''])).view.empty);
    const report=await e.request(['blank']);
    assert.equal(report.view.items.length,0);
    const insert=(kind,x,y)=>e.request(['insert','','','',kind,x,y]);
    const text=await insert('TextBox',10,20);
    assert.equal(text.view.items[0].type,'TextBox');
    assert.equal(text.view.picture.slice(0,8),'iVBORw0K');
    const value='A & <X>\nΔ, မြန်မာ';
    const changed=await e.request(['set',0,'','','value',value]);
    assert.ok(changed.xml.includes('A &amp; &lt;X&gt;'));
    assert.equal(changed.view.items[0].value,value);
    const resized=await e.request(['resize',0,'','',180,32]);
    assert.equal(resized.view.items[0].w,180);
    const moved=await e.request(['move',0,'','',10,10]);
    assert.ok(Math.abs(moved.view.items[0].left-20)<.001);
    assert.ok((await e.request(['set',0,'','','id','@bad'])).error);
    const copy=await e.request(['duplicate',0,'','']);
    assert.equal(copy.view.items[0].value,value);
    assert.notEqual(copy.view.items[1].id,copy.view.items[0].id);
    const remove=await e.request(['delete',1,'','']);
    assert.equal(remove.view.items.length,1);
    const table=await insert('Table',10,85);
    assert.equal(table.view.items[1].cells.length,6);
    const cell=await e.request(['set',1,0,1,'value','Units']);
    assert.equal(cell.view.items[1].cells[1].value,'Units');
    const xml=cell.xml;
    assert.ok((await e.request(['load','<Report>'])).view.error);
    const restore=await e.request(['load',xml]);
    assert.equal(restore.view.items[1].cells[1].value,'Units');
    const footer=await e.request(['set','','','','footer','0.5in']);
    assert.equal(footer.view.bands[2],48);
});
