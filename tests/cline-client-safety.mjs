// Deterministic CLI fixtures, not live model or account acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ClineClient,clineMessage} from '../runtime/cline-client.mjs';
test('Cline official CLI adapter: current free list, strict host tools, zero cost, serialized calls and no fallback',async()=>{
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-cline-fixture-'));let calls=0,costVerified=true,active=0,maxActive=0;
  const client=new ClineClient({dataRoot,bridge:{async call(action,payload){assert.equal(action,'api_models');assert.equal(payload.keyId,'selected');return {source:'https://api.cline.bot/api/v1/ai/cline/recommended-models',readAt:new Date().toISOString(),models:[{id:'fixture/free'}]};}},run:async(exe,args,options)=>{
    assert(args.includes('ask'));assert(args.includes('fixture/free'));assert(options.env.TENX_CLINE_CATALOG_FILE);calls++;active++;maxActive=Math.max(active,maxActive);await new Promise(r=>setTimeout(r,10));active--;
    return {stdout:JSON.stringify({ok:true,model:'fixture/free',text:'{"content":"Fixture response","tool_calls":[]}',costVerified,usage:{totalCost:0}})};
  }});
  const response=await client.complete({keyId:'selected',model:'fixture/free',prompt:'Private fixture'});assert.equal(response.costVerified,true);assert.equal(response.totalCost,0);assert.equal(response.message.content,'Fixture response');
  await assert.rejects(client.complete({keyId:'selected',model:'paid/model',prompt:'Never send'}),/current official/);assert.equal(calls,1);
  await Promise.all([client.complete({keyId:'selected',model:'fixture/free',prompt:'One'}),client.complete({keyId:'selected',model:'fixture/free',prompt:'Two'})]);assert.equal(maxActive,1);
  costVerified=false;await assert.rejects(client.complete({keyId:'selected',model:'fixture/free',prompt:'Unknown cost'}),/zero cost/);
  assert.throws(()=>clineMessage('{"content":"","tool_calls":[]}'),/empty/);assert.throws(()=>clineMessage('{"content":"text","tool_calls":[],"unexpected":true}'),/invalid/);
  assert.throws(()=>clineMessage('{"content":null,"tool_calls":[{"id":"x","type":"function","function":{"name":"write_file","arguments":"invalid"}}]}'));
  assert.deepEqual(clineMessage('An actual plain text answer'),{role:'assistant',content:'An actual plain text answer',tool_calls:[]});
});

test('Cline CLI startup refusal is a confirmed failure; missing completion remains uncertain',async()=>{
  const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-cline-startup-'));
  let message='JSON output mode requires a prompt argument or piped stdin (interactive mode is unsupported)';
  const client=new ClineClient({dataRoot,bridge:{},run:async()=>{const error=new Error('CLI exit');error.stderr=JSON.stringify({code:'CLINE_REQUEST',message,finishReason:null});throw error;}});
  await assert.rejects(client.invoke(['ask']),error=>error.status!==503&&error.message===message);
  message='No final run_result received.';
  await assert.rejects(client.invoke(['ask']),error=>error.status===503);
});
