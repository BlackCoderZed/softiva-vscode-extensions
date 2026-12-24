'use strict';
const vscode = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const narrow = matchMedia('(max-width:840px)');
const paper = $('scale'), props = $('right'), scrollBox = $('scroll');
const stored = vscode.getState() || {};
let version, view, busy = true, selected = [], cell, tool = '', scale = 1, drag, editor, fieldDrop;
let showTools = stored.tools ?? !narrow.matches, showProps = stored.props ?? !narrow.matches;
$('zoom').value = stored.zoom || 'Fit width';
$('grid').checked = !!stored.grid;
$('snap').checked = !!stored.snap;

function saveLayout() {
    vscode.setState({tools:showTools,props:showProps,zoom:$('zoom').value,grid:$('grid').checked,snap:$('snap').checked});
}
function element(tag,text,cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
}
function button(label, action, parent, cls) {
    const b = element('button',label,cls);
    b.onclick = action;
    parent.append(b);
    return b;
}
function status(s) { $('status').textContent = s; $('status').title = s; }
function current() { return view?.items?.[selected.at(-1)]; }
function locked(flag) {
    busy = flag;
    document.querySelector('main').classList.toggle('busy',flag);
    $('restart').hidden = !flag;
}
function send(op,...args) {
    if (busy) return;
    const raw = op==='section' || op==='blank';
    locked(true);
    status(['preview','dataset','database','groups','definition','expression','visual','drill','properties','parameter'].includes(op)
        ? 'Complete the desktop dialog to return to the designer.' : 'Updating report…');
    vscode.postMessage({op,version,args:raw ? args : [selected.join(','),cell?.row ?? '',cell?.col ?? '',...args]});
}
function panes() {
    const valid = !!view?.items;
    $('left').hidden = !valid || !showTools;
    props.hidden = !valid || !showProps;
    $('actions').hidden = !valid;
    $('sections').hidden = !valid || view.sections < 2;
    $('toolsToggle').classList.toggle('active',valid && showTools);
    $('inspect').classList.toggle('active',valid && showProps);
    scrollBox.hidden = !valid;
    $('empty').hidden = valid;
    saveLayout();
    zoom();
}
$('toolsToggle').onclick = () => { showTools = !showTools; if(narrow.matches) showProps=false; panes(); };
$('inspect').onclick = () => { showProps = !showProps; if(narrow.matches) showTools=false; panes(); };
narrow.onchange = () => { showTools = showProps = !narrow.matches; panes(); };
$('xml').onclick = () => vscode.postMessage({op:'xml'});
$('restart').onclick = () => { status('Restarting…'); vscode.postMessage({op:'restart'}); };
for(const key of ['preview','definition','dataset','database','parameter']) $(key).onclick = () => send(key);
$('sections').onchange = () => { selected=[]; cell=null; send('section',$('sections').selectedIndex); };
$('zoom').onchange = zoom;
$('snap').onchange = saveLayout;
$('grid').onchange = () => { paper.classList.toggle('grid',$('grid').checked); saveLayout(); };
$('grid').onchange();
function zoom() {
    if (!view?.items) return;
    const choice = $('zoom').value;
    scale = choice==='Fit width' ? Math.max(.15,Math.min(1.7,(scrollBox.clientWidth-74)/view.width)) : parseInt(choice)/100;
    $('sheet').style.width = view.width*scale+'px';
    $('sheet').style.height = view.height*scale+'px';
    paper.style.transform = 'scale('+scale+')';
    saveLayout();
}
new ResizeObserver(zoom).observe(scrollBox);

