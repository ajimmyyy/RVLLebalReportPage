import {useCallback,useEffect,useRef,useState} from 'react';
import type {Admin, Kind, Snapshot, Status} from './model';

const empty = ():Snapshot => ({tasks:[],people:[]});
export const message = (error:unknown) => error instanceof Error ? error.message : '請求失敗';
class ApiError extends Error {
  constructor(readonly status:number, message:string){super(message);}
}
async function request<T>(url:string, init?:RequestInit):Promise<T>{
  const response=await fetch(url,{cache:'no-store',...init});
  if(response.ok && response.status===204)return undefined as T;
  const body=await response.json().catch(()=>null);
  if(!response.ok)throw new ApiError(response.status,body?.error??'請求失敗');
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
  const [connectionAttempt,setConnectionAttempt]=useState(0);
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
      setConnection(error.status===401?'尚未登入':'連線失敗');
      if(error.status!==401)notify('無法連到工作空間，請重新整理頁面。');
    });
    return ()=>{mounted=false;};
  },[notify,sessionAttempt]);
  useEffect(()=>{
    if(!admin)return;
    const stream=new EventSource('/api/events');
    let closed=false, running=false, queued=false, revision=0;
    let retry:number|undefined, reconnect:number|undefined;
    async function refresh(){
      if(closed||stream.readyState!==EventSource.OPEN)return;
      if(running){queued=true;return;}
      running=true;
      window.clearTimeout(retry);
      try{
        do {
          queued=false;
          const version=revision;
          const [tasks,people]=await Promise.all([
            request<Snapshot['tasks']>('/api/tasks'),request<Snapshot['people']>('/api/annotators')
          ]);
          if(!closed && revision===version && stream.readyState===EventSource.OPEN){
            setData({tasks,people});setLoaded(true);online.current=true;setConnection('● 已連線');
          }
        } while(queued&&!closed&&stream.readyState===EventSource.OPEN);
      }catch(error){
        if(closed)return;
        online.current=false;
        if(error instanceof ApiError&&error.status===401)clear(admin?.temporary);
        else{setConnection('同步中斷 · 重試中');retry=window.setTimeout(refresh,3000);}
      }finally{running=false;}
    }
    reload.current=()=>{revision++;void refresh();};
    const onVisible=()=>{if(!document.hidden)void refresh();};
    stream.addEventListener('ready',refresh);
    stream.addEventListener('change',refresh);
    stream.onerror=async()=>{
      revision++;online.current=false;setConnection('連線中斷 · 重新連線中');
      window.clearTimeout(reconnect);
      if(stream.readyState===EventSource.CLOSED)reconnect=window.setTimeout(()=>{
        if(!closed)setConnectionAttempt(attempt=>attempt+1);
      },3000);
      try{await request('/api/session');}catch(error){
        if(!closed && error instanceof ApiError&&error.status===401)clear();
      }
    };
    setConnection('同步中');
    const timer=window.setInterval(onVisible,60000);
    document.addEventListener('visibilitychange',onVisible);
    return ()=>{
      closed=true;online.current=false;reload.current=()=>{};
      stream.close();window.clearTimeout(retry);window.clearTimeout(reconnect);window.clearInterval(timer);
      document.removeEventListener('visibilitychange',onVisible);
    };
  },[admin,clear,connectionAttempt]);
  const login=useCallback(async (credential:string)=>{
    const user=await request<Admin>('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})});
    setAdmin(user);
  },[]);
  async function logout(){await request('/api/session',{method:'DELETE'});clear();}
  async function write(kind:Kind|'payroll',method:string,id:string|null,values:Record<string,unknown>,target?:Status,draftKey?:string){
    if(!online.current)throw new Error('連線恢復後才能儲存。');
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
      await request(path,{method,headers:{'Content-Type':'application/json','Idempotency-Key':key},body});
      if(epoch.current!==activeEpoch)throw new Error('登入狀態已變更，請重新確認資料。');
      retries.current.delete(signature);reload.current();
    }catch(error){
      if(epoch.current===activeEpoch && error instanceof ApiError){
        retries.current.delete(signature);
        if(error.status===401)clear(admin?.temporary);
        if(error.status===409)reload.current();
      }
      throw error;
    }finally{busy.current=false;setSaving(false);}
  }
  return {admin,loaded,data,connection,saving,login,logout,write};
}

type GoogleId = {initialize(options:{client_id:string;callback:(response:{credential:string})=>void}):void;renderButton(node:HTMLElement,options:{theme:string;size:string}):void};
type GoogleWindow = Window & {google?:{accounts:{id:GoogleId}}};
let googleLoader:Promise<GoogleId>|undefined;
export function googleButton(node:HTMLDivElement, callback:(credential:string)=>void){
  let cancelled=false;
  async function mount(){
    const {clientId}=await request<{clientId:string}>('/login-config');
    if(!/^\d+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(clientId))throw new Error('Google 登入尚未設定。');
    googleLoader??=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='https://accounts.google.com/gsi/client';
      script.onload=()=>{const api=(window as GoogleWindow).google?.accounts.id;if(api)resolve(api);else reject(new Error('Google 登入服務無法使用。'));};
      script.onerror=()=>{googleLoader=undefined;script.remove();reject(new Error('無法載入 Google 登入服務。'));};
      document.head.append(script);
    });
    const api=await googleLoader;
    if(cancelled)return;
    api.initialize({client_id:clientId,callback:response=>{if(!cancelled)callback(response.credential);}});
    node.replaceChildren();api.renderButton(node,{theme:'filled_black',size:'large'});
  }
  return {ready:mount(),cancel:()=>{cancelled=true;}};
}

