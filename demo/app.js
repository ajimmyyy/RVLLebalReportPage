/* LabelFlow frontend demo. No backend or external dependencies. */
'use strict';
const KEY = 'labelflow-demo-v1';
const uniqueId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const admins = [{id:'demo-admin-1',name:'管理員 A'},{id:'demo-admin-2',name:'管理員 B'},{id:'demo-admin-3',name:'管理員 C'}];
let currentAdmin=admins[0];
const statuses = { backlog: '未分配', active: '標註中', review: '檢查中', done: '標註完成' };
const results = ['通過','輕','中','重'];
const checks = ['未檢查', '完成檢查'];
const validRank = rank => /^[0-9]{3}$/.test(String(rank));
const hoursText = value => value===null||value===undefined?'待填寫':number(value)+' hr';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const number = value => Number(value || 0).toLocaleString('zh-TW');
const localDate = (offset = 0) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0,16); };
function seed() {
  const people = Array.from({length:5}, (_,index) => ({
    id:'p'+(index+1), name:'示範人員 '+(index+1), student:'DEMO-'+(index+1),
    email:'demo'+(index+1)+'@example.invalid', enabled:index<4
  }));
  const rows = [
    ['道路場景 · 台北市區','A',320,'backlog','',0],['行人辨識 · 路口影像','B',180,'backlog','',0],['交通號誌 · 夜間場景','C',240,'backlog','',0],
    ['車輛辨識 · 快速道路','A',450,'active','p1',2],['道路場景 · 新竹市區','B',280,'active','p2',-1],['行人辨識 · 校園場景','B',160,'active','p3',4],
    ['車輛辨識 · 停車場','A',360,'review','p4',1],['交通號誌 · 日間場景','C',200,'review','p1',1],
    ['道路場景 · 高速公路','B',520,'done','p2',-2],['行人辨識 · 商業街區','A',300,'done','p3',-3]
  ];
  return {schema:2,people,tasks:rows.map((r,i)=>({id:'t'+(i+1),code:'RVL-'+String(i+1).padStart(3,'0'),batch:r[0],rank:({A:'001',B:'002',C:'003'})[r[1]],quantity:r[2],status:r[3],person:r[4],deadline:r[3]==='backlog'?'':localDate(r[5]),start:r[3]==='backlog'?'':localDate(-7),completed:r[3]==='done'?localDate(r[5]):'',itriPending:i===7,check:r[3]==='done'?'完成檢查':'未檢查',result:r[3]==='done'?'輕':'',annotationHours:r[3]==='done'?12.5:null,totalHours:r[3]==='done'?16:null,createdAt:localDate(-10),updatedAt:localDate(-1),updatedBy:'範例資料',version:1}))};
}
function migrate(value){
  if(value.schema===2)return value;
  for(const t of value.tasks){
    t.legacySnapshot={rank:t.rank,objects:t.objects,annotationHours:t.annotationHours,activeSince:t.activeSince};
    const rank=({A:1,B:2,C:3})[t.rank]??t.rank;
    t.rank=Number.isInteger(Number(rank))&&Number(rank)>=0&&Number(rank)<=999?String(Number(rank)).padStart(3,'0'):String(rank);
    t.itriPending=t.check==='ITRI 檢查';if(t.itriPending)t.check='未檢查';
    t.annotationHours=null;t.totalHours=null;delete t.objects;delete t.activeSince;
    t.createdAt??=null;t.updatedAt??=null;t.updatedBy??='舊版未記錄';
    if(t.status==='backlog'&&t.person){t.status='active';t.start||=localDate();}
  }
  value.schema=2;return value;
}
let storageOK = true;
function readState() { try { const raw=localStorage.getItem(KEY); if(raw){const value=JSON.parse(raw);if([1,2].includes(value.schema)&&Array.isArray(value.tasks)&&Array.isArray(value.people))return migrate(value);} }catch{storageOK=false;} return seed(); }
const online = window.RVL;
let state = online ? {people:[],tasks:[]} : readState();
let page='board', query='', personFilter='', statusFilter='', dateField='createdAt', dateFrom='', dateTo='', editing=null, selected=new Set(), toastTimer;
function persist(next) { try { localStorage.setItem(KEY,JSON.stringify(next));storageOK=true; }catch{storageOK=false;toast('無法寫入本機儲存；本次變更僅保留到頁面關閉。');} state=next;render(); }
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3500);}
function fresh(){if(online)return state;if(!storageOK)return state;try{const raw=localStorage.getItem(KEY);return raw?migrate(JSON.parse(raw)):state;}catch{return state;}}
function saveRecord(kind, record, version){const next=fresh();const list=next[kind];const index=list.findIndex(x=>x.id===record.id);if(index>=0&&list[index].version!==version){state=next;render();return '這筆資料已在其他分頁更新，請關閉後重新開啟再修改。';}if(kind==='tasks'){record={...record,batch:record.batch.trim(),rank:String(record.rank)};if(!validRank(record.rank))return 'Rank 必須為三位數，例如 001、002。';if(list.some(t=>t.id!==record.id&&t.batch.trim()===record.batch&&t.rank===record.rank))return '資料批次＋rank 已存在，請使用不同組合。';}const stamped={...record,createdAt:index>=0?(list[index].createdAt??null):new Date().toISOString(),updatedAt:new Date().toISOString(),updatedBy:currentAdmin.name,updatedById:currentAdmin.id};if(index>=0)list[index]={...stamped,version:(version||0)+1};else list.push({...stamped,version:1});persist(next);return '';}
function personName(id){return state.people.find(p=>p.id===id)?.name||'尚未指派';}
function options(values,current,placeholder){return (placeholder!==undefined?`<option value="">${esc(placeholder)}</option>`:'')+values.map(v=>{const [value,label]=Array.isArray(v)?v:[v,v];return `<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`;}).join('');}
function peopleOptions(current){return options(state.people.filter(p=>p.enabled||p.id===current).map(p=>[p.id,p.name+(p.enabled?'':'（停用）')]),current,'選擇標註人員');}
function dateText(date){return date?new Date(date).toLocaleDateString('zh-TW',{month:'2-digit',day:'2-digit'}):'未設定';}
function dateTimeText(date){return date?new Date(date).toLocaleString('zh-TW',{hour12:false}):'未記錄';}
function isOverdue(t){return t.status==='active'&&!!t.deadline&&new Date(t.deadline).getTime()<Date.now();}
function matchesDateRange(task){
  if(page!=='board'||(!dateFrom&&!dateTo))return true;
  if(dateFrom&&dateTo&&dateFrom>dateTo)return false;
  const timestamp=task[dateField]?new Date(task[dateField]).getTime():NaN;
  if(!Number.isFinite(timestamp))return false;
  const start=dateFrom?new Date(dateFrom+'T00:00:00').getTime():-Infinity;
  const end=dateTo?new Date(dateTo+'T00:00:00'):null;
  if(end)end.setDate(end.getDate()+1);
  return timestamp>=start&&(!end||timestamp<end.getTime());
}
function filteredTasks(){return state.tasks.filter(t=>(!query||[t.batch,String(t.rank),t.code,personName(t.person)].some(v=>v.toLowerCase().includes(query)))&&(!personFilter||t.person===personFilter)&&(!statusFilter||t.status===statusFilter)&&matchesDateRange(t));}
function render(){
  const labels={board:['工作看板','讓每一份資料的進度一目了然，拖曳卡片即可更新工作狀態。'],data:['資料管理','集中管理資料批次、指派人員與標註進度。'],people:['標註人員','管理團隊成員，掌握每位標註人員的工作分配。']};
  $('#page-title').textContent=labels[page][0];$('#breadcrumb').textContent=labels[page][0];$('#page-description').textContent=labels[page][1];$('#create').textContent=page==='people'?'＋ 新增人員':'＋ 新增資料';
  document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.dataset.page===page));
  $('#nav-count').textContent=state.tasks.length;
  const done=state.tasks.filter(t=>t.status==='done').length, active=state.tasks.filter(t=>t.status==='active').length, review=state.tasks.filter(t=>t.status==='review').length;
  const stats=[['資料份數',state.tasks.length,'份','▤',`共 ${number(state.tasks.reduce((a,t)=>a+t.quantity,0))} obj`],['標註進行中',active,'份','↗',`${state.tasks.filter(isOverdue).length} 份已超過截止時間`],['等待檢查',review,'份','◎','確認品質，讓成果更進一步'],['標註完成',done,'份','✓',`<em>${state.tasks.length?Math.round(done/state.tasks.length*100):0}%</em> 整體完成率`]];
  $('#stats').innerHTML=stats.map(s=>`<article class="stat"><div class="stat-label">${s[0]}</div><span class="stat-icon">${s[3]}</span><div class="stat-value">${s[1]}<small>${s[2]}</small></div><div class="stat-note">${s[4]}</div></article>`).join('');
  $('#time-filters').hidden=page!=='board';$('#date-error').textContent=dateFrom&&dateTo&&dateFrom>dateTo?'開始日期不得晚於結束日期。':'';
  $('#person-filter').hidden=page==='people';$('#status-filter').hidden=page!=='data';
  $('#person-filter').innerHTML=options(state.people.map(p=>[p.id,p.name]),personFilter,'所有標註人員');
  $('#status-filter').innerHTML=options(Object.entries(statuses),statusFilter,'所有工作狀態');
  $('#search').placeholder=page==='people'?'搜尋姓名、學號、郵件…':'搜尋批次、標註人員…';
  $('#view-title').innerHTML=page==='board'?'▦ &nbsp; 所有工作 <span>依工作狀態分組</span>':page==='data'?'▤ &nbsp; 所有資料':'♧ &nbsp; 團隊成員';
  if(page==='board')renderBoard();else if(page==='data')renderData();else renderPeople();
}
function card(t){
  const person=`<div class="card-person"><span class="avatar">${esc(personName(t.person).slice(-2))}</span>${esc(personName(t.person))}</div>`;
  let body='';
  if(t.status==='backlog')body=`<label class="inline-label" for="assign-${t.id}">指派標註人員</label><select id="assign-${t.id}" class="card-select" data-inline="person" data-id="${t.id}">${peopleOptions(t.person)}</select>`;
  if(t.status==='active')body=`${person}<div class="card-bottom"><span>標註截止時間</span><button class="date-chip ${isOverdue(t)?'overdue':''}" data-edit="${t.id}">${isOverdue(t)?'逾期 · ':''}${dateText(t.deadline)} ↗</button></div>`;
  if(t.status==='review')body=`${person}<div class="review-controls"><label><span class="inline-label">檢查狀態</span><select class="card-select" data-inline="check" data-id="${t.id}" aria-label="檢查狀態">${options(checks,t.check)}</select></label><label><span class="inline-label">檢查結果</span><select class="card-select" data-inline="result" data-id="${t.id}" aria-label="檢查結果">${options(results,t.result,'待判定')}</select></label></div><label class="inline-label itri-flag"><input type="checkbox" data-inline="itriPending" data-id="${t.id}" ${t.itriPending?'checked':''}> ITRI 檢查 · 等待結果</label>`;
  if(t.status==='done')body=`${person}<div class="done-line"><span>完成日期</span><strong>✓ ${dateText(t.completed)}</strong></div><div class="done-line"><span>${hoursText(t.totalHours)} · 總用時</span><strong>${number(t.quantity)} obj</strong></div><div class="done-line"><span>標註時間</span><strong>${hoursText(t.annotationHours)}</strong></div>`;
  return `<article class="task-card ${isOverdue(t)?'task-overdue':''}" draggable="true" data-id="${t.id}" tabindex="0" aria-label="查看 ${esc(t.batch)}"><div class="card-top"><span class="task-code">${esc(t.code)}</span><span class="rank">Rank ${esc(t.rank)}</span><button class="card-menu" data-edit="${t.id}" aria-label="編輯 ${esc(t.batch)}">···</button></div><h3>${esc(t.batch)}</h3><div class="card-quantity">▧ &nbsp; ${number(t.quantity)} obj</div><hr class="card-divider">${body}</article>`;
}
function renderBoard(){const tasks=filteredTasks();$('#view').innerHTML=`<div class="board">${Object.entries(statuses).map(([id,label])=>{const group=tasks.filter(t=>t.status===id);return `<section class="column" data-status="${id}" aria-label="${label}"><div class="column-heading"><span class="status-dot"></span>${label}<span class="column-count">${group.length}</span>${id==='backlog'?'<button class="column-add" data-new aria-label="新增資料">＋</button>':''}</div>${group.map(card).join('')||'<div class="column-empty">拖曳卡片至此<br><br>或調整篩選條件</div>'}<p class="column-hint">${id==='backlog'?'選擇人員，開始新的標註':'拖曳卡片以更新進度'}</p></section>`;}).join('')}</div>`;$('#record-summary').textContent=`顯示 ${tasks.length} / ${state.tasks.length} 份資料 · 點擊卡片查看詳情`;}
function renderData(){const tasks=filteredTasks();$('#view').innerHTML=`<div class="table-shell"><div class="selection-info"><span id="selection-count">已選取 ${selected.size} 筆</span><span>勾選紀錄方便核對資料</span></div><table><thead><tr><th><input type="checkbox" id="select-all" aria-label="選取所有顯示資料" ${tasks.length&&tasks.every(t=>selected.has(t.id))?'checked':''}></th><th>資料批次</th><th>Rank</th><th>資料數量（obj）</th><th>指派人員</th><th>狀態</th><th>開始時間</th><th>Deadline</th><th>標註時間（hr）</th><th>總用時間（hr）</th><th>創建時間</th><th>最後修改人員</th><th>最後修改時間</th><th></th></tr></thead><tbody>${tasks.map(t=>`<tr><td><input type="checkbox" data-select="${t.id}" aria-label="選取 ${esc(t.batch)}" ${selected.has(t.id)?'checked':''}></td><td><strong>${esc(t.batch)}</strong><div class="task-code">${esc(t.code)}</div></td><td><span class="rank">${esc(t.rank)}</span></td><td>${number(t.quantity)}</td><td>${esc(personName(t.person))}</td><td><span class="badge ${t.status}">${statuses[t.status]}</span></td><td>${dateText(t.start)}</td><td><span class="${isOverdue(t)?'deadline-warning':''}">${isOverdue(t)?'逾期 · ':''}${dateText(t.deadline)}</span></td><td>${hoursText(t.annotationHours)}</td><td>${hoursText(t.totalHours)}</td><td>${dateTimeText(t.createdAt)}</td><td>${esc(t.updatedBy||'未記錄')}</td><td>${dateTimeText(t.updatedAt)}</td><td><button class="table-button" data-edit="${t.id}">查看 / 編輯 ↗</button></td></tr>`).join('')}</tbody></table>${tasks.length?'':'<div class="empty-state">沒有符合條件的資料，試試其他關鍵字。</div>'}</div>`;$('#record-summary').textContent=`顯示 ${tasks.length} / ${state.tasks.length} 份資料`;}
function renderPeople(){const people=state.people.filter(p=>[p.name,p.student,p.email].some(v=>v.toLowerCase().includes(query)));$('#view').innerHTML=`<div class="table-shell"><table><thead><tr><th>標註人員</th><th>學號</th><th>電子郵件</th><th>人員狀態</th><th>標註中</th><th>檢查中</th><th>已完成</th><th></th></tr></thead><tbody>${people.map(p=>`<tr><td><strong class="people-name"><span class="avatar">${esc(p.name.slice(-2))}</span>${esc(p.name)}</strong></td><td>${esc(p.student)}</td><td>${esc(p.email)}</td><td><span class="badge ${p.enabled?'done':''}">${p.enabled?'啟用':'停用'}</span></td>${['active','review','done'].map(s=>`<td>${state.tasks.filter(t=>t.person===p.id&&t.status===s).length}</td>`).join('')}<td><button class="table-button" data-person="${p.id}">查看 / 編輯 ↗</button></td></tr>`).join('')}</tbody></table>${people.length?'':'<div class="empty-state">找不到符合的人員。</div>'}</div>`;$('#record-summary').textContent=`共 ${people.length} 位標註人員 · ${state.people.filter(p=>p.enabled).length} 位啟用中`;}
const inputField=(label,name,value,type='text',extra='')=>`<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
function itriField(task){return '<label class="field full itri-flag"><input type="hidden" name="itriPresent" value="1"><span><input type="checkbox" name="itriPending" '+(task.itriPending?'checked':'')+'> ITRI 檢查 · 等待結果</span></label>';}
const selectField=(label,name,items)=>`<label class="field">${label}<select name="${name}">${items}</select></label>`;
function taskFields(task, mode, target){
  const status=target||task.status;
  const basic=()=>inputField('資料批次 *','batch',task.batch,'text','required maxlength="100"')+inputField('Rank *（三位數）','rank',task.rank,'text','required inputmode="numeric" pattern="[0-9]{3}" minlength="3" maxlength="3" placeholder="001"')+inputField('資料數量（obj） *','quantity',task.quantity,'number','required min="0" step="1"');
  const person=()=>selectField('指派標註人員','person',peopleOptions(task.person));
  const deadline=()=>inputField('指派時必填 Deadline','deadline',task.deadline,'datetime-local');
  const review=()=>selectField('檢查狀態','check',options(checks,task.check))+selectField('檢查結果','result',options(results,task.result,'尚未判定'))+itriField(task);
  const completion=()=>inputField('完成時間','completed',task.completed,'datetime-local')+inputField('標註時間（hr） *','annotationHours',task.annotationHours,'number','min="0" step="any"')+inputField('總用時間（hr） *','totalHours',task.totalHours,'number','min="0" step="any"');
  const summary=()=>'<div class="field full">工時由管理員於完成時填寫，單位 hr；不依日期自動計算。</div>';
  const reason=()=>'<label class="field full">退回 / 重開原因<input name="reason" maxlength="200" placeholder="請說明退回或重新開啟的原因"></label>';
  if(mode==='full')return basic()+selectField('工作狀態','status',options(Object.entries(statuses),status))+person()+deadline()+inputField('開始標註時間','start',task.start,'datetime-local')+review()+completion()+summary()+'<div class="field full audit-details">紀錄資訊<small>創建時間：'+dateTimeText(task.createdAt)+'<br>最後修改人員：'+esc(task.updatedBy||'尚未儲存')+'<br>最後修改時間：'+dateTimeText(task.updatedAt)+'</small></div>'+reason();
  if(mode==='create')return basic()+person()+deadline();
  let fields='<div class="field full task-context"><strong>'+esc(task.batch)+' · Rank '+esc(task.rank)+'</strong><small>'+statuses[status]+' · '+number(task.quantity)+' obj · '+esc(personName(task.person))+'</small></div>';
  if(status==='backlog')fields+=target&&target!==task.status?'<div class="field full">撤回後將清除指派人員與 Deadline。</div>':person()+deadline();
  if(status==='active')fields+=(task.person?'':person())+deadline();
  if(status==='review')fields+=review();
  if(status==='done')fields+=(target&&target!==task.status?review():'')+inputField('資料數量 / 總物件量（obj）','quantity',task.quantity,'number','required min="0" step="1"')+completion()+summary();
  if(target&&((task.status==='active'&&target==='backlog')||(task.status==='review'&&target==='active')||(task.status==='done'&&target==='review')))fields+=reason();
  return fields;
}
function openTask(id,target){
  const existing=state.tasks.find(t=>t.id===id);
  const task=existing?{...existing}:{id:'t-'+uniqueId(),code:'RVL-'+String(state.tasks.length+1).padStart(3,'0'),batch:'',rank:'001',quantity:0,status:'backlog',person:'',start:'',deadline:'',check:'未檢查',result:'',completed:'',annotationHours:null,totalHours:null,itriPending:false,version:0};
  const mode=page==='data'?'full':existing?'board':'create';
  editing={kind:'tasks',original:task,isNew:!existing,mode,target};
  $('#dialog-title').textContent=!existing?'新增資料':mode==='full'?'完整資料編輯':target?'移至'+statuses[target]:statuses[task.status]+' · 編輯';
  $('#form-fields').innerHTML=taskFields(task,mode,target);
  $('#form-error').textContent='';$('#editor').showModal();
}
function prepareTask(values,old,target){
  const record={...old,...values};
  if(target)record.status=target;
  if('rank' in values)record.rank=String(values.rank).trim();
  if('quantity' in values)record.quantity=Number(values.quantity);
  for(const field of ['annotationHours','totalHours'])if(field in values)record[field]=values[field]===''?null:Number(values[field]);
  if('itriPresent' in values)record.itriPending=values.itriPending==='on';
  delete record.itriPresent;
  if(old.status==='backlog'&&record.person)record.status='active';
  if(record.status==='active'&&!record.start)record.start=localDate();
  return record;
}
function openPerson(id){const p=state.people.find(x=>x.id===id)||{id:'p-'+uniqueId(),name:'',student:'',email:'',enabled:true,version:0};editing={kind:'people',original:{...p},isNew:!id};$('#dialog-title').textContent=id?'人員詳情與編輯':'新增標註人員';$('#form-fields').innerHTML=inputField('姓名 *','name',p.name,'text','required maxlength="40"')+inputField('學號 *','student',p.student,'text','required maxlength="40"')+inputField('電子郵件 *','email',p.email,'email','required maxlength="150"')+selectField('人員狀態','enabled',options([['true','啟用'],['false','停用']],String(p.enabled)));$('#form-error').textContent='';$('#editor').showModal();}
function validateTask(t,old,reason){
  if(!t.batch.trim())return '請填寫資料批次。';
  if(!Number.isSafeInteger(t.quantity)||t.quantity<0)return '資料數量必須是非負整數。';
  const allowed={backlog:['active'],active:['backlog','review'],review:['active','done'],done:['review']};
  if(t.status!==old.status&&!allowed[old.status].includes(t.status))return '請依序移動：未分配 → 標註中 → 檢查中 → 標註完成。';
  if(t.status!=='backlog'&&!t.person)return '開始工作前請選擇一名標註人員。';
  if(t.person!==old.person&&t.person&&!state.people.find(p=>p.id===t.person)?.enabled)return '請選擇啟用中的標註人員。';
  if(!validRank(t.rank))return 'Rank 必須為三位數，例如 001、002。';
  if(t.status==='active'&&(!t.deadline||!Number.isFinite(new Date(t.deadline).getTime())))return '指派時請填寫有效的 Deadline。';
  if(t.start&&t.deadline&&t.deadline<t.start)return 'Deadline 不得早於開始標註時間。';
  for(const field of ['annotationHours','totalHours'])if(t[field]!==null&&t[field]!==undefined&&(!Number.isFinite(t[field])||t[field]<0))return '工時必須為非負數值，單位 hr。';
  if(t.status==='done'&&['annotationHours','totalHours'].some(field=>t[field]===null||t[field]===undefined))return '完成時請填寫標註時間與總用時間（hr）。';
  if(t.status==='done'&&(t.check!=='完成檢查'||!t.result))return '完成前請選擇「完成檢查」與檢查結果。';
  const reverse=(old.status==='active'&&t.status==='backlog')||(old.status==='review'&&t.status==='active')||(old.status==='done'&&t.status==='review');
  if(reverse&&!reason.trim())return '退回或重新開啟工作時，請填寫原因。';
  if(t.result&&!results.includes(t.result))return '請選擇有效的檢查結果。';
  if(t.completed&&t.start&&t.completed<t.start)return '完成時間不得早於開始時間。';
  return '';
}
function transition(t,old,reason){const now=localDate();if(t.status==='active'&&(old.status!=='active'||t.person!==old.person)){t.start=t.start||now;}if(t.status==='backlog'&&old.status!=='backlog'){t.person='';t.deadline='';}if(t.status==='review'&&old.status!=='review'&&old.status!=='done'){t.check='未檢查';t.result='';}if(t.status==='done')t.completed=t.completed||now;else t.completed='';t.history=[...(old.history||[]),{at:now,from:old.status,to:t.status,reason}];return t;}
$('#edit-form').addEventListener('submit',async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.target));const old=editing.original;let record={...old,...values},error='';if(editing.kind==='tasks'){record=prepareTask(values,old,editing.target);error=validateTask(record,old,values.reason||'');if(!error)record=transition(record,old,values.reason||'');}else{record.name=values.name.trim();record.student=values.student.trim();record.email=values.email.trim();record.enabled=values.enabled==='true';if(!record.name||!record.student)error='姓名與學號不可為空白。';else if(fresh().people.some(p=>p.id!==record.id&&p.student===record.student))error='此學號已存在，請確認。';}if(!error)error=online ? await online.save(editing.kind,record,old.version) : saveRecord(editing.kind,record,old.version);if(error){$('#form-error').textContent=error;return;}$('#editor').close();if(storageOK)toast('已儲存變更');});
function navigate(){page=['board','data','people'].includes(location.hash.slice(1))?location.hash.slice(1):'board';query='';personFilter='';statusFilter='';selected.clear();$('#search').value='';render();}
window.addEventListener('hashchange',navigate);
$('#search').addEventListener('input',e=>{query=e.target.value.trim().toLowerCase();render();});
$('#person-filter').addEventListener('change',e=>{personFilter=e.target.value;render();});
$('#status-filter').addEventListener('change',e=>{statusFilter=e.target.value;render();});
$('#create').onclick=()=>page==='people'?openPerson():openTask();
$('#close-dialog').onclick=$('#cancel-dialog').onclick=()=>$('#editor').close();
$('#view').addEventListener('click',e=>{const edit=e.target.closest('[data-edit]'),person=e.target.closest('[data-person]'),cardEl=e.target.closest('.task-card');if(edit)openTask(edit.dataset.edit);else if(person)openPerson(person.dataset.person);else if(e.target.closest('[data-new]'))openTask();else if(cardEl&&!e.target.closest('select,input,button,label'))openTask(cardEl.dataset.id);});
$('#view').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.task-card')){e.preventDefault();openTask(e.target.dataset.id);}});
$('#view').addEventListener('change',async e=>{const el=e.target;if(el.matches('[data-inline]')){const old=state.tasks.find(t=>t.id===el.dataset.id);if(el.dataset.inline==='person'&&el.value&&old.status==='backlog'){const personId=el.value;render();openTask(old.id,'active');$('#form-fields select[name="person"]').value=personId;return;}let updated={...old,[el.dataset.inline]:el.dataset.inline==='itriPending'?el.checked:el.value};const error=validateTask(updated,old,'')||(online ? await online.save('tasks',updated,old.version) : saveRecord('tasks',updated,old.version));if(error){render();toast(error);}else if(storageOK)toast('已更新'+(el.dataset.inline==='person'?'指派人員，已開始標註':'檢查資訊'));}if(el.matches('[data-select]')){el.checked?selected.add(el.dataset.select):selected.delete(el.dataset.select);renderData();}if(el.id==='select-all'){filteredTasks().forEach(t=>el.checked?selected.add(t.id):selected.delete(t.id));renderData();}});
let dragged=null;
$('#view').addEventListener('dragstart',e=>{if(e.target.closest('select,input,button')){e.preventDefault();return;}const cardEl=e.target.closest('.task-card');if(!cardEl)return;dragged=cardEl.dataset.id;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move';cardEl.classList.add('dragging');});
$('#view').addEventListener('dragover',e=>{const col=e.target.closest('.column');if(col&&dragged){e.preventDefault();e.dataTransfer.dropEffect='move';document.querySelectorAll('.column').forEach(c=>c.classList.toggle('drag-over',c===col));}});
$('#view').addEventListener('dragend',()=>{dragged=null;document.querySelectorAll('.drag-over,.dragging').forEach(el=>el.classList.remove('drag-over','dragging'));});
$('#view').addEventListener('drop',async e=>{e.preventDefault();const col=e.target.closest('.column');const task=state.tasks.find(t=>t.id===dragged);document.querySelectorAll('.drag-over,.dragging').forEach(el=>el.classList.remove('drag-over','dragging'));dragged=null;if(!col||!task||col.dataset.status===task.status)return;const target=col.dataset.status;const allowed={backlog:['active'],active:['backlog','review'],review:['active','done'],done:['review']};if(!allowed[task.status].includes(target)){toast('無法跨越流程，請先移至下一個工作狀態。');return;}if(task.status==='active'&&target==='review'){const updated=transition({...task,status:target},task,'');const error=online ? await online.save('tasks',updated,task.version) : saveRecord('tasks',updated,task.version);toast(error||'已移至檢查中');}else openTask(task.id,target);});
if(!online)$('#reset').onclick=()=>{if(confirm('將清除這個 Demo 的本機修改並還原範例資料，確定繼續？')){$('#editor').close();selected.clear();persist(seed());if(storageOK)toast('已還原範例資料');}};
window.addEventListener('storage',e=>{if(!online&&e.key===KEY){state=readState();render();toast($('#editor').open?'其他分頁已更新資料，儲存時將檢查是否衝突。':'已同步同一瀏覽器的其他分頁');}});
$('#today').textContent=new Date().toLocaleDateString('zh-TW',{year:'numeric',month:'2-digit',day:'2-digit'});
try{if(!online&&!localStorage.getItem(KEY))localStorage.setItem(KEY,JSON.stringify(state));}catch{storageOK=false;}
navigate();
if(!storageOK)toast('本機儲存無法使用；本次操作將只保留於記憶體。');

if(!online)$('#admin-select').innerHTML=options(admins.map(a=>[a.id,a.name]),currentAdmin.id);
if(!online)$('#admin-select').addEventListener('change',event=>{currentAdmin=admins.find(a=>a.id===event.target.value)||admins[0];toast('目前操作身分：'+currentAdmin.name+'（模擬）');});
$('#form-fields').addEventListener('change',event=>{if(editing?.kind==='tasks'&&event.target.name==='person'&&event.target.value&&editing.original.status==='backlog'){const statusInput=$('#form-fields select[name="status"]');if(statusInput)statusInput.value='active';}});
setInterval(()=>{if(!$('#editor').open&&!dragged&&document.activeElement?.tagName!=='SELECT')render();},30000);

for(const id of ['date-field','date-from','date-to'])$('#'+id).addEventListener('change',()=>{dateField=$('#date-field').value;dateFrom=$('#date-from').value;dateTo=$('#date-to').value;render();});
$('#clear-dates').addEventListener('click',()=>{dateFrom='';dateTo='';$('#date-from').value='';$('#date-to').value='';render();});

if(online)online.start();
