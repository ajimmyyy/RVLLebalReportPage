import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../api/app.js';
import { fail } from '../api/store.js';

test('HTTP API against isolated PostgreSQL schema',async t=>{
  const schema='test_'+randomUUID().replaceAll('-','');
  const owner=new pg.Pool(), pool=new pg.Pool({options:'-c search_path='+schema});
  await owner.query('CREATE SCHEMA '+schema);
  const emails=['a','b','c'].map(n=>n+'@example.test');
  const app=createApp({pool,secureCookie:false,adminEmails:new Set(emails),verify:async id=>{
    if(id==='invalid')fail(401,'invalid credential');
    return {sub:id,email:id,email_verified:true,name:id};
  }});
  t.after(async()=>{await app.close();await pool.end();await owner.query('DROP SCHEMA '+schema+' CASCADE');await owner.end();});
  for(const file of ['001_initial.sql','002_api_requests.sql','003_deadline_date.sql','004_review_states.sql','005_completion_date.sql','006_completion_itri.sql'])await pool.query(await readFile(new URL('../db/'+file,import.meta.url),'utf8'));
  const {rows:[legacy]}=await pool.query(`
    WITH actor AS (
      INSERT INTO administrators(google_sub,display_name,email)
      VALUES ('legacy','Legacy','legacy@example.test') RETURNING id
    ), context AS (
      SELECT set_config('rvl.actor_id',id::text,true) FROM actor
    )
    INSERT INTO tasks(batch,rank,quantity,started_at)
    SELECT 'legacy','001',1,'2026-12-11T17:30:00Z'::timestamptz FROM context RETURNING id
  `);
  await pool.query(await readFile(new URL('../db/007_start_date.sql',import.meta.url),'utf8'));
  const {rows:[migrated]}=await pool.query('SELECT started_at FROM tasks WHERE id=$1',[legacy.id]);
  assert.equal(migrated.started_at,'2026-12-12');
  await pool.query('DELETE FROM tasks WHERE id=$1',[legacy.id]);
  const url=await app.listen({port:0,host:'127.0.0.1'});
  const call=(method,path,body,cookie,key)=>fetch(url+'/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{cookie}:{}),...(key?{'Idempotency-Key':key}:{})},body:body?JSON.stringify(body):undefined});
  async function expect(code,...args){
    const response=await call(...args);
    const value=response.status===204?null:await response.json();
    assert.equal(response.status,code,JSON.stringify(value));return value;
  }
  await expect(200,'GET','health');
  await expect(401,'GET','tasks');
  for(const path of ['annotators','annotators/1','tasks/1','tasks/1/history','events','session']){
    const response=await call('GET',path);
    assert.equal(response.status,401);
    assert.equal(response.headers.get('cache-control'),'no-store');
  }
  await expect(401,'POST','session',{credential:'invalid'});
  await expect(403,'POST','session',{credential:'unlisted'});
  const cookies=[];
  for(const email of emails){
    const login=await call('POST','session',{credential:email});
    assert.equal(login.status,200);cookies.push(login.headers.get('set-cookie').split(';')[0]);
  }
  const [a,b,c]=cookies;
  assert.equal((await call('GET','session',null,a)).headers.get('cache-control'),'no-store');
  const admin=await expect(200,'GET','session',null,a);
  const aborters=[];
  try {
    const readers=await Promise.all(cookies.map(async cookie=>{
      const controller=new AbortController();aborters.push(controller);
      const response=await fetch(url+'/api/events',{headers:{cookie},signal:controller.signal});
      assert.equal(response.headers.get('cache-control'),'no-store');
      const reader=response.body.getReader();assert.match(Buffer.from((await reader.read()).value).toString(),/event: ready/);return reader;
    }));
    const person={name:'測試',student_number:'0001',email:'worker@example.test'};
    await expect(422,'POST','annotators',{...person,email:emails[0].toUpperCase()},a);
    const p=await expect(201,'POST','annotators',person,a,'create-person');
    await Promise.all(readers.map(async reader=>{
      const chunk=await Promise.race([reader.read(),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('SSE timeout')),2500);timer.unref();})]);
      assert.match(Buffer.from(chunk.value).toString(),/"entity":"annotators"/);
    }));
    assert.deepEqual(await expect(201,'POST','annotators',person,a,'create-person'),p);
    await expect(409,'POST','annotators',{...person,name:'other'},a,'create-person');
    await expect(200,'GET','annotators/'+p.id,null,c);
    assert.equal((await expect(200,'GET','annotators',null,b)).length,1);
    const updates=await Promise.all([b,c].map(cookie=>call('PATCH','annotators/'+p.id,{version:p.version,name:'更新'},cookie)));
    assert.deepEqual(updates.map(r=>r.status).sort(),[200,409]);
    const data={batch:'批次',rank:'001',quantity:3};
    const task=await expect(201,'POST','tasks',data,a);
    const path='tasks/'+task.id, move=path+'/transitions';
    await expect(409,'POST','tasks',data,a);
    await expect(422,'POST','tasks',{...data,rank:'1'},a);
    await expect(422,'PATCH',path,{version:1,status:'done'},a);
    await expect(422,'POST',move,{version:1,status:'active',annotator_id:p.id},b);
    assert.equal((await expect(200,'GET',path+'/history',null,c)).length,1);
    const assigned=await expect(200,'PATCH',path,{version:1,annotator_id:p.id,deadline:'2099-01-01'},b);
    assert.equal(assigned.status,'active');assert.equal(assigned.created_at,task.created_at);
    assert.equal(assigned.started_at,new Date(assigned.updated_at).toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'}));
    await expect(422,'PATCH',path,{version:2,started_at:'2026-12-11T17:30:00Z'},a);
    await expect(422,'PATCH',path,{version:2,started_at:'2099-01-02'},a);
    assert.equal((await expect(200,'GET','tasks',null,a))[0].returned_from_review,false);
    await expect(409,'PATCH',path,{version:1,quantity:5},a);
    await expect(422,'POST',move,{version:2,status:'done'},b);
    await expect(200,'POST',move,{version:2,status:'review'},b);
    assert.equal(assigned.deadline,'2099-01-01');
    await expect(422,'PATCH',path,{version:3,check_status:'完成檢查'},a);
    const finish={version:3,status:'done'};
    await expect(422,'POST',move,finish,a);
    const done=await expect(200,'POST',move,{...finish,total_hours:2},a,'finish');
    assert.match(done.completed_at,/^\d{4}-\d{2}-\d{2}$/);assert.ok(!('annotation_hours' in done));assert.equal(done.status,'done');assert.equal(done.check_status,'ITRI檢查');assert.equal(done.check_result,null);assert.equal(done.updated_by,admin.id);assert.equal(done.quantity,3);
    await expect(200,'POST',move,{...finish,total_hours:2},a,'finish');
    assert.equal((await expect(200,'GET',path+'/history',null,b)).length,4);
    assert.equal((await expect(200,'GET','tasks',null,a)).length,1);
    await expect(200,'POST',move,{version:4,status:'review'},c);
    const reopened=await expect(200,'POST',move,{version:5,status:'active'},b);
    assert.equal(reopened.completed_at,null);
    const revised=await expect(200,'PATCH',path,{version:reopened.version,deadline:'2099-02-01',started_at:'2020-12-01'},a);
    assert.equal(revised.started_at,'2020-12-01');
    assert.equal((await expect(200,'GET','tasks',null,a))[0].returned_from_review,true);
    const withdrawn=await expect(200,'POST',move,{version:7,status:'backlog',reason:'重新指派'},a);
    assert.equal(withdrawn.annotator_id,null);
    assert.equal(withdrawn.deadline,null);
    await expect(200,'PATCH','annotators/'+p.id,{version:2,enabled:false},a);
    await expect(422,'PATCH',path,{version:8,annotator_id:p.id,deadline:'2099-02-01'},b);
    const replacement=await expect(201,'POST','annotators',{...person,student_number:'0002'},b);
    await expect(200,'PATCH',path,{version:8,annotator_id:replacement.id,deadline:'2099-02-01'},a);
    const extra={...data,rank:'002',annotator_id:replacement.id,deadline:'2099-02-01'};
    const retries=await Promise.all([1,2].map(()=>expect(201,'POST','tasks',extra,a,'retry-create')));
    assert.equal(retries[0].id,retries[1].id);
    const reassigned=await expect(200,'GET','tasks',null,c);
    assert.equal(reassigned.length,2);
    assert.ok(reassigned.every(row=>row.status==='active'&&row.returned_from_review===false));
    await expect(404,'GET','tasks/99999',null,c);
    await expect(409,'DELETE','annotators/'+replacement.id,{version:replacement.version},a);
    await expect(409,'DELETE',path,{version:1},b);
    await expect(204,'DELETE',path,{version:9},b);
    await expect(404,'GET',path,null,a);
    assert.equal((await expect(200,'GET',path+'/history',null,a)).at(-1).new_value.deleted,true);
    await expect(204,'DELETE','annotators/'+p.id,{version:3},b);
    await expect(404,'GET','annotators/'+p.id,null,a);
    await expect(204,'DELETE','session',undefined,c);
    await expect(401,'GET','session',null,c);
  }finally{for(const controller of aborters)controller.abort();}

  await t.test('temporary access creates a session and records the actor',async t=>{
    const temporaryApp=createApp({pool,adminEmails:new Set(emails),secureCookie:false,loginRequired:false});
    t.after(()=>temporaryApp.close());

    const session=await temporaryApp.inject('/api/session');
    assert.equal(session.statusCode,200);
    assert.equal(session.headers['cache-control'],'no-store');
    const actor=session.json();
    assert.equal(actor.temporary,true);
    const cookie=session.headers['set-cookie'].split(';')[0];
    const anotherSession=await temporaryApp.inject('/api/session');
    assert.equal(anotherSession.json().id,actor.id);
    assert.notEqual(anotherSession.headers['set-cookie'].split(';')[0],cookie);
    assert.equal((await temporaryApp.inject('/api/tasks')).statusCode,401);

    const created=await temporaryApp.inject({method:'POST',url:'/api/tasks',headers:{cookie},payload:{batch:'免登入測試',rank:'001',quantity:1}});
    assert.equal(created.statusCode,201);
    const task=created.json();
    const history=await temporaryApp.inject({url:`/api/tasks/${task.id}/history`,headers:{cookie}});
    assert.equal(history.json()[0].actor_id,actor.id);
    assert.equal((await call('GET','session',null,cookie)).status,401);
  });
});
