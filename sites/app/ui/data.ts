import {intentFor} from '../../lib/request-proof.js';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {Admin, Kind, Snapshot, Status} from './model';

const empty = ():Snapshot => ({tasks:[],people:[]});
export const message = (error:unknown) => error instanceof Error ? error.message : '請求失敗';
class ApiError extends Error {
  constructor(readonly status:number, message:string){super(message);}
}
async function request<T>(url:string, init?:RequestInit):Promise<T>{
  const headers=new Headers(init?.headers);
  headers.set('X-RVL-Client','workspace');
  const response=await fetch(url,{...init,headers,cache:'no-store',mode:'same-origin',credentials:'same-origin',redirect:'error'});
  if(response.ok && response.status===204)return undefined as T;
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw new ApiError(response.status,(body as {error?:string}|null)?.error??'請求失敗');
  if(body===null)throw new Error('伺服器回傳格式不正確');
  return body as T;
}
const resource = (kind:Kind|'payroll') => kind==='people'?'annotators':kind;

export function useWorkspace(notify:(text:string)=>void){
  const [admin,setAdmin]=useState<Admin|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [data,setData]=useState<Snapshot>(empty);
  const [connection,setConnection]=useState('連線中');
  const [saving,setSaving]=useState(false);
  const [sessionAttempt,setSessionAttempt]=useState(0);

  const online=useRef(false), busy=useRef(false), epoch=useRef(0);
  const reload=useRef<()=>void>(()=>{});
  const retries=useRef(new Map<string,string>());
  const clear=useCallback((reconnect=false)=>{
    epoch.current++;online.current=false;retries.current.clear();
    setAdmin(null);setLoaded(false);setData(empty());setConnection(reconnect?'連線中':'尚未登入');
    if(reconnect)setSessionAttempt(attempt=>attempt+1);
  },[]);
  useEffect(()=>{
    let mounted=true;
    request<Admin>('/api/session').then(user=>{if(mounted)setAdmin(user);}).catch(error=>{
      if(!mounted)return;
      setConnection(error.status===401?'尚未登入':error.status===403?'無存取權':'連線失敗');
      if(error.status>=500)notify('無法連到工作空間，請重新整理頁面。');
    });
    return ()=>{mounted=false;};
  },[notify,sessionAttempt]);
  useEffect(()=>{
    if(!admin)return;

    const headers={'X-RVL-Actor':admin.id};
    let closed=false, running=false, queued=false, revision=0;
    let retry:number|undefined;
    async function refresh(){
      if(closed)return;
      if(running){queued=true;return;}
      running=true;
      window.clearTimeout(retry);
      try{
        do {
          queued=false;
          const version=revision;
          const [tasks,people]=await Promise.all([
            request<Snapshot['tasks']>('/api/tasks',{headers}),request<Snapshot['people']>('/api/annotators',{headers})
          ]);
          if(!closed && revision===version){
            setData({tasks,people});setLoaded(true);online.current=true;setConnection('● 已連線');
          }
        } while(queued&&!closed);
      }catch(error){
        if(closed)return;
        online.current=false;
        if(error instanceof ApiError&&[401,403].includes(error.status))clear(true);
        else{
          const limited=error instanceof ApiError&&error.status===429;
          setConnection(limited?error.message:'同步中斷 · 重試中');
          retry=window.setTimeout(refresh,limited?60000:3000);
        }
      }finally{running=false;}
    }
    reload.current=()=>{revision++;void refresh();};
    const onVisible=()=>{if(!document.hidden)void refresh();};
    void refresh();
    const lock=()=>{if(document.hidden)document.body.style.visibility='hidden';else{document.body.style.visibility='';void refresh();}};
    document.addEventListener('visibilitychange',lock);
    const timer=window.setInterval(onVisible,30000);
    return ()=>{closed=true;online.current=false;reload.current=()=>{};window.clearTimeout(retry);window.clearInterval(timer);document.removeEventListener('visibilitychange',lock);document.body.style.visibility='';};
  },[admin,clear]);
  async function write(kind:Kind|'payroll',method:string,id:string|null,values:Record<string,unknown>,target?:Status,draftKey?:string){
    if(!admin||!online.current)throw new Error('連線恢復後才能儲存。');
    if(busy.current)throw new Error('正在儲存，請稍候。');
    const path='/api/'+resource(kind)+(id?'/'+id:'')+(target?'/transitions':'');
    const body=JSON.stringify(values);
    const signature=JSON.stringify([draftKey,method,path,body]);
    const key=retries.current.get(signature)??(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
    if(retries.current.size>=100)retries.current.delete(retries.current.keys().next().value!);
    retries.current.set(signature,key);
    const activeEpoch=epoch.current;
    busy.current=true;setSaving(true);
    try{
      const headers={'Content-Type':'application/json','X-RVL-Actor':admin.id};
      const intent=await intentFor(method,path,key,body);
      const {proof}=await request<{proof:string}>('/api/intent',{
        method:'POST',headers:{...headers,'X-RVL-Intent':intent}
      });
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更');
      await request(path,{method,headers:{...headers,'Idempotency-Key':key,'X-CSRF-Token':proof},body});
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更，請重新確認資料。');
      retries.current.delete(signature);reload.current();
    }catch(error){
      if(epoch.current===activeEpoch && error instanceof ApiError){
        if(error.status<500&&error.status!==429)retries.current.delete(signature);
        if([401,403].includes(error.status))clear(true);
        if(error.status===409)reload.current();
      }
      throw error;
    }finally{busy.current=false;setSaving(false);}
  }
  return {admin,loaded,data,connection,saving,write};
}

