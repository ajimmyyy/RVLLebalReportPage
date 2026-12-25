import {digest,intentFor} from '../lib/request-proof.js';
import {fail} from './rules.js';

export async function throttle(sql,actor,kind,now){
  const limit={read:180,issue:60,write:60,sensitive:15,denied:30}[kind];
  const minute=Math.floor(now/60000);
  // A single D1 statement prevents lost increments across Worker instances.
  const result=await sql(`INSERT INTO request_limits(scope,minute,hits) VALUES(?,?,1)
    ON CONFLICT(scope) DO UPDATE SET minute=excluded.minute,
    hits=CASE WHEN minute<excluded.minute THEN 1 ELSE hits+1 END
    WHERE minute<excluded.minute OR (minute=excluded.minute AND hits<=?)
    RETURNING hits`,actor+'/'+kind,minute,limit).first();
  return {limited:!result||result.hits>limit,first:result?.hits===limit+1};
}

export function checkOrigin(req,url){
  const site=req.headers.get('sec-fetch-site'),origin=req.headers.get('origin');
  if((site&&site!=='same-origin')||(origin&&origin!==url.origin)||
     req.headers.get('x-rvl-client')!=='workspace'||url.search)fail(403,'請從本站操作並重新整理頁面');
  if(req.method!=='GET'&&(origin!==url.origin||
     req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'))
    fail(403,'請使用本站表單');
}

export async function issue(req,sql,db,uid,now){
  const intent=req.headers.get('x-rvl-intent');
  // Workers may supply a readable stream even when the POST has zero bytes.
  if(req.body){
    const reader=req.body.getReader();
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if(value.length){await reader.cancel();fail(400,'請求不可含有本文');}
    }
  }
  if(!/^[a-f0-9]{64}$/.test(intent||''))fail(400,'請求識別無效');
  const proof=crypto.randomUUID();
  const hash=await digest(JSON.stringify([uid,intent,proof]));
  await db.batch([
    sql('DELETE FROM write_intents WHERE expires<=?',now),
    sql('INSERT INTO write_intents(hash,expires) VALUES(?,?)',hash,now+120000)
  ]);
  return {proof};
}

export async function consume(req,sql,uid,path,key,raw){
  const proof=req.headers.get('x-csrf-token');
  if(!proof||proof.length!==36)fail(403,'請重新送出操作');
  const intent=await intentFor(req.method,path,key,raw);
  const hash=await digest(JSON.stringify([uid,intent,proof]));
  // Consume before executing. A retry gets a fresh proof and retains its idempotency key.
  const accepted=await sql('DELETE FROM write_intents WHERE hash=? AND expires>? RETURNING expires',hash,Date.now()).first();
  if(!accepted)fail(403,'操作驗證失敗，請重新送出');
}
