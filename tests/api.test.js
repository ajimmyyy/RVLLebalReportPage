import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import worker from '../api/index.js';

const origin='https://test.invalid';
const person={name:'Sample',student_number:'X1',email:'test@example.org'};
function setup(env={ADMIN_EMAILS:'owner@example.org, SECOND@example.org \nthird@example.org'}){
  const db=new DatabaseSync(':memory:');
  for(const file of readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort())db.exec(readFileSync('drizzle/'+file,'utf8'));
  const files=new Map(),pending=[];
  const ctx={waitUntil:task=>pending.push(task)};
  const BUCKET={
    head:key=>files.get(key),
    get:key=>files.get(key),
    put(key,raw,meta){files.set(key,{key,...meta,uploaded:new Date(),text:async()=>raw});},
    list:()=>({objects:[...files.values()]}),
    delete:keys=>keys.forEach(key=>files.delete(key))
  };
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
      'oai-authenticated-user-id':'user1','oai-authenticated-user-email':'owner@example.org',...extra}
  }),{DB,BUCKET,...env},ctx);
  async function ticket(path,body,method='POST',key=crypto.randomUUID(),identity={}){
    const raw=JSON.stringify(body);
    const hash=createHash('sha256').update(JSON.stringify([method,'/api/'+path,key,raw])).digest('hex');
    const {token}=await (await request('token','POST',JSON.stringify(hash),identity)).json();
    return (value=raw,headers={})=>request(path,method,value,{'idempotency-key':key,'x-csrf-token':token,...identity,...headers});
  }
  const write=async(...args)=>(await (await ticket(...args))()).status;
  const read=async()=> (await request('workspace')).json();
  return {db,request,ticket,write,read,files,BUCKET,flush:()=>Promise.all(pending)};
}
test('admin access requires runtime configuration and excludes admins from annotators',async()=>{
  for(const env of [{},{ADMIN_EMAILS:' , '},{ADMIN_EMAILS:'other@example.org'}]){
    assert.equal((await setup(env).request('workspace')).status,403);
  }
  const {write}=setup();
  assert.equal(await write('annotators',{...person,email:'Third@example.org'}),422);
});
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
test('payroll rolls back with audit failure and can retry with the same key',async()=>{
  const {db,write,read}=setup();
  await write('annotators',person);
  await write('tasks',{batch:'T',rank:'001',quantity:2,annotator_id:'1',started_at:'2025-01-01',deadline:'2030-01-01'});
  await write('tasks/2/transitions',{status:'review',version:'1',review_hours:3});
  await write('tasks/2/transitions',{status:'done',version:'2'});
  const pay={action:'pay',items:[{id:'2',version:'3'}],rate:'125'};
  const key=crypto.randomUUID();
  db.exec("CREATE TRIGGER fail_log BEFORE INSERT ON audit WHEN NEW.operation='POST /api/payroll' AND NEW.status=200 BEGIN SELECT RAISE(ABORT,'audit offline'); END;");
  assert.equal(await write('payroll',pay,'POST',key),500);
  assert.equal((await read()).tasks[0].paid_at,null);
  assert.equal(db.prepare('SELECT count(*) n FROM receipts WHERE request_key=?').get(key).n,0);
  db.exec('DROP TRIGGER fail_log');
  assert.equal(await write('payroll',pay,'POST',key),200);
  assert.equal((await read()).tasks[0].paid_rate,'125');
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE operation='POST /api/payroll' AND status=200").get().n,1);
});
test('backup, restore, stale clients, rollback snapshot and integrity',async()=>{
  const {write,read,request,files,ticket,flush}=setup();
  await write('annotators',person);
  await flush();
  const [item]=await (await request('backups')).json();
  const get=async key=>request('backup','GET',undefined,{'x-backup-key':key});
  const data=await (await get(item.key)).json();
  assert.deepEqual(data.people,(await read()).people);
  await write('annotators/1',{version:'1',name:'changed'},'PATCH');
  const restore={data,revision:1,confirm:'RESTORE'};
  assert.equal(await write('restore',restore),409);
  restore.revision=2;
  assert.equal(await write('restore',restore),200);
  await flush();
  assert.deepEqual(await (await request('backup')).json(),data);
  const undo=(await (await request('backups')).json()).find(r=>r.type==='before-restore');
  assert.equal((await (await get(undo.key)).json()).people[0].name,'changed');
  const update={version:'1',name:'new'};
  assert.equal(await write('annotators/1',update,'PATCH'),409);
  const send=await ticket('annotators/1',update,'PATCH');
  assert.equal((await send(undefined,{'x-workspace-revision':'3'})).status,200);
  files.get(item.key).text=async()=>'{}';
  assert.equal((await get(item.key)).status,422);
  assert.equal((await get('../other')).status,404);
  assert.equal((await request('backup','GET',undefined,{'oai-authenticated-user-id':'other'})).status,403);
});
test('restore is blocked if there is no verified pre-restore snapshot',async()=>{
  const {write,read,BUCKET,flush}=setup();
  await write('annotators',person);
  await flush();
  BUCKET.get=async()=>null;
  assert.equal(await write('restore',{data:{tasks:[],people:[]},revision:1,confirm:'RESTORE'}),503);
  assert.equal((await read()).people.length,1);
});
test('restore chunks large row sets within one transaction',async()=>{
  const {write,read}=setup();
  const now=new Date().toISOString();
  const people=Array.from({length:6200},(_,i)=>({...person,id:String(i+1),student_number:String(i),name:'測'.repeat(40),version:'1',enabled:true,created_at:now,updated_at:now}));
  assert.ok(Buffer.byteLength(JSON.stringify(people))>1500000);
  assert.equal(await write('restore',{revision:0,confirm:'RESTORE',data:{people,tasks:[]}}),200);
  assert.equal((await read()).people.length,people.length);
});
test('legacy PostgreSQL export round trip with returned task and paid time entries',async()=>{
  const sample=JSON.parse(readFileSync('tests/legacy-synthetic.json','utf8'));
  const {write,read,request}=setup();
  assert.equal(await write('import',sample),200);
  const snapshot=await (await request('backup')).json();
  assert.deepEqual(snapshot,sample);
  const state=await read();
  assert.equal(state.tasks[1].returned_from_review,true);
  assert.equal(state.tasks[0].paid_rate,'200.30');
  assert.equal(state.tasks[0].total_hours*60,90);
  const fresh=setup();
  assert.equal(await fresh.write('restore',{revision:0,confirm:'RESTORE',data:snapshot}),200);
  assert.deepEqual(await (await fresh.request('backup')).json(),sample);
});
for(const email of ['second@example.org','third@example.org'])
test(`admin ${email} binds independently, shares records and cannot exchange tickets`,async()=>{
  const {request,ticket,read}=setup();
  await read();
  const second={'oai-authenticated-user-id':'user2','oai-authenticated-user-email':email};
  assert.equal((await request('workspace','GET',undefined,second)).status,200);
  const send=await ticket('annotators',person,'POST',crypto.randomUUID(),second);
  assert.equal((await send(undefined,{'oai-authenticated-user-id':'user1','oai-authenticated-user-email':'owner@example.org'})).status,403);
  assert.equal((await send()).status,200);
  assert.equal((await read()).people.length,1);
  assert.equal((await request('workspace','GET',undefined,{...second,'oai-authenticated-user-id':'user3'})).status,403);
});

