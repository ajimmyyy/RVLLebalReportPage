import {useCallback,useEffect,useRef,useState} from 'react';
import type {Kind, Snapshot, Status} from './model';

const empty = ():Snapshot => ({tasks:[],people:[]});
export const message = (error:unknown) => error instanceof Error ? error.message : '請求失敗';
class ApiError extends Error {
  constructor(readonly status:number, message:string){super(message);}
}
async function request<T>(url:string, init?:RequestInit):Promise<T>{
  const response=await fetch(url,{mode:'same-origin',redirect:'error',cache:'no-store',...init});
  if(response.ok && response.status===204)return undefined as T;
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw new ApiError(response.status,body?.error??'請求失敗');
  if(body===null)throw new Error('伺服器回傳格式不正確');
  return body as T;
}
const resource = (kind:Kind|'payroll'|'import') => kind==='people'?'annotators':kind;

export function useWorkspace(){
  const [loaded,setLoaded]=useState(false);
  const [data,setData]=useState<Snapshot>(empty);
  const [canImport,setImport]=useState(false);
  const [connection,setConnection]=useState('連線中');
  const [saving,setSaving]=useState(false);
  const online=useRef(false), busy=useRef(false), epoch=useRef(0);
  const reload=useRef<()=>void>(()=>{});
  const retries=useRef(new Map<string,string>());
  const clear=useCallback(()=>{
    epoch.current++;online.current=false;retries.current.clear();
    setLoaded(false);setData(empty());setConnection('尚未登入');
  },[]);
  useEffect(()=>{
    let sequence=0;
    const refresh=async()=>{
      const seq=++sequence;
      try{
        const result=await request<Snapshot&{canImport:boolean}>('/api/workspace');
        if(sequence!==seq)return;
        setData(result);setImport(result.canImport);setLoaded(true);
        online.current=true;setConnection('● 已連線');
      }catch(error){
        if(sequence!==seq)return;
        clear();
        if(error instanceof ApiError&&error.status===403)setConnection('此帳號無存取權限');
        else if(!(error instanceof ApiError&&error.status===401))setConnection('同步中斷 · 重試中');
      }
    };
    reload.current=refresh;
    const visible=()=>{if(!document.hidden)void refresh();};
    const hide=()=>{sequence++;clear();};
    const timer=window.setInterval(visible,15000);
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',visible);
    void refresh();
    return ()=>{
      sequence++;window.clearInterval(timer);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',visible);
    };
  },[clear]);
  async function write(kind:Kind|'payroll'|'import',method:string,id:string|null,values:Record<string,unknown>,target?:Status,draftKey?:string){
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
      await request(path,{method,headers:{'X-CSRF-Token':token,'Content-Type':'application/json','Idempotency-Key':key},body});
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更，請重新確認資料。');
      retries.current.delete(signature);reload.current();
    }catch(error){
      if(epoch.current===activeEpoch && error instanceof ApiError){
        if(error.status<500)retries.current.delete(signature);
        if(error.status===401||error.status===403)clear();
        if(error.status===409)reload.current();
      }
      throw error;
    }finally{busy.current=false;setSaving(false);}
  }
  return {loaded,data,connection,saving,write,canImport};
}
