import {intentFor} from '../lib/request-proof.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from './service.js';

function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('drizzle/0000_curved_thunderball.sql','utf8'));
 db.exec(readFileSync('drizzle/0001_flat_argent.sql','utf8'));
 const adapter={
  prepare(query){
   const stmt=db.prepare(query);
   return {bind(...args){return {run:()=>stmt.run(...args),first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)})}},all:()=>({results:stmt.all()})};
  },
  batch(statements){
   db.exec('BEGIN');
   try{const result=statements.map(s=>s.all());db.exec('COMMIT');return result}
   catch(error){db.exec('ROLLBACK');throw error}
  }
 };
 const email='admin@example.org',user={userId:'unique',email},origin='https://sample.invalid';
 let actor='';
 const send=(path,method='GET',body,headers={},identity=user)=>handle(new Request(origin+'/api/'+path,{
   method,body:method==='POST'&&body===undefined?'':JSON.stringify(body),headers:{origin,'Content-Type':'application/json','X-RVL-Client':'workspace','X-RVL-Actor':actor,...headers}
 }),adapter,email+',second@example.org',identity);
 async function ticket(path,method,body,key){
   const intent=await intentFor(method,'/api/'+path,key,JSON.stringify(body));
   const r=await send('intent','POST',undefined,{'X-RVL-Intent':intent});
   assert.equal(r.status,200);
   return {'X-CSRF-Token':(await r.json()).proof,'Idempotency-Key':key};
 }
 async function call(path,method='GET',body,identity=user,source=origin,key=crypto.randomUUID()){
   const headers=method==='GET'?{}:await ticket(path,method,body,key);
   const r=await send(path,method,body,{...headers,origin:source},identity);
   if(path==='session'&&r.ok)actor=(await r.clone().json()).id;
   return r;
 }
 return {call,user,db,send,ticket};
}
test('access, account pinning, cross-origin and audit privacy',async()=>{
 const {call,user,db}=fixture();
 for(const path of ['tasks','annotators','audit','session']){
  assert.equal((await call(path,'GET',undefined,null)).status,401);
  assert.equal((await call(path,'GET',undefined,{...user,email:'x@example.org'})).status,403);
 }
 assert.equal((await call('session')).status,200);
 assert.equal((await call('tasks','GET',undefined,{...user,userId:'new'})).status,403);
 assert.equal((await call('tasks','POST',{},user,'https://other.invalid')).status,403);
 assert.equal((await call('audit')).status,404);
 const logs=db.prepare('SELECT * FROM audit').all();
 assert.ok(logs.some(row=>row.code===403));
 assert.doesNotMatch(JSON.stringify(logs),/@|unique/);
 db.close();
});
test('workflow, retries, version conflicts, payroll rollback and reversal',async()=>{
 const {call,db}=fixture();
 await call('session');
 const person={name:'Test',student_number:'S12345',email:'person@example.org'};
 for(let i=0;i<2;i++)assert.equal((await call('annotators','POST',person,undefined,undefined,'retry-0001')).status,200);
 assert.equal((await (await call('annotators')).json()).length,1);
 assert.equal((await call('tasks','POST',{batch:'B',rank:'001',quantity:1,annotator_id:'1',started_at:'2025-01-01',deadline:'2030-01-01'})).status,200);
 assert.equal((await call('tasks/2/transitions','POST',{version:'1',status:'review'})).status,200);
 assert.equal((await call('tasks/2','PATCH',{version:'1',quantity:2})).status,409);
 assert.equal((await call('tasks/2/transitions','POST',{version:'2',status:'done',total_hours:3})).status,200);
 const pay={action:'pay',rate:'321.45',items:[{id:'2',version:'3'}]};
 assert.equal((await call('payroll','POST',{...pay,items:[...pay.items,{id:'999',version:'2'}]})).status,409);
 assert.equal((await (await call('tasks')).json())[0].paid_at,null);
 assert.equal((await call('payroll','POST',pay)).status,200);
 assert.equal((await call('tasks/2','DELETE',{version:'4'})).status,409);
 assert.equal((await call('payroll','POST',{action:'reverse',items:[{id:'2',version:'4'}]})).status,200);
 assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM audit').all()),/S12345|321\.45|person@/);
 db.close();
});
test('proof binds account, key, method, path and body, expires and is single use',async()=>{
 const {call,send,ticket,db}=fixture();
 await call('session');
 const body={name:'A',student_number:'A1',email:'a@example.org'};
 const write=(h,b=body)=>send('annotators','POST',b,h);
 const key=crypto.randomUUID();
 const h=await ticket('annotators','POST',body,key);
 assert.equal((await write({'Idempotency-Key':key})).status,403);
 assert.equal((await write({...h,'Idempotency-Key':crypto.randomUUID()})).status,403);
 assert.equal((await write(h,{...body,name:'B'})).status,403);
 assert.equal((await send('tasks','POST',body,h)).status,403);
 const wrongMethod=await ticket('annotators','PATCH',body,key);
 assert.equal((await write(wrongMethod)).status,403);
 const other={userId:'second',email:'second@example.org'};
 await call('session','GET',undefined,other);
 assert.equal((await send('annotators','POST',body,h,other)).status,403);
 await call('session');
 assert.equal((await write(h)).status,200);
 assert.equal((await write(h)).status,403);
 const stale=await ticket('annotators','POST',body,key);
 db.exec('UPDATE write_intents SET expires=0');
 assert.equal((await write(stale)).status,403);
 assert.equal((await call('annotators')).status,200);
 assert.equal(db.prepare('select count(*) n from records').get().n,1);
 assert.doesNotMatch(JSON.stringify(db.prepare('select * from audit').all()),new RegExp(h['X-CSRF-Token']));
 db.close();
});
test('same-origin browser requests only, content limits, hidden audit',async()=>{
 const {call,send,db}=fixture();
 await call('session');
 for(const headers of [{'Sec-Fetch-Site':'cross-site'},{'X-RVL-Client':''},{'X-RVL-Actor':'wrong'},{origin:'https://other.invalid'}]){
   assert.equal((await send('tasks','GET',undefined,headers)).status,403);
 }
 assert.equal((await send('intent','POST',undefined,{'X-RVL-Intent':'a'.repeat(64),origin:'https://other.invalid'})).status,403);
 assert.equal((await call('tasks','POST',{batch:'x'.repeat(101),quantity:1,rank:'001'})).status,422);
 assert.equal((await call('tasks','POST',{batch:'x'.repeat(66500)})).status,413);
 assert.equal((await call('audit')).status,404);
 assert.equal((await call('tasks')).headers.get('cache-control'),'private, no-store');
 db.close();
});
test('sensitive quota independent from reads and other admins, resets next minute',async()=>{
 const {call,send,db}=fixture();
 await call('session');
 for(let n=0;n<15;n++)assert.equal((await send('payroll','POST',{})).status,400);
 const limited=await send('tasks/1','DELETE',{});
 assert.equal(limited.status,429);
 assert.ok(Number(limited.headers.get('retry-after'))>0);
 assert.equal((await call('tasks')).status,200);
 const other={userId:'second',email:'second@example.org'};
 await call('session','GET',undefined,other);
 assert.equal((await send('payroll','POST',{}, {},other)).status,400);
 await call('session');
 db.exec('UPDATE request_limits SET minute=minute-1');
 assert.equal((await send('payroll','POST',{})).status,400);
 db.close();
});
