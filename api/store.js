import { createHash } from 'node:crypto';
import pg from 'pg';

// A PostgreSQL DATE represents a calendar day, including in JSON responses.
pg.types.setTypeParser(1082, value => value);

export function fail(statusCode, message, details = {}) {
  throw Object.assign(new Error(message), {statusCode, details});
}

const timeEntryFields = new Set(['review_time_entries','total_time_entries']);
const taskFields = new Set([
  ...'batch rank quantity annotator_id deadline started_at completed_at check_status check_result total_hours review_hours'.split(' '),
  ...timeEntryFields,
]);
const personFields = new Set(['name','student_number','email','enabled']);
const moves = { backlog:['active'], active:['review','backlog'], review:['done','active'], done:['review'] };
const todayInTaipei = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});

function validTimeEntries(value) {
  if(!Array.isArray(value))return false;
  const ids=new Set();
  let total=0;
  const validPart=part=>typeof part==='string'&&/^\d*$/.test(part)&&Number.isSafeInteger(Number(part));
  for(const row of value){
    if(!row||!Number.isSafeInteger(row.id)||row.id<0||ids.has(row.id)||
      !validPart(row.hours)||!validPart(row.minutes)||Number(row.minutes)>59)return false;
    ids.add(row.id);
    total+=Number(row.hours)*60+Number(row.minutes);
  }
  return Number.isSafeInteger(total);
}

function validate(fields, task) {
  if (fields.deadline != null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.deadline)) fail(422,'Deadline 請填 YYYY-MM-DD 日期');
  if (fields.started_at != null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.started_at)) fail(422,'開始標註日期請填 YYYY-MM-DD');
  if (fields.completed_at != null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.completed_at)) fail(422,'完成日期請填 YYYY-MM-DD');
  for (const [key, value] of Object.entries(fields)) {
    if (['quantity','total_hours','review_hours'].includes(key)) {
      if (value === null && key !== 'quantity') continue;
      if (!Number.isFinite(value) || value < 0 || (key === 'quantity' && !Number.isInteger(value))) fail(422,'數量或工時無效');
    } else if(timeEntryFields.has(key)){
      if(!validTimeEntries(value))fail(422,'時間計算機明細無效');
    } else if (key==='enabled') {
      if (typeof value !== 'boolean') fail(422,'旗標須為布林值');
    } else if (key === 'annotator_id') {
      if (value !== null && !/^[1-9][0-9]*$/.test(String(value))) fail(422,'人員 ID 無效');
    } else if (value !== null && typeof value !== 'string') fail(422,'欄位須為文字');
  }
  if ('rank' in fields && !/^[0-9]{3}$/.test(fields.rank)) fail(422,'rank 必須為三位數');
  if (!task && 'email' in fields && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail(422,'郵件格式錯誤');
}

