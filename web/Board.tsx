import {useState} from 'react';
import {Options} from './Editor';
import {PersonAvatar} from './PersonAvatar';
import {PersonSelect} from './PersonSelect';
import {boardColumn,checks,format,moves,overdue,personName,rate,rateLabel,statuses,results,taskDurationLabel} from './model';
import type {AssignmentCounts,EditorState,Snapshot,Status,Task} from './model';
type Edit = (editor:EditorState)=>void;

export function Board({data,tasks,counts,overall,members,edit,change}:{data:Snapshot;tasks:Task[];counts:Map<string,AssignmentCounts>;overall:number|null;members:Map<string,number>;edit:Edit;change:(task:Task,values:Record<string,unknown>,target?:Status)=>Promise<void>}){
  const [dragged,setDragged]=useState<Task|null>(null);
  const [hover,setHover]=useState<Status|null>(null);
  function move(task:Task,target:Status){
    if(!moves[task.status].includes(target))return;
    if(task.status==='active'&&target==='review')void change(task,{status:target},target);
    else edit({kind:'tasks',row:task,target});
  }
  return <><div className="board">{(Object.keys(statuses) as Status[]).map(status=>{
    const group=boardColumn(tasks,status,data.people);
    return <section key={status} className={'column'+(hover===status?' drag-over':'')} data-status={status} aria-label={statuses[status]}
      onDragOver={event=>{
        if(!dragged||!moves[dragged.status].includes(status)){setHover(null);return;}
        event.preventDefault();event.dataTransfer.dropEffect='move';setHover(status);
      }} onDrop={event=>{event.preventDefault();setHover(null);setDragged(null);if(dragged)move(dragged,status);}}>
      <div className="column-heading"><span className="status-dot"/>{statuses[status]}<span className="column-count">{group.length}</span>
        {status==='backlog'&&<button className="column-add" aria-label="新增資料" onClick={()=>edit({kind:'tasks',row:null})}>＋</button>}</div>
      {group.length===0&&<div className="column-empty">無卡片</div>}
      {group.map(task=>{
        const name=personName(data.people,task.annotator_id);
        const estimate=status==='backlog'?overall:status==='active'&&task.annotator_id?members.get(task.annotator_id):null;
        const open=()=>edit({kind:'tasks',row:task});
        return <article key={task.id} className={'task-card'+(overdue(task)?' task-overdue':'')+(dragged?.id===task.id?' dragging':'')}
          tabIndex={0} draggable data-id={task.id} aria-label={'查看 '+task.batch}
          onClick={event=>{if(!(event.target as HTMLElement).closest('button,select,input,label'))open();}}
          onKeyDown={event=>{if(event.currentTarget===event.target&&['Enter',' '].includes(event.key)){event.preventDefault();open();}}}
          onDragStart={event=>{if((event.target as HTMLElement).closest('button,select,input,label')){event.preventDefault();return;}
            event.dataTransfer.setData('text/plain',task.id);event.dataTransfer.effectAllowed='move';setDragged(task);}}
          onDragEnd={()=>{setDragged(null);setHover(null);}}>
          <div className="card-top"><h3>{task.batch}</h3><span className="rank">Rank {task.rank}</span><button type="button" className="card-menu" aria-label={'編輯 '+task.batch} onClick={open}>···</button></div>
          <div className="card-meta">
            <span className="card-quantity">{format(task.quantity)} obj</span>
            {(status==='active'||status==='review')&&task.returned_from_review&&<span className="card-returned">
              退回{task.returned_on&&<> <time dateTime={task.returned_on}>{task.returned_on}</time></>}
            </span>}
          </div>
          {status==='backlog'?<label className="inline-label">指派標註人員<PersonSelect people={data.people} counts={counts} className="card-select" value="" onChange={event=>{
            if(event.target.value)edit({kind:'tasks',row:task,target:'active',person:event.target.value});
          }}/></label>:<div className="card-person"><PersonAvatar id={task.annotator_id} name={name}/>{name}</div>}
          {status==='active'&&<div className="card-bottom">
            <span>標注時間{overdue(task)&&<small className="deadline-warning">逾期</small>}</span>
            <button className="annotation-dates" onClick={open} aria-label={`開始 ${task.started_at??'未設定'}，截止 ${task.deadline??'未設定'}，編輯標注時間`}>
              <span className="date-chip" title="本次指派的開始標註日期">{task.started_at??'未設定'}</span>
              <span className="date-separator">～</span>
              <span className={'date-chip'+(overdue(task)?' overdue':'')} title="標註截止日期">{task.deadline??'未設定'}</span>
            </button>
          </div>}
          {status==='review'&&<div className="review-controls"><label><span className="inline-label">檢查狀態</span>
            <select className="card-select" value={task.check_status} onChange={event=>{
              const check=event.target.value;
              if(check==='完成檢查'&&!task.check_result)edit({kind:'tasks',row:task,check});
              else void change(task,{check_status:check});
            }}><Options items={checks.map(value=>[value,value])}/></select></label>
            {task.check_status==='完成檢查'&&<label><span className="inline-label">檢查結果</span><select className="card-select" value={task.check_result??''} onChange={event=>void change(task,{check_result:event.target.value})}><Options items={results.map(value=>[value,value])}/></select></label>}
          </div>}
          {!!estimate&&estimate>0&&<div className="done-line"><span>預期標註時間</span><strong>{format(task.quantity/estimate)} hr</strong></div>}
          {status==='done'&&<><div className="done-line"><span>{task.completed_at}</span><strong>{task.check_status}</strong></div>
            <div className="done-line"><span>{taskDurationLabel(task.total_hours)} · 總用時</span><strong>{rateLabel(rate(task))}</strong></div></>}
        </article>;
      })}
    </section>;
  })}</div><footer className="page-footer">顯示 {tasks.length} / {data.tasks.length} 份資料</footer></>;
}

