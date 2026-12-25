import {readFileSync} from 'node:fs';
import {parseAdmins,validateImport} from '../api/store.js';
try {
  const raw=readFileSync(0);
  if(raw.length>1500000)throw new Error('size');
  const data=JSON.parse(raw);
  const admins=parseAdmins(process.env.ADMIN_EMAILS);
  if(!admins.size)console.error('未設定 ADMIN_EMAILS，略過本機管理員信箱比對。');
  validateImport(data,admins);
  console.log(JSON.stringify({
    people:data.people.length,tasks:data.tasks.length,
    paid:data.tasks.filter(t=>t.paid_at).length,
    totalMinutes:data.tasks.reduce((n,t)=>n+Math.round(t.total_hours*60),0)
  }));
}catch(error){
  console.error(error.status?error.message:'請檢查 JSON 格式及 1,500,000 位元組上限');
  process.exitCode=1;
}
