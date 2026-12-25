export function parseAdmins(value){
  if(typeof value!=='string')return new Set();
  return new Set(value.split(/[,\r\n]/).map(s=>s.trim().toLowerCase()).filter(Boolean));
}
export class ApiError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
export function fail(status,message){throw new ApiError(status,message);}
function check(ok,message='欄位格式或資料條件不符'){if(!ok)fail(422,message);}
const validId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(+v);
const text=v=>typeof v==='string'&&v.length>0&&v.length<=254&&v.trim()===v&&!/[\x00-\x1f]/.test(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v);
const timestamp=v=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v));
const rate=v=>typeof v==='string'&&/^\d{1,8}(\.\d{1,2})?$/.test(v)&&Number(v)>0;
export function keys(obj,allowed){
  check(obj && typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>allowed.includes(k)),'含有不可修改的欄位');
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
    keys(row,["id","hours","minutes"]);
    if(!row||!Number.isSafeInteger(row.id)||row.id<0||ids.has(row.id)||
      !validPart(row.hours)||!validPart(row.minutes)||Number(row.minutes)>59)return false;
    ids.add(row.id);
    total+=Number(row.hours)*60+Number(row.minutes);
  }
  return Number.isSafeInteger(total);
}

function validatePerson(p,admins){
  check(text(p.name)&&text(p.student_number)&&text(p.email)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email));
  check(typeof p.enabled==='boolean'&&!admins.has(p.email.toLowerCase()),'管理員不能列為標註人員');
}
function validateTask(t){
  check(text(t.batch)&&typeof t.rank==='string'&&/^\d{3}$/.test(t.rank)&&Number.isInteger(t.quantity)&&t.quantity>=0&&t.quantity<=2147483647);
  check(typeof t.status==='string'&&Object.hasOwn(moves,t.status));
  check(t.status==='backlog'?t.annotator_id===null:validId(t.annotator_id)&&date(t.started_at)&&date(t.deadline),'請確認人員、開始日期與截止日期');
  for(const v of [t.deadline,t.started_at,t.completed_at,t.returned_on])check(v===null||date(v));
  check(!t.started_at||((!t.deadline||t.deadline>=t.started_at)&&(!t.completed_at||t.completed_at>=t.started_at)));
  check(['未檢查','完成檢查','ITRI檢查'].includes(t.check_status));
  check(t.check_status==='完成檢查'?['通過','輕','中','重'].includes(t.check_result):t.check_result===null);
  check(t.status==='done'?t.completed_at!==null&&t.total_hours!==null&&t.check_status!=='未檢查':t.completed_at===null);
  for(const v of [t.total_hours,t.review_hours])check(v===null||(Number.isFinite(v)&&v>=0&&v<=1e7));
  check(validTimeEntries(t.total_time_entries)&&validTimeEntries(t.review_time_entries));
  check(t.paid_at===null?t.paid_rate===null:timestamp(t.paid_at)&&rate(t.paid_rate)&&t.status==='done'&&t.total_hours>0);
}
function unique(rows,key){
  if(new Set(rows.map(key)).size!==rows.length)fail(409,'識別欄位重複');
}
export function validateImport(data,admins,allowEmpty=false){
  keys(data,['tasks','people']);
  const meta=['id','version','created_at','updated_at'];
  for(const kind of ['people','tasks']){
    const rows=data[kind];
    check(Array.isArray(rows));
    for(const row of rows){
      keys(row,[...meta,...(kind==='people'?personFields:[...taskFields,'status','paid_at','paid_rate','returned_on'])]);
      check(validId(row.id)&&validId(row.version)&&timestamp(row.created_at)&&timestamp(row.updated_at));
      if(kind==='people')validatePerson(row,admins);
      else validateTask(row);
    }
    unique(rows,r=>r.id);
  }
  const ids=new Set(data.people.map(p=>p.id));
  check(data.tasks.every(t=>!t.annotator_id||ids.has(t.annotator_id)));
  unique(data.people,p=>p.student_number);
  unique(data.tasks,t=>JSON.stringify([t.batch,t.rank]));
  check(allowEmpty||data.tasks.length+data.people.length>0);
}
function payroll(data,body,now){
  keys(body,['action','items','rate']);
  const {action,items}=body;
  const pay=action==='pay';
  check(pay?rate(body.rate):action==='reverse'&&body.rate===undefined);
  check(Array.isArray(items)&&items.length);
  const tasks=new Map(data.tasks.map(t=>[t.id,t]));
  for(const item of items){
    keys(item,['id','version']);
    const t=tasks.get(item.id);
    if(!t||t.version!==item.version||t.status!=='done'||!(t.total_hours>0)||!!t.paid_at===pay)fail(409,'核銷狀態已變更');
    tasks.delete(t.id);
    Object.assign(t,{paid_rate:pay?body.rate:null,paid_at:pay?now:null,version:String(+t.version+1),updated_at:now});
  }
}
export function mutate(data,method,path,body,revision,admins){
  const now=new Date().toISOString();
  if(method==='POST'&&path==='/api/import'){
    if(revision)fail(409,'只能匯入全新工作空間');
    validateImport(body,admins);
    Object.assign(data,body);
    return;
  }
  if(method==='POST'&&path==='/api/payroll')return payroll(data,body,now);
  const match=/^\/api\/(tasks|annotators)(?:\/([1-9]\d*)(\/transitions)?)?$/.exec(path);
  if(!match)fail(404,'找不到操作');
  const [,table,id,transition]=match;
  const task=table==='tasks';
  check(transition?task&&method==='POST':id?['PATCH','DELETE'].includes(method):method==='POST');
  const rows=task?data.tasks:data.people;
  const previous=rows.find(r=>r.id===id);
  const allowed=[...(task?taskFields:personFields)];
  if(transition)allowed.push('status');
  if(id)allowed.push('version');
  keys(body,method==='DELETE'?['version']:allowed);
  const {version,status,...fields}=body;
  if(id&&(!previous||version!==previous.version||previous.paid_at))fail(409,'資料已更新、移除或核銷');
  if(method==='DELETE'){
    if(!task&&data.tasks.some(t=>t.annotator_id===id))fail(409,'請先改派工作');
    rows.splice(rows.indexOf(previous),1);
    return;
  }
  check(transition||Object.keys(fields).length);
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
      const newAssignment=fields.annotator_id && fields.annotator_id!==previous?.annotator_id;
      if(to==='active' && (newAssignment || !previous?.started_at)) fields.started_at??=todayInTaipei();
      if(to==='backlog' && from==='active') Object.assign(fields,{annotator_id:null,started_at:null,deadline:null});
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
    if(to==='active'&&from!==to)fields.returned_on=from==='review'?todayInTaipei():null;
    if(newAssignment)
      check(data.people.some(p=>p.id===fields.annotator_id&&p.enabled),'請選擇啟用中的人員');
  }
  const defaults=task?{annotator_id:null,status:'backlog',started_at:null,deadline:null,completed_at:null,
    review_hours:null,total_hours:null,review_time_entries:[],total_time_entries:[],check_status:'未檢查',
    check_result:null,paid_at:null,paid_rate:null,returned_on:null}:{enabled:true};
  const row={...defaults,created_at:now,...previous,...fields,updated_at:now,
    id:id??String(revision+1),version:id?String(+version+1):"1"};
  check(validId(row.id)&&validId(row.version));
  if(task)validateTask(row);else validatePerson(row,admins);
  if(previous)Object.assign(previous,row);else rows.push(row);
  unique(rows,task?t=>JSON.stringify([t.batch,t.rank]):p=>p.student_number);
}
