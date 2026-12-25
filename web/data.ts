import {useCallback,useEffect,useRef,useState} from 'react';
import type {Kind, Snapshot, Status} from './model';

const empty = ():Snapshot => ({tasks:[],people:[]});
export const message = (error:unknown) => error instanceof Error ? error.message : '請求失敗';
class ApiError extends Error {
  constructor(readonly status:number, message:string){super(message);}
}
async function request<T>(url:string, init?:RequestInit):Promise<T>{
  const response=await fetch(url,{mode:'same-origin',redirect:'manual',signal:AbortSignal.timeout(init?.method?60000:12000),cache:'no-store',...init});
  if(response.type==='opaqueredirect')throw new ApiError(401,'請重新登入');
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw new ApiError(response.status,body?.error??'請求失敗');
  if(body===null)throw new Error('伺服器回傳格式不正確');
  return body as T;
}
const resource = (kind:Kind|'payroll'|'import'|'restore') => kind==='people'?'annotators':kind;

export function useWorkspace(){
  const [loaded,setLoaded]=useState(false);
  const [data,setData]=useState<Snapshot>(empty);
  const [revision,setRevision]=useState(0);
  const generation=useRef<number|null>(null);
  const [canImport,setImport]=useState(false);
  const [connection,setConnection]=useState('連線中');
  const [offline,setOffline]=useState(false);
  const [saving,setSaving]=useState(false);
  const online=useRef(false), busy=useRef(false), epoch=useRef(0);
  const reload=useRef<()=>void>(()=>{});
  const retries=useRef(new Map<string,string>());
  const clear=useCallback(()=>{
    epoch.current++;online.current=false;generation.current=null;retries.current.clear();
    setOffline(false);setLoaded(false);setData(empty());setConnection('尚未登入');
  },[]);
  useEffect(()=>{
    let sequence=0;
    const refresh=async()=>{
      const seq=++sequence,activeEpoch=epoch.current;
      try{
        const result=await request<Snapshot&{canImport:boolean;revision:number;restored:number}>('/api/workspace');
        if(sequence!==seq||epoch.current!==activeEpoch)return;
        if(generation.current!==null&&generation.current!==result.restored){
          clear();location.reload();return;
        }
        generation.current=result.restored;
        setRevision(result.revision);
        setData(result);setImport(result.canImport);setLoaded(true);
        online.current=true;setOffline(false);setConnection('● 已連線');
      }catch(error){
        if(sequence!==seq||epoch.current!==activeEpoch)return;
        if(error instanceof ApiError&&[401,403].includes(error.status)){
          clear();
          if(error.status===403)setConnection('此帳號無存取權限');
        }else{
          online.current=false;setOffline(true);
          setConnection('同步中斷 · 重試中');
        }
      }
    };
    reload.current=refresh;
    const visible=()=>{if(!document.hidden)void refresh();};
    const hide=()=>{sequence++;clear();};
    const timer=window.setInterval(visible,15000);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',visible);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',visible);
    void refresh();
    return ()=>{
      sequence++;window.clearInterval(timer);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',visible);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',visible);
    };
  },[clear]);
  async function write(kind:Kind|'payroll'|'import'|'restore',method:string,id:string|null,values:Record<string,unknown>,target?:Status,draftKey?:string){
    if(!online.current)throw new Error('連線恢復後才能儲存。');
    if(busy.current)throw new Error('正在儲存，請稍候。');
    const path='/api/'+resource(kind)+(id?'/'+id:'')+(target?'/transitions':'');
    const body=JSON.stringify(values);
    const signature=JSON.stringify([draftKey,method,path,body]);
    const key=retries.current.get(signature)??crypto.randomUUID();
    if(retries.current.size>=100)retries.current.delete(retries.current.keys().next().value!);
    retries.current.set(signature,key);
    const activeEpoch=epoch.current;
    busy.current=true;setSaving(true);
    try{
      const bytes=new TextEncoder().encode(JSON.stringify([method,path,key,body]));
      const hash=await crypto.subtle.digest('SHA-256',bytes);
      const fingerprint=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      const {token}=await request<{token:string}>('/api/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fingerprint)});
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更');
      await request(path,{method,headers:{'X-Workspace-Revision':String(revision),'X-CSRF-Token':token,'Content-Type':'application/json','Idempotency-Key':key},body});
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更，請重新確認資料。');
      retries.current.delete(signature);reload.current();
    }catch(error){
      if(epoch.current===activeEpoch && error instanceof ApiError){
        if(error.status<500)retries.current.delete(signature);
        if(error.status===401||error.status===403&&error.message!=='請求已失效')clear();
        if(error.status===409)reload.current();
      }
      if(!(error instanceof ApiError)||error.status>=500){
        reload.current();
        throw new Error('尚未確認儲存結果，請先核對資料。如需重試，請保留原內容。');
      }
      throw error;
    }finally{busy.current=false;setSaving(false);}
  }
  async function backupRead<T>(path:string,key?:string){
    const active=epoch.current;
    try{
      const value=await request<T>(path,{headers:key?{'X-Backup-Key':key}:{}});
      if(active!==epoch.current)throw new Error('登入狀態已變更');
      return value;
    }catch(error){
      if(error instanceof ApiError&&[401,403].includes(error.status))clear();
      throw error;
    }
  }
  return {loaded,data,connection,offline,saving,write,canImport,revision,backupRead};
}
