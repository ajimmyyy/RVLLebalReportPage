// RVL1 | 16-byte salt | 12-byte IV | AES-GCM ciphertext and tag
const encoder=new TextEncoder();
const magic=encoder.encode('RVL1');
async function derive(password:string,salt:Uint8Array<ArrayBuffer>){
  const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function seal(data:unknown,password:string){
  if(password.length<12)throw new Error('請使用至少 12 個字元的密碼');
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const raw=encoder.encode(JSON.stringify(data));
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},await derive(password,salt),raw);
  return new Blob([magic,salt,iv,ciphertext],{type:'application/octet-stream'});
}
export async function unseal(blob:Blob,password:string){
  if(blob.size>8*1024*1024+48||blob.size<48)throw new Error('備份檔大小不符');
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(!magic.every((v,i)=>bytes[i]===v))throw new Error('不支援的備份格式');
  try{
    const key=await derive(password,bytes.slice(4,20));
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(20,32),additionalData:magic},key,bytes.slice(32));
    return JSON.parse(new TextDecoder().decode(raw));
  }catch{throw new Error('密碼不符或備份檔已損壞');}
}
