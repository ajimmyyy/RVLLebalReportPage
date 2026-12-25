import {change,payroll,fail} from './rules.js';

import {digest} from '../lib/request-proof.js';
import {checkOrigin,throttle,issue,consume} from './protection.js';

const headers={'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",'X-Frame-Options':'DENY','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'};
const response=(data,status=200)=>Response.json(data,{status,headers});

export async function handle(req,db,config,user){
 const url=new URL(req.url), method=req.method;
 const allowed=new Set((config||'').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean));
 const email=user?.email?.trim().toLowerCase();
 const actor=user?.userId?(await digest(user.userId)).slice(0,16):'匿名';
 const now=Date.now(),iso=new Date(now).toISOString(),cutoff=now-90*86400000;
 const sql=(query,...args)=>db.prepare(query).bind(...args);
 let action='存取',target='工作台';
 const log=code=>sql('INSERT INTO audit(at,actor,action,target,code) VALUES(?,?,?,?,?)',now,actor,action,target,code);
 try{
  const path=url.pathname;
  const eligible=!!user?.userId&&!!email&&allowed.has(email);
  const kind=!eligible?'denied':method==='GET'?'read':path==='/api/intent'?'issue':
    method==='DELETE'||path==='/api/payroll'?'sensitive':'write';
  const quota=await throttle(sql,eligible?actor:'guest',kind,now);
  if(quota.limited){
    if(quota.first)await log(429).run();
    const seconds=60-Math.floor(now/1000)%60;
    return Response.json({error:'操作過於頻繁，請於 '+seconds+' 秒後重試'},{
      status:429,headers:{...headers,'Retry-After':String(seconds)}});
  }
  if(!user?.userId||!email)fail(401,'請登入');
  if(!allowed.has(email))fail(403,'無存取權');
  checkOrigin(req,url);
  if(path!=='/api/session'&&req.headers.get('x-rvl-actor')!==actor)fail(403,'登入帳號已變更，請重新整理');
  if(method==='GET'&&path==='/api/session')await sql('INSERT OR IGNORE INTO admins(email,uid) VALUES(?,?)',email,user.userId).run();
  if(!await sql('SELECT 1 FROM admins WHERE email=? AND uid=?',email,user.userId).first())fail(403,'無存取權');
  if(method==='GET'){
    let data;
    if(path==='/api/session'){
      action='登入驗證';
      data={id:actor,display_name:user.displayName,email};
    }else if(path==='/api/tasks'||path==='/api/annotators'){
      const people=path.endsWith('annotators');
      action=people?'讀取人員':'讀取工作與核銷';
      data=(await sql('SELECT payload FROM records WHERE key LIKE ? ORDER BY length(key),key',path.slice(5)+'/%').all()).results.map(({payload})=>{
        const row=JSON.parse(payload);
        delete row.updated_by_name;
        if(people)row.is_administrator=allowed.has(row.email.trim().toLowerCase());
        return row;
      });
    }else fail(404,'找不到資源');
    await db.batch([log(200),sql('DELETE FROM audit WHERE at<?',cutoff)]);
    return response(data);
  }
  if(method==='POST'&&path==='/api/intent')return response(await issue(req,sql,db,user.userId,now));
  const key=req.headers.get('idempotency-key');
  if(!/^[a-z0-9-]{8,100}$/i.test(key||''))fail(400,'請求識別碼無效');
  const match=/^\/api\/(tasks|annotators|payroll)(?:\/([1-9]\d{0,18})(\/transitions)?)?$/.exec(path);
  if(!match)fail(404,'找不到資源');
  const [,table,id,transition]=match;
  if((transition&&table!=='tasks')||(table==='payroll'&&id)||
    !(id&&!transition?['PATCH','DELETE']:['POST']).includes(method))fail(405,'操作無效');
  if(!req.body||Number(req.headers.get('content-length'))>65536)fail(413,'請求大小無效');
  if(!req.headers.has('x-csrf-token'))fail(403,'缺少操作驗證');
  const reader=req.body.getReader(),decoder=new TextDecoder();
  let raw='',size=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if((size+=value.length)>65536)fail(413,'請求過大');
    raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  await consume(req,sql,user.userId,path,key,raw);
  let body;
  try{body=JSON.parse(raw)}catch{fail(400,'格式錯誤')}
  if(!body||Array.isArray(body)||typeof body!=='object')fail(400,'格式錯誤');
  if(method==='DELETE'&&Object.keys(body).some(k=>k!=='version'))fail(422,'刪除欄位無效');
  action=table==='payroll'?(body.action==='pay'?'核銷':'撤銷核銷'):transition?'轉換狀態':({DELETE:'刪除',PATCH:'修改',POST:'新增'})[method];
  target=table+(id?'/'+id:'');
  const token=actor+'/'+key, fingerprint=await digest(JSON.stringify([method,path,raw]));
  // A unique next revision serializes competing snapshots. D1 rolls back the entire batch on conflict.
  const [seen,latest,all]=await db.batch([
    sql('SELECT fingerprint FROM revisions WHERE request=?',token),
    db.prepare('SELECT coalesce(max(revision),0) AS n FROM revisions'),
    db.prepare('SELECT * FROM records')
  ]);
  if(seen.results.length){
    if(seen.results[0].fingerprint!==fingerprint)fail(409,'請求識別碼重複');
    action='重試已完成操作';await log(200).run();return response({ok:true});
  }
  const revision=latest.results[0].n+1;
  const rows=new Map(all.results.map(r=>[r.key,JSON.parse(r.payload)]));
  if(!id&&table!=="payroll"&&rows.has(table+"/"+revision))fail(409,"請核對匯入編號");
  const writes=[sql('INSERT INTO revisions(revision,request,fingerprint) VALUES(?,?,?)',revision,token,fingerprint)];
  if(method==='DELETE'){
    const r=rows.get(target);
    if(!r||r.version!==body.version||r.paid_at)fail(409,'資料已異動或核銷');
    if(table==='annotators'&&[...rows.values()].some(t=>t.annotator_id===id))fail(409,'人員仍有工作');
    writes.push(sql('DELETE FROM records WHERE key=?',target),log(200));
  }else{
    const entity=table==='payroll'?'tasks':table;
    const updates=table==='payroll'?payroll(body,rows,iso):[change(table,id,!!transition,body,rows,allowed,String(revision),iso)];
    for(const row of updates){
      target=entity+'/'+row.id;
      row.version=String(Number(row.version||0)+1);
      row.updated_by_name='管理員 '+actor.slice(0,6);
      row.updated_at=iso;
      writes.push(sql('INSERT INTO records(key,payload) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload',target,JSON.stringify(row)),log(200));
    }
  }
  await db.batch(writes);
  return response({ok:true});
 }catch(e){
  const code=e.statusCode||(/UNIQUE constraint failed: revisions/.test(e.message)?409:500);
  try{await db.batch([log(code),sql('DELETE FROM audit WHERE at<?',cutoff)])}catch{}
  return response({error:e.statusCode?e.message:code===409?'資料已變更，請重試':'服務暫時無法使用'},code);
 }
}
