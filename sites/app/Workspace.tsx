'use client';
import {useEffect,useState} from 'react';
import type App from './ui/main';
export default function Workspace(props:Parameters<typeof App>[0]){
 const [View,set]=useState<typeof App|null>(null);
 const [failed,fail]=useState(false);
 useEffect(()=>{import('./ui/main').then(m=>set(()=>m.default)).catch(()=>fail(true))},[]);
 if(View)return <View {...props}/>;
 return <section className="gate"><article><h1>RVL 標註管理工作台</h1>{failed?<a href="/">載入失敗，重新連線</a>:'連線中…'}</article></section>
}
