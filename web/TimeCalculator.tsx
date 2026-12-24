import {useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {durationLabel} from './model';
import type {TimeEntry} from './model';

const emptyRow = (id:number):TimeEntry => ({id,hours:'',minutes:''});
const emptyRows=[emptyRow(0),emptyRow(1)];

function validPart(value:string){
  return /^\d*$/.test(value)&&Number.isSafeInteger(Number(value));
}

const sumMinutes=(rows:TimeEntry[])=>rows.reduce((sum,row)=>sum+Number(row.hours)*60+Number(row.minutes),0);
export function timeEntriesError(rows:TimeEntry[]){
  if(rows.some(row=>!validPart(row.hours)||!validPart(row.minutes)||Number(row.minutes)>59))return '請輸入非負整數，分鐘須為 0 到 59。';
  return Number.isSafeInteger(sumMinutes(rows))?'':'合計時間超出可計算範圍。';
}

export function TimeCalculator({onApply,applyLabel='帶入總用時間',entries,onEntriesChange}:{
  onApply?:(minutes:number)=>void;applyLabel?:string;entries?:TimeEntry[];onEntriesChange?:(entries:TimeEntry[])=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const id=useId();
  const [localRows,setLocalRows]=useState(emptyRows);
  const rows=entries?(entries.length?entries:emptyRows):localRows;
  const setRows=onEntriesChange??setLocalRows;
  const hasValues=rows.some(row=>row.hours!==''||row.minutes!=='');
  const total=sumMinutes(rows);
  const error=timeEntriesError(rows);

  function update(rowId:number,field:'hours'|'minutes',value:string){
    setRows(rows.map(row=>row.id===rowId?{...row,[field]:value}:row));
  }

  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>時間計算機</button>
    {createPortal(<dialog ref={dialog} className="time-calculator" aria-labelledby={`${id}-title`} onCancel={event=>event.stopPropagation()}>
      <div className="dialog-heading">
        <h2 id={`${id}-title`}>時間計算機</h2>
        <button type="button" className="icon-button close-dialog" aria-label="關閉時間計算機" onClick={()=>dialog.current?.close()}/>
      </div>
      <div className="time-entries">
        {rows.map((row,index)=><fieldset className="time-entry" key={row.id}>
          <legend>第 {index+1} 筆</legend>
          <div className="time-inputs">
            <label className="field">小時<input inputMode="numeric" value={row.hours} aria-invalid={!validPart(row.hours)}
              onChange={event=>update(row.id,'hours',event.target.value)}/></label>
            <label className="field">分鐘<input inputMode="numeric" value={row.minutes} aria-invalid={!validPart(row.minutes)||Number(row.minutes)>59}
              onChange={event=>update(row.id,'minutes',event.target.value)}/></label>
          </div>
          <button type="button" className="button" aria-label={`刪除第 ${index+1} 筆`} disabled={rows.length===1}
            onClick={()=>setRows(rows.filter(entry=>entry.id!==row.id))}>刪除</button>
        </fieldset>)}
      </div>
      <button type="button" className="button" onClick={()=>{
        const nextId=rows.reduce((max,row)=>Math.max(max,row.id),-1)+1;
        setRows([...rows,emptyRow(nextId)]);
      }}>＋ 新增一筆</button>
      <output className="time-result">
        <small>合計</small>
        {error||(hasValues?durationLabel(total):'請輸入要相加的時間')}
      </output>
      {onApply&&<button type="button" className="button primary" disabled={!hasValues||!!error} onClick={()=>{
        onApply(total);
        dialog.current?.close();
      }}>{applyLabel}</button>}
    </dialog>,document.body)}
  </>;
}
