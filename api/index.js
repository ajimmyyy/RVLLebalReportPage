import {catalog,checkpoint,digest,maxBytes,retrieve} from './backup.js';
import {parseAdmins, ApiError, fail, mutate, keys, validateImport} from './store.js';

const headers={
  'Cache-Control':'private, no-store, max-age=0',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
};
const json=(data,status=200)=>Response.json(data,{status,headers});
async function read(req,max){
  if(req.headers.get('content-type')!=='application/json'||!req.body)fail(415,'請提供 JSON');
  const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let raw='',size=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>max){void reader.cancel();fail(413,'請求過大');}
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    return {raw,body:JSON.parse(raw)};
  }catch(error){
    if(error instanceof ApiError)throw error;
    fail(400,'JSON 格式錯誤');
  }
}
const statement=(db,sql,...args)=>args.length?db.prepare(sql).bind(...args):db.prepare(sql);
async function authorize(req,db,actor,email,admins){
  const now=Date.now(),window=Math.floor(now/60000);
  const {hits}=await statement(db,`INSERT INTO limits VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits`,actor+':'+window,(window+1)*60000).first();
  if(hits>120)fail(429,'請稍後再試');
  const site=req.headers.get('sec-fetch-site');
  const origin=req.headers.get('origin');
  if((site&&site!=='same-origin')||((req.method!=='GET'||origin)&&origin!==new URL(req.url).origin))
    fail(403,'禁止跨站存取');
  if(!email||!req.headers.get('oai-authenticated-user-id'))fail(401,'請登入');
  if(!admins.has(email))fail(403,'無存取權限');
  const [,binding]=await db.batch([
    statement(db,'INSERT OR IGNORE INTO identities VALUES(?,?)',email,actor),
    statement(db,'SELECT subject FROM identities WHERE email=?',email)
  ]);
  if(binding.results[0]?.subject!==actor)fail(403,'無存取權限');
  if(hits===1)await db.batch([
    ...['tickets','limits','receipts'].map(t=>statement(db,'DELETE FROM '+t+' WHERE until_ms<=?',now)),
    statement(db,'DELETE FROM audit WHERE at_ms<?',now-30*86400000)
  ]);
  return hits===1;
}
async function snapshot(db){
  const [meta,rows]=await db.batch([
    db.prepare('SELECT revision,restored_at FROM revisions'),
    db.prepare('SELECT kind,data FROM records ORDER BY length(id),id')
  ]);
  const data={tasks:[],people:[]};
  for(const row of rows.results)data[row.kind].push(JSON.parse(row.data));
  return {restored:meta.results[0]?.restored_at??0,revision:meta.results[0]?.revision??0,data};
}
function audit(db,actor,path,method,status){
  const route=/^\/api\/(workspace|token|payroll|import|restore|backups?|(?:tasks|annotators)(?:\/\d+(?:\/transitions)?)?)$/.test(path)?path.replace(/\d+/g,':id'):'unknown';
  return statement(db,'INSERT INTO audit VALUES(?,?,?,?)',Date.now(),actor,method+' '+route,status);
}
function persistRows(writes,db,kind,rows){
  let chunk=[],size=0;
  function flush(){
    if(chunk.length)writes.push(statement(db,`INSERT OR REPLACE INTO records
      SELECT ?,json_extract(value,'$.id'),value FROM json_each(?)`,kind,JSON.stringify(chunk)));
    chunk=[];size=0;
  }
  for(const row of rows){
    const bytes=new TextEncoder().encode(JSON.stringify(row)).length+1;
    if(bytes>1500000)fail(413,'單筆資料過大');
    if(bytes+size>1500000)flush();
    chunk.push(row);size+=bytes;
  }
  flush();
}
async function api(req,db,actor,path,bucket,ctx,first,admins){
  const {method}=req;
  if(method==='GET'&&path==='/api/backups')return json(await catalog(bucket));
  if(method==='GET'&&path==='/api/backup') {
    const key=req.headers.get('x-backup-key');
    return json(key?await retrieve(bucket,key,admins):(await snapshot(db)).data);
  }
  if(method==='GET'&&path==='/api/workspace'){
    const {data,revision,restored}=await snapshot(db);
    if(first&&revision)ctx.waitUntil(checkpoint(bucket,{data,revision}).then(()=>catalog(bucket)).catch(()=>console.error('Snapshot maintenance failed')));
    const tasks=data.tasks.map(t=>({...t,returned_from_review:!!t.returned_on&&['active','review'].includes(t.status)}));
    return json({...data,tasks,revision,restored,canImport:revision===0});
  }
  if(method==='POST'&&path==='/api/token'){
    const {body}=await read(req,128);
    if(typeof body!=='string'||!/^[a-f0-9]{64}$/.test(body))fail(422,'摘要無效');
    const token=crypto.randomUUID();
    await statement(db,'INSERT INTO tickets VALUES(?,?,?,?)',await digest(token),actor,body,Date.now()+60000).run();
    return json({token});
  }
  if(!['POST','PATCH','DELETE'].includes(method))fail(404,'找不到操作');
  const token=req.headers.get('x-csrf-token')??'';
  const key=req.headers.get('idempotency-key')??'';
  const ticket=await statement(db,'DELETE FROM tickets WHERE token=? AND subject=? AND until_ms>? RETURNING fingerprint',
    await digest(token),actor,Date.now()).first();
  if(!ticket)fail(403,'請求已失效');
  const {raw,body}=await read(req,path==='/api/restore'?maxBytes+512:path==='/api/import'?1500000:65536);
  const fingerprint=await digest(JSON.stringify([method,path,key,raw]));
  if(ticket.fingerprint!==fingerprint||!/^[-a-f0-9]{36}$/.test(key))fail(403,'請求驗證失敗');
  const receipt=await statement(db,'SELECT fingerprint FROM receipts WHERE subject=? AND request_key=?',actor,key).first();
  if(receipt){
    if(receipt.fingerprint!==fingerprint)fail(409,'請求識別碼重複');
    return json({ok:true});
  }
  const state=await snapshot(db);
  const {revision,restored}=state;
  const restore=method==='POST'&&path==='/api/restore';
  let data=state.data;
  const before=new Map(Object.entries(data).flatMap(([kind,rows])=>rows.map(r=>[kind+'/'+r.id,r.version])));
  if(restore){
    keys(body,['revision','data','confirm']);
    if(body.confirm!=='RESTORE'||body.revision!==revision)fail(409,'資料已更新，請重新預覽');
    validateImport(body.data,admins,true);
    data=body.data;
    await checkpoint(bucket,state,'before-restore');
  }else{
    if(restored){
      const seen=Number(req.headers.get('x-workspace-revision'));
      if(!Number.isSafeInteger(seen)||seen<restored||seen>revision)fail(409,'工作空間已還原，請重新整理');
    }
    mutate(data,method,path,body,revision,admins);
  }
  // Bound every committed workspace so a downloaded snapshot remains restorable.
  if(new TextEncoder().encode(JSON.stringify(data)).length>maxBytes)fail(413,'工作空間超過 8 MiB，請先封存資料');
  const next=Math.max(revision+1,...Object.values(data).map(rows=>rows.reduce((n,row)=>Math.max(n,+row.id),0)));
  if(!Number.isSafeInteger(next))fail(422,'版本超出範圍');
  const writes=[statement(db,`INSERT INTO revisions(id,revision,restored_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE
    SET revision=CASE WHEN revision=? THEN excluded.revision ELSE 0 END, restored_at=excluded.restored_at`,next,restore?next:restored,revision),
    statement(db,'INSERT INTO receipts VALUES(?,?,?,?)',actor,key,fingerprint,Date.now()+86400000),
    audit(db,actor,path,method,200)];
  if(restore){
    writes.push(db.prepare('DELETE FROM records'));
    before.clear();
  }
  for(const [kind,rows] of Object.entries(data)){
    const changed=[];
    for(const row of rows){
      const name=kind+'/'+row.id;
      if(before.get(name)!==row.version)changed.push(row);
      before.delete(name);
    }
    persistRows(writes,db,kind,changed);
  }
  for(const name of before.keys())writes.push(statement(db,'DELETE FROM records WHERE kind=? AND id=?',...name.split('/')));
  try{await db.batch(writes);}
  catch(error){
    if(/CHECK constraint|UNIQUE constraint/.test(error.message))fail(409,'資料已更新，請重試');
    throw error;
  }
  // Only committed revisions are eligible for automatic snapshots.
  ctx.waitUntil(checkpoint(bucket,{data,revision:next}).then(()=>catalog(bucket)).catch(()=>console.error('Automatic backup failed')));
  return null;
}
export default {
  async fetch(req,{DB,BUCKET,ADMIN_EMAILS},ctx){
    const url=new URL(req.url),path=url.pathname;
    if(!path.startsWith('/api/')){
      const types={'/':'text/html','/main.js':'text/javascript','/main.css':'text/css'};
      if(req.method!=='GET'||!Object.hasOwn(types,path))return json({error:'找不到資源'},404);
      return new Response(SITE_ASSETS[path],{headers:{...headers,'Content-Type':types[path]+'; charset=utf-8'}});
    }
    const admins=parseAdmins(ADMIN_EMAILS);
    const email=req.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
    const id=req.headers.get('oai-authenticated-user-id');
    const actor=await digest(id?'user:'+id:'anonymous:'+(req.headers.get('cf-connecting-ip')||''));
    let response;
    try{
      const first=await authorize(req,DB,actor,email,admins);
      if(url.search)fail(400,'不支援查詢參數');
      response=await api(req,DB,actor,path,BUCKET,ctx,first,admins);
      if(!response)return json({ok:true});
    }catch(error){
      response=error instanceof ApiError?json({error:error.message},error.status):json({error:'服務暫時無法使用'},500);
    }
    try{
      await audit(DB,actor,path,req.method,response.status).run();
    }catch{return json({error:'服務暫時無法使用'},503);}
    return response;
  }
};
