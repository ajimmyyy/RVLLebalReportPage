import {useEffect,useRef,useState} from 'react';
import type {FormEvent,InputHTMLAttributes,ReactNode} from 'react';
import {checks,dateTime,moves,personName,results,splitDuration,statuses,today} from './model';
import type {AssignmentCounts,EditorState,Snapshot,Status,TimeEntry} from './model';
import {message} from './data';
import {PersonSelect} from './PersonSelect';
import {TimeCalculator,timeEntriesError} from './TimeCalculator';

type Option=[string,string];
export const statusOptions=Object.entries(statuses) as Option[];
const choices=(values:string[]):Option[]=>values.map(value=>[value,value]);
function durationParts(value?:number|null){
  if(value==null)return {hours:'',minutes:''};
  const {hours,minutes}=splitDuration(Math.round(Number(value)*60));
  return {hours:String(hours),minutes:String(minutes)};
}
export function Options({items}:{items:Option[]}){
  return <>{items.map(([value,label])=><option key={value} value={value}>{label}</option>)}</>;
}
function Field({label,...props}:InputHTMLAttributes<HTMLInputElement>&{label:string}){
  return <label className="field">{label}<input {...props} onClick={event=>{
    if(props.type==='date'){try{event.currentTarget.showPicker?.();}catch{/* Native control remains available. */}}
  }}/></label>;
}
function Select({label,name,items,value,onChange,disabled,required}:{label:string;name:string;items:Option[];value:string;onChange?:(value:string)=>void;disabled?:boolean;required?:boolean}){
  return <label className="field">{label}<select name={name} {...(onChange?{value,onChange:event=>onChange(event.target.value)}:{defaultValue:value})} disabled={disabled} required={required}><Options items={items}/></select></label>;
}
export type Save = (kind:EditorState['kind'],method:string,id:string|null,values:Record<string,unknown>,target?:Status,draftKey?:string)=>Promise<void>;

