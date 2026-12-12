// Run with Node.js: node tests/demo.test.cjs
// Tests application logic with a minimal DOM harness, not browser rendering.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const nodes = new Map();
const storage = new Map();
const makeNode = () => ({
  innerHTML: '', textContent: '', value: '', dataset: {}, handlers: {},
  classList: { add() {}, remove() {}, toggle() {} },
  addEventListener(type, handler) { this.handlers[type] = handler; },
  showModal() { this.open = true; }, close() { this.open = false; }
});
const context = vm.createContext({
  console, Date, Math, Number, String, Array, Object, Set, JSON,
  crypto: { randomUUID: () => 'test-id' },
  setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
  location: { hash: '#board' }, window: { addEventListener() {} },
  document: {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; }
  },
  localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
  confirm: () => true,
  FormData: class { constructor(form) { return Object.entries(form.values); } }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../demo/app.js'), 'utf8'), context);
const passed = vm.runInContext(`(() => {
  const passed = [];
  const check = (name, value) => { if (!value) throw new Error(name); passed.push(name); };
  const hasField = (html, name) => html.includes('name="'+name+'"');
  const review = state.tasks.find(t => t.status === 'review');
  check('pass available on review card', card({...review,check:'完成檢查'}).includes('通過'));
  for (const [status, expected] of Object.entries({backlog:['person','deadline'],active:['deadline'],review:['check','result'],done:['completed','quantity','totalHours']})) {
    const task=state.tasks.find(t=>t.status===status);
    const fields=taskFields(task,'board');
    check(status+' shows intended fields',expected.every(name=>hasField(fields,name)));
    check(status+' hides unrelated fields', ['batch','rank','quantity','status','start','person','deadline','check','result','completed','totalHours'].filter(name=>!expected.includes(name)).every(name=>!hasField(fields,name)));
  }
  const full=taskFields(review,'full');
  check('data editor includes all fields',['batch','rank','quantity','status','person','deadline','start','completed','check','result','totalHours'].every(name=>hasField(full,name))&&full.includes('最後修改人員'));
  check('board creation has basic fields',hasField(taskFields(state.tasks[0],'create'),'batch'));
  check('completion transition includes prerequisites',!hasField(taskFields(review,'board','done'),'check')&&hasField(taskFields(review,'board','done'),'totalHours'));
  check('reverse transition asks reason',hasField(taskFields(review,'board','active'),'reason'));
  const partial=prepareTask({check:'完成檢查',result:'通過'},review);
  check('partial preserves hidden values',partial.quantity===review.quantity&&partial.rank===review.rank&&partial.annotationHours===review.annotationHours&&partial.deadline===review.deadline);
  check('pass can complete',!validateTask({...partial,status:'done',annotationHours:2.5,totalHours:4},review,''));
  check('invalid result rejected',!!validateTask({...partial,result:'invalid'},review,''));
  openTask(review.id);
  $('#edit-form').handlers.submit({preventDefault(){},target:{values:{check:'完成檢查',result:'通過'}}});
  const saved=state.tasks.find(t=>t.id===review.id);
  check('scoped submit persists pass',saved.result==='通過'&&saved.check==='完成檢查');
  check('scoped submit preserves hidden fields',saved.quantity===review.quantity&&saved.annotationHours===review.annotationHours&&saved.createdAt===review.createdAt);
  check('scoped submit updates audit',saved.updatedBy===currentAdmin.name&&!!saved.updatedAt);
  const rates=productivity([{status:'done',quantity:100,totalHours:2,person:'p1'},{status:'done',quantity:50,totalHours:3,person:'p2'},{status:'done',quantity:999,totalHours:0,person:'p1'}]);
  check('weighted overall and personal rates',rates.overall===30&&rates.members.get('p1')===50);
  const ordering=[
    {id:'checked',status:'review',check:'完成檢查',createdAt:'2026-12-01'},
    {id:'new',status:'review',check:'未檢查',createdAt:'2026-12-03'},
    {id:'old',status:'review',check:'未檢查',createdAt:'2026-12-02'}
  ];
  check('unchecked first, oldest within group',boardColumn(ordering,'review').map(t=>t.id).join(',')==='old,new,checked');
  check('newest completion first',boardColumn(ordering.map(t=>({...t,status:'done',completed:t.createdAt})),'done')[0].id==='new');
  check('completion form defaults to Taipei today',taskFields(review,'board','done').includes('name="completed" type="date" value="'+taipeiToday()+'"'));
  const completion=prepareTask({totalHours:'2'},review,'done');
  check('completion defaults to ITRI with no result',completion.check==='ITRI檢查'&&completion.result===''&&!validateTask(completion,review,''));
  check('rank seed formatted',state.tasks.every(t=>validRank(t.rank)));
  for(const rank of ['1','01','1000','-01','1.2','abc'])check('reject rank '+rank,!!validateTask({...review,rank},review,''));
  check('rank 001 accepted',!validateTask({...review,rank:'001'},review,''));
  const backlog=state.tasks.find(t=>t.status==='backlog');
  const assignment=prepareTask({person:'p1'},backlog,'active');
  check('assignment requires deadline',!!validateTask(assignment,backlog,''));
  assignment.deadline=localDate(3).slice(0,10);check('assignment with deadline valid',!validateTask(assignment,backlog,''));
  $('#view').handlers.change({target:{matches:selector=>selector==='[data-inline]',dataset:{inline:'person',id:backlog.id},value:'p1'}});
  check('select opens assignment without saving',editing.target==='active'&&state.tasks.find(t=>t.id===backlog.id).status==='backlog');
  $('#editor').close();check('cancel retains no assignee',!state.tasks.find(t=>t.id===backlog.id).person);
  openTask(backlog.id,'active');$('#edit-form').handlers.submit({preventDefault(){},target:{values:{person:'p1',deadline:localDate(3).slice(0,10)}}});
  check('assignment saved atomically',state.tasks.find(t=>t.id===backlog.id).status==='active'&&!!state.tasks.find(t=>t.id===backlog.id).deadline);
  check('no computed hours',state.tasks.find(t=>t.id===backlog.id).annotationHours===undefined);
  const done={...saved,status:'done',quantity:123,annotationHours:2.25,totalHours:3.5,itriPending:true};
  check('ITRI flag does not block completion',!validateTask(done,saved,''));
  check('missing manual hours blocks completion',!!validateTask({...done,totalHours:null},saved,''));
  check('negative hours rejected',!!validateTask({...done,totalHours:-1},saved,''));
  check('hours preserved across transition',transition({...done},saved,'').totalHours===3.5);
  check('ITRI clears result',prepareTask({check:'ITRI檢查'},saved).result==='');
  check('single obj field in full editor',(taskFields(done,'full').match(/name="quantity"/g)||[]).length===1&&!taskFields(done,'full').includes('name="objects"'));
  check('card uses shared quantity',card(done).includes('123 obj'));
  const legacy=migrate({schema:1,tasks:[{rank:2,quantity:12,objects:34,annotationHours:50,status:'review',check:'ITRI 檢查'}]});
  check('legacy rank padded',legacy.tasks[0].rank==='002');
  check('legacy quantity retained with backup',legacy.tasks[0].quantity===12&&legacy.tasks[0].legacySnapshot.objects===34&&!('objects' in legacy.tasks[0]));
  check('legacy hours not treated as manual',legacy.tasks[0].annotationHours===undefined&&legacy.tasks[0].totalHours===null);
  check('legacy ITRI converted to flag',legacy.tasks[0].check==='ITRI檢查');
  check('migration idempotent',migrate(legacy).tasks[0].legacySnapshot.objects===34);
  return passed;
})()`, context);
console.log(`${passed.length} checks passed`);
module.exports = passed;
