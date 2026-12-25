import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { mutate, updatePayroll, fail } from './store.js';

export function createApp({pool, verify, adminEmails, secureCookie=true, clientId='', loginRequired=true}) {
  const app=Fastify({bodyLimit:65536});
  const sessions=new Map();
  const streams=new Map();
  const ttl=8*3600*1000;
  const cookie=(value,seconds)=>'rvl_session='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secureCookie?'; Secure':'');
  let temporaryAdmin;
  if(!loginRequired)app.addHook('onReady',async()=>{
    const {rows:[admin]}=await pool.query(`
      INSERT INTO administrators(google_sub,display_name,email)
      VALUES ('rvl:temporary-access','免登入使用者','temporary-access@example.invalid')
      ON CONFLICT (google_sub) DO UPDATE SET display_name=excluded.display_name,email=excluded.email
      RETURNING id,display_name,email
    `);
    temporaryAdmin={...admin,temporary:true};
  });
  function startSession(admin,reply){
    const token=randomBytes(32).toString('hex');
    sessions.set(token,{admin,until:Date.now()+ttl});
    return reply.header('set-cookie',cookie(token,ttl/1000)).send(admin);
  }
  function closeSession(token){
    sessions.delete(token);
    for(const [stream,owner] of streams) if(owner===token) stream.end();
  }
  const timer=setInterval(()=>{
    for(const [token,data] of sessions) if(data.until<=Date.now()) closeSession(token);
    for(const stream of streams.keys()) stream.write(': heartbeat\n\n');
  },15000);
  timer.unref();
  app.addHook('preClose',async()=>{clearInterval(timer);for(const stream of streams.keys())stream.end();});
  app.setErrorHandler((error,request,reply)=>{
    let status=error.statusCode??500, message=error.message;
    if(error.code==='23505'){status=409;message='識別欄位重複';}
    else if(/^2[23]/.test(error.code??'')){status=422;message='欄位格式或資料條件不符';}
    reply.code(status).send({error:status>=500?'服務暫時無法處理請求':message,...error.details});
  });
  app.addHook('preHandler',async (request,reply)=>{
    if(request.routeOptions.config.publicAsset)return;
    reply.header('Cache-Control','no-store');
    const path=request.url.split('?')[0];
    if(path==='/api/health'||(request.method==='POST'&&path==='/api/session'))return;
    const token=request.headers.cookie?.match(/(?:^|;\s*)rvl_session=([a-f0-9]+)/)?.[1];
    const session=sessions.get(token);
    if(!session||session.until<=Date.now()){
      if(temporaryAdmin&&request.method==='GET'&&path==='/api/session')return;
      fail(401,'請登入');
    }
    request.admin=session.admin;request.token=token;
  });
  const publicRoute={config:{publicAsset:true}};
  app.get('/',publicRoute,async(_,reply)=>{
    try{
      const html=await readFile(new URL('../web/dist/index.html',import.meta.url));
      return reply.header('Cache-Control','no-cache').type('text/html; charset=utf-8').send(html);
    }catch(error){
      if(error.code==='ENOENT')fail(503,'請先執行 npm run build');
      throw error;
    }
  });
  app.get('/assets/:file',publicRoute,async(req,reply)=>{
    const file=req.params.file;
    if(!/^[a-zA-Z0-9_-]+\.(js|css)$/.test(file))fail(404,'找不到資源');
    const type=file.endsWith('.css')?'text/css':'application/javascript';
    try{
      const content=await readFile(new URL('../web/dist/assets/'+file,import.meta.url));
      return reply.header('Cache-Control','public, max-age=31536000, immutable').type(type+'; charset=utf-8').send(content);
    }catch(error){
      if(error.code==='ENOENT')fail(404,'找不到資源');
      throw error;
    }
  });
  app.get('/login-config',{config:{publicAsset:true}},async()=>({clientId}));
  app.get('/api/health',async()=>{await pool.query('SELECT 1');return {ok:true};});
  app.post('/api/session',async(req,reply)=>{
    if(temporaryAdmin)fail(403,'Google 登入目前已停用');
    if(typeof req.body?.credential!=='string')fail(400,'缺少 Google 憑證');
    const profile=await verify(req.body.credential);
    if(!profile?.email_verified||!profile.sub||!adminEmails.has(profile.email?.toLowerCase()))fail(403,'無管理員資格');
    const {rows:[admin]}=await pool.query('INSERT INTO administrators(google_sub,display_name,email) VALUES($1,$2,$3) ON CONFLICT (google_sub) DO UPDATE SET display_name=excluded.display_name,email=excluded.email RETURNING id,display_name,email',[profile.sub,profile.name||profile.email,profile.email]);
    return startSession(admin,reply);
  });
  app.get('/api/session',async(req,reply)=>req.admin??startSession(temporaryAdmin,reply));
  app.delete('/api/session',async(req,reply)=>{closeSession(req.token);return reply.header('set-cookie',cookie('',0)).code(204).send();});
  app.get('/api/events',async(req,reply)=>{
    reply.hijack();
    const stream=reply.raw;
    stream.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
    stream.write('event: ready\ndata: {}\n\n');
    streams.set(stream,req.token);stream.on('close',()=>streams.delete(stream));
  });
  app.post('/api/payroll',async(req,reply)=>{
    await updatePayroll(pool,req.body,req.admin.id);
    for(const stream of streams.keys())stream.write('event: change\ndata: {"entity":"tasks"}\n\n');
    return reply.code(204).send();
  });
  for(const table of ['tasks','annotators']){
    const base='/api/'+table;
    const returnFields=table==='tasks'?', last_activation.returned_on IS NOT NULL AS returned_from_review, last_activation.returned_on':'';
    const returnJoin=table==='tasks'?`
      LEFT JOIN LATERAL (
        SELECT CASE WHEN h.old_value->>'status' = 'review'
          THEN (h.changed_at AT TIME ZONE 'Asia/Taipei')::date END AS returned_on
        FROM change_history h
        WHERE r.status IN ('active','review') AND h.entity = 'tasks' AND h.record_id = r.id
          AND h.new_value->>'status' = 'active'
          AND h.old_value->>'status' IS DISTINCT FROM 'active'
        ORDER BY h.id DESC LIMIT 1
      ) last_activation ON true`:'';
    app.get(base,async()=> (await pool.query(
      'SELECT r.*, a.display_name AS updated_by_name'+returnFields+' FROM '+table+
      ' r JOIN administrators a ON a.id=r.updated_by'+returnJoin+' ORDER BY r.id'
    )).rows.map(row=>table==='annotators'
      ? {...row,is_administrator:adminEmails.has(row.email.trim().toLowerCase())}
      : row));
    app.get(base+'/:id',async req=>{
      const {rows}=await pool.query('SELECT * FROM '+table+' WHERE id=$1',[req.params.id]);
      if(!rows[0])fail(404,'找不到紀錄');return rows[0];
    });
    const write=transition=>async(req,reply)=>{
      if(table==='annotators' && typeof req.body?.email==='string' && adminEmails.has(req.body.email.trim().toLowerCase()))
        fail(422,'管理員登入帳號不能列為標註人員');
      const {record,replay}=await mutate(pool,table,req.params.id,transition,req.body,req.admin.id,req.headers['idempotency-key'],adminEmails);
      if(!replay){
        const event={entity:table,id:record.id,version:record.version};
        for(const stream of streams.keys())stream.write('id: '+[table,record.id,record.version].join('-')+'\nevent: change\ndata: '+JSON.stringify(event)+'\n\n');
      }
      return reply.code(req.params.id?200:201).send(record);
    };
    app.post(base,write(false));app.patch(base+'/:id',write(false));
    app.delete(base+'/:id',async(req,reply)=>{
      const version=req.body?.version;
      if(!/^[1-9][0-9]*$/.test(String(version)))fail(422,'請提供資料版本');
      try {
        const result=await pool.query(
          'WITH removed AS (DELETE FROM '+table+' WHERE id=$1 AND version=$2 '+(table==='tasks'?'AND paid_at IS NULL ':'')+'RETURNING *) '+
          'INSERT INTO change_history(entity,record_id,actor_id,changed_at,old_value,new_value) '+
          "SELECT $3,id,$4,clock_timestamp(),to_jsonb(removed),jsonb_build_object('deleted',true) FROM removed",
          [req.params.id,version,table,req.admin.id]);
        if(!result.rowCount)fail(409,'資料已更新、已移除或已核銷，請重新確認');
      } catch(error){
        if(error.code==='23503')fail(409,'仍有工作指派給這位人員，請先改派或停用人員。');
        throw error;
      }
      const event={entity:table,id:req.params.id,version:String(BigInt(version)+1n),deleted:true};
      for(const stream of streams.keys())stream.write('event: change\ndata: '+JSON.stringify(event)+'\n\n');
      return reply.code(204).send();
    });
    if(table==='tasks')app.post(base+'/:id/transitions',write(true));
  }
  app.get('/api/tasks/:id/history',async req=>{
    const {rows}=await pool.query("SELECT * FROM change_history WHERE entity='tasks' AND record_id=$1 ORDER BY id",[req.params.id]);
    if(!rows.length)fail(404,'找不到紀錄');return rows;
  });
  return app;
}