function chooseTool(value) {
    tool = value;
    for(const b of $('tools').children) b.classList.toggle('active',b.dataset.tool===tool);
    paper.classList.toggle('inserting',!!tool);
    if (tool) {
        if (!fieldDrop) scrollBox.focus({preventScroll:true});
        selected=[]; cell=null; selection();
        status('Click or drag on the page to insert '+tool+'. Press Esc to cancel.');
        if(narrow.matches) { showTools=false; panes(); }
    }
}
const tools = {'':'↖  Pointer',TextBox:'Text box',Rectangle:'Rectangle',Line:'Line',Image:'Image',Table:'Table',Matrix:'Matrix',List:'List',Chart:'Chart',GaugePanel:'Gauge',Map:'Map',Subreport:'Subreport'};
for(const [key,name] of Object.entries(tools)){
    const b=button(name,()=>chooseTool(key),$('tools'));
    b.dataset.tool=key;
    b.draggable=!!key;
    b.ondragstart = e => { chooseTool(key); e.dataTransfer.setData('text/plain',name); };
}
function dataTree() {
    const root=$('data');
    const expanded = [...root.children].filter(d=>d.open).map(d=>d.firstChild.textContent);
    const fresh = !root.childElementCount;
    root.replaceChildren();
    Object.entries(view.data).forEach(([key,fields],i)=>{
        const branch=element('details');
        branch.append(element('summary',key));
        branch.open=expanded.includes(key) || fresh && i===0;
        fields.forEach((label,j)=>{
            const b=button(label,()=>send('assign',key,j),branch);
            b.title='Bind '+label+' to the selection or drag it onto the page';
            b.draggable=true;
            b.ondragstart=e=>{ fieldDrop=[key,j]; e.dataTransfer.setData('text/plain',label); };
            b.ondragend=()=>{fieldDrop=null;};
        });
        root.append(branch);
    });
}
function box(e,b) {
    Object.assign(e.style,{left:b.x+'px',top:b.y+'px',width:b.w+'px',height:b.h+'px'});
    return e;
}
function outline(b,cls='') {
    const el=box(element('div',undefined,'outline '+cls),b);
    $('selection').append(el);
    return el;
}
function mark() {
    $('selection').replaceChildren();
    for(const index of selected) {
        const item=view.items[index];
        if (!item) continue;
        const el=outline(item);
        if (item===current()) el.append(element('span',undefined,'grip'));
    }
    if(cell) outline(cell,'cell');
}
function selection() {
    mark();
    properties();
    const item=current();
    $('groups').hidden=!item?.cells;
    $('groups').replaceChildren();
    if (item?.cells) {
        button('Edit groups…',()=>send('groups'),$('groups'));
        $('groups').append(element('span','Rows   '+(item.rowGroups.join(' / ')||'Static')),
            element('span','Columns   '+(item.colGroups.join(' / ')||'Static')));
    }
    status((item ? item.section+'   /   '+item.id+(cell ? '   /   R'+(cell.row+1)+' C'+(cell.col+1) : '') : 'Report')+
        '     ·     '+view.items.length+' items     ·     '+inch(view.width)+' × '+inch(view.height));
}
const inch = n => +(n/96).toFixed(4)+'in';
function property(key,label,value,choices) {
    const line=element('label',label), input=element(Array.isArray(choices)?'select':'input');
    if(Array.isArray(choices)) for (const name of choices) input.add(new Option(name,name));
    else input.type=choices||'text';
    input.value=value ?? '';
    input.onchange=()=>{ if(input.value!==String(value)) send('set',key,input.value); };
    input.onkeydown=e=>{if(e.key==='Enter') input.blur();};
    line.append(input); props.append(line);
}
function properties() {
    props.replaceChildren();
    const i=current();
    const title=s=>props.append(element('h2',s));
    const action=(s,op,...args)=>button(s,()=>send(op,...args),props);
    if(!i) {
        title('Report size');
        property('paperWidth','Width',inch(view.width));
        ['header','body','footer'].forEach((band,k)=>{
            if (view.bands[k]) property(band,['Header','Body','Footer'][k],inch(view.bands[k]));
            else action('+ Page '+band,'set',band,'0.5in');
        });
        title('Design');
        props.append(element('p','Choose a tool, then click or drag on the page. Double-click text to edit it, or a map or gauge to open its designer.'));
        action('Report definition…','definition');
        return;
    }
    title(selected.length>1?selected.length+' items':i.type);
    if(selected.length>1) {
        for (const op of ['Left','Center','Right','Top','Middle','Bottom','Same Width','Same Height']) action(op,'align',op);
    }
    property('id','Name',i.id);
    if (i.cells && view.datasets.length) property('dataset','Dataset',i.dataset,view.datasets);
    if (cell) {
        title('Cell');
        property('colWidth','Column',inch(cell.colWidth));
        property('rowHeight','Row',inch(cell.rowHeight));
        button('Select table',()=>{cell=null;selection();},props);
        for (const axis of ['row','column']) for (const cmd of ['insert','delete'])
            action((cmd==='insert'?'+ ':'− ')+axis,'table',axis,cmd);
    }
    if (['Map','GaugePanel'].includes(i.type)) action('Open designer…','visual');
    const t=cell||i;
    if (t.editable || i.type==='Image' || i.type==='Subreport') {
        title('Value');
        const value=element('textarea');
        value.value=t.value ?? i.source;
        value.onchange=()=>send('set','value',value.value);
        props.append(value);
        if(t.editable) action('Expression…','expression');
        if(i.type!=='Subreport' && !view.legacy) action('Drillthrough…','drill');
    }
    if(t.editable!==undefined) {
        title('Text');
        property('FontFamily','Font',t.font || 'Arial');
        property('FontSize','Size (pt)',+(t.pt||10).toFixed(2));
        const keys=[['Bold','bold','FontWeight','Bold','Normal'],['Italic','italic','FontStyle','Italic','Normal'],['Underline','underline','TextDecoration','Underline','None']];
        for (const [label,key,tag,on,off] of keys) action(label,'set',tag,t[key]?off:on).classList.toggle('active',t[key]);
        property('TextAlign','Align',t.align,['Left','Center','Right','General']);
        property('VerticalAlign','Vertical',t.vertical,['Top','Middle','Bottom']);
        property('Color','Text',t.ink,'color');
        property('BackgroundColor','Fill',t.fill||'#ffffff','color');
        property('Format','Format',t.format);
    }
    title('Layout');
    for(const [k,label] of Object.entries({left:'Left',top:'Top',w:'Width',h:'Height'})) property(k,label,inch(i[k]));
    property('hidden','Hidden',i.hidden||'false');
    property('tip','Tool tip',i.tip);
    action('All properties…','properties');
    action('Duplicate','duplicate');
    action(cell?'Clear cell':'Delete','delete');
}

