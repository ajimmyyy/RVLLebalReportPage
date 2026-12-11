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
  check('pass available on review card', card(review).includes('通過'));
  for (const [status, expected] of Object.entries({backlog:['person','deadline'],active:['deadline'],review:['check','result','itriPending'],done:['completed','quantity','annotationHours','totalHours']})) {
    const task=state.tasks.find(t=>t.status===status);
    const fields=taskFields(task,'board');
    check(status+' shows intended fields',expected.every(name=>hasField(fields,name)));
    check(status+' hides unrelated fields', ['batch','rank','quantity','status','start','person','deadline','check','result','completed','annotationHours','totalHours'].filter(name=>!expected.includes(name)).every(name=>!hasField(fields,name)));
  }
  const full=taskFields(review,'full');
  check('data editor includes all fields',['batch','rank','quantity','status','person','deadline','start','completed','check','result','annotationHours','totalHours'].every(name=>hasField(full,name))&&full.includes('最後修改人員'));
  check('board creation has basic fields',hasField(taskFields(state.tasks[0],'create'),'batch'));
  check('completion transition includes prerequisites',hasField(taskFields(review,'board','done'),'check')&&hasField(taskFields(review,'board','done'),'annotationHours'));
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
  page='board';dateField='createdAt';dateFrom='2026-12-10';dateTo='2026-12-11';
  check('range includes start midnight',matchesDateRange({createdAt:'2026-12-10T00:00:00'}));
  check('range includes end day',matchesDateRange({createdAt:'2026-12-11T23:59:59.999'}));
  check('range excludes following midnight',!matchesDateRange({createdAt:'2026-12-12T00:00:00'}));
  check('range excludes missing date',!matchesDateRange({createdAt:null}));
  dateFrom='';check('open start supported',matchesDateRange({createdAt:'2020-01-01T00:00:00'}));
  dateFrom='2026-12-12';check('reversed range empty',!matchesDateRange({createdAt:'2026-12-11T12:00:00'}));
  dateFrom='2026-12-10';dateTo='';dateField='deadline';
  check('selected date field used',matchesDateRange({createdAt:'2020-01-01',deadline:'2026-12-11T12:00:00'}));
  page='data';check('date filter only affects board',matchesDateRange({deadline:null}));
  page='board';$('#clear-dates').handlers.click();check('clear dates restores all',dateFrom===''&&dateTo===''&&filteredTasks().length===state.tasks.length);
  check('rank seed formatted',state.tasks.every(t=>validRank(t.rank)));
  for(const rank of ['1','01','1000','-01','1.2','abc'])check('reject rank '+rank,!!validateTask({...review,rank},review,''));
  check('rank 001 accepted',!validateTask({...review,rank:'001'},review,''));
  const backlog=state.tasks.find(t=>t.status==='backlog');
  const assignment=prepareTask({person:'p1'},backlog,'active');
  check('assignment requires deadline',!!validateTask(assignment,backlog,''));
  assignment.deadline=localDate(3);check('assignment with deadline valid',!validateTask(assignment,backlog,''));
  $('#view').handlers.change({target:{matches:selector=>selector==='[data-inline]',dataset:{inline:'person',id:backlog.id},value:'p1'}});
  check('select opens assignment without saving',editing.target==='active'&&state.tasks.find(t=>t.id===backlog.id).status==='backlog');
  $('#editor').close();check('cancel retains no assignee',!state.tasks.find(t=>t.id===backlog.id).person);
  openTask(backlog.id,'active');$('#edit-form').handlers.submit({preventDefault(){},target:{values:{person:'p1',deadline:localDate(3)}}});
  check('assignment saved atomically',state.tasks.find(t=>t.id===backlog.id).status==='active'&&!!state.tasks.find(t=>t.id===backlog.id).deadline);
  check('no computed hours',state.tasks.find(t=>t.id===backlog.id).annotationHours===null);
  const done={...saved,status:'done',quantity:123,annotationHours:2.25,totalHours:3.5,itriPending:true};
  check('ITRI flag does not block completion',!validateTask(done,saved,''));
  check('missing manual hours blocks completion',!!validateTask({...done,totalHours:null},saved,''));
  check('negative hours rejected',!!validateTask({...done,annotationHours:-1},saved,''));
  check('hours preserved across transition',transition({...done},saved,'').totalHours===3.5);
  check('flag can be cleared',prepareTask({itriPresent:'1'},saved).itriPending===false);
  check('single obj field in full editor',(taskFields(done,'full').match(/name="quantity"/g)||[]).length===1&&!taskFields(done,'full').includes('name="objects"'));
  check('card uses shared quantity',card(done).includes('123 obj'));
  const legacy=migrate({schema:1,tasks:[{rank:2,quantity:12,objects:34,annotationHours:50,status:'review',check:'ITRI 檢查'}]});
  check('legacy rank padded',legacy.tasks[0].rank==='002');
  check('legacy quantity retained with backup',legacy.tasks[0].quantity===12&&legacy.tasks[0].legacySnapshot.objects===34&&!('objects' in legacy.tasks[0]));
  check('legacy hours not treated as manual',legacy.tasks[0].annotationHours===null&&legacy.tasks[0].totalHours===null);
  check('legacy ITRI converted to flag',legacy.tasks[0].itriPending&&legacy.tasks[0].check==='未檢查');
  check('migration idempotent',migrate(legacy).tasks[0].legacySnapshot.objects===34);
  return passed;
})()`, context);
console.log(`${passed.length} checks passed`);
module.exports = passed;