test('assignment dates follow the current annotator and survive review returns',async()=>{
  const {write,read}=setup();
  const old='2025-12-12', deadline='2099-12-31';
  const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
  const start=async()=>(await read()).tasks[0].started_at;
  assert.equal(await write('annotators',person),200);
  assert.equal(await write('annotators',{...person,student_number:'X2',name:'New'}),200);
  // Older backlog records may still contain a previous assignment date.
  assert.equal(await write('tasks',{batch:'X',rank:'001',quantity:1,started_at:old}),200);
  assert.equal(await write('tasks/3/transitions',{version:'1',status:'active',annotator_id:'2',deadline}),200);
  assert.equal(await start(),today());
  assert.equal(await write('tasks/3',{version:'2',started_at:old},'PATCH'),200);
  assert.equal(await write('tasks/3/transitions',{version:'3',status:'review'}),200);
  assert.equal(await write('tasks/3/transitions',{version:'4',status:'active'}),200);
  assert.equal(await start(),old);
  assert.equal(await write('tasks/3',{version:'5',annotator_id:'1'},'PATCH'),200);
  assert.equal(await start(),today());
  assert.equal(await write('tasks/3/transitions',{version:'6',status:'backlog'}),200);
  assert.equal(await start(),null);
  assert.equal(await write('tasks/3',{version:'7',annotator_id:'2',deadline,started_at:old},'PATCH'),200);
  assert.equal(await start(),old);
});
