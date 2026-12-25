import {Fragment,useRef,useState} from 'react';
import {message} from './data';
import {dateTime,durationLabel,format,personName} from './model';
import type {Snapshot,Task} from './model';
import {PersonAvatar} from './PersonAvatar';
import './payroll.css';

const minutes=(task:Task)=>Math.round(Number(task.total_hours)*60);
const duration=(rows:Task[])=>durationLabel(rows.reduce((sum,row)=>sum+minutes(row),0));
const key=(row:Task)=>row.id+'-'+row.version;
const code=(row:Task)=>row.batch+' / '+row.rank;
const rateKey='payroll.hourlyRate';
type Props={
  data:Snapshot; saving:boolean; notify:(text:string)=>void;
  submit:(values:Record<string,unknown>)=>Promise<void>;
};

export function Payroll({data,saving,notify,submit}:Props){
  const [paid,setPaid]=useState(false);
  const [rate,setRate]=useState(()=>localStorage.getItem(rateKey)??'');
  const [expanded,setExpanded]=useState(new Set<string>());
  const [selected,setSelected]=useState(new Set<string>());
  const [preview,setPreview]=useState<Task[]>([]);
  const [error,setError]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const eligible=data.tasks.filter(t=>t.status==='done'&&minutes(t)>0);
  const rows=eligible.filter(t=>!!t.paid_at===paid);
  const groups=new Map<string,Task[]>();
  for(const row of rows){
    const id=row.annotator_id!;
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id)!.push(row);
  }
  const chosen=rows.filter(t=>selected.has(key(t)));
  const validRate=/^\d{1,8}(\.\d{1,2})?$/.test(rate)&&Number(rate)>0;
  const ready=paid||validRate;
  const name=(row:Task)=>personName(data.people,row.annotator_id);
  const hourly=(row:Task)=>Number(row.paid_rate??rate);
  // Round once per task to whole dollars so subtotals match the checked rows.
  function amount(list:Task[]){
    if(!ready)return '—';
    const dollars=list.reduce((sum,t)=>sum+Math.round(minutes(t)*Math.round(hourly(t)*100)/6000),0);
    return 'NT$ '+format(dollars);
  }
  function checkbox(list:Task[],label:string){
    const count=list.filter(t=>selected.has(key(t))).length;
    return <input type="checkbox" aria-label={label} disabled={!list.length}
      checked={!!count&&count===list.length}
      ref={el=>{if(el)el.indeterminate=count>0&&count<list.length;}}
      onChange={e=>{
        const next=new Set(selected);
        for(const row of list)e.target.checked?next.add(key(row)):next.delete(key(row));
        setSelected(next);
      }}/>;
  }
  function open(list:Task[]){
    setPreview(list);setError('');dialog.current?.showModal();
  }
  async function confirm(){
    try{
      await submit({action:paid?'reverse':'pay',rate:paid?undefined:rate,items:preview.map(({id,version})=>({id,version}))});
    }catch(err){setError(message(err));return;}
    dialog.current?.close();setSelected(new Set());
    notify(preview.length+' 份資料已移至「'+(paid?'未核銷':'已核銷')+'」');
  }
  return <div className="payroll">
    <section className="page-heading"><h1>薪資核銷</h1>
      <div className="pay-controls">
        {!paid&&<label>時薪（NT$）<input type="text" inputMode="decimal" placeholder="輸入時薪" value={rate}
          aria-invalid={!!rate&&!validRate} onChange={e=>setRate(e.target.value.trim())}
          onBlur={()=>{if(validRate)localStorage.setItem(rateKey,rate);else localStorage.removeItem(rateKey);}}/></label>}
        <button className="button primary" disabled={saving||!chosen.length||!ready} onClick={()=>open(chosen)}>
          {paid?'撤銷核銷':'核銷'}（{chosen.length}）</button>
      </div>
    </section>
    {!paid&&rate&&!validRate&&<p role="alert">時薪須大於 0，最多 8 位整數、2 位小數。</p>}
    <div className="pay-bar">
      <div className="pay-tabs">{[false,true].map(value=><button key={String(value)} aria-pressed={paid===value}
        onClick={()=>{if(value!==paid){setPaid(value);setSelected(new Set());setExpanded(new Set());}}}>
        {value?'已核銷':'未核銷'} <span>{eligible.filter(t=>!!t.paid_at===value).length}</span></button>)}</div>
      <div>{chosen.length?'已勾選 '+chosen.length+' 份':'共 '+groups.size+' 人'}　{duration(chosen.length?chosen:rows)}　<strong>{amount(chosen.length?chosen:rows)}</strong></div>
    </div>
    <div className="table-shell"><table className="pay-table" aria-label={paid?'已核銷':'未核銷'}>
      <colgroup><col className="pay-check"/><col/><col className="pay-date"/><col className="pay-hours"/><col className="pay-rate"/><col className="pay-amount"/>{paid&&<col className="pay-actions"/>}</colgroup>
      <thead><tr><th>{checkbox(rows,'全選')}</th><th>標註人員 / 批次與編號</th><th>份數 / 完成日期</th><th>標註時數</th><th>時薪（NT$）</th><th>金額</th>{paid&&<th>核銷時間 / 操作</th>}</tr></thead>
      <tbody>{[...groups].map(([id,list])=>{
        const show=expanded.has(id),person=name(list[0]);
        const toggle=()=>{
          const next=new Set(expanded);
          show?next.delete(id):next.add(id);setExpanded(next);
        };
        return <Fragment key={id}>
          <tr className="pay-group" onClick={toggle}>
            <td onClick={e=>e.stopPropagation()}>{checkbox(list,'選取 '+person)}</td>
            <td><button aria-expanded={show}>{show?'▾':'▸'} <PersonAvatar id={id} name={person}/>{person}</button></td>
            <td>{list.length} 份</td><td>{duration(list)}</td>
            <td>{!ready?'—':list.every(t=>hourly(t)===hourly(list[0]))?format(hourly(list[0])):'多種時薪'}</td>
            <td><strong>{amount(list)}</strong></td>{paid&&<td/>}
          </tr>
          {show&&list.map(t=><tr className="pay-detail" key={t.id}>
            <td>{checkbox([t],'選取 '+code(t))}</td><td>└　{code(t)}</td><td>{t.completed_at}</td>
            <td>{duration([t])}</td><td>{ready?format(hourly(t)):'—'}</td><td>{amount([t])}</td>
            {paid&&<td>{dateTime(t.paid_at)} <button className="button" disabled={saving} onClick={()=>open([t])}>撤銷核銷</button></td>}
          </tr>)}
        </Fragment>;
      })}</tbody>
    </table>{!rows.length&&<div className="empty-state">{paid?'尚無核銷紀錄':'目前沒有待核銷的資料'}</div>}</div>
    <dialog ref={dialog} aria-labelledby="pay-title" onCancel={e=>{if(saving)e.preventDefault();}}>
      <h2 id="pay-title">{paid?'撤銷核銷':'核對薪資明細'}</h2>
      <p>{paid?'確認後，以下資料會回到「未核銷」，再次核銷時可重新設定時薪。':'確認後，以下資料會移至「已核銷」並鎖定。'}</p>
      <div className="table-shell"><table><thead><tr><th>人員</th><th>批次 / 編號</th><th>標註時數</th><th>時薪</th><th>金額</th></tr></thead>
        <tbody>{preview.map(t=><tr key={t.id}><td>{name(t)}</td><td>{code(t)}</td><td>{duration([t])}</td><td>{format(hourly(t))}</td><td>{amount([t])}</td></tr>)}</tbody>
      </table></div>
      <div className="pay-bar"><span>{preview.length} 份</span><span>總時數　{duration(preview)}</span><strong>總金額　{amount(preview)}</strong></div>
      {error&&<p role="alert">{error}</p>}
      <div className="dialog-footer"><button className="button" disabled={saving} onClick={()=>dialog.current?.close()}>取消</button>
        <button className="button primary" disabled={saving} onClick={confirm}>{paid?'確認撤銷核銷':'確認核銷'}</button></div>
    </dialog>
  </div>;
}