export async function mutate(pool, table, id, transition, body, actor, key, adminEmails = new Set()) {
  const task = table === 'tasks';
  const allowed = task ? taskFields : personFields;
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'請提供 JSON 物件');
  const {version, reason, status, ...fields} = body;
  if (reason !== undefined && typeof reason !== 'string') fail(422,'原因須為文字');
  if ((!transition && status !== undefined) || Object.keys(fields).some(k=>!allowed.has(k))) fail(422,'含有不可修改的欄位');
  if (id && !/^[1-9][0-9]*$/.test(String(version))) fail(422,'必須提供讀取時的 version');
  if (id && !transition && !Object.keys(fields).length) fail(422,'請提供修改欄位');
  validate(fields,task);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (key) {
      if (typeof key !== 'string' || key.length>200) fail(400,'Idempotency-Key 無效');
      const fingerprint=createHash('sha256').update(JSON.stringify([table,id,transition,body])).digest('hex');
      await client.query('INSERT INTO api_requests(actor_id,request_key,fingerprint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[actor,key,fingerprint]);
      const {rows:[entry]}=await client.query('SELECT * FROM api_requests WHERE actor_id=$1 AND request_key=$2 FOR UPDATE',[actor,key]);
      if(entry.fingerprint!==fingerprint) fail(409,'請求識別碼已用於其他操作');
      if(entry.response){await client.query('COMMIT');return {record:entry.response,replay:true};}
    }
    await client.query("SELECT set_config('rvl.actor_id',$1,true),set_config('rvl.reason',$2,true)",[actor,reason??'']);
    let previous;
    if(id){
      const result=await client.query('SELECT * FROM '+table+' WHERE id=$1 FOR UPDATE',[id]);
      previous=result.rows[0];
      if(task && previous?.paid_at) fail(409,'資料已核銷，請先至薪資核銷撤銷後再修改');
      if(!previous) fail(404,'找不到紀錄');
      if(String(version)!==previous.version) fail(409,'資料已修改',{currentVersion:previous.version});
    }
    if(task){
      const from=previous?.status??'backlog';
      let to=from;
      if(transition){
        if(!moves[from].includes(status)) fail(422,'無效的狀態轉換');
        to=status;
      } else if(from==='backlog' && fields.annotator_id) to='active';
      if(('review_hours' in fields||'review_time_entries' in fields)&&to!=='review') fail(422,'僅檢查中的工作可修改階段用時');
      if(to!==from) fields.status=to;
      if(fields.check_status && fields.check_status!=='完成檢查')fields.check_result=null;
      if(to==='active' && !(fields.started_at??previous?.started_at)) fields.started_at=todayInTaipei();
      if(to==='backlog' && from==='active') Object.assign(fields,{annotator_id:null,deadline:null});
      if(to==='review' && from==='active') Object.assign(fields,{check_status:'未檢查',check_result:null});
      if(to==='done' && from!=='done'){
        if(!('total_hours' in fields)&&previous.review_hours!=null)fields.total_hours=previous.review_hours;
        if(!('total_time_entries' in fields)&&(previous.review_hours!=null||previous.review_time_entries.length)){
          fields.total_time_entries=previous.review_time_entries;
        }
        fields.completed_at??=todayInTaipei();
        Object.assign(fields,{check_status:'ITRI檢查',check_result:null});
      }
      if(from==='done' && to!=='done') fields.completed_at=null;
      if(fields.annotator_id && String(fields.annotator_id)!==previous?.annotator_id){
        const result=await client.query('SELECT enabled,email FROM annotators WHERE id=$1 FOR SHARE',[fields.annotator_id]);
        if(!result.rows[0]?.enabled) fail(422,'請選擇啟用中的人員');
        if(adminEmails.has(result.rows[0].email.trim().toLowerCase())) fail(422,'管理員登入帳號不能接受標註指派');
      }
    }
    const names=Object.keys(fields), values=names.map(key=>timeEntryFields.has(key)?JSON.stringify(fields[key]):fields[key]);
    if(!names.length) fail(422,'缺少必填欄位');
    const params=names.map((_,i)=>'$'+(i+1));
    const sql=id?'UPDATE '+table+' SET '+names.map((k,i)=>k+'='+params[i]).join(',')+' WHERE id=$'+(values.length+1):
      'INSERT INTO '+table+' ('+names.join(',')+') VALUES ('+params.join(',')+')';
    const {rows:[record]}=await client.query(sql+' RETURNING *',id?[...values,id]:values);
    if(key)await client.query('UPDATE api_requests SET response=$3 WHERE actor_id=$1 AND request_key=$2',[actor,key,record]);
    await client.query('COMMIT');
    return {record,replay:false};
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}

export async function updatePayroll(pool, body, actor) {
  const {action, items, rate} = body ?? {};
  const pay = action === 'pay';
  if (!pay && action !== 'reverse') fail(422,'核銷操作無效');
  if (pay && (typeof rate !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(rate) || Number(rate)<=0))
    fail(422,'請輸入正時薪，最多兩位小數');
  const validId = value => typeof value==='string' && /^[1-9]\d{0,18}$/.test(value);
  if (!Array.isArray(items) || !items.length || items.some(row=>!validId(row?.id)||!validId(row.version))
      || new Set(items.map(row=>row.id)).size!==items.length) fail(422,'請選擇有效且不重複的資料');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('rvl.actor_id',$1,true),set_config('rvl.reason',$2,true)",
      [actor,pay?'薪資核銷':'撤銷核銷']);
    const {rows} = await client.query(
      'SELECT id,version,paid_at FROM tasks WHERE id=ANY($1::bigint[]) AND status=\'done\' AND total_hours>0 ORDER BY id FOR UPDATE',
      [items.map(row=>row.id)]);
    const versions = new Map(items.map(row=>[row.id,row.version]));
    if (rows.length !== items.length || rows.some(row=>row.version!==versions.get(row.id) || Boolean(row.paid_at)===pay))
      fail(409,'資料或核銷狀態已變更，請重新勾選');
    await client.query(`UPDATE tasks SET paid_rate=$1, paid_at=CASE WHEN $1::numeric IS NULL THEN NULL ELSE now() END
      WHERE id=ANY($2::bigint[])`,[pay?rate:null,rows.map(row=>row.id)]);
    await client.query('COMMIT');
  } catch(error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {client.release();}
}
