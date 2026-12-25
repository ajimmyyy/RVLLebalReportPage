import {Backups} from './Backups';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Payroll} from './Payroll';
import {Board} from './Board';
import {Calendar} from './Calendar';
import {DataList,PeopleList} from './Lists';
import {Editor,Options,statusOptions} from './Editor';
import {PersonSelect} from './PersonSelect';
import {TimeCalculator} from './TimeCalculator';
import {WeeklyAssignments} from './WeeklyAssignments';
import {WeeklyEfficiency} from './WeeklyEfficiency';
import {message,useWorkspace} from './data';
import {assignmentCounts,format,overdue,personName,productivity,rateLabel,today} from './model';
import type {EditorState,Kind,Status,Task} from './model';
import './styles.css';
import './dark.css';

const labels={board:'工作看板',data:'資料管理',people:'標註人員',calendar:'工作日曆',payroll:'薪資核銷'};
type Page=keyof typeof labels;
const currentPage=():Page=>{
  const hash=location.hash.slice(1);
  return Object.hasOwn(labels,hash)?hash as Page:'board';
};
function App(){
  const [notice,setNotice]=useState('');
  const noticeTimer=useRef(0);
  const notify=useCallback((text:string)=>{
    window.clearTimeout(noticeTimer.current);setNotice(text);
    noticeTimer.current=window.setTimeout(()=>setNotice(''),3500);
  },[]);
  const workspace=useWorkspace();
  const {data,loaded,saving,write}=workspace;
  const [page,setPage]=useState(currentPage);
  const [search,setSearch]=useState('');
  const [assignee,setAssignee]=useState('');
  const [stage,setStage]=useState('');
  const [editor,setEditor]=useState<EditorState|null>(null);
  useEffect(()=>{if(!loaded){setEditor(null);setSearch("");setAssignee("");}},[loaded]);
  const [date,setDate]=useState(today);
  useEffect(()=>{
    const navigate=()=>{setPage(currentPage());setSearch('');setAssignee('');setStage('');};
    window.addEventListener('hashchange',navigate);
    const timer=window.setInterval(()=>setDate(today()),30000);
    return ()=>{window.removeEventListener('hashchange',navigate);window.clearInterval(timer);};
  },[]);
  const rates=useMemo(()=>productivity(data.tasks),[data.tasks]);
  const counts=useMemo(()=>assignmentCounts(data.tasks),[data.tasks]);
  const query=search.trim().toLowerCase();
  const tasks=data.tasks.filter(task=>(!assignee||task.annotator_id===assignee)&&(!stage||task.status===stage)
    &&[task.batch,task.rank,personName(data.people,task.annotator_id)].some(value=>value.toLowerCase().includes(query)));
  const create=()=>setEditor(page==='people'?{kind:'people',row:null}:{kind:'tasks',row:null,full:page!=='board'});
  async function change(task:Task,values:Record<string,unknown>,target?:Status){
    try{await write('tasks',target?'POST':'PATCH',task.id,{...values,version:task.version},target);notify('已更新');}
    catch(error){notify(message(error));}
  }
  async function remove(kind:Kind,id:string,version:string){
    try{await write(kind,'DELETE',id,{version});notify('已移除');}
    catch(error){notify(message(error));}
  }
  const stats=[
    ['資料份數',data.tasks.length,'共 '+format(data.tasks.reduce((sum,task)=>sum+task.quantity,0))+' obj'],
    ['標註進行中',data.tasks.filter(t=>t.status==='active').length,data.tasks.filter(overdue).length+' 份已超過截止日期'],
    ['未檢查',data.tasks.filter(t=>t.status==='review'&&t.check_status==='未檢查').length,''],
    ['標註完成',data.tasks.filter(t=>t.status==='done').length,'整體效率 '+rateLabel(rates.overall)]
  ] as const;
  if(!loaded)return <main><section className="page-heading">
    <h1>LabelFlow · {workspace.connection}</h1>
    {workspace.connection==='尚未登入'?<a className="button primary" target="_top" href="/signin-with-chatgpt?return_to=%2F">使用 ChatGPT 登入</a>:
    <a className="button" target="_top" href="/signout-with-chatgpt?return_to=%2F">登出</a>}
  </section></main>;
  return <>
    <aside className="sidebar"><a className="brand" href="#board"><span className="brand-mark">L<span>↗</span></span><span>LabelFlow<small>標註管理工作台</small></span></a>
      <div className="workspace"><span className="workspace-icon">R</span><div>RVL 工作空間</div><span className="workspace-dot"/></div>
      <nav aria-label="主要導覽">
        <a href="#board" data-page="board" className={page==='board'?'active':undefined}><span aria-hidden="true">▦</span>工作看板<span className="nav-count">{data.tasks.length}</span></a>
        <a href="#data" data-page="data" className={page==='data'?'active':undefined}><span aria-hidden="true">▤</span>資料管理</a>
        <a href="#people" data-page="people" className={page==='people'?'active':undefined}><span className="person-icon" aria-hidden="true"/>標註人員</a>
        <a href="#calendar" data-page="calendar" className={page==='calendar'?'active':undefined}><span className="calendar-icon" aria-hidden="true"/>工作日曆</a>
        <a href="#payroll" data-page="payroll" className={page==='payroll'?'active':undefined}><span aria-hidden="true">＄</span>薪資核銷</a>
      </nav>
    </aside>
    <main><header className="topbar"><div>工作空間 <span>/</span> <strong>{labels[page]}</strong></div>
      <div className="topbar-right"><span className="local-status" role="status">{workspace.connection}</span><span id="today">{date}</span>
        <a className="button" target="_top" href="/signout-with-chatgpt?return_to=%2F">登出</a>
      </div></header>
      <div className="content" id="workspace">
        {page==='payroll'?<Payroll data={data} saving={saving} notify={notify} submit={values=>write('payroll','POST',null,values)}/>:<>
        <section className="page-heading"><h1>{labels[page]}</h1><div className="page-actions">
          {page==='board'&&<><WeeklyAssignments data={data} date={date}/><WeeklyEfficiency data={data} date={date}/></>}
          {page==='data'&&<Backups workspace={workspace}/>}
          {page==='data'&&workspace.canImport&&<label className="button">匯入舊資料
            <input hidden type="file" accept=".rvl" disabled={saving} onChange={async e=>{
              const file=e.target.files?.[0];
              e.target.value='';
              if(!file)return;
              try{
                if(file.size>1500000)throw new Error('檔案超過 1.5 MB');
                const values=JSON.parse(await file.text());
                if(window.confirm(`將匯入 ${values.people.length} 位人員、${values.tasks.length} 筆工作。確認後將關閉匯入功能。`)){
                  await write('import','POST',null,values);
                  notify('匯入完成');
                }
              }catch(error){notify(error instanceof SyntaxError?'檔案格式錯誤':message(error));}
            }}/></label>}
          <TimeCalculator/>
          <button className="button primary" id="create" onClick={create}>{page==='people'?'＋ 新增人員':'＋ 新增資料'}</button>
        </div></section>
        {page==='calendar'?<Calendar data={data} today={date} edit={setEditor}/>:<>
        <section className="stats" aria-label="工作統計">{stats.map(([label,count,note])=><article className="stat" key={label}><span className="stat-label">{label}</span><div className="stat-value">{count}<small>份</small></div>{note&&<div className="stat-note">{note}</div>}</article>)}</section>
        <section className="work-area"><div className="toolbar"><div className="filters"><label className="search"><span aria-hidden="true">⌕</span>
          <input id="search" type="search" aria-label="搜尋" placeholder={page==='people'?'搜尋姓名、學號、電子郵件…':'搜尋批次、標註人員…'} value={search} onChange={e=>setSearch(e.target.value)}/></label>
          {page!=='people'&&<PersonSelect id="person-filter" aria-label="篩選標註人員" filter people={data.people} counts={counts}
            value={assignee} onChange={e=>setAssignee(e.target.value)}/>}
          {page==='data'&&<select id="status-filter" aria-label="篩選工作狀態" value={stage} onChange={e=>setStage(e.target.value)}><Options items={ [['','所有工作狀態'],...statusOptions] }/></select>}
        </div></div>
          {page==='board'&&<Board data={data} tasks={tasks} counts={counts} overall={rates.overall} members={rates.members} edit={setEditor} change={change}/>}
          {page==='data'&&<DataList data={data} tasks={tasks} edit={setEditor} remove={remove} saving={saving}/>}
          {page==='people'&&<PeopleList data={data} query={query} members={rates.members} memberHours={rates.memberHours} edit={setEditor} remove={remove} saving={saving}/>}
        </section></>}</>}
      </div>
    </main>
    {editor&&<Editor offline={workspace.offline} editor={editor} data={data} counts={counts} saving={saving} onClose={()=>setEditor(null)} save={async(...args)=>{await write(...args);notify('已儲存變更');}}/>}
    <div id="toast" className={'toast'+(notice?' show':'')} role="status" aria-live="polite">{notice}</div>
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);

