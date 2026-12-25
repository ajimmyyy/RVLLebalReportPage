import {useRef,useState} from 'react';
import {dateTime} from './model';
import type {Snapshot} from './model';
import {message,type useWorkspace} from './data';
import {seal,unseal} from './vault';

type Entry={key:string;type:string;created:string;revision:number};
const summary=(data:Snapshot)=> {
  if(!Array.isArray(data?.tasks)||!Array.isArray(data?.people))throw new Error('備份內容不完整');
  return data.people.length+' 位人員、'+data.tasks.length+' 份工作、已核銷 '+data.tasks.filter(t=>t.paid_at).length+' 份';
};
export function Backups({workspace:w}:{workspace:ReturnType<typeof useWorkspace>}){
  const dialog=useRef<HTMLDialogElement>(null);
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const [list,setList]=useState<Entry[]>([]);
  const [checked,setChecked]=useState(false);
  const [source,setSource]=useState('');
  const [file,setFile]=useState<File>();
  const [preview,setPreview]=useState<{data:Snapshot;revision:number}>();
  const [busy,setBusy]=useState(false);
  const [info,setInfo]=useState('');
  const [confirm,setConfirm]=useState('');
  function reset(){
    setPreview(undefined);setInfo('');setConfirm('');
    if(password.current)password.current.value='';
    if(repeat.current)repeat.current.value='';
  }
  async function run(fn:()=>Promise<void>){
    setInfo('');setBusy(true);
    try{await fn();}catch(e){setInfo(message(e));}finally{setBusy(false);}
  }
  function open(){
    reset();setSource('');setList([]);setChecked(false);setFile(undefined);
    dialog.current?.showModal();
    void run(async()=>{setList(await w.backupRead<Entry[]>('/api/backups'));setChecked(true);});
  }
  async function download(){
    const pass=password.current!.value;
    if(pass!==repeat.current!.value)throw new Error('兩次密碼輸入不一致');
    if(pass.length<12)throw new Error('請使用至少 12 個字元的密碼');
    const data=await w.backupRead<Snapshot>('/api/backup');
    const blob=await seal(data,pass);
    const verified=await unseal(blob,pass);
    if(JSON.stringify(verified)!==JSON.stringify(data))throw new Error('備份驗證失敗');
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download='LabelFlow-'+new Date().toISOString().replace(/[:.]/g,'-')+'.backup';
    link.click();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    reset();setInfo('已驗證加密檔並開始下載。'+summary(data));
  }
  async function inspect(){
    if(source==='file'&&!file)throw new Error('請選擇加密備份檔');
    const data=source==='file'?await unseal(file!,password.current!.value):await w.backupRead<Snapshot>('/api/backup',source);
    summary(data);reset();setPreview({data,revision:w.revision});
  }
  async function restore(){
    if(!preview||confirm!=='還原'||preview.revision!==w.revision)return;
    await w.write('restore','POST',null,{...preview,confirm:'RESTORE'});
    location.reload();
  }
  return <>
    <button className="button" onClick={open} disabled={w.saving}>備份與還原</button>
    <dialog ref={dialog} className="backups" aria-label="備份與還原" onCancel={e=>{if(busy)e.preventDefault();}} onClose={()=>{reset();setFile(undefined);setSource('');}}>
      <div className="dialog-heading"><h2>備份與還原</h2><button className="icon-button close-dialog" aria-label="關閉" disabled={busy} onClick={()=>dialog.current?.close()}/></div>
      <p>目前有 {summary(w.data)}</p>
      {checked&&w.revision>0&&!list.some(item=>item.revision===w.revision)&&
        <p role="status">目前版本尚未列入自動快照。請先下載加密備份，稍後再重新開啟確認。</p>}
      <label className="field">操作
        <select disabled={busy} value={source} onChange={e=>{reset();setFile(undefined);setSource(e.target.value);}}>
          <option value="">下載目前資料的加密備份</option><option value="file">從加密檔還原</option>
          {list.map(item=><option key={item.key} value={item.key}>{item.type==='daily'?'自動快照':'還原前快照'} · {dateTime(item.created)} · 版本 {item.revision}</option>)}
        </select>
      </label>
      {source==='file'&&<input type="file" aria-label="加密備份檔" accept=".backup" disabled={busy} onChange={e=>{reset();setFile(e.target.files?.[0]);}}/>}
      {(!source||source==='file')&&!preview&&<>
        <label className="field">備份密碼<input type="password" ref={password} disabled={busy} autoComplete="new-password"/></label>
        {!source&&<><label className="field">確認密碼<input type="password" ref={repeat} disabled={busy} autoComplete="new-password"/></label>
          <p>請使用至少 12 個字元，並將密碼分開保管。密碼遺失後無法解開下載檔。</p></>}
      </>}
      {preview&&<>
        <p>備份內有 {summary(preview.data)}。還原會覆蓋所有人員、工作與核銷資料，系統會先保存目前版本。</p>
        {preview.revision!==w.revision?<p role="alert">資料已變動，請關閉後重新預覽。</p>:
        <label className="field">輸入「還原」確認覆蓋<input value={confirm} disabled={busy} onChange={e=>setConfirm(e.target.value)}/></label>}
      </>}
      <p role="status">{busy?'處理中…':info}</p>
      <div className="dialog-footer"><button className="button" disabled={busy} onClick={()=>dialog.current?.close()}>關閉</button>
        <button className="button primary" disabled={busy||!!preview&&(confirm!=='還原'||preview.revision!==w.revision)}
          onClick={()=>void run(!source?download:preview?restore:inspect)}>{!source?'加密下載':preview?'確認還原':'預覽備份'}</button></div>
    </dialog>
  </>;
}
