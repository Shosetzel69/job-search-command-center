import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { portalDirectoryRows } from '../src/portal-directory.mjs';
const inventory=JSON.parse(readFileSync(new URL('../../data/dq01-wp6-candidates.json',import.meta.url),'utf8'));

test('WP6 directory exposes all 70 candidates including blocked and account routes without activation',()=>{
  const rows=portalDirectoryRows(inventory);
  assert.equal(rows.length,70);
  assert.equal(new Set(rows.map(row=>row.id)).size,70);
  assert.equal(rows.filter(row=>row.registryActive).length,0);
  assert.ok(rows.every(row=>row.wp6Readiness==='NOT_READY'&&row.wp6Blocker));
  assert.ok(inventory.candidates.every(x=>x.enabled===false&&x.operational_readiness.live_verified===false&&x.operational_readiness.activation_authorized===false));
  assert.deepEqual(portalDirectoryRows(inventory,[],{filter:'RESTRICTED'}).map(x=>x.id).sort((a,b)=>a-b),inventory.candidates.filter(x=>x.personal_review.disposition==='RESTRICTED').map(x=>x.id).sort((a,b)=>a-b));
  assert.ok(portalDirectoryRows(inventory,[],{filter:'RESTRICTED'}).some(x=>x.name==='InsideJobs'));
  assert.deepEqual(portalDirectoryRows(inventory,[],{filter:'ACCOUNT_FALLBACK'}).map(x=>x.id).sort((a,b)=>a-b),inventory.candidates.filter(x=>x.personal_review.disposition==='ACCOUNT_FALLBACK').map(x=>x.id).sort((a,b)=>a-b));
  assert.equal(portalDirectoryRows(inventory,[],{query:'Staff-IT'}).length,1);
});
test('existing catalog match shows current status only; directory never mutates registry',()=>{
  const sources=[{id:'src-b1f34459',name:'Malt',url:'https://www.malt.com/',active:true,policyExcluded:true}];
  const before=JSON.stringify(sources);
  const row=portalDirectoryRows(inventory,sources,{query:'Malt'})[0];
  assert.equal(row.registryPresent,true);
  assert.equal(row.registryActive,false);
  assert.equal(JSON.stringify(sources),before);
  assert.equal(portalDirectoryRows({candidates:[{id:1,name:'bad',personal_review:{route:'javascript:alert(1)'}}]})[0].url,null);
});
