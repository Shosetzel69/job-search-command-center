import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDataQualityPath} from '../src/job-page-model.mjs';

test('DQ01 quality review is a bounded read-only view independent of Feed filters',()=>{
 const path=new URL(buildDataQualityPath('opaque+cursor='),'https://example.test');
 assert.equal(path.pathname,'/me/jobs');
 assert.equal(path.searchParams.get('result_view'),'data_quality');
 assert.equal(path.searchParams.get('limit'),'20');
 assert.equal(path.searchParams.get('prefetch'),'0');
 assert.equal(path.searchParams.get('cursor'),'opaque+cursor=');
 for(const key of ['role_family','role_subfamily','work_mode','freshness_hours','min_fit','include_archived','kpi','quick'])assert.equal(path.searchParams.has(key),false);
 assert.equal(new URL(buildDataQualityPath(),'https://example.test').searchParams.has('cursor'),false);
});
