/* LabelFlow frontend demo. No backend or external dependencies. */
'use strict';
const KEY = 'labelflow-demo-v1';
const uniqueId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const admins = [{id:'demo-admin-1',name:'管理員 A'},{id:'demo-admin-2',name:'管理員 B'},{id:'demo-admin-3',name:'管理員 C'}];
let currentAdmin=admins[0];
const statuses = { backlog: '未分配', active: '標註中', review: '檢查中', done: '標註完成' };
const results = ['通過','輕','中','重'];
const checks = ['未檢查', '完成檢查', 'ITRI檢查'];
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
  return {schema:2,people,tasks:rows.map((r,i)=>({id:'t'+(i+1),code:'RVL-'+String(i+1).padStart(3,'0'),batch:r[0],rank:({A:'001',B:'002',C:'003'})[r[1]],quantity:r[2],status:r[3],person:r[4],deadline:r[3]==='backlog'?'':localDate(r[5]).slice(0,10),start:r[3]==='backlog'?'':localDate(-7),completed:r[3]==='done'?localDate(r[5]).slice(0,10):'',check:i===7?'ITRI檢查':r[3]==='done'?'完成檢查':'未檢查',result:r[3]==='done'?'輕':'',totalHours:r[3]==='done'?16:null,createdAt:localDate(-10),updatedAt:localDate(-1),updatedBy:'範例資料',version:1}))};
}
function migrate(value){
  for(const task of value.tasks)if(task.deadline)task.deadline=task.deadline.slice(0,10);
  function normalize(t){
    delete t.annotationHours;
    if(t.completed)t.completed=t.completed.slice(0,10);
    if(t.check==='完成檢查' && t.result){delete t.itriPending;return;}
    t.check=t.itriPending || ['ITRI 檢查','ITRI檢查'].includes(t.check)?'ITRI檢查':'未檢查';
    t.result='';delete t.itriPending;
  }
  if(value.schema===2){value.tasks.forEach(normalize);return value;}
  for(const t of value.tasks){
    t.legacySnapshot={rank:t.rank,objects:t.objects,annotationHours:t.annotationHours,activeSince:t.activeSince};
    const rank=({A:1,B:2,C:3})[t.rank]??t.rank;
    t.rank=Number.isInteger(Number(rank))&&Number(rank)>=0&&Number(rank)<=999?String(Number(rank)).padStart(3,'0'):String(rank);
    normalize(t);
    t.totalHours=null;delete t.objects;delete t.activeSince;
    t.createdAt??=null;t.updatedAt??=null;t.updatedBy??='舊版未記錄';
    if(t.status==='backlog'&&t.person){t.status='active';t.start||=localDate();}
  }
  value.schema=2;return value;
}
let storageOK = true;
function readState() { try { const raw=localStorage.getItem(KEY); if(raw){const value=JSON.parse(raw);if([1,2].includes(value.schema)&&Array.isArray(value.tasks)&&Array.isArray(value.people))return migrate(value);} }catch{storageOK=false;} return seed(); }
const online = window.RVL;
let state = online ? {people:[],tasks:[]} : readState();
let page='board', query='', personFilter='', statusFilter='', editing=null, selected=new Set(), toastTimer;
function persist(next) { try { localStorage.setItem(KEY,JSON.stringify(next));storageOK=true; }catch{storageOK=false;toast('無法寫入本機儲存；本次變更僅保留到頁面關閉。');} state=next;render(); }
function toast(message){$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3500);}
function fresh(){if(online)return state;if(!storageOK)return state;try{const raw=localStorage.getItem(KEY);return raw?migrate(JSON.parse(raw)):state;}catch{return state;}}
function saveRecord(kind, record, version){const next=fresh();const list=next[kind];const index=list.findIndex(x=>x.id===record.id);if(index<0 && version){state=next;render();return '此筆資料已移除';}if(index>=0&&list[index].version!==version){state=next;render();return '這筆資料已在其他分頁更新，請關閉後重新開啟再修改。';}if(kind==='tasks'){record={...record,batch:record.batch.trim(),rank:String(record.rank)};if(!validRank(record.rank))return 'Rank 必須為三位數，例如 001、002。';if(list.some(t=>t.id!==record.id&&t.batch.trim()===record.batch&&t.rank===record.rank))return '資料批次＋rank 已存在，請使用不同組合。';}const stamped={...record,createdAt:index>=0?(list[index].createdAt??null):new Date().toISOString(),updatedAt:new Date().toISOString(),updatedBy:currentAdmin.name,updatedById:currentAdmin.id};if(index>=0)list[index]={...stamped,version:(version||0)+1};else list.push({...stamped,version:1});persist(next);return '';}
function personName(id){return state.people.find(p=>p.id===id)?.name||'尚未指派';}
function options(values,current,placeholder){return (placeholder!==undefined?`<option value="">${esc(placeholder)}</option>`:'')+values.map(v=>{const [value,label]=Array.isArray(v)?v:[v,v];return `<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`;}).join('');}
function peopleOptions(current){return options(state.people.filter(p=>(p.enabled&&!p.isAdministrator)||p.id===current).map(p=>[p.id,p.name+(p.isAdministrator?'（原指派）':p.enabled?'':'（停用）')]),current,'選擇標註人員');}
function dateText(date){return date?new Date(date).toLocaleDateString('zh-TW',{month:'2-digit',day:'2-digit'}):'未設定';}
function dateTimeText(date){return date?new Date(date).toLocaleString('zh-TW',{hour12:false}):'未記錄';}
const taipeiToday=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
function isOverdue(t){return t.status==='active'&&!!t.deadline&&t.deadline<taipeiToday();}
let overallRate=null;
let memberRates=new Map();
function productivity(tasks){
  let obj=0, hours=0;
  const totals=new Map();
  for(const task of tasks){
    if(task.status!=='done'||!Number.isFinite(task.totalHours)||task.totalHours<=0)continue;
    obj+=task.quantity; hours+=task.totalHours;
    const member=totals.get(task.person)??{obj:0,hours:0};
    member.obj+=task.quantity; member.hours+=task.totalHours;
    totals.set(task.person,member);
  }
  return {
    overall:hours>0?obj/hours:null,
    members:new Map([...totals].map(([id,total])=>[id,total.obj/total.hours]))
  };
}
const rateText=rate=>rate==null?'—':number(rate.toFixed(2))+' obj/hr';
function filteredTasks(){return state.tasks.filter(t=>(!query||[t.batch,String(t.rank),t.code,personName(t.person)].some(v=>v.toLowerCase().includes(query)))&&(!personFilter||t.person===personFilter)&&(!statusFilter||t.status===statusFilter));}
function render(){
  const labels={board:'工作看板',data:'資料管理',people:'標註人員'};
  $('#view').dataset.page=page;
  $('#page-title').textContent=labels[page];$('#breadcrumb').textContent=labels[page];$('#create').textContent=page==='people'?'＋ 新增人員':'＋ 新增資料';
  document.querySelectorAll('nav a').forEach(a=>a.classList.toggle('active',a.dataset.page===page));
  $('#nav-count').textContent=state.tasks.length;
  ({overall:overallRate,members:memberRates}=productivity(state.tasks));
  const done=state.tasks.filter(t=>t.status==='done').length, active=state.tasks.filter(t=>t.status==='active').length;
  const stats=[['資料份數',state.tasks.length,'份','▤',`共 ${number(state.tasks.reduce((a,t)=>a+t.quantity,0))} obj`],['標註進行中',active,'份','↗',`${state.tasks.filter(isOverdue).length} 份已超過截止時間`],['未檢查',state.tasks.filter(t=>t.status==='review'&&t.check==='未檢查').length,'份','◎',''],['標註完成',done,'份','✓',`<em>整體效率 ${rateText(overallRate)}</em>`]];
  $('#stats').innerHTML=stats.map(s=>`<article class="stat"><div class="stat-label">${s[0]}</div><div class="stat-value">${s[1]}<small>${s[2]}</small></div>${s[4]? `<div class="stat-note">${s[4]}</div>`:''}</article>`).join('');
  $('#person-filter').hidden=page==='people';$('#status-filter').hidden=page!=='data';
  $('#person-filter').innerHTML=options(state.people.filter(p=>!p.isAdministrator).map(p=>[p.id,p.name]),personFilter,'所有標註人員');
  $('#status-filter').innerHTML=options(Object.entries(statuses),statusFilter,'所有工作狀態');
  $('#search').placeholder=page==='people'?'搜尋姓名、學號、郵件…':'搜尋批次、標註人員…';
  if(page==='board')renderBoard();else if(page==='data')renderData();else renderPeople();
}
const allowed={backlog:['active'],active:['backlog','review'],review:['active','done'],done:['review']};
function card(t){
  const person=`<div class="card-person"><span class="avatar">${esc(personName(t.person).slice(-2))}</span>${esc(personName(t.person))}</div>`;
  let body='';
  if(t.status==='backlog')body=`<label class="inline-label" for="assign-${t.id}">指派標註人員</label><select id="assign-${t.id}" class="card-select" data-inline="person" data-id="${t.id}">${peopleOptions(t.person)}</select>`;
  if(t.status==='active')body=`${person}<div class="card-bottom"><span>標註截止日期</span><button class="date-chip ${isOverdue(t)?'overdue':''}" data-edit="${t.id}">${isOverdue(t)?'逾期 · ':''}${(t.deadline||'未設定')} ↗</button></div>`;
  if(t.status==='review')body=`${person}<div class="review-controls"><label><span class="inline-label">檢查狀態</span><select class="card-select" data-inline="check" data-id="${t.id}" aria-label="檢查狀態">${options(checks,t.check)}</select></label>${t.check==='完成檢查'?`<label><span class="inline-label">檢查結果</span><select class="card-select" data-inline="result" data-id="${t.id}" aria-label="檢查結果">${options(results,t.result,'待判定')}</select></label>`:''}</div>`;
  const estimateRate=t.status==='backlog'?overallRate:t.status==='active'?memberRates.get(t.person):null;
  if(estimateRate>0)body+=`<div class="done-line"><span>預期標註時間</span><strong>${number((t.quantity/estimateRate).toFixed(2))} hr</strong></div>`;
  if(t.status==='done')body=`${person}<div class="done-line"><span>${esc(t.completed)}</span><strong>${esc(t.check)}</strong></div><div class="done-line"><span>${hoursText(t.totalHours)} · 總用時</span><strong>${rateText(t.totalHours>0?t.quantity/t.totalHours:null)}</strong></div>`;
  return `<article class="task-card ${isOverdue(t)?'task-overdue':''}" draggable="true" data-id="${t.id}" tabindex="0" aria-label="查看 ${esc(t.batch)}"><div class="card-top"><h3>${esc(t.batch)}</h3><span class="rank">Rank ${esc(t.rank)}</span><button class="card-menu" data-edit="${t.id}" aria-label="編輯 ${esc(t.batch)}">···</button></div><div class="card-meta"><span class="card-quantity">${number(t.quantity)} obj</span></div>${body}</article>`;
}
function boardColumn(tasks,status){
  const ascendingDate=(a,b)=>(Date.parse(a)||Infinity)-(Date.parse(b)||Infinity);
  return tasks.filter(task=>task.status===status).sort((a,b)=>{
    if(status==='review'){
      const unchecked=Number(b.check==='未檢查')-Number(a.check==='未檢查');
      if(unchecked)return unchecked;
    }
    if(status==='done')return (b.completed||'').localeCompare(a.completed||'');
    return ascendingDate(a.createdAt,b.createdAt);
  });
}
function renderBoard(){const tasks=filteredTasks();$('#view').innerHTML=`<div class="board">${Object.entries(statuses).map(([id,label])=>{const group=boardColumn(tasks,id);return `<section class="column" data-status="${id}" aria-label="${label}"><div class="column-heading"><span class="status-dot"></span>${label}<span class="column-count">${group.length}</span>${id==='backlog'?'<button class="column-add" data-new aria-label="新增資料">＋</button>':''}</div>${group.map(card).join('')||'<div class="column-empty">無卡片</div>'}</section>`;}).join('')}</div>`;$('#record-summary').textContent=`顯示 ${tasks.length} / ${state.tasks.length} 份資料`;}
const dataList = {page:1, size:25, sort:'updated'};
function dataRows(){
  const rows = filteredTasks();
  if(dataList.sort==='batch'){
    return rows.sort((a,b)=>a.batch.localeCompare(b.batch,'zh-TW',{numeric:true}) || a.rank.localeCompare(b.rank));
  }
  const field = dataList.sort==='deadline'?'deadline':'updatedAt';
  return rows.sort((a,b)=>{
    if(!a[field] || !b[field])return Number(Boolean(b[field]))-Number(Boolean(a[field]));
    const difference = Date.parse(a[field])-Date.parse(b[field]);
    return field==='deadline'?difference:-difference;
  });
}
function visibleData(rows){
  return rows.slice((dataList.page-1)*dataList.size,dataList.page*dataList.size);
}
let pendingRemoval=null;
function removeButton(kind,row){
  const confirming=pendingRemoval?.kind===kind && pendingRemoval.id===row.id && pendingRemoval.version===row.version;
  const name=esc(row.batch??row.name);
  return `<button type="button" class="remove-button" data-remove="${kind}" data-id="${esc(row.id)}" aria-label="${confirming?'確認移除':'移除'} ${name}">${confirming?'確認移除':'<span aria-hidden="true">🗑︎</span>'}</button>`;
}
async function handleRemoval(button){
  const kind=button.dataset.remove;
  const row=state[kind].find(record=>record.id===button.dataset.id);
  if(!row)return;
  if(pendingRemoval?.id!==row.id || pendingRemoval.kind!==kind || pendingRemoval.version!==row.version){
    pendingRemoval={kind,id:row.id,version:row.version};
    render();
    document.querySelector('[data-remove="'+kind+'"][data-id="'+CSS.escape(row.id)+'"]')?.focus();
    return;
  }
  pendingRemoval=null;
  button.disabled=true;
  try{
    if(online)await online.remove(kind,row.id,row.version);
    else{
      const next=fresh();
      if(next[kind].find(record=>record.id===row.id)?.version!==row.version){
        state=next;throw new Error('資料已更新或已移除，請重新確認');
      }
      if(kind==='people' && next.tasks.some(task=>task.person===row.id))
        throw new Error('仍有工作指派給這位人員，請先改派或停用人員。');
      next[kind]=next[kind].filter(record=>record.id!==row.id);
      persist(next);
    }
    selected.delete(row.id);
    toast('已移除');
  }catch(error){toast(error.message);}
  render();
}
function renderData(){
  const rows=dataRows();
  const pages=Math.max(1,Math.ceil(rows.length/dataList.size));
  dataList.page=Math.min(pages,dataList.page);
  const visible=visibleData(rows);
  const selectedRows=state.tasks.filter(task=>selected.has(task.id));
  const checked=visible.filter(task=>selected.has(task.id)).length;
  const content=visible.map(t=>`<tr data-task-row="${t.id}">
    <td><input type="checkbox" data-select="${t.id}" aria-label="選取 ${esc(t.batch)} Rank ${esc(t.rank)}" ${selected.has(t.id)?'checked':''}></td>
    <td><button class="batch-link" data-edit="${t.id}">${esc(t.batch)}</button><small>Rank ${esc(t.rank)} · ${number(t.quantity)} obj</small></td>
    <td><span class="badge ${t.status}">${statuses[t.status]}</span><small>${esc(personName(t.person))}</small></td>
    <td>${t.start?dateTimeText(t.start):'—'}<small class="${isOverdue(t)?'deadline-warning':''}">${isOverdue(t)?'逾期 · ':''}截止 ${t.deadline?esc(t.deadline):'未設定'}</small></td>
    <td>${hoursText(t.totalHours)}</td><td>${rateText(t.status==='done'&&t.totalHours>0?t.quantity/t.totalHours:null)}</td>
    <td>${esc(t.updatedBy||'未記錄')}<small>${dateTimeText(t.updatedAt)}</small></td>
    <td class="remove-cell">${removeButton('tasks',t)}</td></tr>`).join('');
  $('#view').innerHTML=`<div class="table-shell data-list">
    <div class="selection-info"><span>已選 ${selectedRows.length} 份 · ${number(selectedRows.reduce((sum,t)=>sum+t.quantity,0))} obj</span>
    <label>排序 <select id="data-sort">${options([['updated','最近修改'],['batch','批次與 Rank'],['deadline','截止日期由近至遠']],dataList.sort)}</select></label></div>
    <div class="data-scroll"><table><thead><tr><th><input type="checkbox" id="select-all" aria-label="勾選本頁資料" ${checked&&checked===visible.length?'checked':''}></th>
    <th>資料批次</th><th>狀態 / 指派人員</th><th>開始 / 截止時間</th><th>總用時間</th><th>效率</th><th>最後修改</th><th class="remove-cell">操作</th></tr></thead><tbody>${content}</tbody></table></div>
    ${visible.length?'':`<div class="empty-state">${state.tasks.length?'沒有符合條件的資料。':'尚無資料，請選擇「新增資料」建立第一份工作。'}</div>`}
    <div class="data-pager"><span>共 ${rows.length} 份 · 第 ${dataList.page} / ${pages} 頁</span>
    <button class="button" data-step="-1" ${dataList.page===1?'disabled':''}>上一頁</button>
    <button class="button" data-step="1" ${dataList.page===pages?'disabled':''}>下一頁</button></div></div>`;
  $('#select-all').indeterminate=checked>0 && checked<visible.length;
  $('#record-summary').textContent=`顯示 ${visible.length} 份，資料庫共 ${state.tasks.length} 份`;
}
function renderPeople(){const annotators=state.people.filter(p=>!p.isAdministrator);const people=annotators.filter(p=>[p.name,p.student,p.email].some(v=>v.toLowerCase().includes(query)));$('#view').innerHTML=`<div class="table-shell"><table><thead><tr><th>標註人員</th><th>學號</th><th>電子郵件</th><th>人員狀態</th><th>標註中</th><th>檢查中</th><th>已完成</th><th>個人效率</th><th class="remove-cell">操作</th></tr></thead><tbody>${people.map(p=>`<tr data-person-row="${p.id}"><td><button type="button" data-person="${p.id}" class="people-name batch-link"><span class="avatar">${esc(p.name.slice(-2))}</span>${esc(p.name)}</button></td><td>${esc(p.student)}</td><td>${esc(p.email)}</td><td><span class="badge ${p.enabled?'done':''}">${p.enabled?'啟用':'停用'}</span></td>${['active','review','done'].map(s=>`<td>${state.tasks.filter(t=>t.person===p.id&&t.status===s).length}</td>`).join('')}<td>${rateText(memberRates.get(p.id))}</td><td class="remove-cell">${removeButton('people',p)}</td></tr>`).join('')}</tbody></table>${people.length?'':'<div class="empty-state">找不到符合的人員。</div>'}</div>`;$('#record-summary').textContent=`共 ${people.length} 位標註人員 · ${annotators.filter(p=>p.enabled).length} 位啟用中`;}
const inputField=(label,name,value,type='text',extra='')=>`<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const selectField=(label,name,items)=>`<label class="field">${label}<select name="${name}">${items}</select></label>`;
function taskFields(task, mode, target){
  const status=target||task.status;
  const basic=()=>inputField('資料批次 *','batch',task.batch,'text','required maxlength="100"')+inputField('Rank *（三位數）','rank',task.rank,'text','required inputmode="numeric" pattern="[0-9]{3}" minlength="3" maxlength="3" placeholder="001"')+inputField('資料數量（obj） *','quantity',task.quantity,'number','required min="0" step="1"');
  const person=()=>selectField('指派標註人員','person',peopleOptions(task.person));
  const deadline=()=>inputField('指派時必填 Deadline','deadline',task.deadline,'date');
  const review=()=>selectField('檢查狀態','check',options(checks,task.check))+'<div data-result-field '+(task.check==='完成檢查'?'':'hidden')+'>'+selectField('檢查結果（必填）','result',options(results,task.result,'請選擇'))+'</div>';
  const completion=()=>inputField('完成日期','completed',task.completed||(status==='done'?taipeiToday():''),'date')+inputField('總用時間（hr） *','totalHours',task.totalHours,'number','min="0" step="any"');
  const summary=()=>'<div class="field full">工時由管理員於完成時填寫，單位 hr；不依日期自動計算。</div>';
  const reason=()=>'<label class="field full">退回 / 重開原因（選填）<input name="reason" maxlength="200" placeholder="請說明退回或重新開啟的原因"></label>';
  if(mode==='full')return '<h3 class="form-section">資料識別</h3>'+basic()+'<h3 class="form-section">指派與進度</h3>'+selectField('工作狀態','status',options(Object.entries(statuses),status))+person()+deadline()+inputField('開始標註時間','start',task.start,'datetime-local')+'<h3 class="form-section">檢查</h3>'+review()+'<h3 class="form-section">完成紀錄</h3>'+completion()+summary()+'<div class="field full audit-details">紀錄資訊<small>創建時間：'+dateTimeText(task.createdAt)+'<br>最後修改人員：'+esc(task.updatedBy||'尚未儲存')+'<br>最後修改時間：'+dateTimeText(task.updatedAt)+'</small></div>'+reason();
  if(mode==='create')return basic()+person()+deadline();
  let fields='<div class="field full task-context"><strong>'+esc(task.batch)+' · Rank '+esc(task.rank)+'</strong><small>'+statuses[status]+' · '+number(task.quantity)+' obj · '+esc(personName(task.person))+'</small></div>';
  if(status==='backlog')fields+=target&&target!==task.status?'<div class="field full">撤回後將清除指派人員與 Deadline。</div>':person()+deadline();
  if(status==='active')fields+=(task.person?'':person())+deadline();
  if(status==='review')fields+=review();
  if(status==='done')fields+=inputField('資料數量 / 總物件量（obj）','quantity',task.quantity,'number','required min="0" step="1"')+completion()+summary();
  if(target&&((task.status==='active'&&target==='backlog')||(task.status==='review'&&target==='active')||(task.status==='done'&&target==='review')))fields+=reason();
  return fields;
}
function openTask(id,target){
  const existing=state.tasks.find(t=>t.id===id);
  const task=existing?{...existing}:{id:'t-'+uniqueId(),code:'RVL-'+String(state.tasks.length+1).padStart(3,'0'),batch:'',rank:'001',quantity:0,status:'backlog',person:'',start:'',deadline:'',check:'未檢查',result:'',completed:'',totalHours:null,version:0};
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
  for(const field of ['totalHours'])if(field in values)record[field]=values[field]===''?null:Number(values[field]);
  if(record.status==='done' && old.status!=='done')record.check='ITRI檢查';
  if(record.check!=='完成檢查')record.result='';

  if(old.status==='backlog'&&record.person)record.status='active';
  if(record.status==='active'&&!record.start)record.start=localDate();
  return record;
}
function openPerson(id){const p=state.people.find(x=>x.id===id)||{id:'p-'+uniqueId(),name:'',student:'',email:'',enabled:true,version:0};editing={kind:'people',original:{...p},isNew:!id};$('#dialog-title').textContent=id?'人員詳情與編輯':'新增標註人員';$('#form-fields').innerHTML=inputField('姓名 *','name',p.name,'text','required maxlength="40"')+inputField('學號 *','student',p.student,'text','required maxlength="40"')+inputField('電子郵件 *','email',p.email,'email','required maxlength="150"')+selectField('人員狀態','enabled',options([['true','啟用'],['false','停用']],String(p.enabled)));$('#form-error').textContent='';$('#editor').showModal();}
function validateTask(t,old,reason){
  if(!t.batch.trim())return '請填寫資料批次。';
  if(!Number.isSafeInteger(t.quantity)||t.quantity<0)return '資料數量必須是非負整數。';

  if(t.status!==old.status&&!allowed[old.status].includes(t.status))return '請依序移動：未分配 → 標註中 → 檢查中 → 標註完成。';
  if(t.status!=='backlog'&&!t.person)return '開始工作前請選擇一名標註人員。';
  if(t.person!==old.person&&t.person&&!state.people.find(p=>p.id===t.person)?.enabled)return '請選擇啟用中的標註人員。';
  if(!validRank(t.rank))return 'Rank 必須為三位數，例如 001、002。';
  if(t.status==='active'&&(!/^\d{4}-\d{2}-\d{2}$/.test(t.deadline)||!Number.isFinite(Date.parse(t.deadline))))return '指派時請填寫有效的 Deadline。';
  if(t.start&&t.deadline&&t.deadline<new Date(t.start).toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'}))return 'Deadline 不得早於開始標註時間。';
  for(const field of ['totalHours'])if(t[field]!==null&&t[field]!==undefined&&(!Number.isFinite(t[field])||t[field]<0))return '工時必須為非負數值，單位 hr。';
  if(t.status==='done'&&['totalHours'].some(field=>t[field]===null||t[field]===undefined))return '完成時請填寫總用時間（hr）。';
  if(t.check==='完成檢查'&&!t.result)return '請選擇檢查結果。';
  if(t.status==='done'&&(!['完成檢查','ITRI檢查'].includes(t.check)))return '完成資料的檢查狀態須為完成檢查或 ITRI檢查。';
  if(t.result&&!results.includes(t.result))return '請選擇有效的檢查結果。';
  if(t.completed&&t.start&&t.completed<new Date(t.start).toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'}))return '完成日期不得早於開始日期。';
  return '';
}
function transition(t,old,reason){const now=localDate();if(t.status==='active'&&(old.status!=='active'||t.person!==old.person)){t.start=t.start||now;}if(t.status==='backlog'&&old.status!=='backlog'){t.person='';t.deadline='';}if(t.status==='review'&&old.status!=='review'&&old.status!=='done'){t.check='未檢查';t.result='';}if(t.status==='done')t.completed=t.completed||taipeiToday();else t.completed='';t.history=[...(old.history||[]),{at:now,from:old.status,to:t.status,reason}];return t;}
$('#edit-form').addEventListener('submit',async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.target));const old=editing.original;let record={...old,...values},error='';if(editing.kind==='tasks'){record=prepareTask(values,old,editing.target);error=validateTask(record,old,values.reason||'');if(!error)record=transition(record,old,values.reason||'');}else{record.name=values.name.trim();record.student=values.student.trim();record.email=values.email.trim();record.enabled=values.enabled==='true';if(!record.name||!record.student)error='姓名與學號不可為空白。';else if(fresh().people.some(p=>p.id!==record.id&&p.student===record.student))error='此學號已存在，請確認。';}if(!error)error=online ? await online.save(editing.kind,record,old.version) : saveRecord(editing.kind,record,old.version);if(error){$('#form-error').textContent=error;return;}$('#editor').close();if(storageOK)toast('已儲存變更');});
function navigate(){pendingRemoval=null;page=['board','data','people'].includes(location.hash.slice(1))?location.hash.slice(1):'board';query='';personFilter='';statusFilter='';selected.clear();$('#search').value='';render();}
window.addEventListener('hashchange',navigate);
$('#search').addEventListener('input',e=>{dataList.page=1;query=e.target.value.trim().toLowerCase();render();});
$('#person-filter').addEventListener('change',e=>{dataList.page=1;personFilter=e.target.value;render();});
$('#status-filter').addEventListener('change',e=>{dataList.page=1;statusFilter=e.target.value;render();});
$('#create').onclick=()=>page==='people'?openPerson():openTask();
$('#close-dialog').onclick=$('#cancel-dialog').onclick=()=>$('#editor').close();
$('#view').addEventListener('click',e=>{const remove=e.target.closest('[data-remove]');if(remove){handleRemoval(remove);return;}pendingRemoval=null;if(e.target.closest('input,select,label'))return;const taskRow=e.target.closest('[data-task-row]'),personRow=e.target.closest('[data-person-row]');if(taskRow){openTask(taskRow.dataset.taskRow);return;}if(personRow){openPerson(personRow.dataset.personRow);return;}const step=e.target.closest('[data-step]');if(step){dataList.page+=Number(step.dataset.step);renderData();return;}const edit=e.target.closest('[data-edit]'),person=e.target.closest('[data-person]'),cardEl=e.target.closest('.task-card');if(edit)openTask(edit.dataset.edit);else if(person)openPerson(person.dataset.person);else if(e.target.closest('[data-new]'))openTask();else if(cardEl&&!e.target.closest('select,input,button,label'))openTask(cardEl.dataset.id);});
$('#view').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.task-card')){e.preventDefault();openTask(e.target.dataset.id);}});
$('#view').addEventListener('change',async e=>{const el=e.target;if(el.id==='data-sort'){dataList.sort=el.value;dataList.page=1;renderData();return;}if(el.matches('[data-inline]')){const old=state.tasks.find(t=>t.id===el.dataset.id);if(el.dataset.inline==='person'&&el.value&&old.status==='backlog'){const personId=el.value;render();openTask(old.id,'active');$('#form-fields select[name="person"]').value=personId;return;}if(el.dataset.inline==='check' && el.value==='完成檢查' && !old.result){
  render();openTask(old.id);
  const check=$('#form-fields select[name="check"]');check.value='完成檢查';
  check.dispatchEvent(new Event('change',{bubbles:true}));
  $('#form-fields select[name="result"]').focus();return;
}
let updated={...old,[el.dataset.inline]:el.value};
if(updated.check!=='完成檢查')updated.result='';const error=validateTask(updated,old,'')||(online ? await online.save('tasks',updated,old.version) : saveRecord('tasks',updated,old.version));if(error){render();toast(error);}else if(storageOK)toast('已更新'+(el.dataset.inline==='person'?'指派人員，已開始標註':'檢查資訊'));}if(el.matches('[data-select]')){el.checked?selected.add(el.dataset.select):selected.delete(el.dataset.select);renderData();}if(el.id==='select-all'){visibleData(dataRows()).forEach(t=>el.checked?selected.add(t.id):selected.delete(t.id));renderData();}});
let dragged=null;
$('#view').addEventListener('dragstart',e=>{if(e.target.closest('select,input,button')){e.preventDefault();return;}const cardEl=e.target.closest('.task-card');if(!cardEl)return;dragged=cardEl.dataset.id;e.dataTransfer.setData('text/plain',dragged);e.dataTransfer.effectAllowed='move';cardEl.classList.add('dragging');});
function clearDrag(){
  dragged=null;
  document.querySelectorAll('.drag-over,.dragging').forEach(el=>el.classList.remove('drag-over','dragging'));
}
async function moveTask(task,target){
  if(!allowed[task.status].includes(target))return;
  if(task.status==='active' && target==='review'){
    const updated=transition({...task,status:target},task,'');
    const error=online ? await online.save('tasks',updated,task.version) : saveRecord('tasks',updated,task.version);
    toast(error||'已移至檢查中');
    return;
  }
  openTask(task.id,target);
}
$('#view').addEventListener('dragover',event=>{
  const column=event.target.closest('.column');
  const task=state.tasks.find(t=>t.id===dragged);
  if(!task)return;
  const valid=column && allowed[task.status].includes(column.dataset.status);
  document.querySelectorAll('.column').forEach(el=>el.classList.toggle('drag-over',!!valid && el===column));
  event.dataTransfer.dropEffect=valid?'move':'none';
  if(valid)event.preventDefault();
});
$('#view').addEventListener('dragend',()=>{if(dragged){clearDrag();render();}});
$('#view').addEventListener('drop',async event=>{
  event.preventDefault();
  const column=event.target.closest('.column');
  const task=state.tasks.find(t=>t.id===dragged);
  clearDrag();
  render();
  if(column && task)await moveTask(task,column.dataset.status);
});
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


if(online)online.start();

$('#form-fields').addEventListener('change',event=>{
  if(!['check','status'].includes(event.target.name))return;
  if(event.target.name==='status'&&event.target.value==='done'){
    const completed=$('#form-fields input[name="completed"]');
    if(completed&&!completed.value)completed.value=taipeiToday();
  }
  const check=$('#form-fields select[name="check"]');
  if(!check)return;
  const status=$('#form-fields select[name="status"]');
  const completing=status?.value==='done' && editing.original.status!=='done';
  if(completing)check.value='ITRI檢查';
  check.disabled=completing;
  const needsResult=check.value==='完成檢查';
  $('#form-fields [data-result-field]').hidden=!needsResult;
  const result=$('#form-fields select[name="result"]');
  result.required=needsResult;
  if(!needsResult)result.value='';
});

$('#form-fields').addEventListener('click',event=>{
  const input=event.target;
  if(!['deadline','completed'].includes(input.name)||input.type!=='date'||!input.showPicker)return;
  try{input.showPicker();}catch{/* The native calendar icon remains available. */}
});