export function Editor({offline,editor,data,counts,onClose,save,saving}:{offline:boolean;editor:EditorState;data:Snapshot;counts:Map<string,AssignmentCounts>;onClose:()=>void;save:Save;saving:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  const draft=useRef(crypto.randomUUID());
  const [error,setError]=useState('');
  const task=editor.kind==='tasks'?editor.row:null;
  const person=editor.kind==='people'?editor.row:null;
  const [stage,setStage]=useState<Status>(editor.kind==='tasks'?(editor.target??task?.status??'backlog'):'backlog');
  const [check,setCheck]=useState(editor.kind==='tasks'?(editor.check??task?.check_status??checks[0]):checks[0]);
  const [assignee,setAssignee]=useState(editor.kind==='tasks'?(editor.person??task?.annotator_id??''):'');
  const [startDraft,setStartDraft]=useState<string|null>(null);
  const assigning=assignee && assignee!==task?.annotator_id && (stage==='active'||stage==='backlog');
  const [completed,setCompleted]=useState(task?.completed_at??(stage==='done'?today():''));
  const [durationDraft,setDuration]=useState<ReturnType<typeof durationParts>|null>(null);
  const initialReviewDuration=durationParts(task?.review_hours);
  const [reviewDuration,setReviewDuration]=useState(initialReviewDuration);
  const [reviewEntriesDraft,setReviewEntries]=useState<TimeEntry[]|null>(null);
  const [totalEntriesDraft,setTotalEntries]=useState<TimeEntry[]|null>(null);
  const completing=stage==='done'&&task?.status!=='done';
  const inheritsReview=completing&&task?.status==='review';
  const reviewIsBlank=reviewDuration.hours===''&&reviewDuration.minutes==='';
  const reviewDurationChanged=reviewDuration.hours!==initialReviewDuration.hours||reviewDuration.minutes!==initialReviewDuration.minutes;
  const reviewEntries=reviewEntriesDraft??task?.review_time_entries??[];
  const duration=durationDraft??(inheritsReview&&!reviewIsBlank?reviewDuration:durationParts(task?.total_hours));
  const totalEntries=totalEntriesDraft??(inheritsReview&&(!reviewIsBlank||reviewEntries.length)?reviewEntries:task?.total_time_entries??[]);
  const latest=editor.row&&data[editor.kind].find(entry=>entry.id===editor.row!.id);
  const conflict=editor.row&&(!latest||latest.version!==editor.row.version);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const title=editor.kind==='people'?(person?'人員詳情與編輯':'新增標註人員'):
    task?(editor.full?'完整資料編輯':editor.target?'移至'+statuses[stage]:statuses[stage]+' · 編輯'):'新增資料';

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(conflict||saving)return;
    setError('');
    const fields=Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>;
    const id=editor.row?.id??null;
    const values:Record<string,unknown>={};
    let target:Status|undefined;
    if(editor.kind==='people'){
      Object.assign(values,{name:fields.name.trim(),email:fields.email.trim(),student_number:fields.student_number.trim(),enabled:fields.enabled==='true'});
    }else{
      const next=(!task||task.status==='backlog')&&fields.annotator_id?'active':stage;
      if(task&&next!==task.status){
        if(!moves[task.status].includes(next)){setError('請依工作欄位的順序移動。');return;}
        target=next;values.status=next;
      }
      for(const key of ['batch','rank','annotator_id','deadline','started_at','completed_at','check_status','check_result']){
        if(key in fields)values[key]=fields[key].trim()||null;
      }
      if('quantity' in fields)values.quantity=Number(fields.quantity);
      if('review_hours' in fields){
        if(reviewDurationChanged)values.review_hours=reviewIsBlank?null:(Number(reviewDuration.hours)*60+Number(reviewDuration.minutes))/60;
        if(reviewEntriesDraft)values.review_time_entries=reviewEntries;
      }
      if('duration_hours' in fields){
        const blank=duration.hours===''&&duration.minutes==='';
        if(blank&&next==='done'){setError('請填寫總用時間。');return;}
        if(durationDraft||(inheritsReview&&reviewDurationChanged)){
          values.total_hours=blank?null:(Number(duration.hours)*60+Number(duration.minutes))/60;
        }
        if(totalEntriesDraft||(inheritsReview&&(reviewEntriesDraft||reviewDurationChanged)))values.total_time_entries=totalEntries;
      }
      for(const key of ['review_time_entries','total_time_entries']){
        if(key in values){
          const invalid=timeEntriesError(values[key] as TimeEntry[]);
          const label=key==='review_time_entries'?'階段用時':'總用時間';
          if(invalid){setError(`${label}的時間計算機：${invalid}`);return;}
        }
      }
      if(check!==checks[1] && 'check_status' in values)values.check_result=null;
      if(completing){delete values.check_status;delete values.check_result;values.completed_at=completed||today();}
      if(next==='active'&&!(values.deadline??task?.deadline)){setError('指派時請填寫 Deadline。');return;}
    }
    if(editor.row){
      const previous=editor.row as unknown as Record<string,unknown>;
      for(const key of Object.keys(values)){
        if(key==='started_at'&&assigning&&startDraft!==null)continue;
        if(inheritsReview&&(key==='total_hours'||key==='total_time_entries'))continue;
        if(values[key]===previous[key]||(key==='total_hours'&&values[key]!=null&&previous[key]!=null&&Number(values[key])===Number(previous[key]))
          ||(key.endsWith('_time_entries')&&JSON.stringify(values[key])===JSON.stringify(previous[key])))delete values[key];
      }
      if(!Object.keys(values).length){onClose();return;}
      values.version=editor.row.version;
    }
    try{await save(editor.kind,target||!id?'POST':'PATCH',id,values,target,draft.current);onClose();}
    catch(err){setError(message(err));}
  }

  let body:ReactNode;
  if(editor.kind==='people'){
    body=<>
      <Field label="姓名 *" name="name" defaultValue={person?.name} required maxLength={40}/>
      <Field label="學號 *" name="student_number" defaultValue={person?.student_number} required maxLength={40}/>
      <Field label="電子郵件 *" name="email" type="email" defaultValue={person?.email} required maxLength={150}/>
      <Select label="人員狀態" name="enabled" value={String(person?.enabled??true)} items={ [['true','啟用'],['false','停用']] }/>
    </>;
  }else{
    const quantity=<Field label="資料數量（obj） *" name="quantity" type="number" min={0} step={1} defaultValue={task?.quantity??0} required/>;
    const basic=<><Field label="資料批次 *" name="batch" defaultValue={task?.batch} required maxLength={100}/>
      <Field label="Rank *（三位數）" name="rank" defaultValue={task?.rank??'001'} inputMode="numeric" pattern="[0-9]{3}" maxLength={3} required/>{quantity}</>;
    const assignment=<label className="field">指派標註人員
      <PersonSelect name="annotator_id" value={assignee} onChange={event=>setAssignee(event.target.value)}
        people={data.people} counts={counts} current={task?.annotator_id}/>
    </label>;
    const deadline=<Field label="Deadline" name="deadline" type="date" defaultValue={task?.deadline??''} required={stage==='active'}/>;
    const review=<><Select label="檢查狀態" name="check_status" value={completing?'ITRI檢查':check} onChange={setCheck} items={choices(checks)} disabled={completing}/>
      {!completing&&check===checks[1]&&<Select label="檢查結果（必填）" name="check_result" value={task?.check_result??''} items={ [['','請選擇'],...choices(results)] } required/>}</>;
    const stageDuration=<div className="duration-field field full">
      <fieldset>
        <legend>階段用時（選填）</legend>
        <div className="time-inputs">
          <Field label="小時" name="review_hours" type="number" min={0} step={1} value={reviewDuration.hours} onChange={event=>{
            setReviewDuration({...reviewDuration,hours:event.target.value});
          }}/>
          <Field label="分鐘" name="review_minutes" type="number" min={0} max={59} step={1} value={reviewDuration.minutes} onChange={event=>{
            setReviewDuration({...reviewDuration,minutes:event.target.value});
          }}/>
        </div>
      </fieldset>
      <TimeCalculator entries={reviewEntries} onEntriesChange={setReviewEntries} applyLabel="帶入階段用時" onApply={total=>{
        const {hours,minutes}=splitDuration(total);
        setReviewDuration({hours:String(hours),minutes:String(minutes)});
      }}/>
    </div>;
    const completion=<><Field label="完成日期" name="completed_at" type="date" value={completed} onChange={e=>setCompleted(e.target.value)}/>
      <div className="duration-field field full">
        <fieldset>
          <legend>總用時間{stage==='done'?' *':''}</legend>
          <div className="time-inputs">
            <Field label="小時" name="duration_hours" type="number" min={0} step={1} value={duration.hours} onChange={event=>{
              setDuration({...duration,hours:event.target.value});
            }}/>
            <Field label="分鐘" name="duration_minutes" type="number" min={0} max={59} step={1} value={duration.minutes} onChange={event=>{
              setDuration({...duration,minutes:event.target.value});
            }}/>
          </div>
        </fieldset>
        <TimeCalculator entries={totalEntries} onEntriesChange={setTotalEntries} onApply={total=>{
          const {hours,minutes}=splitDuration(total);
          setDuration({hours:String(hours),minutes:String(minutes)});
        }}/>
      </div></>;
    body=editor.full?<><h3 className="form-section">資料識別</h3>{basic}
      <h3 className="form-section">指派與進度</h3>
      <Select label="工作狀態" name="status" value={stage} items={statusOptions} onChange={value=>{
        setStage(value as Status);if(value==='done'&&!completed)setCompleted(today());
      }}/>{assignment}{deadline}
      <Field label="開始標註日期" name="started_at" type="date" value={startDraft??(assigning?today():task?.started_at??'')}
        onChange={event=>setStartDraft(event.target.value)}/>
      <h3 className="form-section">檢查</h3>{review}{stage==='review'&&stageDuration}
      <h3 className="form-section">完成紀錄</h3>{completion}
      {task&&<div className="field full audit-details">紀錄資訊<small>創建時間：{dateTime(task.created_at)}<br/>最後修改時間：{dateTime(task.updated_at)}</small></div>}
    </>:!task?<>{basic}{assignment}{deadline}</>:<>
      <div className="field full task-context"><strong>{task.batch} · Rank {task.rank}</strong><small>{statuses[stage]} · {task.quantity} obj · {personName(data.people,task.annotator_id)}</small></div>
      {stage==='backlog'&&(editor.target?<div className="field full">撤回後將清除指派人員、開始標註日期與 Deadline。</div>:<>{assignment}{deadline}</>)}
      {stage==='active'&&<>{!task.annotator_id&&assignment}{deadline}</>}
      {stage==='review'&&<>{review}{quantity}{stageDuration}</>}
      {stage==='done'&&<>{quantity}{completion}</>}
    </>;
  }
  return <dialog ref={dialog} id="editor" aria-labelledby="dialog-title" onCancel={event=>{event.preventDefault();if(!saving)onClose();}}>
    <form onSubmit={submit}><div className="dialog-heading"><h2 id="dialog-title">{title}</h2>
      <button type="button" className="icon-button close-dialog" id="close-dialog" aria-label="關閉" onClick={onClose} disabled={saving}/></div>
      <div className="form-grid" id="form-fields">{body}</div>
      <p id="form-error" role="alert">{conflict?latest?'資料已更新，請重新開啟最新版本。':'此筆資料已移除。':error}</p>
      <div className="dialog-footer"><span>{offline?'連線中斷，請保留此視窗，恢復後再儲存。':'變更將同步至工作空間'}</span><button type="button" className="button" onClick={onClose} disabled={saving}>取消</button>
        <button type="submit" className="button primary" disabled={offline||saving||!!conflict}>儲存變更</button></div>
    </form></dialog>;
}

