import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluationPollTransition as transition } from '../src/evaluation-polling.mjs';
test('same verify cursor retries are bounded, then refresh authoritative listing',()=>{
  let state={cursor:'verify',stalls:0};
  for(let i=1;i<=3;i++){
    const next=transition(state,{status:'RETRY',pending:null,evaluated:0});
    assert.equal(next.state.cursor,'verify');
    assert.equal(next.state.stalls,i);
    assert.equal(next.action,i===3?'refresh':'poll');
    state=next.state;
  }
});
test('advancing scan and actual evaluated rows reset stall counter',()=>{
  const state={cursor:'a',stalls:2};
  for(const result of [{status:'INCOMPLETE',scan_cursor:'b',evaluated:0},{status:'RETRY',scan_cursor:'a',evaluated:1}]){
    const next=transition(state,result);
    assert.equal(next.action,'poll');
    assert.equal(next.state.stalls,0);
  }
});
test('complete refreshes; invalidation clears cursor without fabricating progress',()=>{
  const state={cursor:'a',stalls:2};
  assert.equal(transition(state,{status:'COMPLETE',pending:0}).action,'refresh');
  const next=transition(state,{status:'INVALIDATED',evaluated:0});
  assert.equal(next.state.cursor,null);
  assert.equal(next.action,'refresh');
});
test('busy and repeated incomplete without new cursor do not poll indefinitely',()=>{
  for(const result of [{status:'BUSY'},{status:'INCOMPLETE',scan_cursor:null,evaluated:0}]){
    const next=transition({cursor:null,stalls:2},result);
    assert.equal(next.action,'refresh');
  }
});
