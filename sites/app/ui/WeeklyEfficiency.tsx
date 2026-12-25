import {useRef,useState} from 'react';
import {boardColumn,format,personName,rateLabel,taskDurationLabel,weekOf} from './model';
import type {Snapshot,Task} from './model';

function MetricBar({value,max,label}:{value:number|null;max:number;label:string}){
  return <>
    <span className="efficiency-value">{label}</span>
    {value!==null&&<div className="efficiency-track" aria-hidden="true">
      <div className="efficiency-bar" style={{width:`${max>0?value/max*100:0}%`}}/>
    </div>}
  </>;
}

function EfficiencyChart({data}:{data:Snapshot}){
  const rows=boardColumn(data.tasks,'review',data.people);
  if(!rows.length)return <p className="empty-state">目前沒有檢查中的資料</p>;

  type ChartRow = {task:Task;hours:number|null;efficiency:number|null};
  const groups=new Map<string|null,ChartRow[]>();
  let maxHours=0;
  let maxEfficiency=0;
  for(const task of rows){
    const hours=task.review_hours==null?null:Number(task.review_hours);
    const efficiency=hours!==null&&hours>0?task.quantity/hours:null;
    const row={task,hours,efficiency};
    const group=groups.get(task.annotator_id);
    if(group)group.push(row);
    else groups.set(task.annotator_id,[row]);
    maxHours=Math.max(maxHours,hours??0);
    maxEfficiency=Math.max(maxEfficiency,efficiency??0);
  }

  return <div className="table-shell efficiency-chart" role="region" aria-label="檢查中資料的階段用時與標注效率圖" tabIndex={0}>
    <table>
      <thead><tr>
        <th scope="col">資料批次</th>
        <th scope="col">階段用時</th>
        <th scope="col">標注效率</th>
      </tr></thead>
      {[...groups].map(([student,tasks])=><tbody key={student??''}>
        <tr><th scope="rowgroup" colSpan={3}>{personName(data.people,student)}</th></tr>
        {tasks.map(({task,hours,efficiency})=><tr key={task.id}>
          <th scope="row" className="efficiency-batch">
            <strong>{task.batch}</strong>
            <span>Rank {task.rank} · {format(task.quantity)} obj</span>
          </th>
          <td className="efficiency-duration"><MetricBar value={hours} max={maxHours}
            label={hours===null?'未填寫':taskDurationLabel(task.review_hours)}/></td>
          <td className="efficiency-rate"><MetricBar value={efficiency} max={maxEfficiency} label={rateLabel(efficiency)}/></td>
        </tr>)}
      </tbody>)}
    </table>
  </div>;
}

export function WeeklyEfficiency({data,date}:{data:Snapshot;date:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  const {start,end}=weekOf(date);
  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={()=>{
      dialog.current?.showModal();setOpen(true);
    }}>當週標注效率</button>
    <dialog ref={dialog} className="weekly-efficiency" onClose={()=>setOpen(false)}
      aria-labelledby="weekly-efficiency-title" aria-describedby="weekly-efficiency-summary">
      <div className="dialog-heading">
        <div>
          <h2 id="weekly-efficiency-title">當週標注效率</h2>
          <p id="weekly-efficiency-summary">{start} ～ {end} · 目前檢查中的資料</p>
          <p>標注效率 = 資料數量 ÷ 階段用時</p>
        </div>
        <button type="button" className="icon-button close-dialog" aria-label="關閉當週標注效率" onClick={()=>dialog.current?.close()}/>
      </div>
      {open&&<EfficiencyChart data={data}/>}
    </dialog>
  </>;
}
