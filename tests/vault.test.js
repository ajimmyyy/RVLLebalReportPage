import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seal,unseal} from '../web/vault.ts';
test('encrypted download round trip, incorrect password and corrupt ciphertext',async()=>{
  const data={people:[{name:'測試專用'}],tasks:[]};
  const pass='example for tests only';
  const file=await seal(data,pass);
  assert.deepEqual(await unseal(file,pass),data);
  await assert.rejects(unseal(file,pass+'!'));
  const bytes=new Uint8Array(await file.arrayBuffer());
  bytes[bytes.length-1]^=1;
  await assert.rejects(unseal(new Blob([bytes]),pass));
});
