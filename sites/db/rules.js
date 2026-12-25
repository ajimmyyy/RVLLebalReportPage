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
    if(!row||Object.keys(row).some(k=>!['id','hours','minutes'].includes(k))||!Number.isSafeInteger(row.id)||row.id<0||ids.has(row.id)||
      !validPart(row.hours)||!validPart(row.minutes)||Number(row.minutes)>59)return false;
    ids.add(row.id);
    total+=Number(row.hours)*60+Number(row.minutes);
  }
  return Number.isSafeInteger(total);
}

function validate(fields, task) {
  for(const [key,max] of Object.entries({name:40,student_number:40,email:150,batch:100})){
    if(key in fields&&(typeof fields[key]!=='string'||fields[key].length>max||/[\x00-\x1f\x7f]/.test(fields[key])))fail(422,'文字欄位格式或長度無效');
  }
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
      if (value !== null && typeof value !== "string") fail(422,"人員 ID 無效");
      if (value !== null && !/^[1-9][0-9]*$/.test(String(value))) fail(422,'人員 ID 無效');
    } else if (value !== null && typeof value !== 'string') fail(422,'欄位須為文字');
  }
  if ('rank' in fields && !/^[0-9]{3}$/.test(fields.rank)) fail(422,'rank 必須為三位數');
  if (!task && 'email' in fields && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) fail(422,'郵件格式錯誤');
}


const defaults={status:'backlog',annotator_id:null,started_at:null,deadline:null,completed_at:null,
  check_status:'未檢查',check_result:null,review_hours:null,total_hours:null,paid_at:null,paid_rate:null,
  review_time_entries:[],total_time_entries:[],returned_on:null,returned_from_review:false};
export function change(table,id,transition,body,rows,admins,newId,now){
  const task = table === 'tasks';
  const allowed = task ? taskFields : personFields;
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'請提供 JSON 物件');
  const {version, reason, status, ...fields} = body;
  if (reason !== undefined && (typeof reason !== 'string'||reason.length>200)) fail(422,'原因須為文字');
  if ((!transition && status !== undefined) || Object.keys(fields).some(k=>!allowed.has(k))) fail(422,'含有不可修改的欄位');
  if (id && !/^[1-9][0-9]*$/.test(String(version))) fail(422,'必須提供讀取時的 version');
  if (id && !transition && !Object.keys(fields).length) fail(422,'請提供修改欄位');
  validate(fields,task);

  const previous=rows.get(table+'/'+id);
  if(id&&(!previous||previous.version!==version||previous.paid_at))fail(409,'資料已異動或核銷');
  if(!Object.keys(fields).length&&!transition)fail(422,'缺少欄位');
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

      if(to==='active'&&from!=='active')Object.assign(fields,{returned_from_review:from==='review',returned_on:from==='review'?todayInTaipei():null});
      if(['done','backlog'].includes(to))Object.assign(fields,{returned_from_review:false,returned_on:null});
  }
  const r={...(previous??(task?defaults:{enabled:true})),...fields,id:id||newId,created_at:previous?.created_at??now};
  const others=[...rows.entries()].filter(([k,v])=>k.startsWith(table+'/')&&v.id!==r.id).map(([,v])=>v);
  if(!task){
    if(!r.name?.trim()||!r.student_number?.trim()||!r.email||admins.has(r.email.trim().toLowerCase()))fail(422,'請確認人員資料，管理員不可兼任標註人員');
    if(others.some(x=>x.student_number===r.student_number))fail(409,'學號重複');
  }else{
    if(!r.batch?.trim()||r.batch.trim()!==r.batch||!r.rank||!Number.isSafeInteger(r.quantity))fail(422,'請確認批次、編號與數量');
    if(others.some(x=>x.batch===r.batch&&x.rank===r.rank))fail(409,'批次與編號重複');
    const person=rows.get('annotators/'+r.annotator_id);
    if((r.status==='backlog')!==(r.annotator_id===null)||
      (r.annotator_id!==null&&(!person||admins.has(person.email.toLowerCase())||(!person.enabled&&previous?.annotator_id!==r.annotator_id))))fail(422,'請選擇有效人員');
    if([r.started_at,r.deadline,r.completed_at].some(d=>d!==null&&(!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d))||
      (r.status!=='backlog'&&(!r.started_at||!r.deadline))||(r.started_at&&((r.deadline&&r.deadline<r.started_at)||(r.completed_at&&r.completed_at<r.started_at)))||
      (r.status==='done')!==(r.completed_at!==null))fail(422,'請確認工作日期');
    if(!['未檢查','完成檢查','ITRI檢查'].includes(r.check_status)||
      (r.check_status==='完成檢查'?!['通過','輕','中','重'].includes(r.check_result):r.check_result!==null)||
      (r.status==='done'&&(r.total_hours==null||r.check_status==='未檢查')))fail(422,'請確認工時與檢查結果');
    for(const k of ['total_hours','review_hours'])if(r[k]!=null)r[k]=String(r[k]);
  }
  return r;
}
export function payroll(body,records,now){
  const {action, items, rate} = body ?? {};
  if(Object.keys(body).some(k=>!['action','items','rate'].includes(k)))fail(422,'核銷欄位無效');
  const pay = action === 'pay';
  if (!pay && action !== 'reverse') fail(422,'核銷操作無效');
  if (pay && (typeof rate !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(rate) || Number(rate)<=0))
    fail(422,'請輸入正時薪，最多兩位小數');
  const validId = value => typeof value==='string' && /^[1-9]\d{0,18}$/.test(value);
  if (!Array.isArray(items) || !items.length || items.some(row=>!validId(row?.id)||Object.keys(row).some(k=>!['id','version'].includes(k))||!validId(row.version))
      || new Set(items.map(row=>row.id)).size!==items.length) fail(422,'請選擇有效且不重複的資料');

  return items.map(({id,version})=>{
    const r=records.get('tasks/'+id);
    if(!r||r.version!==version||r.status!=='done'||!(Number(r.total_hours)>0)||Boolean(r.paid_at)===pay)fail(409,'資料或核銷狀態已變更');
    return {...r,paid_at:pay?now:null,paid_rate:pay?rate:null};
  });
}
