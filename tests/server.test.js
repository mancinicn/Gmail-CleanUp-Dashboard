// Runs the real Código.js in Node against a Sheets mock that converts numeric-looking text, like the real one.
const fs=require('fs');const S=__dirname;
let mock=fs.readFileSync(S+'/mock.js','utf8').replace(',setNumberFormat(){return this;}','')
 .replace('const SpreadsheetApp={','const SpreadsheetApp={flush(){},')
 .replace('setValues(v){','clearContent(){for(let i=0;i<nr;i++)for(let j=0;j<nc;j++)if(s.rows[r-1+i])s.rows[r-1+i][c-1+j]="";while(s.rows.length&&s.rows[s.rows.length-1].every(x=>x===""||x===undefined))s.rows.pop();return this;},setNumberFormat(f){s.fmt=s.fmt||{};for(let i=0;i<nr;i++)for(let j=0;j<nc;j++)s.fmt[(r+i)+","+(c+j)]=f;return this;},setValues(v){v=v.map((row,i)=>row.map((x,j)=>(s.fmt||{})[(r+i)+","+(c+j)]==="@"?(typeof x==="number"?String(x):x):(typeof x==="string"&&/^\\d+(e\\d+)?$/.test(x)&&isFinite(x)?Number(x):x)));');
const code=fs.readFileSync(S+'/../Código.js','utf8').replace('const COMPARE_ROWS = 10000;','let STEP=10000;').replace(/COMPARE_ROWS/g,'STEP').replace('const REBUILD_EMAILS = 250;','let BURST=1e6;').replace(/REBUILD_EMAILS/g,'BURST');
const body=`
const ok=(n,c,x)=>{console.log((c?'PASS ':'FAIL ')+n+(c?'':' -> '+JSON.stringify(x)));if(!c)process.exitCode=1;};
let trig=[];const ScriptApp={getProjectTriggers:()=>[],newTrigger:()=>({timeBased(){return this;},everyHours(h){trig.push(h*60);return this;},everyMinutes(m){trig.push(m);return this;},create(){}})};
// mailbox
const BOX={};const ID=i=>'19a'+String(i).padStart(13,'0');
const put=(id,from)=>{BOX[id]={id,threadId:id,internalDate:String(Date.UTC(2026,5,1)),labelIds:['INBOX','UNREAD'],snippet:'s',payload:{headers:[{name:'From',value:from}]}};};
for(let i=0;i<2500;i++)put(ID(i),'bulk@x.com');
const ODD=['19123456789012e5','1912345678901234','1912345678901e02','191234567890e123'];ODD.forEach(i=>put(i,'odd@x.com'));put('fc123456789abcd','odd@x.com');
put(ID(9000),'p@bank.de');
const M=Gmail.Users.Messages;let failAfter=Infinity,calls=0;let noTrash=false;
M.list=(u,o)=>{const a=Object.keys(BOX);const s=Number(o.pageToken||0);return {messages:a.slice(s,s+200).map(id=>({id})),nextPageToken:s+200<a.length?String(s+200):undefined};};
M.get=(u,id)=>BOX[id];
M.trash=(u,id)=>{if(++calls>failAfter)throw new Error('boom');BOX[id].labelIds.push('TRASH');};
M.batchModify=b=>{if(noTrash)throw new Error('no TRASH');if(++calls>failAfter)throw new Error('boom');if(b.ids.length>1000)throw new Error('too big');if(b.ids.some(i=>!/^[0-9a-f]{12,16}$/.test(i)||REFUSE.has(i)))throw new Error('No se ha podido llamar: Invalid ids value');
 b.ids.forEach(i=>{const m=BOX[i];m.labelIds=m.labelIds.filter(l=>!b.removeLabelIds.includes(l)).concat(b.addLabelIds);});};
const REFUSE=new Set();
Gmail.Users.Labels.get=()=>({messagesTotal:0});
Gmail.Users.getProfile=()=>({historyId:'1',messagesTotal:2506});
SHEETS.private=new Sheet([['h']]);
// old-style index: every row written without text format, as the old code did
SHEETS.messages=new Sheet([HEADERS]);const sh=sheet_();
const old=Object.keys(BOX).map(i=>toRow_(BOX[i]));sh.getRange(2,1,old.length,HEADERS.length).setValues(old);
const inbox=f=>Object.values(BOX).filter(m=>m.payload.headers[0].value.includes(f)&&m.labelIds.includes('INBOX')).length;
const sel={filter:{groupBy:'sender',location:'inbox'},keys:['odd@x.com']};
ok('old write damages ids',sh.rows.filter(r=>typeof r[0]==='number').length===4,sh.rows.filter(r=>typeof r[0]==='number').map(r=>r[0]));
ok('damaged rows ignored before repair',preview('archive',sel,{}).count===1);
// private purge before repair must not launder damaged ids
savePrivate('bank.de');ok('purge keeps damaged ids recognisable',sh.rows.slice(1).filter(r=>!idOk_(r[0])).length===4&&!sh.rows.some(r=>r[0]==='191234567890100'),sh.rows.filter(r=>!idOk_(r[0])).map(r=>r[0]));
delete BOX[ID(9000)];
run();ok('repair flagged, runs every minute while building',/^4 of/.test(PROPS.IDS_CHECKED)&&trig[0]===1,[PROPS.IDS_CHECKED,trig]);
ok('backfill finishes, back to hourly',!!PROPS.BACKFILL_DONE&&trig[trig.length-1]===60,trig);
const ids=load_().data.map(r=>r[0]);ok('every email indexed once',ids.length===2505&&new Set(ids).size===2505&&ODD.every(i=>ids.includes(i)),ids.length);
const before=sh.rows.length;run();ok('next run adds no duplicates',sh.rows.length===before,[before,sh.rows.length]);
let r=act('archive',sel,{});ok('odd ids archive in Gmail',r.count===5&&inbox('odd@')===0,r);
undo(r.actionId);ok('undo',inbox('odd@')===5);
// refused ids
REFUSE.add(ID(7));REFUSE.add(ID(1800));const all={filter:{groupBy:'sender',location:'inbox'},keys:['bulk@x.com']};
r=act('archive',all,{});ok('2 refused, 2498 archived',r.count===2498&&r.skipped===2&&inbox('bulk@')===2&&/2498/.test(r.description),r);
ok('history shows real count',/2498/.test(getHistory().actions[0].description),getHistory().actions[0]);
undo(r.actionId);ok('undo large',inbox('bulk@')===2500,inbox('bulk@'));REFUSE.clear();
// failure in the 3rd batch
calls=0;failAfter=2;r=act('archive',all,{});failAfter=Infinity;ok('partial: 2000 logged + error',r.count===2000&&r.error==='boom'&&inbox('bulk@')===500,r);
ok('index matches',find({location:'inbox',sender:'bulk'}).total===500);undo(r.actionId);ok('partial undone',inbox('bulk@')===2500);
// trash fallback failing midway
noTrash=true;calls=0;failAfter=30;r=act('trash',all,{});noTrash=false;failAfter=Infinity;ok('trash fallback partial logged',r.count===30&&!!r.error,r);undo(r.actionId);ok('untrash',Object.values(BOX).every(m=>!m.labelIds.includes('TRASH')));
calls=0;failAfter=0;r=act('archive',all,{});ok('total failure: nothing changed + error',r.count===0&&r.error==='boom',r);failAfter=Infinity;
// select all respects group filters
const F=o=>({filter:Object.assign({groupBy:'sender',location:'inbox'},o)});
ok('select all = list total (min emails)',preview('archive',F({minEmails:'6'}),{}).count===2500&&find(F({minEmails:'6'}).filter).total===2500);
ok('no group filter: everything',preview('archive',F({}),{}).count===2505);
unsubLog_({sender:'bulk@x.com',status:'done',method:'email'});
ok('select all skips unsubscribed when hidden',preview('archive',F({hideUnsubscribed:'1'}),{}).count===5&&find(F({hideUnsubscribed:'1'}).filter).total===5);
ok('individual emails ignore group filters like the list',preview('archive',F({groupBy:'none',minEmails:'6'}),{}).count===find({groupBy:'none',location:'inbox',minEmails:'6'}).total);
const pk=peek({groupBy:'sender',location:'inbox'},'bulk@x.com');ok('peek all',peek({groupBy:'sender',location:'inbox'},'bulk@x.com',true).rows.length===500);ok('peek',pk.total===2500&&pk.rows.length===10&&pk.rows.every(m=>m.fromEmail==='bulk@x.com'),pk.total);

// ---- organize
const LB=[{id:'L9',name:'newsletters',type:'user'}];let failCreate=false;
Gmail.Users.Labels.list=()=>({labels:LB});Gmail.Users.Labels.create=o=>{if(failCreate)throw new Error('nolabel');const l={id:'N'+LB.length,name:o.name,type:'user'};LB.push(l);return l;};
let q=20000;const DAYS=86400000;
const add=(from,subject,o={})=>{const id=ID(q++);BOX[id]={id,threadId:id,internalDate:String(Date.now()-(o.days||5)*DAYS),labelIds:[...(o.arch?[]:['INBOX']),...(o.read?[]:['UNREAD']),...(o.star?['STARRED']:[]),...(o.sent?['SENT']:[]),...(o.cat?['CATEGORY_'+o.cat]:[])],snippet:o.snip||'',payload:{headers:[{name:'From',value:from},{name:'To',value:o.to||'me@x.com'},{name:'Subject',value:subject},...(o.unsub?[{name:'List-Unsubscribe',value:'<https://u>'}]:[])]}};append_(sh,[toRow_(BOX[id])]);return id;};
const f1=add('a@paypal.de','Ihre Zahlung',{read:true}),f2=add('a@paypal.de','Beleg'),f3=add('a@paypal.de','Beleg alt',{arch:true,read:true}),f4=add('a@paypal.de','Beleg *',{star:true,read:true});
const g1=add('no@login.io','Neue Anmeldung',{days:90}),g2=add('no@login.io','Verify your email',{days:3});
const h1=add('x@doc.de','Ihr Termin',{read:true,days:900});
for(let i=0;i<4;i++)add('promo@shop.com','Order now, free delivery',{unsub:true,cat:'PROMOTIONS'});
for(let i=0;i<4;i++)add('good@read.com','Weekly',{unsub:true,read:true});
add('shop@mix.com','Your order shipped');add('shop@mix.com','Invoice 3');
add('me@x.com','hola',{sent:true,to:'ana@friend.com'});add('ana@friend.com','Invoice for dinner');
add('p@bank.de','Kontoauszug');
const org=(view,location)=>organize({view,location:location||'inbox'});const by=(r,k)=>r.groups.find(g=>g.key===k);
let o=org('todo');const sug=k=>(by(o,k)||{}).suggested;
ok('suggestions',sug('a@paypal.de')==='Finance'&&sug('no@login.io')==='Accounts'&&sug('x@doc.de')==='Official & Health'&&sug('good@read.com')==='Newsletters'&&sug('shop@mix.com')==='',o.groups.map(g=>[g.key,g.suggested,g.votes]));
ok('promos go to rarely read, people apart, private nowhere',!!by(org('rare'),'promo@shop.com')&&!!by(org('people'),'ana@friend.com')&&by(org('people'),'ana@friend.com').suggested===''&&!['todo','rare','people','skipped'].some(v=>by(org(v,'any'),'p@bank.de')));
ok('starred and archived not counted in inbox view',by(o,'a@paypal.de').n===2&&by(org('todo','any'),'a@paypal.de').n===3,by(o,'a@paypal.de'));
const ch=[['a@paypal.de','Finance'],['no@login.io','Accounts'],['x@doc.de','Official & Health'],['good@read.com','Newsletters'],['p@bank.de','Finance']].map(([sender,label])=>({sender,label}));
const snap=()=>JSON.stringify(Object.values(BOX).map(m=>[m.id,[...m.labelIds].sort()]));const b0=snap();const i0=()=>JSON.stringify(load_().data.map(r=>[r[0],String(r[COL.labels]).split('|').sort(),r[COL.unread]]));const x0=i0();
let pv=sortPreview(ch,{location:'any',archive:true});ok('preview changes nothing',snap()===b0&&i0()===x0&&LB.length===1);
ok('preview numbers',pv.count===10&&pv.leaving===6&&pv.protected===1&&pv.senders===4,pv);
failCreate=true;r=sortSenders(ch,{location:'any',archive:true});ok('label creation fails: nothing changed',r.count===0&&r.error==='nolabel'&&snap()===b0,r);failCreate=false;
r=sortSenders(ch,{location:'any',archive:true});const has=(id,n)=>BOX[id].labelIds.includes((LB.find(l=>l.name.toLowerCase()===n.toLowerCase())||{}).id),inb=id=>BOX[id].labelIds.includes('INBOX');
ok('sort count = preview, existing label reused',r.count===10&&!r.error&&LB.filter(l=>/newsletters/i.test(l.name)).length===1,r);
ok('read finance leaves, unread stays, archived labelled, starred untouched',has(f1,'Finance')&&!inb(f1)&&has(f2,'Finance')&&inb(f2)&&has(f3,'Finance')&&!has(f4,'Finance')&&inb(f4));
ok('old account mail leaves, recent stays, official stays',!inb(g1)&&inb(g2)&&has(h1,'Official & Health')&&inb(h1));
ok('sorted senders leave the list',!by(org('todo','any'),'a@paypal.de')&&!by(org('todo','any'),'good@read.com'));
ok('index equals mailbox',load_().data.every(w=>(BOX[w[0]].labelIds.includes('INBOX'))===hasLabel_(w,'INBOX')));
// undo failing midway, then finished
calls=0;failAfter=2;let threw=false;try{undo(r.actionId);}catch(e){threw=true;}failAfter=Infinity;
ok('partly undone stays undoable, index equals mailbox',threw&&getHistory().actions[0].undone===false&&load_().data.every(w=>(BOX[w[0]].labelIds.includes('INBOX'))===hasLabel_(w,'INBOX')));
undo(r.actionId);ok('undo restores every email exactly',snap()===b0&&i0()===x0&&getHistory().actions[0].undone===true);
let again='';try{undo(r.actionId);}catch(e){again=e.message;}ok('second undo refused',/Already undone/.test(again));
r=sortSenders(ch,{location:'inbox',archive:false});ok('without archiving nothing leaves the inbox',r.count===9&&inb(f1)&&!has(f3,'Finance'),r);undo(r.actionId);
r=sortSenders(ch.slice(0,1),{location:'inbox',includeStarred:true});ok('include starred',has(f4,'Finance')&&r.count===3,r);undo(r.actionId);
let bad='';try{sortSenders([{sender:'a@paypal.de',label:'TRASH'}],{});}catch(e){bad=e.message;}ok('only its own labels are accepted',/Unknown label/.test(bad));
setSkipped('a@paypal.de',true);ok('skip',!by(org('todo'),'a@paypal.de')&&!!by(org('skipped'),'a@paypal.de'));setSkipped('a@paypal.de',false);ok('bring back',!!by(org('todo'),'a@paypal.de'));
unsubLog_({sender:'promo@shop.com',status:'done',method:'email'});ok('unsubscribed newsletters not offered',!['todo','rare'].some(v=>by(org(v),'promo@shop.com')));

// Gmail must never be called while the index lock is held: that is what keeps the lock short.
let heldCalls=0;
// ---- step 0: foundations. The fake Gmail gets a real change history, and can change "meanwhile".
SHEETS.private=new Sheet([['h']]);delete PROPS.PURGE_PENDING;
let HID=1000,EXPIRED=false;const EV=[];const LN=n=>(LB.find(l=>l.name===n)||{id:n}).id;
const change=(id,addL,remL)=>{const m=BOX[id];m.labelIds=m.labelIds.filter(l=>!remL.includes(l)).concat(addL.filter(l=>!m.labelIds.includes(l)));HID++;if(addL.length)EV.push({h:HID,labelsAdded:[{message:{id},labelIds:addL}]});if(remL.length)EV.push({h:HID,labelsRemoved:[{message:{id},labelIds:remL}]});};
Gmail.Users.getProfile=()=>({historyId:String(HID),messagesTotal:1});
let onHistory=null;
const histList=(u,o)=>{if(EXPIRED&&Number(o.startHistoryId)<EXPIRED)throw new Error('Requested entity was not found. 404');const res={history:EV.filter(e=>e.h>Number(o.startHistoryId)),historyId:String(HID)};if(onHistory){const f=onHistory;onHistory=null;f();}return JSON.parse(JSON.stringify(res));};
const bm=M.batchModify,mGet=M.get,mTrash=M.trash;let onModify=null;const modifyBox=b=>{bm(b);b.ids.forEach(id=>{HID++;if(b.addLabelIds.length)EV.push({h:HID,labelsAdded:[{message:{id},labelIds:b.addLabelIds}]});if(b.removeLabelIds.length)EV.push({h:HID,labelsRemoved:[{message:{id},labelIds:b.removeLabelIds}]});});if(onModify){const f=onModify;onModify=null;f();}};
PROPS.HISTORY_ID=String(HID);
for(const g of ['Messages','History','Labels'])for(const k of Object.keys(Gmail.Users[g]).filter(k=>typeof Gmail.Users[g][k]==='function')){Object.defineProperty(Gmail.Users[g],k,{configurable:true,get(){return this['_'+k];},set(f){this['_'+k]=function(...a){if(INDEX_HELD_)heldCalls++;return f.apply(this,a);};}});}
{const G=Gmail.Users;const l=LB;G.Labels.list=()=>({labels:l});G.Labels.create=o=>{if(failCreate)throw new Error('nolabel');const x={id:'N'+l.length,name:o.name,type:'user'};l.push(x);return x;};G.Labels.get=()=>({messagesTotal:0});G.History.list=histList;M.batchModify=modifyBox;M.get=mGet;M.trash=mTrash;}
// lists like Gmail: date range, private labels and senders, label, pages
let LISTED=0,onList=null;
M.list=(u,o)=>{if(onList){const f=onList;onList=null;f();}LISTED++;const Q=String(o.q||''),num=k=>{const m=Q.match(new RegExp('(?:^| )'+k+':([0-9]+)'));return m?Number(m[1])*1000:null;},af=num('after'),be=num('before'),xl=[...Q.matchAll(/-label:(\\S+)/g)].map(m=>m[1]),xf=[...Q.matchAll(/-from:(\\S+)/g)].map(m=>m[1]);
 const a=Object.values(BOX).filter(m=>(!o.labelIds||o.labelIds.every(l=>m.labelIds.includes(l)))&&(af===null||Number(m.internalDate)>=af)&&(be===null||Number(m.internalDate)<be)&&!m.labelIds.some(l=>xl.includes(String((LB.find(x=>x.id===l)||{}).name).toLowerCase()))&&!xf.some(x=>m.payload.headers[0].value.includes(x))&&(o.includeSpamTrash||!m.labelIds.some(l=>l==='TRASH'||l==='SPAM'))).map(m=>m.id);
 const s=Number(o.pageToken||0),z=o.maxResults||200;return {messages:a.slice(s,s+z).map(id=>({id})),nextPageToken:s+z<a.length?String(s+z):undefined};};
const agree=()=>load_().data.every(w=>{const m=BOX[w[0]];return m&&['INBOX','UNREAD','STARRED'].every(l=>m.labelIds.includes(l)===hasLabel_(w,l));});
const t1=add('s0@ok.com','one'),t2=add('s0@ok.com','two'),t3=add('s0@ok.com','three');const S0={filter:{groupBy:'sender',location:'inbox'},keys:['s0@ok.com']};
// changed between preview and confirm
let w=preview('archive',S0,{});change(t2,['STARRED'],[]);const t4=add('s0@ok.com','arrived later');
r=act('archive',S0,{shown:w.shown});ok('starred since the preview: left alone and reported; new mail not included',r.count===2&&r.left===1&&inb(t2)&&inb(t4)&&!inb(t1)&&!inb(t3),r);ok('index agrees after that',agree());
// own label survives undo
change(t1,[LN('Finance')],[]);let un=undo(r.actionId);ok('undo keeps a label you added meanwhile',inb(t1)&&has(t1,'Finance')&&un.count===2&&un.skipped===0,un);change(t1,[],[LN('Finance')]);
// sort: read since the preview must not be archived
syncChanges_();const c1=[{sender:'s0@ok.com',label:'Finance'}];w=sortPreview(c1,{location:'inbox',archive:true});change(t1,[],['UNREAD']);r=sortSenders(c1,{location:'inbox',archive:true,shown:w.shown,shownLeaving:w.shownLeaving});
ok('sort archives only what the preview listed',has(t1,'Finance')&&inb(t1)&&r.left===0,r);undo(r.actionId);
// no check possible: nothing changes
const hl=Gmail.Users.History.list;Gmail.Users.History.list=()=>{throw new Error('offline');};let b1=snap();r=act('archive',S0,{});ok('check fails: nothing changed',r.count===0&&/latest state/.test(r.error)&&snap()===b1,r);Gmail.Users.History.list=hl;
// two syncs at once, the slower one with older news
change(t3,['STARRED'],[]);onHistory=()=>{change(t3,[],['STARRED']);syncChanges_();};syncChanges_();ok('overlapping syncs: the newest state wins',agree()&&!hasLabel_(load_().data.find(x=>x[0]===t3),'STARRED'));
// an action while a sync is running
onHistory=()=>{INDEX_HELD_=false;act('archive',S0,{});};change(t4,[],['UNREAD']);syncChanges_();syncChanges_();ok('action during a sync: index agrees',agree());
// a change between fetching an email and adding it to the index
const late=ID(q++);BOX[late]=JSON.parse(JSON.stringify(BOX[t2]));BOX[late].id=late;const mark=PROPS.HISTORY_ID,rowL=toRow_(BOX[late]);change(late,[],['INBOX']);syncChanges_();append_(sh,[rowL],mark);syncChanges_();ok('change during indexing is not lost',agree());
// index busy: Gmail changed, next sync repairs
add('busy@ok.com','x');const SB={filter:{groupBy:'sender'},keys:['busy@ok.com']};onModify=()=>{INDEX_BUSY=true;};let rb;try{rb=act('archive',SB,{});}catch(e){rb={thrown:String(e)};}INDEX_BUSY=false;syncChanges_();ok('index busy after the Gmail change: logged, repaired by the next sync',rb.count===1&&!!rb.actionId&&agree(),rb);
// run cut off in the middle
const cut=add('cut@ok.com','x');const SC={filter:{groupBy:'sender'},keys:['cut@ok.com']};const ex0=actionsSheet_;let lastRow=SHEETS.actions.rows.length;onModify=()=>{SHEETS.actions.frozen=true;};
const gr=SHEETS.actions.getRange.bind(SHEETS.actions);SHEETS.actions.getRange=(...a)=>{if(SHEETS.actions.frozen&&a[1]>=4)throw new Error('cut off');return gr(...a);};try{act('archive',SC,{});}catch(e){}SHEETS.actions.frozen=false;syncChanges_();
let hi=getHistory().actions[0];ok('cut-off run is in History and can be undone',hi.started===true&&!inb(cut),hi);undo(hi.actionId);ok('undo of a cut-off run',inb(cut)&&agree());
// expired history
change(t1,['STARRED'],[]);const goneId=add('gone@ok.com','x');delete BOX[goneId];change(t2,[],['UNREAD']);change(h1,[LN('Accounts')],[]);EXPIRED=HID+1;HID+=5;
{let m='';const before=PROPS.HISTORY_ID,b1=snap(),mods=HID;try{syncChanges_();}catch(e){m=e.message;}
ok('expired history: recorded, position not reset',m===COMPARE_FIRST&&syncHealth_().state==='paused'&&syncHealth_().reason==='expired'&&PROPS.HISTORY_ID===before,[m,syncHealth_()]);
const un0=UrlFetchApp.fetch;let posted=0;UrlFetchApp.fetch=()=>{posted++;return {getResponseCode:()=>200};};
const res=[act('archive',S0,{}),act('trash',S0,{}),sortSenders([{sender:'s0@ok.com',label:'Finance'}],{location:'any',archive:true})],us=unsubscribe(['promo@shop.com'],{archive:true});UrlFetchApp.fetch=un0;let um='';try{undo(hi.actionId);}catch(e){um=e.message;}
ok('while paused: archive, trash and sort change nothing',res.every(x=>x.count===0&&x.error.includes(COMPARE_FIRST))&&snap()===b1&&HID===mods,res);
ok('while paused: nobody is unsubscribed',posted===0&&us.results.length===0&&us.blocked.includes(COMPARE_FIRST),us);
ok('while paused: undo waits too',um===COMPARE_FIRST&&snap()===b1,um);
LOCK_BUSY=true;const bz=syncNow();LOCK_BUSY=false;ok('Sync during a background run says so and stays paused',bz.busy===true&&bz.health.state==='paused',bz);}
EXPIRED=HID;syncNow();EXPIRED=false;ok('then compared, corrected and released',syncHealth_().state==='ok'&&!PROPS.COMPARE&&agree()&&hasLabel_(load_().data.find(x=>x[0]===h1),'Accounts')&&!load_().data.some(x=>x[0]===goneId));
// formulas in every text field
const fx=toRow_({id:ID(q++),threadId:ID(q),internalDate:'1',labelIds:[],snippet:'=1',payload:{headers:['From','To','Subject'].map(n=>({name:n,value:'=HYPERLINK("http://x")'}))}});ok('no field from an email can be a formula',!fx.some(v=>typeof v==='string'&&/^[=+@-]/.test(v)),fx);
sh.rows[5][COL.fromEmail]='=1+1';repairFormulas_();ok('existing formulas become text',sh.rows[5][COL.fromEmail]==="'=1+1"&&PROPS.FORMULAS_CHECKED==='1',sh.rows[5][COL.fromEmail]);sh.rows[5][COL.fromEmail]='bulk@x.com';
// private
const p1=add('doc@clinic.de','Befund');r=act('archive',{filter:{groupBy:'sender'},keys:['doc@clinic.de']},{});unsubLog_({sender:'doc@clinic.de',status:'failed'});setSkipped('doc@clinic.de',true);setSkipped('keep@ok.com',true);buildSenderSummary();
let sv=savePrivate('clinic.de\\nlabel:Secret');const everywhere=()=>Object.entries(SHEETS).filter(([n])=>n!=='private').some(([n,x])=>JSON.stringify(x.rows).includes('clinic.de'));
ok('private sender is gone from every list',sv.removed===1&&!sv.pending&&!everywhere()&&skippedSet_().has('keep@ok.com'),sv);
un=undo(r.actionId);ok('undo leaves private mail alone',un.count===0&&un.skipped===1&&!inb(p1),un);
append_(sh,[toRow_(BOX[p1])],null);ok('indexing that started earlier cannot add it back',!everywhere());
LB.push({id:'LS',name:'Secret',type:'user'});LABELS_=null;const p2=add('x@ok.com','top secret');r=act('markRead',{filter:{groupBy:'sender'},keys:['x@ok.com']},{});change(p2,['LS'],[]);syncChanges_();ok('private label added later removes it from the index',!JSON.stringify(sh.rows).includes('top secret'));
un=undo(r.actionId);ok('undo leaves newly private-labelled mail alone',un.count===0&&BOX[p2].labelIds.includes('UNREAD')===false,un);
const p3=add('y@ok.com','hidden later');change(p3,['LS'],[]);EXPIRED=HID+1;HID+=5;syncNow();EXPIRED=false;ok('private label during a long gap: removed too',!JSON.stringify(sh.rows).includes('hidden later'));
add('z@later.de','pending one');INDEX_BUSY=false;const kr=keepRows_;PROPS.PURGE_PENDING='1';SHEETS.private=new Sheet([['h'],['later.de']]);ok('private mail is hidden while its removal is pending',find({groupBy:'none',text:'pending one'}).total===0);run();ok('and removed by the next run',!JSON.stringify(sh.rows).includes('pending one')&&!PROPS.PURGE_PENDING);
// cleanup cut off before its last call
{add('cutclean@gone.de','cut clean');const g0=sh.getRange;sh.getRange=function(...x){const o=g0.apply(this,x);o.clearContent=()=>{throw new Error('cut off');};return o;};let threw=false;try{keepRows_(sh,HEADERS.length,r=>r[COL.fromEmail]!=='cutclean@gone.de'&&r[COL.id]!==sh.rows[1][COL.id],cleanRow_);}catch(e){threw=true;}sh.getRange=g0;
const ids=sh.rows.slice(1).map(r=>r[COL.id]).filter(Boolean);ok('cut-off cleanup leaves no row twice',threw&&ids.length>3&&new Set(ids).size===ids.length&&!JSON.stringify(sh.rows).includes('cut clean'),ids.length);}
// ---- sync health and comparison in steps
{SHEETS.private=new Sheet([['h']]);delete PROPS.PURGE_PENDING;syncNow();
const hid=PROPS.HISTORY_ID;delete PROPS.HISTORY_ID;let m='';try{syncChanges_();}catch(e){m=e.message;}ok('missing position with an existing index: paused, not restarted',m===COMPARE_FIRST&&syncHealth_().reason==='missing'&&!PROPS.HISTORY_ID,[m,syncHealth_()]);syncNow();ok('and repaired by a comparison',syncHealth_().state==='ok'&&Number(PROPS.HISTORY_ID)>=Number(hid));
// what the versions before step 0 did: position silently moved on, change lost
const lost=add('lost@ok.com','x');change(lost,['STARRED'],[]);change(lost,[],['INBOX']);PROPS.HISTORY_ID=String(HID);delete PROPS.COMPARED_AT;ok('index of an older version: wrong without knowing it',!agree());
ok('so it is paused once',act('archive',{filter:{groupBy:'sender'},keys:['lost@ok.com']},{}).count===0&&syncHealth_().reason==='unverified');
{const all=M.list('me',{maxResults:9999}).messages.length,some=M.list('me',{maxResults:9999,q:'after:'+Math.floor(Date.now()/1000-30*86400)}).messages.length;ok('fake Gmail honours date ranges',some>0&&some<all,[some,all]);}
// a window with two years of mail, cut off in the middle
let y=0;for(let i=0;i<30;i++)add('old@ok.com','old '+i,{days:200+i*30});
const L0=listLabels_;const D=Date.now;let shift=0;Date.now=()=>D()+shift;const oldIds=load_().data.filter(r=>r[COL.fromEmail]==='old@ok.com').map(r=>r[0]);oldIds.forEach((id,i)=>{if(i%3===0){BOX[id].labelIds=BOX[id].labelIds.filter(l=>l!=='INBOX');}});HID++;
const fresh=ID(q++);BOX[fresh]=JSON.parse(JSON.stringify(BOX[lost]));BOX[fresh].id=fresh;BOX[fresh].internalDate=String(D()-40*DAYS);BOX[fresh].labelIds=['INBOX'];
let n=0,state1=null;const rows0=sh.rows.length;onList=()=>{shift+=LIMIT_MS/2+1;};        // time runs out during the first step
PROPS.INCR_SINCE=String(Math.floor(D()/1000));STEP=7;const idx0=load_().data.map(r=>r[0]);const r1=syncNow();{const now=new Set(load_().data.map(r=>r[0]));const goneRows=idx0.filter(i=>!now.has(i)&&BOX[i]);ok('a step leaves the rows outside its dates alone',goneRows.length===0,goneRows.length);}state1=JSON.parse(PROPS.COMPARE||'null');
ok('out of time: progress kept, still paused',!!state1&&state1.done>0&&r1.health.state==='paused'&&!PROPS.COMPARED_AT,[state1,r1]);
const seenRow=load_().data.find(r=>Number(r[COL.date])>=state1.before&&!hasLabel_(r,'STARRED'))[0];change(seenRow,['STARRED'],[]);change(oldIds[1],['STARRED'],[]);                                                          // changed in Gmail between two runs
const l1=LISTED;run();let k=0;while(PROPS.COMPARE&&k++<20)run();Date.now=D;STEP=10000;
ok('next run continues and finishes',!PROPS.COMPARE&&!!PROPS.COMPARED_AT&&syncHealth_().state==='ok',PROPS.COMPARE);
ok('every difference is corrected, also one made meanwhile',agree()&&hasLabel_(load_().data.find(r=>r[0]===oldIds[1]),'STARRED')&&hasLabel_(load_().data.find(r=>r[0]===seenRow),'STARRED'));
ok('an email the index had missed is fetched',load_().data.some(r=>r[0]===fresh)||(run(),run(),load_().data.some(r=>r[0]===fresh)),[PROPS.REFETCH,PROPS.BACKFILL_DONE]);
ok('no email lost or doubled by the comparison',(()=>{const a=load_().data.map(r=>r[0]);return a.length===new Set(a).size&&oldIds.every(i=>a.includes(i));})());
// a failed listing is not "no emails"
PROPS.COMPARE=JSON.stringify({reason:'expired',since:1,done:0});const size=load_().data.length,ml=M._list;M._list=()=>null;let fm='';try{syncNow();}catch(e){fm=e.message;}M._list=ml;ok('failed listing: nothing removed, still paused, error shown',load_().data.length===size&&syncHealth_().state==='paused'&&/did not return/.test(syncHealth_().error),[fm,syncHealth_()]);syncNow();ok('released after a good one',syncHealth_().state==='ok'&&load_().data.length===size);
// a step that never fits into the time limit must not pause the app forever
{sh.rows.slice(1).forEach((r,i)=>{if(r[COL.fromEmail]!=='bulk@x.com')return;const d=Date.UTC(2026,5,1)-i*3600e3;r[COL.date]=new Date(d);BOX[r[0]].internalDate=String(d);});   // spread like real mail
const D=Date.now,ml=M._list;let off=0;Date.now=()=>D()+off;PROPS.COMPARE=JSON.stringify({reason:'expired',since:1,done:0});const size=load_().data.length;M._list=function(u,o){const z=ml.call(this,u,o);off+=(z.messages||[]).length*100;return z;};   // slow Gmail: 0.1 s per email
let k=0;while(PROPS.COMPARE&&k++<60)syncNow();const firstTooBig=k>1;M._list=ml;Date.now=D;ok('too slow for a full step: smaller steps, and it finishes',firstTooBig&&!PROPS.COMPARE&&load_().data.length===size&&agree(),[k,PROPS.COMPARE]);delete PROPS.SYNC_OK;syncChanges_();}
// other health states
const hl=Gmail.Users.History._list;Gmail.Users.History._list=()=>{throw new Error('offline');};try{syncChanges_();}catch(e){}ok('health: failed',syncHealth_().state==='failed'&&syncHealth_().error==='offline');Gmail.Users.History._list=hl;syncChanges_();ok('health: ok again',syncHealth_().state==='ok'&&syncHealth_().error==='');PROPS.SYNC_OK=String(Date.now()-4*3600e3);ok('health: late',syncHealth_().state==='late'&&getProgress().health.state==='late');syncChanges_();}
// archive and undo at message level
{const a=add('msg@ok.com','a'),b=add('msg@ok.com','b'),c=add('msg@ok.com','c');change(b,[],['UNREAD']);syncChanges_();const one={filter:{groupBy:'none',location:'inbox'},ids:[a]};const pv=preview('archive',one,{});const z=act('archive',one,{shown:pv.shown});ok('one email archived, the rest of the conversation stays',z.count===1&&!inb(a)&&inb(b)&&inb(c));
change(a,[],['UNREAD']);change(a,['STARRED'],[]);undo(z.actionId);ok('undo only reverses the archiving',inb(a)&&BOX[a].labelIds.includes('STARRED')&&!BOX[a].labelIds.includes('UNREAD')&&agree());}
// an action's own index update must not overwrite something newer
{const a=add('race@ok.com','a');syncChanges_();const s1={filter:{groupBy:'sender'},keys:['race@ok.com']};onModify=()=>{change(a,['INBOX'],[]);const h=INDEX_HELD_;INDEX_HELD_=false;syncChanges_();INDEX_HELD_=h;};act('archive',s1,{});syncChanges_();ok('moved back to the inbox during an archive: index agrees',inb(a)&&agree());}
// the Private list: what happened on 8 December 2026
{const gp=Gmail.Users.getProfile;Gmail.Users.getProfile=()=>Object.assign(gp(),{emailAddress:'Me@X.com'});savePrivate('');const k1=add('friend@mail.de','hello'),k2=add('other@ok.com','hi');const size=load_().data.length,rows=JSON.stringify(sh.rows.length);
for(const t of ['friend@mail.de,\\nme@x.com','x.com','@x.com','com\\nx.com']){let m='';try{savePrivate(t);}catch(e){m=e.message;}ok('refused, nothing removed: '+JSON.stringify(t),!!m&&!!previewPrivate(t).error&&load_().data.length===size&&!PROPS.PURGE_PENDING&&getPrivateText()==='',m);}
for(const t of ['friend','label:','a@b','@','me@x.com,'])ok('not accepted: '+t,!!previewPrivate(t).error);
const pv=previewPrivate('friend@mail.de,');ok('preview counts and changes nothing',pv.remove===1&&pv.total===size&&pv.entries[0]==='friend@mail.de'&&load_().data.length===size&&getPrivateText()==='',pv);
const sv=savePrivate('friend@mail.de,');ok('a comma at the end no longer breaks an entry',sv.removed===1&&sv.saved===1&&getPrivateText()==='friend@mail.de',sv);
SHEETS.private=new Sheet([['h'],['friend@mail.de,'],['label:A, b']]);ok('also for entries saved earlier; labels may contain commas',getPrivate_().emails[0]==='friend@mail.de'&&getPrivate_().labels[0]==='a, b',getPrivate_());
SHEETS.private=new Sheet([['h'],['friend@mail.de']]);delete PROPS.REFETCH;PROPS.BACKFILL_DONE='1';PROPS.INCR_SINCE=String(Math.floor(Date.now()/1000)+9*86400);const other=savePrivate('friend@mail.de\\nnobody@else.de');ok('adding an entry fetches nothing again',!PROPS.REFETCH);savePrivate('');run();run();ok('emails come back when an entry is removed',load_().data.some(r=>r[0]===k1)&&!PROPS.REFETCH);
Gmail.Users.getProfile=gp;}
// undo with emails missing from the index
{const a=add('und@ok.com','a'),b=add('und@ok.com','b');syncChanges_();const z=act('archive',{filter:{groupBy:'sender'},keys:['und@ok.com']},{});const i=sh.rows.findIndex(r=>r[0]===b),row=sh.rows.splice(i,1)[0];const i2=sh.rows.findIndex(r=>r[0]===a),row2=sh.rows.splice(i2,1)[0];
const open=()=>getHistory().actions.find(x=>x.actionId===z.actionId);let u=undo(z.actionId);ok('all missing: nothing undone, Undo stays',u.count===0&&u.skipped===2&&open().undone===false&&!inb(a));
sh.rows.push(row2);u=undo(z.actionId);ok('one missing: the other is undone, Undo stays',u.count===1&&u.skipped===1&&inb(a)&&!inb(b)&&open().undone===false,u);
change(a,[],['INBOX']);sh.rows.push(row);u=undo(z.actionId);ok('back in the index: undone; the first one is not touched again',u.count===1&&u.skipped===0&&inb(b)&&!inb(a)&&open().undone===true,u);syncChanges_();}
// a sheet restored from its version history
{const old=JSON.parse(JSON.stringify(sh.rows.slice(1))).map(r=>{r[COL.date]=new Date(r[COL.date]);return r;});const c=add('rest@ok.com','new');const x=old.find(r=>r[COL.fromEmail]==='race@ok.com')[0];change(x,['STARRED'],['INBOX']);syncChanges_();sh.rows.splice(1,sh.rows.length,...old);ok('restored sheet is out of step',!agree());recheck();ok('recheck pauses',syncHealth_().state==='paused'&&syncHealth_().reason==='restored');PROPS.BACKFILL_DONE='1';run();run();ok('restored sheet: corrected and missing mail fetched',syncHealth_().state==='ok'&&agree()&&load_().data.some(r=>r[0]===c),syncHealth_());}
// other background work never blocks an action
{const a=add('busyrun@ok.com','a');LOCK_BUSY=true;const z=act('archive',{filter:{groupBy:'sender'},keys:['busyrun@ok.com']},{}),u=undo(z.actionId);LOCK_BUSY=false;ok('archive and undo work while a background run holds its lock',z.count===1&&u.count===1&&inb(a));}
// formulas hidden behind blanks; every sheet
{const evil=['=1','+1','-1','@x',' =1','\\t=1','\\n=1','\\r+1','\\u00a0=1'];ok('safe_ covers every way to start a formula',evil.every(v=>safe_(v)[0]==="'")&&safe_('a=1')==='a=1'&&safe_('')==='');
const F0='=IMPORTXML("http://x","//a")';LB.push({id:'LF',name:F0,type:'user'});LABELS_=null;const e=add(F0+' <=cmd@evil.com>',F0,{snip:F0,to:F0});change(e,['LF'],[]);syncChanges_();unsubLog_({sender:F0,status:'link',url:F0});setSkipped(F0,true);act('label',{filter:{groupBy:'none'},ids:[e]},{labelName:'=EVIL()'});savePrivate('=x@y.com\\nsome.de');buildSenderSummary();
const badCells=Object.entries(SHEETS).flatMap(([nm,x])=>x.rows.slice(1).flatMap(r=>r.filter(v=>typeof v==='string'&&/^\\s*[=+@-]/.test(v)).map(v=>nm+': '+v)));ok('no formula reaches any sheet, whatever the email, label or list entry',badCells.length===0,badCells.slice(0,5));savePrivate('');}
// random overlaps: at any Gmail call another execution may run from start to end
{let seed=1;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return Math.floor(seed/65536)%n;};const ids=[];for(let i=0;i<12;i++)ids.push(add('fuzz'+(i%3)+'@ok.com','f'+i));syncChanges_();
let depth=0,fails=[],errs=[];const other=f=>{const h=INDEX_HELD_,L=LABELS_;INDEX_HELD_=false;LABELS_=null;try{f();}catch(e){errs.push(e.message);}INDEX_HELD_=h;LABELS_=L;};
const acts=[];const doOne=()=>{const id=ids[rnd(ids.length)],S={filter:{groupBy:'sender'},keys:['fuzz'+rnd(3)+'@ok.com']};[()=>change(id,['INBOX'],[]),()=>change(id,[],['INBOX']),()=>change(id,['STARRED'],[]),()=>change(id,[],['STARRED','UNREAD']),()=>syncChanges_(),()=>{const z=act(['archive','markRead'][rnd(2)],S,{});if(z.actionId)acts.push(z.actionId);},()=>{if(acts.length)undo(acts.splice(rnd(acts.length),1)[0]);},()=>{const nid=ID(q++);BOX[nid]=JSON.parse(JSON.stringify(BOX[id]));BOX[nid].id=nid;BOX[nid].threadId=nid;const mk=PROPS.HISTORY_ID,row=toRow_(M.get('me',nid));append_(sh,[row],mk);ids.push(nid);}][rnd(8)]();};
const wrap=(o,k)=>{const f=o['_'+k];o['_'+k]=function(...a){const hit=depth<2&&rnd(3)===0;const go=()=>{depth++;other(doOne);depth--;};if(hit&&rnd(2))go();const z=f.apply(this,a);if(hit)go();return z;};return()=>{o['_'+k]=f;};};
const off=[wrap(M,'batchModify'),wrap(Gmail.Users.History,'list'),wrap(M,'get')];
for(let t=1;t<=400;t++){seed=t*7919;try{doOne();doOne();}catch(e){errs.push(e.message);}depth=9;syncChanges_();depth=0;if(!agree()){fails.push(t);break;}}
off.forEach(f=>f());const a=load_().data.map(r=>r[0]);ok('400 random overlaps: index always ends equal to Gmail',!fails.length,fails);ok('and no row lost or doubled',a.length===new Set(a).size&&ids.every(i=>a.includes(i)));
const odd=[...new Set(errs)].filter(x=>!/busy/i.test(x));ok('no unexpected error or pause in them',!odd.length&&syncHealth_().state==='ok',odd);console.log('overlap errors (busy, retried by the user):',errs.length);}
// ---- all emails: pages, sorting, place, size
{const V={groupBy:'none',location:'any',direction:'all'},all=load_().data.filter(r=>!inTrash_(r));const a=find(V);
ok('all emails: every indexed email outside Trash',a.total===all.length&&a.pages===Math.ceil(all.length/500)&&a.pages>1&&a.rows.length===500,[a.total,a.pages]);
const seen=[];for(let i=0;i<a.pages;i++)seen.push(...find(Object.assign({page:i},V)).rows.map(x=>x.id));ok('the pages show each email exactly once',seen.length===all.length&&new Set(seen).size===all.length,[seen.length,all.length]);
const last=find(Object.assign({page:999},V));ok('a page that no longer exists: the last one',last.page===a.pages-1&&last.rows.length>0,last.page);
const s1=add('size@big.com','one'),s2=add('size@big.com','two'),s3=add('size@big.com','three');[[s1,10],[s2,5000],[s3,0]].forEach(([i,k])=>{BOX[i].sizeEstimate=k*1024;sh.rows.find(r=>r[0]===i)[COL.sizeKB]=k;});
const big=find(Object.assign({emailSort:'largest'},V)),W=Object.assign({},V,{sender:'size@big.com'});ok('largest first, with the total size',big.rows[0].id===s2&&big.rows[0].sizeKB===5000&&find(W).sizeKB===5010,[big.rows[0],find(W).sizeKB]);
const od=find(Object.assign({emailSort:'oldest'},V)).rows;ok('oldest first',od[0].date<=od[499].date&&od[0].date<a.rows[0].date,[od[0].date,od[499].date]);
const ord=(o,f)=>find(Object.assign({},V,{order:o},f)),up=(a,g)=>a.every((x,i)=>!i||g(a[i-1])<=g(x)),dn=(a,g)=>up([...a].reverse(),g),nm=x=>(x.fromName||x.fromEmail).toLowerCase();
ok('column titles: date, size and from in both directions',up(ord('date:asc').rows,x=>x.date)&&dn(ord('date:desc').rows,x=>x.date)&&up(ord('size:asc',{sender:'size@big.com'}).rows,x=>x.sizeKB)&&ord('size:desc').rows[0].id===s2&&up(ord('from:asc').rows,nm)&&dn(ord('from:desc').rows,nm));
{const G=o=>find({groupBy:'sender',location:'any',order:o}).groups;ok('column titles of the sender list',up(G('emails:asc'),g=>g.n)&&dn(G('emails:desc'),g=>g.n)&&up(G('last:asc').filter(g=>g.last),g=>g.last)&&dn(G('last:desc').filter(g=>g.last),g=>g.last)&&up(G('unread:asc'),g=>g.unread/g.n)&&up(G('sender:asc'),g=>(g.name||g.key).toLowerCase()));
ok('unknown column: the usual order',JSON.stringify(G('constructor:asc'))===JSON.stringify(G('')));
const ids=[];for(let i=0;i<a.pages;i++)ids.push(...ord('subject:asc',{page:i}).rows.map(x=>x.id));ok('sorted by subject, the pages still show each email once',new Set(ids).size===ids.length&&ids.length===ord('').total,ids.length);
ok('accents and empty values',sortBy_(['b','','Á','a','Z'],'x:asc',{x:v=>v}).join()==='Á,a,b,Z,'&&sortBy_(['b','','Z'],'x:desc',{x:v=>v}).join()==='Z,b,');}
const row=sh.rows.find(r=>r[0]===s3);row[COL.sent]=true;row[COL.labels]='SENT';row[COL.to]='friend@ok.com';const x3=find(W).rows.find(x=>x.id===s3);ok('a sent email says so and to whom',x3.place==='sent'&&!x3.inbox&&x3.to==='friend@ok.com',x3);
ok('the Trash preview counts emails you sent',preview('trash',{filter:V,ids:[s1,s3]},{}).sent===1);
// ---- cleanup totals
const tot=()=>cleanup_(load_().data),A=()=>actionsSheet_().rows,t0=tot(),pick=(...i)=>({filter:V,ids:i});
const ar=act('archive',pick(s1,s2),{});let t=tot();ok('totals: archived',t.archived===t0.archived+2&&t.trashed===t0.trashed,[t0,t]);
const tr=act('trash',pick(s1,s2),{});t=tot();ok('trashed counts once, not as archived too',t.archived===t0.archived&&t.trashed===t0.trashed+2&&t.trashedKB===t0.trashedKB+5010,[t0,t]);
const gone=sh.rows.filter(r=>r[0]===s1||r[0]===s2);sh.rows=sh.rows.filter(r=>!gone.includes(r));t=tot();ok('size is kept when the email is gone from the index',t.trashedKB===t0.trashedKB+5010,t);
sh.rows.push(gone.find(r=>r[0]===s2));const held=BOX[s1];delete BOX[s1];const half=undo(tr.actionId);BOX[s1]=held;t=tot();ok('partly undone: only the rest counts',half.count===1&&half.skipped===1&&t.trashed===t0.trashed+1&&t.trashedKB===t0.trashedKB+10,[half,t0,t]);
sh.rows.push(gone.find(r=>r[0]===s1));undo(tr.actionId);undo(ar.actionId);t=tot();ok('all undone: totals as before',['archived','trashed','trashedKB'].every(k=>t[k]===t0[k]),[t0,t]);
// ---- sizes of actions logged before sizes were kept
const c1=add('old@size.com','a'),c2=add('old@size.com','b'),c3=add('old@size.com','c'),c4=add('hush@secret.de','d');[c1,c2,c3,c4].forEach((i,k)=>{BOX[i].sizeEstimate=(k+1)*100*1024;sh.rows.find(r=>r[0]===i)[COL.sizeKB]=(k+1)*100;});
const t1=tot(),o=act('trash',pick(c1,c2,c3,c4),{}),line=()=>A().find(r=>r[0]===o.actionId);A().slice(1).forEach(r=>{if(r[0]===o.actionId)r[10]='';});
sh.rows=sh.rows.filter(r=>![c2,c3,c4].includes(r[0]));delete BOX[c3];SHEETS.private=new Sheet([['h'],['secret.de']]);delete PROPS.SIZES_FILLED;
t=tot();ok('unknown sizes are reported, not guessed',t.sizeUnknown===t1.sizeUnknown+3&&t.trashedKB===t1.trashedKB+100,t);
const asked=[],g0=M.get,l0=M.list;let got=0;M.get=(u,i,op)=>{got++;return g0(u,i,op);};let onSize=()=>{};
M.list=(u,op)=>{if(!op.labelIds||op.labelIds[0]!=='TRASH')return l0(u,op);asked.push(op.q);onSize();const lo=Number((op.q.match(/larger:([0-9]+)/)||[0,-1])[1]),hi=Number(op.q.match(/smaller:([0-9]+)/)[1]),a=Object.values(BOX).filter(m=>m.labelIds.includes('TRASH')&&m.sizeEstimate>lo&&m.sizeEstimate<hi&&!(/-from:secret[.]de/.test(op.q)&&m.id===c4)),st=Number(op.pageToken||0);return {messages:a.slice(st,st+1).map(m=>({id:m.id})),nextPageToken:st+1<a.length?String(st+1):undefined};};
const mods=calls;onSize=()=>{throw new Error('boom');};let failed=false;try{fillSizes_();}catch(e){failed=true;}ok('a failed search is tried again later',failed&&!PROPS.SIZES_FILLED&&!line()[10]);onSize=()=>{};
fillSizes_();const want=JSON.parse(line()[8]).map(i=>i===c1?100:i===c2?194:'');ok('sizes: exact from the index, else estimated; deleted ones stay unknown',line()[10]===JSON.stringify(want)&&PROPS.SIZES_FILLED==='estimated'&&tot().estimated,[line()[10],want]);
ok('every search leaves private mail out, no email is read',asked.length>=15&&asked.every(x=>/-from:secret[.]de/.test(x))&&got===0,asked);ok('looking up sizes changes nothing in Gmail',calls===mods);
{const at=kb=>SIZE_STEPS.slice(1).filter((to,i)=>kb*1024>(SIZE_STEPS[i]?SIZE_STEPS[i]*1024-1:-1)&&kb*1024<to*1024).length;ok('each size falls into exactly one step',[0,1,5,9.99,10,100,2500,25999].every(k=>at(k)===1));}
const n0=asked.length;fillSizes_();ok('and happens once',asked.length===n0);
line()[10]='';delete PROPS.SIZES_FILLED;onSize=()=>{const r=line();r[8]=JSON.stringify([c1]);r[9]=true;};fillSizes_();ok('an undo meanwhile is not overwritten',line()[8]===JSON.stringify([c1])&&!line()[10],line());
M.get=g0;M.list=l0;SHEETS.private=new Sheet([['h']]);
const s0=getStats().cleanup;ok('insights include the totals',s0.trashed===tot().trashed&&!!s0.since,s0);}
// ---- events; today = 2026-12-08 unless given. [subject, preview, day of the email, expected status and day]
{const mk=(sub,pre,day)=>{const r=Array(HEADERS.length).fill('');r[COL.subject]=sub;r[COL.snippet]=pre||'';r[COL.date]=new Date(day+'T12:00:00Z');return r;};
const CASES=[
['Invitation: Planning @ Fri Dec 11, 2026 10am - 11am (GMT-3)','','2026-12-01','upcoming 2026-12-11'],
['Updated invitation: Planning @ Thu Nov 5, 2026 10am','','2026-11-01','past 2026-11-05'],
['Accepted: Lunch @ Mon Dec 7, 2026 1pm','','2026-12-02','past 2026-12-07'],
['Canceled event: Planning @ Fri Dec 11, 2026','','2026-12-01','cancelled 2026-12-11'],
['Einladung: Team @ Fr 11. Dez. 2026 10:00','','2026-12-01','upcoming 2026-12-11'],
['Abgesagt: Team @ Fr 4. Dez. 2026','','2026-12-01','cancelled 2026-12-04'],
['Invitación: Reunión @ vie 4 dic 2026 10am','','2026-12-01','past 2026-12-04'],
['Evento cancelado: Reunión @ vie 4 dic 2026','','2026-12-01','cancelled 2026-12-04'],
['Ihr Termin am 03.12.2026 um 10.30 Uhr','','2026-11-20','past 2026-12-03'],
['Terminbestätigung 15.12.','','2026-12-01','upcoming 2026-12-15'],
['Terminerinnerung','Ihr Termin ist am 9. Dezember um 8:30','2026-12-07','upcoming 2026-12-09'],
['Recordatorio de tu turno','Te esperamos el 3 de diciembre de 2026 a las 10','2026-12-01','past 2026-12-03'],
['Tu cita médica','Martes 12 de enero','2026-12-01','upcoming 2027-01-12'],
['Tus entradas para el concierto','Sábado 5/12/2026, Buenos Aires','2026-11-01','past 2026-12-05'],
['Your tickets','Show on 12/05/2026','2025-12-20','past 2026-12-05'],
['Your booking is confirmed','Check-in Dec 5, 2026. Check-out Dec 10, 2026','2026-11-01','upcoming 2026-12-10'],
['Your stay in Berlin','Dec 5 - 10, 2026','2026-11-01','upcoming 2026-12-10'],
['Buchungsbestätigung','Anreise 01.12.2026, Abreise 04.12.2026','2026-11-01','past 2026-12-04'],
['Deine Reise: 5.-12. Dezember 2026','','2026-11-01','upcoming 2026-12-12'],
['Flight check-in is open','Departure 28 December','2027-01-02','past 2026-12-28','2027-01-05'],
['Boarding pass','Flight LH123 on 2026-12-01','2026-11-30','past 2026-12-01'],
['Tu vuelo a Madrid','Salida: 20 ene 2027','2026-12-01','upcoming 2027-01-20'],
['Webinar tomorrow: save your seat','','2026-12-01','past 2026-12-02'],
['Tu turno es mañana','','2026-12-08','upcoming 2026-12-09'],
['Meetup on December 8','','2026-12-01','upcoming 2026-12-08'],
['Notificación: Flight to Buenos Aires (AF 468) mar 25 de ago 13:25 - mié 26 de ago de 2026 (GMT)','','2026-08-25','past 2026-08-26'],
['Notificación: Flight to Paris mar 25 de ago de 2026 09:50 - 11:40','','2026-08-25','past 2026-08-25'],
['Reserva mar 15 dic 2026','','2026-12-01','upcoming 2026-12-15'],
['Flight on Mar 25, 2027','','2026-12-01','upcoming 2027-03-25'],
['Your reservation','We look forward to seeing you','2024-01-01','unknown '],
['Concert tickets: May 20% off','','2026-04-01','unknown '],
['Event: you may 5 times enter','','2026-04-01','unknown '],
['Reservierung 31.02.2026','','2026-02-01','unknown '],
['Event news','Founded on 12 March 1999','2026-12-01','unknown '],
['Tickets','Doors 19.30 Uhr','2026-12-01','unknown '],
['Reserva cancelada','','2026-12-01','cancelled '],
['Support ticket 4711 from 01.12.2026','','2026-12-01',null],
['[Ticket #88] Your request','','2026-12-01',null],
['Ihre Rechnung vom 01.12.2026','','2026-12-01',null],
['Liefertermin 01.12.2026','','2026-12-01',null],
['Su factura vence el 3 de diciembre','','2026-12-01',null],
['Guten Morgen','Neuigkeiten','2026-12-01',null],
['Prevented: eventually consistent','','2026-12-01',null]];
const bad=CASES.map(([a,b,d,want,now])=>{const e=eventOf_(mk(a,b,d),now||'2026-12-08'),got=e&&e.status+' '+e.date;return got===want?null:[a,b,got,want];}).filter(Boolean);ok(CASES.length+' event emails in three languages',!bad.length,bad);
const y=addDays_(fmt_(new Date()),-3),z=addDays_(fmt_(new Date()),4),e1=add('gig@tour.com','Your tickets '+y),e2=add('gig@tour.com','Your tickets '+z),e3=add('gig@tour.com','Invoice '+y),e4=add('gig@tour.com','Your tickets');syncChanges_();
const F=ev=>({groupBy:'none',location:'any',sender:'gig@tour.com',event:ev,emailSort:'event'}),idsOf=ev=>find(F(ev)).rows.map(x=>x.id).join();
ok('event filter: past, upcoming, unknown, all',idsOf('past')===e1&&idsOf('upcoming')===e2&&idsOf('unknown')===e4&&idsOf('all')===[e1,e2,e4].join(),['past','upcoming','unknown','all'].map(idsOf));
ok('the list names status and day',find(F('past')).rows[0].event.date===y&&!('event' in find({groupBy:'none',sender:'gig@tour.com'}).rows[0]));
const gs=find({groupBy:'sender',location:'any',sender:'gig@tour.com',event:'past'}).groups;ok('events by sender: one line with an example',gs.length===1&&gs[0].n===1&&gs[0].sample.event.date===y&&typeof gs[0].sample.subject==='string'&&!('sample' in find({groupBy:'sender',sender:'gig@tour.com'}).groups[0]),gs);
const g=act('archive',{filter:{groupBy:'sender',sender:'gig@tour.com',event:'past'}},{});ok('archiving all past events leaves the others',g.count===1&&!inb(e1)&&inb(e2)&&inb(e3)&&inb(e4),g);}
// ---- fetching 50 emails per request
{const F0=UrlFetchApp.fetch,g0=M.get,s0=Utilities.sleep,far=()=>Date.now()+60000;let single=0,posts=[],slept=0,odd=()=>0,whole=200;Utilities.sleep=()=>{slept++;};M.get=(u,i,o)=>{single++;return g0(u,i,o);};ScriptApp.getOAuthToken=()=>'tok';BATCH_OFF_=false;
UrlFetchApp.fetch=(url,o)=>{if(!/batch/.test(url))return F0(url,o);const ids=[...o.payload.matchAll(/GET \\/gmail\\/v1\\/users\\/me\\/messages\\/([0-9a-f]+)\\?/g)].map(m=>m[1]);posts.push([ids,o]);
 const body=ids.reverse().map(i=>{const st=odd(i)||(BOX[i]?200:404);return '--b_X\\r\\nContent-Type: application/http\\r\\nContent-ID: <response-'+i+'>\\r\\n\\r\\nHTTP/1.1 '+st+' X\\r\\nContent-Type: application/json\\r\\n\\r\\n'+JSON.stringify(st===200?BOX[i]:{error:{code:st}},null,1)+'\\r\\n';}).join('')+'--b_X--';return {getResponseCode:()=>whole,getContentText:()=>body};};
const B=[];for(let i=0;i<120;i++)B.push(add('batch@x.com','Ünïcode {"} '+i,{snip:'a } b { c'}));const gone='19affffffffffff1';
let m=fetchMany_(B.concat(gone),far());ok('batches: every email, none one by one',m.size===121&&single===0&&posts.length===5&&B.every(i=>m.get(i)===BOX[i]||JSON.stringify(m.get(i))===JSON.stringify(BOX[i])),[m.size,single,posts.length]);
ok('a deleted email is skipped',m.get(gone)===null);ok('only the same few headers are requested',posts.every(x=>x[0].length<=25&&!/format=full/.test(x[1].payload)&&x[1].payload.split('format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe').length===x[0].length+1));
WINDOW_CALLS_=0;slept=0;{let inReq=0,last=0;odd=i=>{if(posts.length!==last){last=posts.length;inReq=0;}return ++inReq>10?429:0;};m=fetchMany_(B,far());ok('“too many at once”: smaller batches, gets everything, none one by one',m.size===120&&slept>0&&slept<6&&single===0&&BATCH_NOW_<=10,[m.size,slept,single,BATCH_NOW_]);}
WINDOW_CALLS_=0;slept=0;odd=i=>B.indexOf(i)>=60?429:0;m=fetchMany_(B,far());ok('Gmail keeps refusing: stops, keeps what it got, the rest stays open',m.size===60&&slept<=6&&single===0&&!m.has(B[61])&&!BATCH_OFF_,[m.size,slept,single]);BATCH_NOW_=BATCH_SIZE;WINDOW_CALLS_=0;
odd=i=>i===B[5]?500:0;m=fetchMany_(B,far());ok('one that keeps failing is fetched alone',m.size===120&&!!m.get(B[5])&&single===1,[m.size,single]);odd=()=>0;
single=0;ok('after the deadline nothing is fetched or marked as done',fetchMany_(B,Date.now()-1).size===0&&single===0);
whole=403;m=fetchMany_(B,far());ok('batches refused: one by one',m.size===120&&single===120&&BATCH_OFF_,[m.size,single]);whole=200;BATCH_OFF_=false;
// a whole rebuild through batches
const rowsB=()=>sh.rows.slice(1).filter(r=>B.includes(r[0]));sh.rows=sh.rows.filter(r=>!B.includes(r[0])||B.indexOf(r[0])<10);SHEETS.private=new Sheet([['h'],['secret.de']]);const hid=add('hush@secret.de','private');sh.rows=sh.rows.filter(r=>r[0]!==hid);
const keepP={};['BACKFILL_DONE','PAGE_TOKEN','PENDING','BACKFILL_Q'].forEach(k=>{keepP[k]=PROPS[k];});delete PROPS.BACKFILL_DONE;PROPS.PAGE_TOKEN='';PROPS.PENDING=JSON.stringify(B.slice(5,15));PROPS.BACKFILL_Q=privateQuery_(getPrivate_());single=0;backfill_();
ok('rebuild: each email once, also after a run that was cut off',!!PROPS.BACKFILL_DONE&&rowsB().length===120&&new Set(rowsB().map(r=>r[0])).size===120&&single===0,[rowsB().length,single]);
ok('private mail is not added',!sh.rows.some(r=>r[0]===hid));ok('same row as before',JSON.stringify(rowsB().find(r=>r[0]===B[50]))===JSON.stringify(toRow_(BOX[B[50]])),rowsB().find(r=>r[0]===B[50]));
// short runs
{sh.rows=sh.rows.filter(r=>!B.includes(r[0]));delete PROPS.BACKFILL_DONE;PROPS.PAGE_TOKEN='';PROPS.PENDING='[]';PROPS.RUN_EVERY='15';const b0=BURST;BURST=50;trig.length=0;posts=[];let lim=0;const n=[];
for(let i=0;i<8&&!PROPS.BACKFILL_DONE;i++){odd=i===1?(x=>B.indexOf(x)%5===0?403:0):()=>0;const p0=posts.length;run();n.push(rowsB().length);lim=Math.max(lim,posts.slice(p0).reduce((a,x)=>a+x[0].length,0));}
ok('short runs: at most the allowed number each, nothing lost after “slow down”',lim<=50&&n[0]<=50&&n[n.length-1]===120&&new Set(rowsB().map(r=>r[0])).size===120&&!!PROPS.BACKFILL_DONE,[n,lim]);
ok('an old 15-minute schedule becomes 1 minute once, then hourly',trig.join()==='1,60',trig);BURST=b0;odd=()=>0;}
Object.assign(PROPS,keepP);SHEETS.private=new Sheet([['h']]);UrlFetchApp.fetch=F0;M.get=g0;Utilities.sleep=s0;B.concat(hid).forEach(i=>{delete BOX[i];});sh.rows=sh.rows.filter(r=>!B.includes(r[0]));}
// ---- index check
{const l0=M.list,keep=sh.rows.slice(),box=Object.keys(BOX).filter(i=>!BOX[i].labelIds.some(l=>l==='TRASH'||l==='SPAM'));M.list=(u,o)=>{const a=box,s=Number(o.pageToken||0);return {messages:a.slice(s,s+500).map(id=>({id})),nextPageToken:s+500<a.length?String(s+500):undefined};};
const mods=calls,c0=checkIndex(),i=sh.rows.findIndex((r,k)=>k&&box.includes(r[0])&&sh.rows.filter(x=>x[0]===r[0]).length===1),x=sh.rows[i];sh.rows.splice(i,1);const c1=checkIndex();sh.rows.push(x,x.slice());const c2=checkIndex();SHEETS.private=new Sheet([['h'],[x[COL.fromEmail]]]);const c3=checkIndex();SHEETS.private=new Sheet([['h']]);
ok('index check finds missing, double and private emails and changes nothing',c1.missing===c0.missing+1&&c2.missing===c0.missing&&c2.duplicates===c0.duplicates+1&&c0.private===0&&c3.private>0&&calls===mods,[c0,c1,c2,c3]);sh.rows=keep;M.list=l0;}
// ---- triage. P = disguised as an old promotion with an unsubscribe link, so only a protection can keep it. C = plain old email.
{const mkT=(sub,pre,o={})=>{const r=Array(HEADERS.length).fill('');r[COL.id]='x';r[COL.threadId]=o.thread||'t';r[COL.subject]=sub;r[COL.snippet]=pre||'';r[COL.date]=new Date(Date.now()-(o.days??90)*86400000-1000);r[COL.fromEmail]=o.from||'mail@brand.com';r[COL.fromName]=o.name||'Brand';r[COL.labels]='INBOX';r[COL.category]=o.cat||'promotions';r[COL.hasUnsubscribe]=o.unsub!==false;r[COL.starred]=!!o.star;r[COL.sent]=false;return r;};
const P={},C={unsub:false,cat:'updates'},on=(d,o)=>Object.assign({days:d},o);
const CASES=[
// money
['Your invoice is ready','',P,'money'],['Sale! Forget that invoice','50% off',P,'money'],['Payment due tomorrow','',P,'money'],['Payment reminder','',P,'money'],['Your receipt from Brand','',P,'money'],['We could not process your card','Your payment failed',P,'money'],
['Zahlung fällig','',P,'money'],['Mahnung','',P,'money'],['Deine Stromrechnung','',P,'money'],['Ihre Abrechnung ist da','',P,'money'],['Lastschrift angekündigt','',P,'money'],['Neuer Kontoauszug','',P,'money'],['Steuererklärung 2025','',P,'money'],['Zweite Zahlungserinnerung','',P,'money'],
['Pago pendiente','',P,'money'],['Recordatorio de pago','',P,'money'],['Tu factura de noviembre','',P,'money'],['Resumen de cuenta','',P,'money'],['Expensas de noviembre','',P,'money'],['Hola','Tenés una deuda con nosotros',P,'money'],['News','',{from:'news@mybank.de'},'money'],['News','',{from:'hi@mail.paypal.com'},'money'],
// legal
['Your contract','',P,'legal'],['Updates to our Terms of Service','',P,'legal'],['We are updating our privacy policy','',P,'legal'],['Dein Mietvertrag','',P,'legal'],['Änderungen der Nutzungsbedingungen','',P,'legal'],['Post vom Rechtsanwalt','',P,'legal'],['Tu contrato de alquiler','',P,'legal'],['Cambios en nuestros términos','',P,'legal'],['Nuevos términos y condiciones','',P,'legal'],
// medical
['Your test results','',P,'medical'],['Prescription ready','',P,'medical'],['Zahnarzt: Vorsorge','',P,'medical'],['Ihr Befund','',P,'medical'],['Impfung','',P,'medical'],['Resultados de laboratorio','',P,'medical'],['Su médico le escribe','',P,'medical'],['Credencial de tu obra social','',P,'medical'],
// official
['Your insurance','',P,'official'],['Passport collection','',P,'official'],['Nachricht vom Finanzamt','',P,'official'],['Ihre Krankenversicherung','',P,'official'],['Bescheid liegt bereit','',P,'official'],['Consulado: aviso','',P,'official'],['Tu póliza','',P,'official'],['Seguro de hogar','',P,'official'],['Aviso','',{from:'aviso@anses.gob.ar'},'official'],
// security
['New sign-in on your account','',P,'security'],['Your password was changed','',P,'security'],['Unusual activity detected','',P,'security'],['Your account will be closed soon','',P,'security'],['Your backup codes','',P,'security'],['We locked your account','',P,'security'],
['Neue Anmeldung auf deinem Gerät','',P,'security'],['Passwort zurücksetzen','',P,'security'],['Sicherheitswarnung','',P,'security'],['Dein Konto wurde gesperrt','',P,'security'],['Ungewöhnliche Aktivität','',P,'security'],
['Nuevo inicio de sesión','',P,'security'],['Cambiaste tu contraseña','',P,'security'],['Actividad sospechosa','',P,'security'],['Tu cuenta será eliminada','',P,'security'],
['Hello','',{from:'no-reply@accounts.google.com',unsub:false,cat:'updates'},'security'],
// still open
['Action required','',P,'open'],['Deadline on Friday','',P,'open'],['Your refund','Trip to Rome last May',P,'open'],['Big news: our prices are going up','Shop the sale',P,'open'],['Price increase for members','',P,'open'],['Cancellation confirmed','',P,'open'],['Your domain expires in 3 days','',P,'open'],['Your free trial ends soon','',P,'open'],['Renewal notice','',P,'open'],['Please confirm your attendance','',P,'open'],
['Frist läuft ab','',P,'open'],['Deine Kündigung','',P,'open'],['Kuendigung bestätigt','',P,'open'],['Stornierung','',P,'open'],['Erstattung unterwegs','',P,'open'],['Rückerstattung','',P,'open'],['Preiserhöhung ab Januar','',P,'open'],['Unsere Preise ändern sich','Jetzt shoppen',P,'open'],['Antwort erforderlich','',P,'open'],['Verlängerung','',P,'open'],['Deine Punkte verfallen','',P,'open'],
['Último plazo','',P,'open'],['Cancelación confirmada','',P,'open'],['Solicitud de baja','',P,'open'],['Reembolso en curso','',P,'open'],['Devolución aceptada','',P,'open'],['Aumento de precio','',P,'open'],['Nuestras tarifas aumentan','',P,'open'],['Renovación automática','',P,'open'],['Acción requerida','',P,'open'],['Tu dominio vence pronto','',P,'open'],
['Your application','',P,'open'],['Product recall','',P,'open'],['Deine Bewerbung','',P,'open'],['Wichtiger Rückruf','',P,'open'],['Überfällig','',P,'open'],['Tu postulación','',P,'open'],['Faltan documentos','',P,'open'],['Your store credit','',P,'money'],['Dein Restguthaben','',P,'money'],['Consultá tu saldo','',P,'money'],
// found among real emails
['Important updates to our pricing','',P,'open'],['You have 5 days left of your free trial','',P,'open'],['Your quote','',P,'open'],['Cotización para Ana','',P,'open'],['Presupuesto','',P,'open'],['Kostenvoranschlag','',P,'open'],['It was not this time','Unfortunately we cannot offer you a place',P,'open'],['Information zur Vermietung im Neubau','',P,'legal'],['Einladung zur Wohnungsbesichtigung','',P,'legal'],
['New card','',{from:'boletin@informacion.hsbc.com.ar'},'money'],['New card','',{from:'c24bank@shop.de'},'money'],['Ihr Sicherheitscode','478018',on(40,{from:'noreply-bundid@itzbund.de',unsub:false,cat:'updates'}),'official'],['New arrivals','',{from:'news@citizen.com'},'news'],
['Verification Code','482913 This code was sent for help getting back into your account',on(99,C),'security'],['Verification Code 482913','We received a request to access your account',on(99,C),'security'],['Bestätigungscode 482913','Wir haben eine Anfrage für den Zugriff auf Ihr Konto erhalten',on(99,C),'security'],['Tu código de inicio de sesión es 729266','Parece que hay algo distinto con tu acceso',on(99,C),'security'],['Código de verificación 482913','Recibimos una solicitud para acceder a tu cuenta',on(99,C),'security'],
// hidden characters, decomposed accents, words only in the preview
['Ruckzahlung'.replace('u','ü'),'',P,'money'],['Hello','Dear customer, your in­voice is attached',P,'money'],['Pre​issenkung: Ma​hnung','',P,'money'],['Hi','Weiter unten: Zahlung faellig',P,'money'],
// people, starred
['Deals','',{star:true},'starred'],['Deals','',{from:'friend@ok.com'},'people'],['Deals','',{thread:'wrote'},'people'],['Deals','',{from:'boss@job.com'},'yours'],['Deals','',{from:'x@mail.school.org'},'yours'],['Neues vom Sportverein','',P,'yours'],['Deals','',{name:'Sportverein Nord'},'yours'],['Deals','Reunión de consorcio',P,'yours'],
// events
['Concert tickets '+addDays_(fmt_(new Date()),5),'',P,'event'],['Your booking','Check-out '+addDays_(fmt_(new Date()),9),P,'event'],['Concert tickets '+addDays_(fmt_(new Date()),-40),'',P,'unsure'],['Webinar: save your seat','',P,'unsure'],
// login codes
['Your verification code','Your code is 482913',on(8,C),'code'],['482913 is your login code','',on(8,C),'code'],['Your one-time password','Use 4821 to continue',on(8,C),'code'],['G-482913 is your Google verification code','',on(8,{from:'no-reply@accounts.google.com',unsub:false,cat:'updates'}),'code'],['Dein Anmeldecode','482 913',on(8,C),'code'],['Dein Bestätigungscode: 482913','',on(8,C),'code'],['Ihr Sicherheitscode','Ihr Sicherheitscode lautet 482913',on(8,C),'code'],['Código de verificación','Tu código es 482913',on(8,C),'code'],['Tu código de seguridad: 4829','',on(8,C),'code'],
['Your verification code','Your code is 482913',on(6,C),'unsure'],['Your verification code','Your code is 482913',on(7,C),'unsure'],
['Your verification code','482913. Someone changed your password',on(8,C),'security'],['Your verification code','482913. New sign-in from Berlin',on(8,C),'security'],['Código de verificación 482913','Detectamos actividad sospechosa',on(8,C),'security'],
['Your verification code','Open the app to see it',on(8,C),'unsure'],['Confirmation code HMA4X2','Your stay is booked',on(99,C),'unsure'],['Your discount code 482913','',on(99,C),'unsure'],['Pickup code 482913','Your parcel is here',on(99,C),'unsure'],['Security code 482913 for your parcel','',on(99,C),'unsure'],['Our verification codes: history since 2019','',on(99,C),'unsure'],['Verification code 482913 for your bank transfer','',on(99,C),'money'],['Re: verification code 482913','',on(99,C),'unsure'],['Login code 482913','',on(99,{from:'a@sparkasse.de',unsub:false,cat:'updates'}),'money'],
// newsletters and everything else
['New arrivals for autumn','Shop now',P,'news'],['Neue Kollektion','Jetzt entdecken',P,'news'],['Nuevos productos','Hasta 50% de descuento, 12 cuotas sin interés',P,'news'],['Try it, cancel anytime','',P,'news'],['Order now','Free shipping',P,'news'],['The weekly digest','Insgesamt 5 Artikel',P,'news'],['Nuestro boletín','Para darte de baja hacé clic acá',P,'news'],['Bessere Steuerung für dein Licht','',P,'news'],
['New arrivals','',on(30,P),'unsure'],['New arrivals','',on(31,P),'news'],['New arrivals','',on(2,P),'unsure'],['New arrivals','',on(-3,P),'unsure'],['New arrivals','',{unsub:false},'unsure'],['New arrivals','',{cat:'updates'},'unsure'],['New arrivals','',{cat:'primary'},'unsure'],['Ana liked your photo','',{cat:'social'},'unsure'],['Re: New arrivals','',P,'unsure'],['AW: Angebot','',P,'unsure'],
['Your order is on its way','',P,'unsure'],['Your missing parcel','',P,'unsure'],['Deine Bestellung wurde verschickt','',P,'unsure'],['Tu pedido está en camino','',P,'unsure'],['Hi','How are you?',C,'unsure'],['','',C,'unsure']];
const before=SHEETS.triage;delete SHEETS.triage;delete PROPS.TRIAGE_RULES;
ok('rules are saved',saveTriageRules('boss@job.com\\nschool.org\\nSportverein\\nreunion de consorcio','7','30').error==='');
const R=triageRules_(),sentRow=mkT('Hi');sentRow[COL.sent]=true;sentRow[COL.threadId]='wrote';const judge=triager_([sentRow],new Set(['friend@ok.com']),R);
const badT=CASES.map(([a,b,o,want])=>{const j=judge(mkT(a,b,o)),got=j.status==='unsure'?'unsure':j.rule,st=want==='unsure'?'unsure':['code','news'].includes(want)?'candidate':'keep';return got===want&&j.status===st&&j.why?null:[a,b,got,want,j.why];}).filter(Boolean);
ok(CASES.length+' triage emails in three languages',CASES.length>=100&&!badT.length,badT);
ok('the reason quotes the email as written',judge(mkT('Zahlung fällig')).why==='Money matter: “Zahlung”'&&judge(mkT('Frist','')).why.includes('Frist')&&judge(mkT('Rückerstattung')).why.includes('“Rückerstatt'),judge(mkT('Rückerstattung')).why);
const bd=mkT('New arrivals');bd[COL.date]='';ok('no date: unsure',judge(bd).status==='unsure');
// ---- rules sheet
const rowsT=()=>SHEETS.triage.rows,T0=JSON.stringify(rowsT());
ok('numbers as words survive the sheet',saveTriageRules('4711\\nschool.org','7','30').error===''&&triageRules_().raw.map(x=>x[1]).join()==='4711,school.org'&&!triageRules_().errors.length,[rowsT(),triageRules_()]);
ok('wrong entries are refused and nothing is saved',['a@b','ab'].every(x=>saveTriageRules(x,'7','30').error)&&['0','-1','x','','1.5'].every(d=>saveTriageRules('school.org',d,'30').error)&&triageRules_().raw.length===2);
saveTriageRules('school.org','3','10');ok('age limits apply',triager_([],new Set(),triageRules_())(mkT('New arrivals','',{days:11})).status==='candidate'&&triager_([],new Set(),triageRules_())(mkT('New arrivals','',{days:10})).status==='unsure');
ok('a shorter list leaves nothing behind',triageRules_().raw.length===1,rowsT());
ok('a formula in a word stays text',saveTriageRules('=SUM(1)','7','30').error===''&&!/^=/.test(rowsT()[3][1])&&triageRules_().raw[0][1]==='=SUM(1)',rowsT());
// ---- list and archiving
saveTriageRules('','7','30');PROPS.BACKFILL_DONE='1';delete PROPS.REFETCH;
const n1=add('shop@deals.com','New arrivals',{days:60,cat:'PROMOTIONS',unsub:1}),n2=add('shop@deals.com','More arrivals',{days:50,cat:'PROMOTIONS',unsub:1}),n3=add('shop@deals.com','Your invoice',{days:60,cat:'PROMOTIONS',unsub:1}),n4=add('other@deals.org','Arrivals',{days:40,cat:'PROMOTIONS',unsub:1}),c9=add('otp@app.io','Your login code 482913',{days:20}),ar0=add('shop@deals.com','Arrivals',{days:60,cat:'PROMOTIONS',unsub:1,arch:1}),se=add('me@x.com','Arrivals',{days:60,cat:'PROMOTIONS',unsub:1,sent:1,to:'me@x.com'});
[n1,n2,n3,n4,ar0,se].forEach(i=>{sh.rows.find(r=>r[0]===i)[COL.hasUnsubscribe]=true;});syncChanges_();
const L=(o)=>triage(Object.assign({status:'candidate'},o)),idsT=o=>L(o).rows.map(x=>x.id);let a=L();
ok('the list holds the candidates, not archived or sent mail',[n1,n2,n4,c9].every(i=>idsT().includes(i))&&![n3,ar0,se].some(i=>idsT().includes(i))&&a.total===a.byRule.news+a.byRule.code&&a.counts.candidate===a.total&&!a.stop,[a.total,a.byRule,a.stop]);
const inboxN=load_().data.filter(inTriage_).length;ok('every inbox email is in exactly one group',a.counts.candidate+a.counts.unsure+a.counts.keep===inboxN,[a.counts,inboxN]);
ok('one rule at a time',idsT({rule:'code'}).includes(c9)&&!idsT({rule:'code'}).includes(n1)&&!idsT({rule:'news'}).includes(c9));
ok('keep and unsure lists come with reasons',triage({status:'keep'}).rows.every(x=>x.why)&&triage({status:'unsure'}).rows.every(x=>x.why)&&triage({status:'keep'}).rows.some(x=>x.id===n3));
{const q=o=>triage({status:'unsure',order:o}).rows.map(x=>x.date);ok('triage: oldest or newest first',q('date:asc').every((d,i,a)=>!i||a[i-1]<=d)&&q('date:desc').every((d,i,a)=>!i||a[i-1]>=d));}
const big=triage({status:'unsure'});if(big.total>80){const s=x=>triage({status:'unsure',sample:x}).rows.map(r=>r.id).join();ok('random sample: 75, repeatable, different with another seed',s('a').split(',').length===75&&s('a')===s('a')&&s('a')!==s('b'));}else ok('random sample has enough emails to test',false,big.total);
const TF={triage:'candidate',groupBy:'none',location:'inbox'},throws=f=>{try{f();return '';}catch(e){return e.message;}};
ok('triage never trashes or labels',['trash','label','markRead'].every(x=>/only archives/.test(throws(()=>act(x,{filter:TF,ids:[n1]},{labelName:'x'}))))&&inb(n1));
let p=preview('archive',{filter:TF,ids:[n1,n3,c9]},{});ok('protected emails are left out even if their id is sent',p.count===2&&!p.shown.includes(n3),p);
BOX[n1].labelIds.push('STARRED');sh.rows.find(r=>r[0]===n1)[COL.starred]=true;let g=act('archive',{filter:TF,ids:[n1,c9]},{shown:[n1,c9].join(),includeStarred:true});
ok('starred after the preview: stays, also with “include starred”',g.count===1&&g.left===1&&inb(n1)&&!inb(c9)&&/Triage/.test(g.description),g);undo(g.actionId);ok('undo brings it back',inb(c9));BOX[n1].labelIds=BOX[n1].labelIds.filter(l=>l!=='STARRED');sh.rows.find(r=>r[0]===n1)[COL.starred]=false;
keepSender('shop@deals.com',true);ok('keep sender: no longer a candidate',!idsT().includes(n1)&&idsT().includes(n4)&&act('archive',{filter:TF,ids:[n1]},{shown:n1}).count===0&&inb(n1));
keepSender('shop@deals.com',false);ok('and back',idsT().includes(n1)&&triageRules_().raw.length===0);
g=act('archive',{filter:Object.assign({rule:'code'},TF)},{});ok('all login codes: newsletters stay',g.count>=1&&!inb(c9)&&inb(n1)&&inb(n4),g);undo(g.actionId);
const stopped=(n,re)=>ok(n,re.test(triage({}).stop)&&re.test(throws(()=>preview('archive',{filter:TF},{})))&&re.test(throws(()=>act('archive',{filter:TF,ids:[n1]},{})))&&inb(n1),triage({}).stop);
delete PROPS.BACKFILL_DONE;stopped('index still being built: nothing is archived',/still being built/);PROPS.BACKFILL_DONE='1';PROPS.REFETCH='1';stopped('emails missing from the index: nothing is archived',/still being built/);delete PROPS.REFETCH;
const good=JSON.stringify(rowsT());[[['wrod','x']],[['sender','not an address']],[['newsDays','soon']],[['word',new Date()]],[['word','']]].forEach(([x])=>{rowsT().push(x);stopped('unreadable rule '+x[0]+': nothing is archived',/can’t be read/);rowsT().pop();});
const keepT=SHEETS.triage;delete SHEETS.triage;stopped('rules tab deleted: nothing is archived',/missing/);SHEETS.triage=keepT;ok('readable again: goes on',!triage({}).stop&&preview('archive',{filter:TF,ids:[n1]},{}).count===1);
ok('other actions work while triage is paused',(()=>{rowsT().push(['wrod','x']);const c=preview('archive',{filter:{groupBy:'none',location:'inbox'},ids:[n1]},{}).count;rowsT().pop();return c===1;})());
saveTriageRules('hush@secret.de\\nSportverein','7','30');SHEETS.private=new Sheet([['h'],['secret.de']]);purgePrivate_();ok('private senders leave the keep list',triageRules_().raw.map(x=>x[1]).join()==='Sportverein'&&!triageRules_().errors.length,rowsT());SHEETS.private=new Sheet([['h']]);
{const r=triager_([],new Set(),triageRules_()),t=Date.now(),long='Lorem ipsum dolor sit amet consectetur 12 aaaa bbbb '.repeat(4).slice(0,200);for(let i=0;i<10000;i++)r(mkT('Neue Angebote '+i,long));const ms=Date.now()-t;console.log('10,000 emails judged in '+ms+' ms');ok('fast enough',ms<5000,ms);}
}
// ---- undo from Trash after the index was rebuilt without it
{delete PROPS.REFETCH;PROPS.BACKFILL_DONE='1';SHEETS.private=new Sheet([['h']]);syncChanges_();
const T1=['a','b','c'].map(x=>add('bin@ok.com',x)),pv=add('bin@hidden.de','d'),lost=add('bin@ok.com','deleted for good'),F={filter:{groupBy:'sender'},keys:['bin@ok.com','bin@hidden.de']},inT=i=>BOX[i].labelIds.includes('TRASH');
const z=act('trash',F,{});ok('five emails trashed',z.count===5&&[...T1,pv].every(inT),z);
sh.rows=sh.rows.filter(r=>![T1[0],T1[1],pv].includes(r[0]));delete BOX[lost];SHEETS.private=new Sheet([['h'],['hidden.de']]);
const l0=M.list;M.list=()=>{throw new Error('offline');};let m='';try{undo(z.actionId);}catch(e){m=e.message;}M.list=l0;ok('Trash can’t be read: nothing is changed, Undo stays',m==='offline'&&T1.every(inT)&&!getHistory().actions.find(x=>x.actionId===z.actionId).undone,m);
const u=undo(z.actionId);ok('undo restores trashed emails that a rebuilt index doesn’t have',u.count===3&&!T1.some(inT)&&u.refetch===true&&u.trash===true,u);
ok('private and deleted emails are not counted as restored',u.skipped===2&&inT(pv)&&hasLabel_(sh.rows.find(r=>r[0]===lost),'TRASH'),u);
ok('until they are indexed again, triage archives nothing',/still being built/.test(triage({}).stop));
for(let i=0;i<4;i++)run();const back=load_().data.filter(r=>T1.includes(r[0]));ok('the next runs index them again, once and without private mail',back.length===3&&!back.some(inTrash_)&&!load_().data.some(r=>r[0]===pv)&&!!PROPS.BACKFILL_DONE&&!PROPS.REFETCH,back.length);
sh.rows=sh.rows.filter(r=>r[0]!==lost);
const y=add('arch@ok.com','x'),w=act('archive',{filter:{groupBy:'sender'},keys:['arch@ok.com']},{}),n0=LISTED;ok('undoing an archive doesn’t read the Trash',undo(w.actionId).count===1&&LISTED===n0&&inb(y));
SHEETS.private=new Sheet([['h']]);}
// ---- senders that only offer a web page
{const pg=add('page@only.com','News',{unsub:true}),g0=M.get;M.get=(u,id,o)=>id===pg?{payload:{headers:[{name:'List-Unsubscribe',value:'<https://x.test/page>'}]}}:g0(u,id,o);const r=unsubscribe(['page@only.com'],{archive:true});M.get=g0;
const listed=()=>find({groupBy:'sender',location:'any',hideUnsubscribed:'1',sender:'page@only.com'}).groups.length,h=()=>getHistory().unsubscribes.filter(x=>x.sender==='page@only.com');
ok('page only: not unsubscribed, nothing archived, still listed',r.results[0].status==='link'&&!r.archived&&inb(pg)&&listed()===1&&h()[0].open===true,r);
const c=confirmUnsub('page@only.com',{archive:true});ok('after you confirm: unsubscribed and archived',c.archived.count===1&&!inb(pg)&&listed()===0&&h().length===2&&!h().some(x=>x.open),[c,h()]);
confirmUnsub('page@only.com',{});ok('confirming twice logs it once',h().length===2);undo(c.archived.actionId);ok('that archive can be undone',inb(pg));
let m='';try{confirmUnsub('nobody@asked.com',{archive:true});}catch(e){m=e.message;}ok('only for senders with a page',/no unsubscribe page/.test(m),m);}
// ---- past events: what may still matter stays
{const o={days:200},d=fmt_(new Date(Date.now()-190*86400000)),e1=add('gigs@past.com','Concert tickets '+d,o),e2=add('gigs@past.com','Your booking '+d+': invoice overdue',o),e3=add('gigs@past.com','Concert tickets '+d+' (starred)',{days:200,star:true}),F={groupBy:'sender',location:'inbox',event:'past',sender:'gigs@past.com'};
const p=preview('archive',{filter:F},{}),k=preview('archive',{filter:F,keys:['gigs@past.com']},{});ok('an open invoice is left alone, with the reason',p.count===1&&p.kept===1&&/invoice/.test(p.keptSample[0].why)&&p.protected===1&&k.count===1&&k.kept===1,[p,k]);
ok('also for Trash; included on request; ticked emails count as chosen',preview('trash',{filter:F},{}).kept===1&&preview('archive',{filter:F},{includeKept:true}).count===2&&preview('archive',{filter:Object.assign({},F,{groupBy:'none'}),ids:[e2]},{}).count===1);
const z=act('archive',{filter:F},{shown:p.shown});ok('archiving does what the preview said',z.count===1&&z.left===0&&!inb(e1)&&inb(e2)&&inb(e3),z);undo(z.actionId);
ok('outside Past events nothing changes',preview('archive',{filter:{groupBy:'sender',location:'inbox',sender:'gigs@past.com'}},{}).count===2);
SHEETS.triage.rows.push(['wrod','x']);let m='';try{preview('archive',{filter:F},{});}catch(e){m=e.message;}SHEETS.triage.rows.pop();ok('unreadable keep list: nothing is archived',/^Triage rules can’t be read/.test(m),m);}
ok('Gmail is never called while the index lock is held',heldCalls===0,heldCalls);
{const g=Gmail.Users.Labels.get,p0=Gmail.Users.getProfile;Gmail.Users.Labels.get=()=>({messagesTotal:26056});Gmail.Users.getProfile=()=>({historyId:'1',messagesTotal:24639});refreshTotals_();ok('a Trash larger than the mailbox does not hide the total',JSON.parse(PROPS.TOTALS).toProcess===24639,PROPS.TOTALS);Gmail.Users.Labels.get=g;Gmail.Users.getProfile=p0;}
{sh.rows.slice(1).forEach(r=>{r[COL.month]=new Date(r[COL.date]);});const m=getStats().months.map(x=>x[0]);ok('months are in order, also when Sheets stored them as dates',m.length>2&&m.every(x=>/^[0-9]{4}-[0-9]{2}$/.test(x))&&m.join()===[...m].sort().join()&&new Set(m).size===m.length,m);}
// ---- a new installation (second account): nothing is read before the Private list is saved
{const P0=Object.assign({},PROPS),S0=Object.assign({},SHEETS),clear=o=>Object.keys(o).forEach(k=>delete o[k]),l0=Gmail.Users.Messages.list,gp=Gmail.Users.getProfile,c0=SpreadsheetApp.create;let lists=0,qs=[];
clear(PROPS);clear(SHEETS);trig=[];SpreadsheetApp.create=()=>{const x=SHEETS.messages=new Sheet([]);x.setName=()=>x;return {getSheets:()=>[x],insertSheet:n=>SHEETS[n]=new Sheet([]),getId:()=>'new'};};
Gmail.Users.Messages.list=(u,o)=>{lists++;qs.push(o.q||'');return {messages:[]};};Gmail.Users.getProfile=()=>({historyId:'1',messagesTotal:5,emailAddress:'second@x.com'});
setup();setup();run();const g=getProgress();ok('new installation waits: no trigger, no emails listed',g.waiting&&g.me==='second@x.com'&&!trig.length&&!lists&&SHEETS.messages.rows.length===1,[g,trig,lists]);
let m='';try{savePrivate('second@x.com');}catch(e){m=e.message;}ok('a refused Private list starts nothing',!!m&&getProgress().waiting&&!trig.length);
PROPS.HISTORY_ID='0';const r=savePrivate('bank.de');ok('saving the list starts indexing',r.started&&r.saved===1&&!getProgress().waiting&&trig.join()==='1'&&!PROPS.HISTORY_ID&&!!PROPS.INCR_SINCE,[r,trig]);
run();ok('the first run leaves private mail out',lists>0&&qs.some(q=>q.includes('-from:bank.de'))&&qs.every(q=>/from:bank.de/.test(q)),qs);
trig=[];ok('later saves do not start again',!savePrivate('bank.de').started&&!trig.length);
clear(PROPS);clear(SHEETS);Object.assign(PROPS,P0);Object.assign(SHEETS,S0);Gmail.Users.Messages.list=l0;Gmail.Users.getProfile=gp;SpreadsheetApp.create=c0;trig=[];
setup();ok('an existing installation does not wait',!getProgress().waiting&&trig.length===1);}
// ---- safety fixes (December 2026)
{const x=add('labels@safe.com','a'),S={filter:{groupBy:'none',location:'inbox'},ids:[x]};let bad=0;
for(const n of ['trash','Inbox',' SPAM ','unread','Starred','important','sent','CATEGORY_PROMOTIONS','category_social'])for(const a of ['label','unlabel'])try{preview(a,S,{labelName:n});}catch(e){if(/Gmail’s own labels/.test(e.message))bad++;}
ok('Gmail’s own labels can’t be added or removed as labels',bad===18&&inb(x)&&!BOX[x].labelIds.includes('TRASH'),bad);
ok('ordinary labels still work',preview('label',S,{labelName:'Receipts'}).count===1);
const z=act('label',S,{labelName:'Receipts'});ok('…and are added',z.count===1&&has(x,'Receipts'),z);undo(z.actionId);
ok('action ids are whole UUIDs',/^a[0-9a-f-]{36}$/.test(z.actionId),z.actionId);}
{const a=add('gone@safe.com','a'),b=add('gone@safe.com','b'),bm=M.batchModify,tr=M.trash,S={filter:{groupBy:'none',location:'inbox'},ids:[a,b]};
M.batchModify=x=>{if(x.addLabelIds.includes('TRASH'))throw new Error('no TRASH');return bm(x);};M.trash=(u,id)=>{if(id===a)throw new Error('Requested entity was not found. (404)');return tr(u,id);};
const z=act('trash',S,{});M.batchModify=bm;M.trash=tr;
ok('trash: an email Gmail no longer has is skipped, not counted',z.count===1&&z.skipped===1&&BOX[b].labelIds.includes('TRASH')&&!BOX[a].labelIds.includes('TRASH'),z);undo(z.actionId);
M.batchModify=()=>{throw new Error('Not Found (404)');};const y=act('archive',S,{});M.batchModify=bm;
ok('a failed change is reported, not counted as done',y.count===0&&/404/.test(y.error)&&inb(a)&&inb(b),y);}
{const g0=M.get,f0=UrlFetchApp.fetch;let code=200,post='List-Unsubscribe=One-Click',posts=0;
M.get=(u,id,o)=>Object.assign({},BOX[id],{payload:{headers:[{name:'List-Unsubscribe',value:'<https://unsub.test/x>'},{name:'List-Unsubscribe-Post',value:post}]}});
UrlFetchApp.fetch=()=>{posts++;return {getResponseCode:()=>code};};const id=add('one@click.test','news',{unsub:true});
const r1=unsubOne_(id);code=302;const r2=unsubOne_(id);code=500;const r3=unsubOne_(id);code=200;post='one-click please';const n=posts;const r4=unsubOne_(id);
M.get=g0;UrlFetchApp.fetch=f0;
ok('one-click: done only on a 2xx answer',r1.status==='done'&&r1.method==='one-click'&&r2.status==='link'&&r3.status==='link',[r1,r2,r3]);
ok('one-click: only with the exact standard header',r4.status==='link'&&posts===n,[r4,posts,n]);}
{const t=add('binned@unsub.test','news',{unsub:true});change(t,['TRASH'],['INBOX']);const s=add('junk@unsub.test','news',{unsub:true});change(s,['SPAM'],['INBOX']);syncChanges_();
const u=unsubscribe(['binned@unsub.test','junk@unsub.test'],{});
ok('no unsubscribing based on emails in Trash or Spam',u.results.every(r=>r.status==='failed'&&/No unsubscribe information/.test(r.note)),u.results);}
// ---- Actions…: several changes in one step
{const U=id=>BOX[id].labelIds.includes('UNREAD'),a=add('combo@mix.test','unread'),b=add('combo@mix.test','read',{read:true}),c=add('combo@mix.test','starred',{star:true}),d=add('combo@mix.test','archived',{arch:true});
const sel={filter:{groupBy:'sender',location:'any'},keys:['combo@mix.test']},ch={location:'archive',read:'read'};
const p=previewCombo(sel,ch,{});const P=n=>p.parts.find(x=>x.action===n);
ok('combo preview: each change counted on its own, starred kept in place',P('archive').count===2&&P('archive').protected===1&&P('markRead').count===3&&p.count===4,p);
const late=add('combo@mix.test','arrived after the preview');
const z=actCombo(sel,ch,{shown:p.shown});
ok('combo: archive + read in one action',z.count===4&&!!z.actionId&&!inb(a)&&!inb(b)&&inb(c)&&!U(a)&&!U(c)&&!U(d)&&/Archive [+] Mark read/.test(z.description),z);
ok('combo: mail that arrived after the preview is left alone',inb(late)&&U(late));
ok('combo: one History entry',getHistory().actions.filter(x=>x.actionId===z.actionId).length===1);
undo(z.actionId);
ok('combo: Undo puts every email back as it was',inb(a)&&inb(b)&&inb(c)&&!inb(d)&&U(a)&&!U(b)&&U(c)&&U(d)&&BOX[c].labelIds.includes('STARRED'));
const e=add('back@mix.test','old',{arch:true,read:true}),f=add('back@mix.test','in inbox',{read:true}),s2={filter:{groupBy:'sender',location:'any'},keys:['back@mix.test']},c2={location:'inbox',read:'unread',addLabel:'Follow up'};
const q=previewCombo(s2,c2,{}),y=actCombo(s2,c2,{shown:q.shown});
ok('combo: back to inbox + unread + label',y.count===2&&inb(e)&&U(e)&&U(f)&&has(e,'Follow up')&&has(f,'Follow up'),[q,y]);
undo(y.actionId);ok('…and undone exactly',!inb(e)&&!U(e)&&inb(f)&&!U(f)&&!has(e,'Follow up'));
const no=[[{}],[{addLabel:'X',removeLabel:'x'}],[{location:'trash'}],[{read:'maybe'}],[{addLabel:'Inbox'}],[{removeLabel:'TRASH'}]].filter(([c])=>{try{previewCombo(sel,c,{});return false;}catch(err){return true;}}).length;
let m='';try{actCombo(sel,ch,{});}catch(err){m=err.message;}
ok('combo: empty, contradictory or Gmail-own choices are refused; no apply without a preview',no===6&&/Preview/.test(m),[no,m]);}
// ---- Home: suggestions
{const o1=add('gone@quiet.test','old news',{days:400}),o2=add('gone@quiet.test','older news',{days:500}),o3=add('gone@quiet.test','starred',{days:450,star:true});
const a1=add('busy@quiet.test','recent',{days:3}),a2=add('busy@quiet.test','old',{days:420});
const n=[...Array(5)].map((_,i)=>add('never@opened.test','letter '+i,{unsub:true,days:10+i})),k=[...Array(5)].map((_,i)=>add('some@opened.test','letter '+i,{unsub:true,days:10+i,read:i===0}));
let sg=suggestions();const C=id=>sg.cards.find(c=>c.id===id);
const fg=find(Object.assign({},C('inactive').filter)).groups.map(g=>g.key);
ok('Home: inactive senders found, active ones not',fg.includes('gone@quiet.test')&&!fg.includes('busy@quiet.test'),fg);
ok('Home: inactive card leaves out people you write to',C('inactive').filter.relation==='never');
ok('Home: cards count without starred emails',C('inactive')&&C('inactive').examples.length>0,sg.cards.map(c=>[c.id,c.count]));
const u=find(Object.assign({},C('unopened').filter)).groups.map(g=>g.key);
ok('Home: never-opened newsletters, not ones you opened',u.includes('never@opened.test')&&!u.includes('some@opened.test'),u);
const pv=preview('archive',{filter:C('inactive').filter},{}),z=act('archive',{filter:C('inactive').filter},{shown:pv.shown});
ok('Home: Archive from a card uses the normal preview and skips starred',z.count>=2&&!inb(o1)&&!inb(o2)&&inb(o3)&&inb(a1)&&inb(a2)&&pv.protected>=1,[pv.count,pv.protected,z]);
undo(z.actionId);ok('…and can be undone',inb(o1)&&inb(o2));
sg=hideSuggestion('inactive');ok('Home: Not now hides a card',!sg.cards.some(c=>c.id==='inactive')&&sg.hidden>=1);
sg=hideSuggestion(null,false);ok('…and Show all brings it back',sg.cards.some(c=>c.id==='inactive'));
let hm='';try{hideSuggestion('x;y');}catch(e){hm=e.message;}ok('Home: odd card ids refused',/Unknown/.test(hm),hm);}
ok('runtime is recorded',Object.keys(JSON.parse(PROPS.RUNTIME_LOG)).length>0);
`;
// Apps Script takes // inside backticks for a comment when it serves the page, which stops the whole page
{const page=require('fs').readFileSync(require('path').join(__dirname,'../Dashboard.html'),'utf8'),bad=page.split('\n').filter(l=>/`[^`]*\/\/[^`]*`/.test(l.replace(/\/\/ no backticks.*$/,'')));
console.log((bad.length?'FAIL':'PASS')+' no // inside backticks in the page',bad.join('\n'));if(bad.length)process.exitCode=1;}
new Function('crypto','process','require',mock+code+body)(globalThis.crypto||require('crypto').webcrypto,process,require);
