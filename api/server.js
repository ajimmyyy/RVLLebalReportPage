import pg from 'pg';
import { googleVerifier } from './google.js';
import { createApp } from './app.js';

const audience=process.env.GOOGLE_CLIENT_ID;
const adminEmails=new Set((process.env.ADMIN_EMAILS??'').toLowerCase().split(',').map(v=>v.trim()).filter(Boolean));
if(!audience||!adminEmails.size)throw new Error('請設定 GOOGLE_CLIENT_ID 與 ADMIN_EMAILS');
const pool=new pg.Pool();
const app=createApp({pool,adminEmails,secureCookie:process.env.COOKIE_SECURE!=='false',verify:googleVerifier(audience)});
await pool.query('SELECT version FROM schema_migrations WHERE version=2').then(r=>{if(!r.rowCount)throw new Error('請套用遷移 002');});
await app.listen({host:process.env.HOST??'127.0.0.1',port:Number(process.env.PORT??3000)});
console.log('RVL API listening at '+app.listeningOrigin);
async function stop(){await app.close();await pool.end();}
process.once('SIGTERM',stop);process.once('SIGINT',stop);
