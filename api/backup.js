import {fail,validateImport} from './store.js';

const prefix='workspace/v1/';
const day=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const pattern=/^workspace\/v1\/(\d{4}-\d\d-\d\d)\/(daily|before-restore)-(\d{16})\.json$/;
export const maxBytes=8*1024*1024;
export async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

async function objects(bucket){
  const result=[];
  let cursor;
  do{
    const page=await bucket.list({prefix,cursor});
    for(const item of page.objects){
      const match=pattern.exec(item.key);
      if(match)result.push({key:item.key,date:match[1],type:match[2],revision:Number(match[3]),created:item.uploaded});
    }
    cursor=page.truncated?page.cursor:undefined;
  }while(cursor);
  return result.sort((a,b)=>b.revision-a.revision||b.date.localeCompare(a.date));
}

export async function catalog(bucket){
  const items=await objects(bucket);
  const seen=new Set(),keep=[],remove=[];
  let recent=0;
  const cutoff=day(Date.now()-29*86400000);
  for(const item of items){
    const daily=item.type==='daily';
    // Never expire the most recent recovery point after a long idle period.
    if((keep.length&&item.date<cutoff)||(daily&&recent>=10&&seen.has(item.date)))remove.push(item.key);
    else {
      keep.push(item);
      if(daily){seen.add(item.date);recent++;}
    }
  }
  for(let i=0;i<remove.length;i+=500)await bucket.delete(remove.slice(i,i+500));
  return keep;
}

export async function checkpoint(bucket,{data,revision},type='daily'){
  if(!revision&&type==='daily')return;
  const key=prefix+day(Date.now())+'/'+type+'-'+String(revision).padStart(16,'0')+'.json';
  const raw=JSON.stringify(data);
  const hash=await digest(raw);
  const head=await bucket.head(key);
  if(head?.customMetadata?.sha256!==hash){
    await bucket.put(key,raw,{customMetadata:{sha256:hash}});
  }
  if(type==='before-restore'){
    const saved=await bucket.get(key);
    if(!saved||await digest(await saved.text())!==hash)fail(503,'還原前備份驗證失敗');
  }
}
export async function retrieve(bucket,key,admins){
  if(!pattern.test(key))fail(404,'找不到備份');
  const file=await bucket.get(key);
  if(!file)fail(404,'找不到備份');
  const raw=await file.text();
  if(await digest(raw)!==file.customMetadata?.sha256)fail(422,'備份完整性驗證失敗');
  const data=JSON.parse(raw);
  validateImport(data,admins,true);
  return data;
}
