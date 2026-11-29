import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminStatusLabel,adminStatusTone} from '../src/utils/admin-status';
test('operational labels are readable without overstating financial finality',()=>{
 assert.equal(adminStatusLabel('not_final'),'Not final');
 assert.equal(adminStatusLabel('approved'),'Approved — not paid');
 assert.equal(adminStatusLabel('finished'),'Provider finished');
 assert.equal(adminStatusLabel('new_provider_state'),'New provider state');
 assert.equal(adminStatusLabel('credited'),'Ledger credited');
 for(const state of ['not_final','approved','uncertain'])assert.equal(adminStatusTone(state),'warning');
 assert.equal(adminStatusTone('failed'),'danger');
 assert.equal(adminStatusTone('finished'),'neutral');
 assert.equal(adminStatusTone('unknown'),'neutral');
});
