import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AccessMcpClient} from '../runtime/access-mcp.mjs';
import {startServer} from '../runtime/server.mjs';

test('a harness reads native catalogs, scoped hosting metadata and the filtered timeline through authenticated MCP',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tenx-harness-'));
  const backend={owner:'10XAgents',mode:'in_process',version:'0.4.3',pid:process.pid};
  let historyCalls=0;
  const accessBridge={async call(action,payload){
    if(action==='access_identity')return {backend};
    if(action==='access_site_metadata'){
      assert.deepEqual(payload,{siteId:'fixture',operation:'database.schema'});
      return {backend,success:true,metadata:{schema:'fixture_db',diskBytes:100,unexpected:'private-sentinel'}};
    }
    if(action==='access_history'){
      assert.deepEqual(payload,{timeline:true,forHarness:true,attention:true,siteId:'fixture',offset:2,limit:1});
      historyCalls++;
      return {backend,page:{success:true,harnessView:true,offset:2,total:4,summary:{count:5},
        logs:[{siteId:'fixture',request:{durationMs:15,received:12,sent:null}}]}};
    }
    throw Error('unexpected access call');
  }};
  const apiBridge={async call(action){assert.equal(action,'api_status');return {keys:[{id:'one',name:'Fixture',provider:'openrouter',active:true,configured:true,baseUrl:'private-sentinel',key:'private-sentinel'}]};}};
  const app=await startServer({dataRoot:root,launchFile:path.join(root,'host-launch-'+process.pid+'.json'),apiBridge,accessBridge});
  try{
    const client=new AccessMcpClient(root);
    assert.equal((await client.call('10xaccess_get_status',{})).version,'0.4.3');
    const catalog=await client.call('10xaccess_list_api_connections',{});
    assert.deepEqual(catalog.connections,[{id:'one',name:'Fixture',provider:'openrouter',active:true,configured:true}]);
    const metadata=await client.call('10xaccess_get_site_metadata',{site_id:'fixture',operation:'database.schema'});
    assert.deepEqual(metadata.metadata,{schema:'fixture_db',diskBytes:100});
    await assert.rejects(client.call('10xaccess_get_site_metadata',{site_id:'fixture',operation:'arbitrary'}));
    await assert.rejects(client.call('10xaccess_list_activity',{attention_only:'true'}));
    const activity=await client.call('10xaccess_list_activity',{site_id:'fixture',attention_only:true,offset:2,limit:1});
    assert.equal(activity.nextOffset,3);assert.equal(activity.events[0].request.received,12);assert.equal(historyCalls,1);
  }finally{await app.close();fs.rmSync(root,{recursive:true,force:true});}
});
