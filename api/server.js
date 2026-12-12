import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { googleVerifier } from './google.js';
import { createApp } from './app.js';

const configPath = process.env.RVL_CONFIG_PATH || join(process.env.LOCALAPPDATA || join(homedir(), '.config'), 'RVLLabel', 'settings.json');
let config = {};
try {
  config = JSON.parse(await readFile(configPath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT' || process.env.RVL_CONFIG_PATH) throw new Error('無法讀取本機配置檔，請檢查檔案與 JSON 格式。');
}
const audience = (process.env.GOOGLE_CLIENT_ID || config.googleClientId || '').trim();
const loginRequired = process.env.GOOGLE_LOGIN_REQUIRED !== 'false';
if(loginRequired&&!/^\d+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(audience)){
  throw new Error('GOOGLE_CLIENT_ID 請使用 Google Cloud 核發的網頁應用程式用戶端 ID，再重新啟動 API。');
}
const adminList = process.env.ADMIN_EMAILS ?? (config.adminEmails || []).join(',');
const adminEmails=new Set(adminList.toLowerCase().split(',').map(v=>v.trim()).filter(Boolean));
if(loginRequired&&!adminEmails.size)throw new Error('請設定 ADMIN_EMAILS');
const database = {...config.database};
for (const [field, variable] of Object.entries({host:'PGHOST',port:'PGPORT',database:'PGDATABASE',user:'PGUSER',password:'PGPASSWORD'})) {
  if (process.env[variable]) database[field] = process.env[variable];
}
if(process.env.PGPASSWORD_FILE){
  database.password=(await readFile(process.env.PGPASSWORD_FILE,'utf8')).replace(/[\r\n]+$/,'');
  if(!database.password)throw new Error('PGPASSWORD_FILE 未提供資料庫密碼。');
}
const pool=new pg.Pool(database);
const app=createApp({pool,adminEmails,loginRequired,clientId:loginRequired?audience:'',secureCookie:process.env.COOKIE_SECURE!=='false',verify:loginRequired?googleVerifier(audience):undefined});
await pool.query('SELECT version FROM schema_migrations WHERE version=7').then(r=>{if(!r.rowCount)throw new Error('請套用遷移 007');});
await app.listen({host:process.env.HOST??'127.0.0.1',port:Number(process.env.PORT??3000)});
console.log('RVL API listening at '+app.listeningOrigin);
async function stop(){await app.close();await pool.end();}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
