import {useMemo,useState} from 'react';
import {PersonAvatar} from './PersonAvatar';
import {personName} from './model';
import type {EditorState,Snapshot,Task} from './model';

const milestones=[['started_at','開始標註'],['deadline','截止'],['completed_at','標註完成']] as const;
type CalendarEvent={task:Task;field:typeof milestones[number][0]|'work';label:string};
type WorkRange={task:Task;start:string;end:string};
const weekdays=['一','二','三','四','五','六','日'];
const monthLabel=new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'long',timeZone:'UTC'});
const dayLabel=new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'long',day:'numeric',weekday:'long',timeZone:'UTC'});
const dateAtMidnight=(date:string)=>new Date(`${date}T00:00:00Z`);

function weekBars(week:(string|null)[],ranges:WorkRange[]){
  const laneEnds:number[]=[];
  const bars=ranges.flatMap(range=>{
    const columns=week.flatMap((date,index)=>date&&date>=range.start&&date<=range.end?[index]:[]);
    if(!columns.length)return [];
    const first=columns[0];
    const last=columns[columns.length-1];
    const openLane=laneEnds.findIndex(end=>end<first);
    const lane=openLane===-1?laneEnds.length:openLane;
    laneEnds[lane]=last;
    return [{range,first,last,lane}];
  });
  return {bars,lanes:laneEnds.length};
}

