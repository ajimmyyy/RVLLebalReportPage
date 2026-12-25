import {admins, ApiError, fail, mutate} from './store.js';

const headers={
  'Cache-Control':'private, no-store, max-age=0',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
};
const json=(data,status=200)=>Response.json(data,{status,headers});
const encoder=new TextEncoder();
async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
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
async function authorize(req,db,actor,email){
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
}
async function snapshot(db){
  const [meta,rows]=await db.batch([
    db.prepare('SELECT revision FROM revisions'),
    db.prepare('SELECT kind,data FROM records ORDER BY length(id),id')
  ]);
  const data={tasks:[],people:[]};
  for(const row of rows.results)data[row.kind].push(JSON.parse(row.data));
  return {revision:meta.results[0]?.revision??0,data};
}
async function api(req,db,actor,path){
  const {method}=req;
  if(method==='GET'&&path==='/api/workspace'){
    const {data,revision}=await snapshot(db);
    for(const t of data.tasks)t.returned_from_review=!!t.returned_on&&['active','review'].includes(t.status);
    return json({...data,canImport:revision===0});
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
  const {raw,body}=await read(req,path==='/api/import'?1500000:65536);
  const fingerprint=await digest(JSON.stringify([method,path,key,raw]));
  if(ticket.fingerprint!==fingerprint||!/^[-a-f0-9]{36}$/.test(key))fail(403,'請求驗證失敗');
  const receipt=await statement(db,'SELECT fingerprint FROM receipts WHERE subject=? AND request_key=?',actor,key).first();
  if(receipt){
    if(receipt.fingerprint!==fingerprint)fail(409,'請求識別碼重複');
    return json({ok:true});
  }
  const {data,revision}=await snapshot(db);
  const before=new Map(Object.entries(data).flatMap(([kind,rows])=>rows.map(r=>[kind+'/'+r.id,r.version])));
  mutate(data,method,path,body,revision);
  // A failed revision check aborts the entire D1 batch, including payroll and the receipt.
  const writes=[statement(db,`INSERT INTO revisions VALUES(1,?) ON CONFLICT(id) DO UPDATE
    SET revision=CASE WHEN revision=? THEN revision+1 ELSE 0 END`,revision===0?Object.values(data).flat().reduce((n,row)=>Math.max(n,+row.id),1):1,revision),
    statement(db,'INSERT INTO receipts VALUES(?,?,?,?)',actor,key,fingerprint,Date.now()+86400000)];
  for(const [kind,rows] of Object.entries(data)){
    const changed=[];
    for(const row of rows){
      const name=kind+'/'+row.id;
      if(before.get(name)!==row.version)changed.push(row);
      before.delete(name);
    }
    if(changed.length)writes.push(statement(db,`INSERT OR REPLACE INTO records
      SELECT ?,json_extract(value,'$.id'),value FROM json_each(?)`,kind,JSON.stringify(changed)));
  }
  for(const name of before.keys())writes.push(statement(db,'DELETE FROM records WHERE kind=? AND id=?',...name.split('/')));
  try{await db.batch(writes);}
  catch(error){
    if(/CHECK constraint|UNIQUE constraint/.test(error.message))fail(409,'資料已更新，請重試');
    throw error;
  }
  return json({ok:true});
}
export default {
  async fetch(req,{DB}){
    const url=new URL(req.url),path=url.pathname;
    if(!path.startsWith('/api/')){
      const types={'/':'text/html','/main.js':'text/javascript','/main.css':'text/css'};
      if(req.method!=='GET'||!Object.hasOwn(types,path))return json({error:'找不到資源'},404);
      return new Response(SITE_ASSETS[path],{headers:{...headers,'Content-Type':types[path]+'; charset=utf-8'}});
    }
    const email=req.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
    const id=req.headers.get('oai-authenticated-user-id');
    const actor=await digest(id?'user:'+id:'anonymous:'+(req.headers.get('cf-connecting-ip')||''));
    let response;
    try{
      await authorize(req,DB,actor,email);
      if(url.search)fail(400,'不支援查詢參數');
      response=await api(req,DB,actor,path);
    }catch(error){
      response=error instanceof ApiError?json({error:error.message},error.status):json({error:'服務暫時無法使用'},500);
    }
    const route=/^\/api\/(workspace|token|payroll|import|(?:tasks|annotators)(?:\/\d+(?:\/transitions)?)?)$/.test(path)?path.replace(/\d+/g,':id'):'unknown';
    try{
      await statement(DB,'INSERT INTO audit VALUES(?,?,?,?)',Date.now(),actor,req.method+' '+route,response.status).run();
    }catch{return json({error:'服務暫時無法使用'},503);}
    return response;
  }
};
