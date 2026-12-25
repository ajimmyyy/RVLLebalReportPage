import {useState,useEffect} from 'react';
type Entry={id:number;at:number;actor:string;action:string;target:string;code:number};
export function Audit(){
 const [rows,set]=useState<Entry[]|null>(null);
 const [error,fail]=useState(false);
 useEffect(()=>{fetch('/api/audit',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json() as Promise<Entry[]>}).then(set).catch(()=>fail(true))},[]);
 return <section><h1>稽核紀錄</h1><p>最近 100 筆存取與異動 · 台北時間 · 保存 90 天</p>
 {rows?<div style={{overflowX:'auto'}}><table><thead><tr>{['時間','帳號代碼','操作','對象','結果'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
 {rows.map(r=><tr key={r.id}><td>{new Date(r.at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'})}</td><td>{r.actor}</td><td>{r.action}</td><td>{r.target}</td><td>{r.code===200?'成功':r.code}</td></tr>)}</tbody></table></div>:error?'無法載入紀錄':'載入中…'}</section>
}
