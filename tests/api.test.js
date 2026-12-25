import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import worker from '../api/index.js';

const origin='https://test.invalid';
const person={name:'Sample',student_number:'X1',email:'test@example.org'};
function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync('drizzle/0000_workspace.sql','utf8'));
  const DB={
    prepare(sql){
      const q=db.prepare(sql);
      let args=[];
      return {
        bind(...values){args=values;return this;},
        first:()=>q.get(...args),run:()=>q.run(...args),all:()=>q.all(...args)
      };
    },
    batch(statements){
      db.exec('BEGIN');
      try{
        const results=statements.map(q=>({results:q.all()}));
        db.exec('COMMIT');
        return results;
      }catch(e){db.exec('ROLLBACK');throw e;}
    }
  };
  const request=(path,method='GET',body,extra={})=>worker.fetch(new Request(origin+'/api/'+path,{
    method,body,headers:{origin,'content-type':'application/json','sec-fetch-site':'same-origin',
      'oai-authenticated-user-id':'user1','oai-authenticated-user-email':'920418jimmy@gmail.com',...extra}
  }),{DB});
  async function ticket(path,body,method='POST',key=crypto.randomUUID()){
    const raw=JSON.stringify(body);
    const hash=createHash('sha256').update(JSON.stringify([method,'/api/'+path,key,raw])).digest('hex');
    const {token}=await (await request('token','POST',JSON.stringify(hash))).json();
    return (value=raw,headers={})=>request(path,method,value,{'idempotency-key':key,'x-csrf-token':token,...headers});
  }
  const write=async(...args)=>(await (await ticket(...args))()).status;
  const read=async()=> (await request('workspace')).json();
  return {db,request,ticket,write,read};
}
test('missing identity, allowlist, binding, hidden logs, no-store',async()=>{
  const {request,db}=setup();
  const get=headers=>request('workspace','GET',undefined,headers);
  assert.equal((await get({'oai-authenticated-user-id':''})).status,401);
  assert.equal((await get({'oai-authenticated-user-email':person.email})).status,403);
  const res=await get({});
  assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal((await get({'oai-authenticated-user-id':'user2'})).status,403);
  assert.equal((await request('audit')).status,404);
  const logs=db.prepare('SELECT * FROM audit').all();
  assert.equal(logs.length,5);
  assert.doesNotMatch(JSON.stringify(logs),/@|user1/);
});
test('cross-site, missing, expired, altered and replayed tickets',async()=>{
  const {request,ticket,db,read}=setup();
  assert.equal((await request('token','POST','{}',{origin:'https://other.invalid'})).status,403);
  assert.equal((await request('annotators','POST','{}')).status,403);
  const send=await ticket('annotators',person);
  assert.equal((await send(undefined,{'sec-fetch-site':'cross-site'})).status,403);
  assert.equal((await send('{}')).status,403);
  assert.equal((await send()).status,403);
  const expired=await ticket('annotators',person);
  db.exec('UPDATE tickets SET until_ms=0');
  assert.equal((await expired()).status,403);
  const valid=await ticket('annotators',person);
  assert.equal((await valid()).status,200);
  assert.equal((await valid()).status,403);
  assert.equal((await read()).people.length,1);
});
test('validation and atomic payroll, retry, lock and reversal',async()=>{
  const {write,read}=setup();
  const key=crypto.randomUUID();
  for(let i=0;i<2;i++)assert.equal(await write('annotators',person,'POST',key),200);
  assert.equal(await write('annotators',{...person,enabled:'true'}),422);
  const task={batch:'X',rank:'001',quantity:3,deadline:'2030-02-28',started_at:'2025-01-01',annotator_id:'1'};
  assert.equal(await write('tasks',{...task,deadline:'2030-02-29'}),422);
  assert.equal(await write('tasks',task),200);
  assert.equal(await write('annotators/1',{version:'1'},'DELETE'),409);
  assert.equal(await write('tasks/2/transitions',{version:'1',status:'review',review_hours:2}),200);
  assert.equal(await write('tasks/2/transitions',{version:'2',status:'done'}),200);
  const pay={action:'pay',rate:'230',items:[{id:'2',version:'3'}]};
  assert.equal(await write('payroll',{...pay,items:[...pay.items,{id:'99',version:'1'}]}),409);
  assert.equal((await read()).tasks[0].paid_at,null);
  assert.equal(await write('payroll',pay),200);
  assert.equal(await write('tasks/2',{version:'4'},'DELETE'),409);
  assert.equal(await write('payroll',{action:'reverse',items:[{id:'2',version:'4'}]}),200);
  assert.equal(await write('tasks/2',{version:'5'},'DELETE'),200);
});
test('import preserves ids once and rejects invalid imports',async()=>{
  const {read,write}=setup();
  const now=new Date().toISOString();
  const data={tasks:[],people:[{...person,id:'87',created_at:now,updated_at:now,version:'8',enabled:true}]};
  assert.equal(await write('import',{...data,tasks:[{}]}),422);
  assert.equal(await write('import',data),200);
  assert.deepEqual((await read()).people,data.people);
  assert.equal(await write('import',data),409);
  assert.equal(await write('tasks',{rank:'000',batch:'X',quantity:0}),200);
  assert.equal((await read()).tasks[0].id,'88');
});
test('rate limit',async()=>{
  const {request,db}=setup();
  await request('workspace');
  db.exec('UPDATE limits SET hits=120');
  assert.equal((await request('workspace')).status,429);
});
test('two concurrent writes cannot overwrite a committed version',async()=>{
  const {write,ticket,read}=setup();
  await write('annotators',person);
  const send=await Promise.all(['one','two'].map(name=>ticket('annotators/1',{name,version:'1'},'PATCH')));
  const results=await Promise.all(send.map(fn=>fn()));
  assert.deepEqual(results.map(res=>res.status).sort(),[200,409]);
  assert.equal((await read()).people[0].version,'2');
});