export function Calendar({data,today,edit}:{data:Snapshot;today:string;edit:(editor:EditorState)=>void}){
  const [selected,setSelected]=useState(today);
  const [assignee,setAssignee]=useState('');
  const month=selected.slice(0,7);
  const first=dateAtMidnight(`${month}-01`);
  const next=new Date(first);
  next.setUTCMonth(next.getUTCMonth()+1,0);
  const days=next.getUTCDate();
  const offset=(first.getUTCDay()+6)%7;
  const tasks=useMemo(()=>data.tasks.filter(task=>task.annotator_id&&(!assignee||task.annotator_id===assignee)),[assignee,data.tasks]);
  const events=useMemo(()=>{
    const byDate=new Map<string,CalendarEvent[]>();
    for(const task of tasks){
      for(const [field,label] of milestones){
        const date=task[field];
        if(date?.slice(0,7)!==month)continue;
        const event={task,field,label};
        const list=byDate.get(date);
        if(list)list.push(event);
        else byDate.set(date,[event]);
      }
    }
    return byDate;
  },[tasks,month]);
  const ranges=useMemo(()=>{
    const monthStart=`${month}-01`;
    const monthEnd=`${month}-${days}`;
    return tasks.flatMap(task=>{
      const start=task.started_at;
      const end=task.deadline;
      return start&&end&&start<=end&&start<=monthEnd&&end>=monthStart?[{task,start,end}]:[];
    }).sort((a,b)=>a.start.localeCompare(b.start)||b.end.localeCompare(a.end));
  },[days,month,tasks]);
  const weeks=Array.from({length:Math.ceil((offset+days)/7)},(_,week)=>Array.from({length:7},(_,column)=>{
    const day=week*7+column-offset+1;
    return day<1||day>days?null:`${month}-${String(day).padStart(2,'0')}`;
  }));
  const assignedPeople=new Set(data.tasks.map(task=>task.annotator_id));
  const people=data.people.filter(person=>!person.is_administrator||assignedPeople.has(person.id))
    .sort((a,b)=>a.name.localeCompare(b.name,'zh-TW',{numeric:true}));

  function agendaFor(date:string):CalendarEvent[]{
    const dayMilestones=events.get(date)??[];
    const listed=new Set(dayMilestones.map(event=>event.task.id));
    const work=ranges.filter(({task,start,end})=>date>start&&date<end&&!listed.has(task.id));
    return [...dayMilestones,...work.map(({task})=>({task,field:'work' as const,label:'工作期間'}))];
  }
  const selectedEvents=agendaFor(selected);

  function moveMonth(step:number){
    const date=new Date(first);
    date.setUTCMonth(date.getUTCMonth()+step);
    setSelected(date.toISOString().slice(0,10));
  }

  return <div className="calendar-layout">
    <section className="calendar-month" aria-labelledby="calendar-month-title">
      <div className="calendar-toolbar">
        <h2 id="calendar-month-title" aria-live="polite">{monthLabel.format(first)}</h2>
        <div className="calendar-controls">
          <button type="button" className="button" aria-label="上一個月" onClick={()=>moveMonth(-1)}>‹</button>
          <button type="button" className="button" onClick={()=>setSelected(today)}>今天</button>
          <button type="button" className="button" aria-label="下一個月" onClick={()=>moveMonth(1)}>›</button>
        </div>
        <select aria-label="篩選日曆標註人員" value={assignee} onChange={event=>setAssignee(event.target.value)}>
          <option value="">所有標註人員</option>
          {people.map(person=><option key={person.id} value={person.id}>{person.name}{person.enabled?'':'（停用）'}</option>)}
        </select>
      </div>
      <div className="calendar-grid">
        <div className="calendar-weekdays">{weekdays.map(day=><div className="calendar-weekday" key={day} aria-hidden="true">{day}</div>)}</div>
        {weeks.map((week,index)=>{
          const {bars,lanes}=weekBars(week,ranges);
          return <div key={index} className="calendar-week" style={{gridTemplateRows:lanes?`52px repeat(${lanes},26px) 5px`:'64px'}}>
            {week.map((date,column)=>{
              const style={gridColumn:column+1,gridRow:'1 / -1'};
              if(!date)return <div className="calendar-blank" key={column} style={style} aria-hidden="true"/>;
              const dayEvents=agendaFor(date);
              const milestone=events.get(date)?.[0];
              return <button key={column} type="button" className="calendar-day" style={style} data-calendar-date={date}
                aria-label={`${dayLabel.format(dateAtMidnight(date))}，${dayEvents.length} 筆日程`}
                aria-pressed={date===selected} aria-current={date===today?'date':undefined} onClick={()=>setSelected(date)}>
                <span className="calendar-day-heading">
                  <span className="calendar-date">{Number(date.slice(-2))}</span>
                  {!!dayEvents.length&&<small className="calendar-count">{dayEvents.length} 筆</small>}
                </span>
                {milestone&&<span className="calendar-preview">{milestone.label} · {milestone.task.batch}</span>}
              </button>;
            })}
            {bars.map(({range,first,last,lane})=>{
              const {task,start,end}=range;
              const label=`${task.batch} · Rank ${task.rank} · ${start} 至 ${end}`;
              return <button key={task.id} type="button" className="calendar-bar" title={label} aria-label={label}
                data-start={week[first]===start} data-end={week[last]===end}
                style={{gridColumn:`${first+1} / ${last+2}`,gridRow:lane+2}}
                onClick={()=>edit({kind:'tasks',row:task,full:true})}>{task.batch} · Rank {task.rank}</button>;
            })}
          </div>;
        })}
      </div>
    </section>
    <section className="calendar-agenda" aria-labelledby="calendar-agenda-title">
      <h2 id="calendar-agenda-title" aria-live="polite">{dayLabel.format(dateAtMidnight(selected))}</h2>
      {selectedEvents.length?<ul>{selectedEvents.map(({task,field,label})=>{
        const name=personName(data.people,task.annotator_id);
        return <li key={`${task.id}-${field}`}><button type="button" className="calendar-event" onClick={()=>edit({kind:'tasks',row:task,full:true})}>
          <span className={'badge '+(field==='deadline'?'review':field==='completed_at'?'done':'active')}>{label}</span>
          <strong>{task.batch} · Rank {task.rank}</strong>
          <span className="calendar-person"><PersonAvatar id={task.annotator_id} name={name}/>{name}</span>
        </button></li>;
      })}</ul>:<p>這一天沒有日程。</p>}
    </section>
  </div>;
}