function draw(result) {
    const old = result.target === null ? null : current()?.id;
    const lastCell = cell;
    view = result.view;
    selected=[]; cell=null;
    if (editor) { editor.remove(); editor=null; }
    if (!view.items) {
        $('groups').hidden=true;
        const empty=$('empty');
        empty.replaceChildren(element('h3',view.empty?'New RDLC report':'Cannot display report'),
            element('p',view.empty?'Start a blank report with a body and printable margins.':view.error));
        if(view.empty) button('Create blank report',()=>send('blank'),empty,'primary');
        button('Open XML',$('xml').onclick,empty);
        panes(); status('RDLC Designer');
        return;
    }
    const index=view.items.findIndex(i=>i.id===(result.target??old));
    if(index>=0) {
        selected=[index];
        if (lastCell && current().id===old) cell=current().cells?.find(c=>c.row===lastCell.row&&c.col===lastCell.col);
    }
    $('page').src='data:image/png;base64,'+view.picture;
    paper.style.width=view.width+'px';
    paper.style.height=view.height+'px';
    $('bands').replaceChildren();
    let y=0;
    view.bands.forEach((height,k)=>{
        if(!height) return;
        const label=element('span',['Header','Body','Footer'][k],'band');
        label.style.top=y+'px'; $('bands').append(label);
        if(y) { const rule=element('div',undefined,'rule');rule.style.top=y+'px';$('bands').append(rule); }
        y+=height;
    });
    for(let x=0;x<view.width;x+=96){
        const tick=element('span',x/96+'″','tick');
        tick.style.left=x+'px';$('bands').append(tick);
    }
    const sections=$('sections');
    sections.replaceChildren();
    for (let n=0;n<view.sections;n++) sections.add(new Option('Section '+(n+1),n));
    sections.selectedIndex=view.section;
    chooseTool('');dataTree();panes();selection();
}
window.addEventListener('message',({data:r})=>{
    if(r.notice) { status(r.notice); return; }
    locked(false);
    if(r.version!==undefined) version=r.version;
    if(r.view) draw(r);
    if(r.fatal) { draw({view:{error:r.error}}); $('restart').hidden=false; }
    else if(r.error&&view?.items) { mark();properties(); }
    status(r.error || r.note || $('status').textContent);
    if(!r.view && !r.error && !r.note && view?.items) selection();
});

