import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,delimiter} from 'node:path';
import {fileURLToPath} from 'node:url';

const deploy=fileURLToPath(new URL('../../scripts/gcp/deploy_remote_executor_dev.sh',import.meta.url));
const valid='https://jscc-dev-workspace-manager-fixture-ew.run.app';

function runFixture(url){
  const dir=mkdtempSync(join(tmpdir(),'jscc-workspace-binding-'));
  try {
    const calls=join(dir,'calls');
    writeFileSync(calls,'');
    writeFileSync(join(dir,'gcloud'),[
      '#!/usr/bin/env bash',
      'set -eu',
      'printf "%s\\n" "$*" >> "$MOCK_CALLS"',
      'case "$1 $2 $3" in',
      '  "logging buckets list") printf "[]\\n" ;;',
      '  "run jobs describe") ;;',
      '  "run services describe") printf "%s\\n" "$MOCK_MANAGER_URL" ;;',
      '  "run jobs deploy"|"run deploy jscc-ops-gateway-dev") ;;',
      '  *) exit 97 ;;',
      'esac',
      ''
    ].join('\n'),{mode:0o755});
    writeFileSync(join(dir,'python3'),[
      '#!/usr/bin/env bash',
      'set -eu',
      'if [[ "$1" == "-c" ]]; then cat >/dev/null; echo global;',
      'elif [[ "$1" == */cloud_run_v2_read.py ]]; then echo JSCC_LEGACY_OPS_DEPLOY_ALLOWED;',
      'else exit 98; fi',
      ''
    ].join('\n'),{mode:0o755});
    const env={PATH:dir+delimiter+process.env.PATH,MOCK_CALLS:calls,MOCK_MANAGER_URL:url,
      GCP_RUNTIME_BUCKET:'fixture-runtime',GATEWAY_IMAGE:'fixture/gateway@sha256:'+'a'.repeat(64),
      WORKER_IMAGE:'fixture/worker@sha256:'+'b'.repeat(64),SOURCE_SHA:'c'.repeat(40),
      DEV_BASE_URL:'https://fixture.run.app',LEGACY_CHATGPT_CLIENT_ID:''};
    const result=spawnSync('bash',[deploy],{env,encoding:'utf8',timeout:10000});
    if(result.error) throw result.error;
    return {...result,calls:readFileSync(calls,'utf8').trim().split('\n')};
  } finally {rmSync(dir,{recursive:true,force:true});}
}

test('legacy deploy resolves fixed DEV manager before writes and includes its binding only on gateway',()=>{
  const out=runFixture(valid);
  assert.equal(out.status,0,out.stderr);
  const lookup=out.calls.findIndex(x=>x.startsWith('run services describe jscc-dev-workspace-manager '));
  const job=out.calls.findIndex(x=>x.startsWith('run jobs deploy '));
  const gateway=out.calls.findIndex(x=>x.startsWith('run deploy jscc-ops-gateway-dev '));
  assert.ok(lookup>=0 && job>lookup && gateway>job);
  assert.match(out.calls[lookup],/--project=jscc-dev --region=europe-west1/);
  assert.ok(out.calls[gateway].includes('DEV_WORKSPACE_MANAGER_URL='+valid+','));
  assert.ok(!out.calls[job].includes('DEV_WORKSPACE_MANAGER_URL='));
});

test('legacy regional a.run.app manager URL is accepted',()=>{
  const url='https://jscc-dev-workspace-manager-fixture-ew.a.run.app';
  const out=runFixture(url);
  assert.equal(out.status,0,out.stderr);
  assert.ok(out.calls.some(x=>x.startsWith('run deploy jscc-ops-gateway-dev ')&&x.includes('DEV_WORKSPACE_MANAGER_URL='+url+',')));
});

test('missing or noncanonical manager URL blocks all workload mutations',()=>{
  for(const url of ['', 'http://jscc-dev-workspace-manager-fixture.run.app',
    'https://other-service-fixture.run.app','https://jscc-dev-workspace-manager-fixture.run.app.evil.example',
    'https://jscc-dev-workspace-manager-fixture.run.app/path']){
    const out=runFixture(url);
    assert.equal(out.status,3,url+': '+out.stderr);
    assert.match(out.stderr,/Workspace Manager URL missing or invalid/);
    assert.ok(!out.calls.some(x=>x.startsWith('run jobs deploy ')||x.startsWith('run deploy ')),url);
  }
});
