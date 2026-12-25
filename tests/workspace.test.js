import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {setTimeout as delay} from 'node:timers/promises';

test('React keeps edits across disconnect and reconnect, clears on authorization loss',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://test.invalid/#people',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  t.after(()=>w.close());
  const {outputFiles}=await build({entryPoints:['web/main.tsx'],bundle:true,write:false,outdir:'out',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'}});
  w.CSS={supports:()=>false};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  let status=200;
  w.fetch=async()=>{
    if(!status)throw new TypeError('offline');
    return Response.json({people:[],tasks:[],revision:1,restored:0},{status});
  };
  w.eval(outputFiles.find(f=>f.path.endsWith('.js')).text);
  const get=s=>w.document.querySelector(s);
  async function until(fn){
    for(let i=0;i<100;i++){if(fn())return;await delay(10);}
    assert.fail('UI did not reach '+fn);
  }
  await until(()=>get('#create'));
  get('#create').click();
  await until(()=>get('#editor input[name=name]'));
  const name=get('#editor input[name=name]');
  name.value='未送出的草稿';
  for(const code of [0,503,200]){
    status=code;
    w.dispatchEvent(new w.Event('online'));
    await until(()=>get('.local-status').textContent.includes(code===200?'已連線':'同步中斷'));
    await until(()=>get('#editor button[type=submit]').disabled===(code!==200));
    assert.equal(get('#editor input[name=name]').value,'未送出的草稿');
    assert.equal(w.localStorage.length,0);
  }
  status=403;
  w.dispatchEvent(new w.Event('online'));
  await until(()=>!get('#editor'));
  assert.equal(get('#workspace'),null);
});
