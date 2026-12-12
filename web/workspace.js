/* Shared API workspace. Loaded before the three page views. */
window.RVL = (() => {
  let stream, googleLoader, connected = false, saving = false, generation = 0;
  const retries = new Map();
  const el = selector => document.querySelector(selector);
  const empty = () => ({tasks: [], people: []});
  const status = text => { el('.local-status').textContent = text; };

  async function request(path, options = {}) {
    const response = await fetch(path, {cache: 'no-store', ...options});
    const body = response.status === 204 ? null : await response.json();
    if (!response.ok) throw Object.assign(new Error(body?.error || '請求失敗'), {status: response.status});
    return body;
  }
  function localTime(value) {
    if (!value) return '';
    const d = new Date(value);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0,16);
  }
  const columns = {batch:'batch',rank:'rank',quantity:'quantity',person:'annotator_id',start:'started_at',
    deadline:'deadline',completed:'completed_at',check:'check_status',result:'check_result',
    totalHours:'total_hours'};
  const personColumns = {name:'name',student:'student_number',email:'email',enabled:'enabled'};
  const dates = new Set(['start']);
  function fromApi(row, kind) {
    const item = {id:row.id,version:row.version,status:row.status,code:'RVL-'+row.id,
      createdAt:row.created_at,updatedAt:row.updated_at,updatedBy:row.updated_by_name || '管理員 #'+row.updated_by};
    if(kind==='people')item.isAdministrator=row.is_administrator===true;
    for (const [key,column] of Object.entries(kind==='tasks'?columns:personColumns)) {
      const value = row[column];
      if (dates.has(key)) item[key]=localTime(value);
      else if (key==='totalHours') item[key]=value===null?null:Number(value);
      else item[key]=value??'';
    }
    return item;
  }
  async function snapshot(source) {
    const revision = ++generation;
    const [tasks,people] = await Promise.all([request('/api/tasks'),request('/api/annotators')]);
    if (source!==stream || revision!==generation) return;
    state={tasks:tasks.map(row=>fromApi(row,'tasks')),people:people.map(row=>fromApi(row,'people'))};
    if(el('#editor').open && editing){
      const latest=state[editing.kind].find(row=>row.id===editing.original.id);
      if(latest && latest.version!==editing.original.version)
        el('#form-error').textContent='其他管理員已更新此筆資料。請保留所需輸入後關閉，重新開啟最新版本。';
    }
    connected=true;
    status('● 已連線');
    el('#workspace').hidden=false;
    if(!dragged)render();
  }
  function clearSession(){
    generation++;
    stream?.close();stream=null;connected=false;retries.clear();
    if(el('#editor').open)el('#editor').close();
    state=empty();render();
    el('#identity').textContent='';
    el('#google-button').hidden=false;
    el('#workspace').hidden=true;el('#logout').hidden=true;
  }
  async function loginScreen(){
    clearSession();status('尚未登入');
    try {
      const {clientId}=await request('/login-config');
      if(!/^\d+(?:-[a-zA-Z0-9_-]+)?\.apps\.googleusercontent\.com$/.test(clientId)){
        el('#google-button').replaceChildren();
        throw new Error('Google 登入尚未設定。請管理員設定有效的 GOOGLE_CLIENT_ID，重新啟動 API 後重新連線。');
      }
      if(!googleLoader)googleLoader=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='https://accounts.google.com/gsi/client';
        script.onload=resolve;
        script.onerror=()=>{googleLoader=null;script.remove();reject(new Error('無法載入 Google 登入服務，請重新連線。'));};
        document.head.append(script);
      });
      await googleLoader;
      google.accounts.id.initialize({client_id:clientId,callback:async({credential})=>{
        try {
          await request('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})});
          await restore();
        }catch(error){toast(error.message);}
      }});
      el('#google-button').replaceChildren();
      google.accounts.id.renderButton(el('#google-button'),{theme:'filled_black',size:'large'});
    }catch(error){toast(error.message);}
  }
  function connect(){
    stream?.close();
    connected=false;
    const source=stream=new EventSource('/api/events');
    const refresh=async()=>{
      try{await snapshot(source);}
      catch(error){
        if(source!==stream)return;
        connected=false;status('同步中斷 · 重試中');
        if(error.status===401)await loginScreen();
        else setTimeout(()=>{if(source===stream)refresh();},3000);
      }
    };
    source.addEventListener('ready',refresh);
    source.addEventListener('change',refresh);
    source.reconcile=refresh;
    source.onerror=async()=>{
      if(source!==stream)return;
      generation++;connected=false;status('連線中斷 · 重新連線中');
      try{await request('/api/session');}catch(error){if(source===stream&&error.status===401)await loginScreen();}
      if(source===stream&&source.readyState===EventSource.CLOSED)setTimeout(()=>{if(source===stream)connect();},3000);
    };
  }
  async function restore(){
    try{
      const user=await request('/api/session');
      el('#identity').textContent=user.display_name;
      el('#google-button').hidden=true;
      el('#logout').hidden=false;
      status('同步中');connect();
    }catch(error){
      if(error.status===401)return loginScreen();
      clearSession();status('連線失敗');toast('無法連到工作空間，請重新整理頁面。');
    }
  }
  async function save(kind, record, version){
    if(!connected)return '連線恢復後才能儲存。';
    if(saving)return '正在儲存，請稍候。';
    const original=state[kind].find(row=>row.id===record.id);
    if(!original && version)return '此筆資料已移除，請關閉表單。';
    if(original && original.version!==version)return '資料已更新，請重新開啟最新版本。';
    const resource=kind==='tasks'?'tasks':'annotators';
    let path='/api/'+resource+(original?'/'+record.id:'');
    const body=original?{version}:{};
    for(const [key,column] of Object.entries(kind==='tasks'?columns:personColumns)){
      if(original && original[key]===record[key])continue;
      const value=record[key];
      body[column]=dates.has(key)&&value?new Date(value).toISOString():value===''?null:value;
    }
    let method=original?'PATCH':'POST';
    if(kind==='tasks' && original && record.status!==original.status){
      path+='/transitions';method='POST';body.status=record.status;
      if(record.reason)body.reason=record.reason;
    }
    if(original && Object.keys(body).length===1)return '';
    const signature=JSON.stringify([record.id,path,body]);
    const key=retries.get(signature) || crypto.randomUUID();
    retries.set(signature,key);saving=true;
    try{
      const row=await request(path,{method,headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});
      retries.delete(signature);
      const item=fromApi(row,kind);
      item.updatedBy=el('#identity').textContent || item.updatedBy;
      const index=state[kind].findIndex(value=>value.id===item.id);
      if(index===-1)state[kind].push(item);
      else if(BigInt(state[kind][index].version)<=BigInt(item.version))state[kind][index]=item;
      render();return '';
    }catch(error){
      if(error.status===401)await loginScreen();
      if(error.status===409 && stream)await snapshot(stream).catch(()=>{});
      return error.status===409?error.message+'，請確認最新資料。':error.message;
    }finally{saving=false;}
  }
  function start(){
    setInterval(()=>{
      if(stream?.readyState===EventSource.OPEN && !document.hidden)stream.reconcile();
    },60000);

    el('#logout').onclick=async()=>{
      try{await request('/api/session',{method:'DELETE'});await loginScreen();}
      catch(error){toast(error.message);}
    };
    restore();
  }
  async function remove(kind,id,version){
    if(!connected)throw new Error('連線恢復後才能移除。');
    const resource=kind==='tasks'?'tasks':'annotators';
    try{
      await request('/api/'+resource+'/'+id,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({version})});
      state[kind]=state[kind].filter(row=>row.id!==id);
    }catch(error){
      if(error.status===401)await loginScreen();
      if(error.status===409 && stream)await snapshot(stream).catch(()=>{});
      throw error;
    }
  }
  return {start,save,remove};
})();
