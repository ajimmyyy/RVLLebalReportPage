// Hash exactly the bytes and routing data that the browser is about to submit.
export async function digest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export const intentFor=(method,path,key,raw)=>digest(JSON.stringify([method,path,key,raw]));
