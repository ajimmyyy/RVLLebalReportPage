import {useRef,useState} from 'react';
import {downloadAssignmentImage} from './assignmentImage';
import {boardColumn,personName,weekOf} from './model';
import type {Snapshot,Task} from './model';

const headers=[
  ['編號','No.'],
  ['資料批次','Data Batch'],
  ['Rank'],
  ['負責同學','Assigned Student'],
  ['工作內容','Task'],
  ['分配新資料時間','Assignment Date'],
  ['預計繳交時間','Expected Due Date'],
];

function taskDescription(task:Task,weekStart:string){
  if(task.returned_from_review)return ['修正上週的標注','Revise prior annotations'];
  if(task.started_at&&task.started_at<weekStart)return ['持續上週的標注','Continue prior annotation'];
  return ['標註新資料','Annotate new data'];
}

export function WeeklyAssignments({data,date}:{data:Snapshot;date:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [light,setLight]=useState(false);
  const [exporting,setExporting]=useState(false);
  const tasks=boardColumn(data.tasks,'active',data.people);
  const tasksByStudent=new Map<string|null,{task:Task;number:number}[]>();
  tasks.forEach((task,index)=>{
    const row={task,number:index+1};
    const group=tasksByStudent.get(task.annotator_id);
    if(group)group.push(row);
    else tasksByStudent.set(task.annotator_id,[row]);
  });

  const {start:weekStart,end:weekEnd}=weekOf(date);

  async function exportImage(){
    if(!dialog.current||exporting)return;
    setExporting(true);
    try{
      await downloadAssignmentImage(dialog.current,weekStart);
    }catch{
      window.alert('無法匯出工作分配圖片，請稍後再試。');
    }finally{
      setExporting(false);
    }
  }

  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>當週工作分配</button>
    <dialog ref={dialog} className="weekly-assignments" data-theme={light?'light':'dark'}
      aria-labelledby="weekly-assignments-title" aria-describedby="weekly-assignments-summary">
      <div className="dialog-heading">
        <div>
          <h2 id="weekly-assignments-title">當週工作分配</h2>
          <p id="weekly-assignments-summary">{weekStart} ～ {weekEnd} · 目前標註中 {tasks.length} 份</p>
        </div>
        <div className="assignment-actions">
          <button type="button" className="button" disabled={exporting} onClick={exportImage}>{exporting?'匯出中…':'下載 PNG'}</button>
          <button type="button" className="button assignment-theme-toggle" aria-pressed={light} onClick={()=>setLight(current=>!current)}>淺色模式</button>
          <button type="button" className="icon-button close-dialog" aria-label="關閉當週工作分配" onClick={()=>dialog.current?.close()}/>
        </div>
      </div>
      <div className="table-shell" role="region" aria-label="工作分配表" tabIndex={0}>
        <table>
          <thead><tr>{headers.map(([title,english])=><th key={title} scope="col">
            {title}{english&&<span lang="en">{english}</span>}
          </th>)}</tr></thead>
          {[...tasksByStudent].map(([student,group],groupIndex)=><tbody key={student??''} data-stripe={groupIndex%2?'even':'odd'}>
            {group.map(({task,number},index)=>{
              const [description,english]=taskDescription(task,weekStart);
              return <tr key={task.id}>
                <td>{number}</td>
                <td><strong>{task.batch}</strong></td>
                <td>{task.rank}</td>
                {index===0&&<th scope="rowgroup" className="assignment-student" rowSpan={group.length}>{personName(data.people,student)}</th>}
                <td>{description}<span lang="en">{english}</span></td>
                <td>{task.started_at??'—'}</td>
                <td>{task.deadline??'—'}</td>
              </tr>;
            })}
          </tbody>)}
          {!tasks.length&&<tbody><tr><td className="empty-state" colSpan={headers.length}>目前沒有標註中的工作</td></tr></tbody>}
        </table>
      </div>
    </dialog>
  </>;
}
