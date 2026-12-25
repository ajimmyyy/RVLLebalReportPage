export const statuses = {backlog:'未分配', active:'標註中', review:'檢查中', done:'標註完成'};
export type Status = keyof typeof statuses;
export const moves: Record<Status, Status[]> = {backlog:['active'],active:['backlog','review'],review:['active','done'],done:['review']};
export const checks = ['未檢查','完成檢查','ITRI檢查'];
export const results = ['通過','輕','中','重'];
type Versioned = {id:string; version:string; created_at:string; updated_at:string; updated_by_name?:string};
export type TimeEntry = {id:number;hours:string;minutes:string};
export type Task = Versioned & {
  batch:string; rank:string; quantity:number; status:Status; annotator_id:string|null;
  started_at:string|null; deadline:string|null; completed_at:string|null;
  total_hours:string|null; review_hours:string|null; check_status:string; check_result:string|null;
  total_time_entries:TimeEntry[]; review_time_entries:TimeEntry[];
  paid_at:string|null; paid_rate:string|null;
  returned_from_review:boolean;
  returned_on:string|null;
};
export type Person = Versioned & {name:string;student_number:string;email:string;enabled:boolean;is_administrator?:boolean};
export type Admin = {id:string;display_name:string;email:string;temporary?:boolean};
export type Snapshot = {tasks:Task[]; people:Person[]};
export type Kind = keyof Snapshot;
export type EditorState = {kind:'tasks'; row:Task|null; target?:Status; person?:string; check?:string; full?:boolean}
  | {kind:'people'; row:Person|null};
export const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Taipei'});
export function weekOf(date:string){
  const monday=new Date(date+'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const sunday=new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate()+6);
  return {start:monday.toISOString().slice(0,10),end:sunday.toISOString().slice(0,10)};
}
export const format = (n:number) => n.toLocaleString('zh-TW',{maximumFractionDigits:2});
export const splitDuration = (minutes:number) => ({hours:Math.floor(minutes/60),minutes:minutes%60});
export const durationLabel = (totalMinutes:number) => {
  const {hours,minutes}=splitDuration(totalMinutes);
  return `${format(hours)} 小時 ${minutes} 分鐘`;
};
export const taskDurationLabel = (hours:Task['total_hours']) => hours==null?'—':durationLabel(Math.round(Number(hours)*60));
export const dateTime = (date?:string|null) => date ? new Date(date).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}) : '—';
export const overdue = (task:Task) => task.status==='active' && !!task.deadline && task.deadline<today();
export const rate = (task:Task) => task.status==='done' && Number(task.total_hours)>0 ? task.quantity/Number(task.total_hours) : null;
export const rateLabel = (value?:number|null) => value==null?'—':format(value)+' obj/hr';
export const personName = (people:Person[],id:string|null) => people.find(person=>person.id===id)?.name ?? '尚未指派';

export type AssignmentCounts = {active:number;returned:number;done:number};

export function assignmentCounts(tasks:Task[]) {
  const countsByPerson=new Map<string,AssignmentCounts>();
  for(const task of tasks){
    if(!task.annotator_id||(task.status!=='active'&&task.status!=='done'))continue;
    const counts=countsByPerson.get(task.annotator_id)??{active:0,returned:0,done:0};
    const category=task.status==='done'?'done':task.returned_from_review?'returned':'active';
    counts[category]++;
    countsByPerson.set(task.annotator_id,counts);
  }
  return countsByPerson;
}

export function productivity(tasks:Task[]) {
  const totals = new Map<string,{objects:number;hours:number}>();
  let objects=0, hours=0;
  for(const task of tasks){
    if(rate(task)===null)continue;
    const duration=Number(task.total_hours);
    objects+=task.quantity; hours+=duration;
    if(task.annotator_id){
      const member=totals.get(task.annotator_id)??{objects:0,hours:0};
      member.objects+=task.quantity; member.hours+=duration;
      totals.set(task.annotator_id,member);
    }
  }
  return {
    overall:hours?objects/hours:null,
    members:new Map([...totals].map(([id,entry])=>[id,entry.objects/entry.hours])),
    memberHours:new Map([...totals].map(([id,entry])=>[id,entry.hours])),
  };
}

const personOrder=new Intl.Collator('zh-TW',{numeric:true});

export function boardColumn(tasks:Task[],status:Status,people:Person[]) {
  const names=new Map(people.map(person=>[person.id,person.name]));
  return tasks.filter(task=>task.status===status).sort((a,b)=>{
    if((status==='active'||status==='review')&&a.annotator_id!==b.annotator_id){
      const left=names.get(a.annotator_id??'');
      const right=names.get(b.annotator_id??'');
      const order=Number(!left)-Number(!right)||personOrder.compare(left??'',right??'')
        ||personOrder.compare(a.annotator_id??'',b.annotator_id??'');
      if(order)return order;
    }
    if(status==='review'){
      const unchecked=Number(b.check_status==='未檢查')-Number(a.check_status==='未檢查');
      if(unchecked)return unchecked;
    }
    if(status==='done')return (b.completed_at??'').localeCompare(a.completed_at??'');
    return Date.parse(a.created_at)-Date.parse(b.created_at);
  });
}

