import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handle} from './service.js';

function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('drizzle/0000_curved_thunderball.sql','utf8'));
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
 const call=(path,method='GET',body,identity=user,source=origin,key=crypto.randomUUID())=>handle(new Request(origin+'/api/'+path,{method,body:JSON.stringify(body),headers:{origin:source,'Content-Type':'application/json','Idempotency-Key':key}}),adapter,email,identity);
 return {call,user,db};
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
