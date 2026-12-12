import {useState} from 'react';
import {dateTime,durationLabel,format,overdue,personName,rate,rateLabel,statuses,taskDurationLabel} from './model';
import type {EditorState,Kind,Person,Snapshot,Task} from './model';
import {PersonAvatar} from './PersonAvatar';

type Remove=(kind:Kind,id:string,version:string)=>Promise<void>;
export function Removal({kind,row,remove,saving}:{kind:Kind;row:Task|Person;remove:Remove;saving:boolean}){
  const [confirmedVersion,setConfirmedVersion]=useState<string|null>(null);
  const name='batch' in row?row.batch:row.name;
  const confirmed=confirmedVersion===row.version;
  return <button type="button" className="remove-button" disabled={saving} aria-label={(confirmed?'確認移除 ':'移除 ')+name}
    onBlur={()=>setConfirmedVersion(null)} onClick={event=>{
      event.stopPropagation();
      if(!confirmed){setConfirmedVersion(row.version);return;}
      setConfirmedVersion(null);void remove(kind,row.id,row.version);
    }}>{confirmed?'確認移除':<span aria-hidden="true">🗑︎</span>}</button>;
}

export function DataList({data,tasks,edit,remove,saving}:{data:Snapshot;tasks:Task[];edit:(editor:EditorState)=>void;remove:Remove;saving:boolean}){
  const [selected,setSelected]=useState(new Set<string>());
  const [page,setPage]=useState(1);
  const [sort,setSort]=useState('updated');
  const ordered=[...tasks].sort((a,b)=>{
    if(sort==='batch')return a.batch.localeCompare(b.batch,'zh-TW',{numeric:true})||a.rank.localeCompare(b.rank);
    if(sort==='deadline')return (a.deadline??'9999').localeCompare(b.deadline??'9999');
    return Date.parse(b.updated_at)-Date.parse(a.updated_at);
  });
  const pages=Math.max(1,Math.ceil(ordered.length/25)), current=Math.min(page,pages);
  const visible=ordered.slice((current-1)*25,current*25);
  const chosen=data.tasks.filter(task=>selected.has(task.id));
  const checked=visible.filter(task=>selected.has(task.id)).length;
  function toggle(ids:string[],on:boolean){
    setSelected(prev=>{const next=new Set(prev);for(const id of ids)if(on)next.add(id);else next.delete(id);return next;});
  }
  return <><div className="table-shell data-list">
    <div className="selection-info"><span>已選 {chosen.length} 份 · {format(chosen.reduce((sum,t)=>sum+t.quantity,0))} obj</span>
      <label>排序 <select id="data-sort" value={sort} onChange={e=>{setSort(e.target.value);setPage(1);}}><option value="updated">最近修改</option><option value="batch">批次與 Rank</option><option value="deadline">截止日期由近至遠</option></select></label></div>
    <div className="data-scroll"><table><thead><tr><th><input type="checkbox" aria-label="勾選本頁資料" checked={!!visible.length&&checked===visible.length}
      ref={node=>{if(node)node.indeterminate=checked>0&&checked<visible.length;}} onChange={e=>toggle(visible.map(t=>t.id),e.target.checked)}/></th>
      <th>資料批次</th><th>狀態 / 指派人員</th><th>開始 / 截止日期</th><th>總用時間</th><th>效率</th><th>最後修改</th><th className="remove-cell">操作</th></tr></thead>
      <tbody>{visible.map(t=><tr key={t.id} data-task-row={t.id} onClick={()=>edit({kind:'tasks',row:t,full:true})}>
        <td onClick={e=>e.stopPropagation()}><input aria-label={'選取 '+t.batch+' Rank '+t.rank} type="checkbox" checked={selected.has(t.id)} onChange={e=>toggle([t.id],e.target.checked)}/></td>
        <td><button className="batch-link">{t.batch}</button><small>Rank {t.rank} · {format(t.quantity)} obj</small></td>
        <td><span className={'badge '+t.status}>{statuses[t.status]}</span><small>{personName(data.people,t.annotator_id)}</small></td>
        <td>{t.started_at??'—'}<small className={overdue(t)?'deadline-warning':undefined}>{overdue(t)&&'逾期 · '}截止 {t.deadline??'未設定'}</small></td>
        <td>{taskDurationLabel(t.total_hours)}</td><td>{rateLabel(rate(t))}</td>
        <td>{t.updated_by_name??'未記錄'}<small>{dateTime(t.updated_at)}</small></td>
        <td className="remove-cell" onClick={e=>e.stopPropagation()}><Removal kind="tasks" row={t} remove={remove} saving={saving}/></td>
      </tr>)}</tbody></table></div>
    {!visible.length&&<div className="empty-state">{data.tasks.length?'沒有符合條件的資料。':'尚無資料'}</div>}
    <div className="data-pager"><span>共 {tasks.length} 份 · 第 {current} / {pages} 頁</span>
      <button className="button" disabled={current===1} onClick={()=>setPage(current-1)}>上一頁</button>
      <button className="button" disabled={current===pages} onClick={()=>setPage(current+1)}>下一頁</button></div>
  </div><footer className="page-footer">顯示 {visible.length} 份，資料庫共 {data.tasks.length} 份</footer></>;
}

export function PeopleList({data,query,members,memberHours,edit,remove,saving}:{data:Snapshot;query:string;members:Map<string,number>;memberHours:Map<string,number>;edit:(editor:EditorState)=>void;remove:Remove;saving:boolean}){
  const annotators=data.people.filter(p=>!p.is_administrator);
  const people=annotators.filter(p=>[p.name,p.email,p.student_number].some(value=>value.toLowerCase().includes(query)));
  return <><div className="table-shell"><table><thead><tr>{['標註人員','學號','電子郵件','人員狀態','標註中','檢查中','已完成','總標註時間','個人效率'].map(title=><th key={title}>{title}</th>)}<th className="remove-cell">操作</th></tr></thead>
    <tbody>{people.map(p=><tr key={p.id} data-person-row={p.id} onClick={()=>edit({kind:'people',row:p})}>
      <td><button className="people-name batch-link"><PersonAvatar id={p.id} name={p.name}/>{p.name}</button></td>
      <td>{p.student_number}</td><td>{p.email}</td><td><span className={'badge '+(p.enabled?'enabled':'disabled')}>{p.enabled?'啟用':'停用'}</span></td>
      {(['active','review','done'] as const).map(status=><td key={status}>{data.tasks.filter(t=>t.annotator_id===p.id&&t.status===status).length}</td>)}
      <td>{durationLabel(Math.round((memberHours.get(p.id)??0)*60))}</td>
      <td>{rateLabel(members.get(p.id))}</td><td className="remove-cell" onClick={e=>e.stopPropagation()}><Removal kind="people" row={p} remove={remove} saving={saving}/></td>
    </tr>)}</tbody></table>{!people.length&&<div className="empty-state">找不到符合的人員。</div>}</div>
    <footer className="page-footer">共 {people.length} 位標註人員 · {annotators.filter(p=>p.enabled).length} 位啟用中</footer></>;
}

