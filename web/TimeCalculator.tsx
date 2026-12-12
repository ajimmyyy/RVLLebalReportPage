import {useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {durationLabel} from './model';

type DurationRow = {id:number;hours:string;minutes:string};
const emptyRow = (id:number):DurationRow => ({id,hours:'',minutes:''});

function validPart(value:string){
  return /^\d*$/.test(value)&&Number.isSafeInteger(Number(value));
}

export function TimeCalculator({onApply}:{onApply?:(minutes:number)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const id=useId();
  const nextRowId=useRef(2);
  const [rows,setRows]=useState(()=>[emptyRow(0),emptyRow(1)]);
  const hasValues=rows.some(row=>row.hours!==''||row.minutes!=='');
  const invalid=rows.some(row=>!validPart(row.hours)||!validPart(row.minutes)||Number(row.minutes)>59);
  const total=rows.reduce((sum,row)=>sum+Number(row.hours)*60+Number(row.minutes),0);
  const error=invalid?'請輸入非負整數，分鐘須為 0 到 59。':!Number.isSafeInteger(total)?'合計時間超出可計算範圍。':'';

  function update(id:number,field:'hours'|'minutes',value:string){
    setRows(current=>current.map(row=>row.id===id?{...row,[field]:value}:row));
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
            onClick={()=>setRows(current=>current.filter(entry=>entry.id!==row.id))}>刪除</button>
        </fieldset>)}
      </div>
      <button type="button" className="button" onClick={()=>{
        const row=emptyRow(nextRowId.current++);
        setRows(current=>[...current,row]);
      }}>＋ 新增一筆</button>
      <output className="time-result">
        <small>合計</small>
        {error||(hasValues?durationLabel(total):'請輸入要相加的時間')}
      </output>
      {onApply&&<button type="button" className="button primary" disabled={!hasValues||!!error} onClick={()=>{
        onApply(total);
        dialog.current?.close();
      }}>帶入總用時間</button>}
    </dialog>,document.body)}
  </>;
}