function position(event) {
    const r=paper.getBoundingClientRect();
    return {x:Math.max(0,Math.min(view.width,(event.clientX-r.left)/scale)),
        y:Math.max(0,Math.min(view.height,(event.clientY-r.top)/scale))};
}
function pick(point,multi=false) {
    const inside=b=>point.x>=b.x && point.x<=b.x+Math.max(b.w,4) && point.y>=b.y && point.y<=b.y+Math.max(b.h,4);
    const i=view.items.findLastIndex(inside);
    if(i<0) selected=[];
    else if(multi) selected=selected.includes(i)?selected.filter(n=>n!==i):[...selected,i];
    else if(!selected.includes(i)||selected.length===1) selected=[i];
    cell=selected.length===1 && !multi ? current()?.cells?.find(inside) : undefined;
    selection();
}
function quantize(n) { return $('snap').checked?Math.round(n/6)*6:Math.round(n*100)/100; }
function edit() {
    const item=current();
    if(!item||busy||editor) return;
    if (['Map','GaugePanel'].includes(item.type)) return send('visual');
    const t=cell||item;
    if(!t.editable) return send('properties');
    editor=box(element('textarea'),t);
    editor.id="inline";
    editor.value=t.value;
    editor.style.fontSize = Math.min((t.pt||10)*4/3,t.h*.7)+'px';
    editor.style.fontWeight = t.bold ? 'bold' : 'normal';
    editor.onpointerdown=e=>e.stopPropagation();
    editor.onblur=()=>{
        if (!editor) return;
        const area=editor; editor=null;
        area.remove();
        if (area.value!==t.value) send('set','value',area.value);
    };
    editor.onkeydown=e=>{
        if(e.key==='Escape'){editor.value=t.value;
    editor.style.fontSize = Math.min((t.pt||10)*4/3,t.h*.7)+'px';
    editor.style.fontWeight = t.bold ? 'bold' : 'normal';editor.blur();}
        else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();editor.blur();}
    };
    paper.append(editor);
    editor.focus();editor.select();
}
paper.onpointerdown=e=>{
    if(e.button!==0||busy||editor) return;
    e.preventDefault();scrollBox.focus({preventScroll:true});
    if(narrow.matches){ showTools=showProps=false; panes(); }
    const p=position(e);
    const resize=e.target.classList.contains('grip');
    if (!resize&&!tool) pick(p,e.ctrlKey||e.metaKey||e.shiftKey);
    drag={...p,resize,item:current()};
    paper.setPointerCapture(e.pointerId);
};
paper.onpointermove=e=>{
    if(!drag||busy) return;
    const p=position(e);
    const dx=quantize(p.x-drag.x), dy=quantize(p.y-drag.y);
    if(!drag.active && Math.hypot(dx,dy)<3) return;
    Object.assign(drag,{dx,dy,active:true});
    $('selection').replaceChildren();
    if(tool||!drag.item){
        drag.box={x:quantize(Math.min(drag.x,p.x)),y:quantize(Math.min(drag.y,p.y)),w:Math.max(1,Math.abs(dx)),h:Math.max(1,Math.abs(dy))};
        outline(drag.box,'cell');
    } else if(drag.resize) {
        const i=drag.item;
        drag.box={...i,w:Math.max(2,i.w+dx),h:Math.max(1,i.h+dy)};
        outline(drag.box);
    } else for(const n of selected) {
        const i=view.items[n];outline({...i,x:i.x+dx,y:i.y+dy});
    }
};
paper.onpointerup=e=>{
    if(!drag||busy) return;
    const d=drag;drag=null;
    if(tool) {
        if (d.active) send('insert',tool,d.box.x,d.box.y,d.box.w,d.box.h);
        else send('insert',tool,quantize(d.x),quantize(d.y));
        chooseTool('');
    } else if(d.active&&d.resize) send('resize',d.box.w,d.box.h);
    else if(d.active&&d.item) send('move',d.dx,d.dy);
    else if(d.active) {
        const b=d.box;
        selected=view.items.map((i,k)=>i.x>=b.x&&i.y>=b.y&&i.x+i.w<=b.x+b.w&&i.y+i.h<=b.y+b.h?k:-1).filter(k=>k>=0);
        cell=null;selection();
    }
};
paper.onpointercancel=()=>{drag=null;mark();};
paper.ondblclick=edit;
paper.oncontextmenu=e=>{
    e.preventDefault();
    if(busy||editor) return;
    pick(position(e));showProps=true;if(narrow.matches)showTools=false;panes();
};
paper.ondragover=e=>{if(fieldDrop||tool) e.preventDefault();};
paper.ondrop=e=>{
    e.preventDefault();
    if(busy) return;
    const p=position(e);
    if(fieldDrop){pick(p);send('assign',...fieldDrop,quantize(p.x),quantize(p.y));fieldDrop=null;}
    else if(tool){send('insert',tool,quantize(p.x),quantize(p.y));chooseTool('');}
};
scrollBox.onkeydown=e=>{
    if(busy||editor||e.target!==scrollBox) return;
    const dist=e.shiftKey?10:1;
    const delta={ArrowUp:[0,-dist],ArrowDown:[0,dist],ArrowLeft:[-dist,0],ArrowRight:[dist,0]}[e.key];
    if (e.key==='Escape'){chooseTool('');selected=[];cell=null;selection();}
    else if(!current()) return;
    else if(e.key==='Delete'||e.key==='Backspace') send('delete');
    else if(e.key==='Enter'||e.key==='F2') edit();
    else if((e.ctrlKey||e.metaKey)&&e.key==='d') send('duplicate');
    else if(delta) send('move',...delta);
    else return;
    e.preventDefault();
};
locked(true);
vscode.postMessage({op:'ready'});
