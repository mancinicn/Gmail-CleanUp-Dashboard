// Fake Apps Script services + fake mailbox
class Sheet { constructor(rows){this.rows=rows;}
  getLastRow(){return this.rows.length;} getLastColumn(){return Math.max(0,...this.rows.map(r=>r.length));} setFrozenRows(){} clear(){this.rows=[];}
  appendRow(r){this.rows.push(r);}
  getRange(r,c,nr=1,nc=1){const s=this;return {
    getValues(){return Array.from({length:nr},(_,i)=>Array.from({length:nc},(_,j)=>(s.rows[r-1+i]||[])[c-1+j]??''));},
    setValues(v){v.forEach((row,i)=>{s.rows[r-1+i]=s.rows[r-1+i]||[];row.forEach((x,j)=>s.rows[r-1+i][c-1+j]=x);});return this;},
    clearContent(){for(let i=0;i<nr;i++)for(let j=0;j<nc;j++)if(s.rows[r-1+i])s.rows[r-1+i][c-1+j]='';while(s.rows.length&&s.rows[s.rows.length-1].every(x=>x===''||x===undefined))s.rows.pop();return this;},
    setValue(x){return this.setValues([[x]]);}, getFormulas(){return this.getValues().map(r=>r.map(x=>typeof x==='string'&&x[0]==='='?x:''));}, setFontWeight(){return this;},setNumberFormat(){return this;}};}}
const SHEETS={};
const SS={getSheetByName:n=>SHEETS[n]||null,insertSheet:n=>SHEETS[n]=new Sheet([]),getUrl:()=>''};
const SpreadsheetApp={flush(){},openById:()=>SS};
const PROPS={SHEET_ID:'x',HISTORY_ID:'100',BACKFILL_DONE:'1',COMPARED_AT:'1',SYNC_OK:String(Date.now())};
const PropertiesService={getScriptProperties:()=>({getProperty:k=>PROPS[k]??null,setProperty:(k,v)=>{PROPS[k]=v;},setProperties:o=>Object.assign(PROPS,o),deleteProperty:k=>{delete PROPS[k];}})};
const Session={getScriptTimeZone:()=>'Europe/Berlin'};
const CacheService={getScriptCache:()=>({get:()=>null,put(){},remove(){},removeAll(){}})};
let LOCK_BUSY=false;
let INDEX_BUSY=false;const LockService={getScriptLock:()=>({tryLock:()=>!LOCK_BUSY,releaseLock(){}}),getUserLock:()=>({tryLock:()=>!INDEX_BUSY,releaseLock(){}})};
const Utilities={sleep(){},getUuid:()=>crypto.randomUUID(),formatDate:(d,t,f)=>d.toISOString().slice(0,f.length>10?16:10).replace('T',' '),base64EncodeWebSafe:btoa};
const Logger={log:(...a)=>console.log(...a)};
const UrlFetchApp={fetch:()=>({getResponseCode:()=>200})};
const GM={mods:[],history:[]};
const Gmail={Users:{getProfile:()=>({historyId:'200',emailAddress:'me@x.com'}),
  Labels:{all:[{id:'L1',name:'Family',type:'user'}],list(){return {labels:this.all};},create(o){const l={id:'L'+(this.all.length+1),name:o.name,type:'user'};this.all.push(l);return l;}},
  History:{list:()=>({history:GM.history,historyId:'201'})},
  Messages:{list:(u,o)=>({messages:SHEETS.messages.rows.slice(1).filter(r=>!o.labelIds||String(r[COL.labels]).split('|').includes(o.labelIds[0])).map(r=>({id:r[0]}))}),batchModify:b=>{GM.mods.push(b);},get:(u,id)=>({payload:{headers:[{name:'List-Unsubscribe',value:'<https://x.test/u>'},...(SHEETS.messages.rows.some(r=>r[0]===id&&/^page@/.test(r[COL.fromEmail]))?[]:[{name:'List-Unsubscribe-Post',value:'List-Unsubscribe=One-Click'}])]}})}}};
