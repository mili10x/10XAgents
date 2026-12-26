import test from 'node:test';
import assert from 'node:assert/strict';
import {ftpFixture} from './ftp-fixture.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const physicalHost=Object.entries(os.networkInterfaces()).flatMap(([name,items])=>(/wi-?fi|ethernet/i.test(name)&&!/^vEthernet/i.test(name)?items:[])).find(item=>item?.family==='IPv4'&&!item.internal)?.address;
if(!physicalHost)throw new Error('No physical IPv4 adapter is available for the direct-route FTP fixture.');

test('real TCP FTP round-trip covers browse, guarded edit, upload, backup, copy, move, download and delete',async()=>{
  const fixture=ftpFixture(physicalHost),port=await fixture.ready,root=fs.mkdtempSync(path.join(os.tmpdir(),'tenxagents-ftp-'));
  try{
    const child=spawn('dotnet',['run','--project','tests/FtpHarness/FtpHarness.csproj','--no-restore','--',physicalHost,String(port),root],{cwd:path.resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
    const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
    assert.equal(code,0,stderr||stdout);const line=stdout.trim().split(/\r?\n/).findLast(value=>value.startsWith('{'));const result=JSON.parse(line);assert.equal(result.success,true);assert(Object.values(result.checks).every(Boolean));
  }finally{
    await fixture.close();
    const resolvedRoot=path.resolve(root),resolvedTemp=path.resolve(os.tmpdir());
    if(!resolvedRoot.startsWith(`${resolvedTemp}${path.sep}`)||!path.basename(resolvedRoot).startsWith('tenxagents-ftp-'))throw new Error(`Refusing to remove unexpected fixture path: ${resolvedRoot}`);
    fs.rmSync(resolvedRoot,{recursive:true,force:true});
  }
});

test('mid-stream FTP upload and download drops recover automatically via APPE and REST resume',async()=>{
  const fixture=ftpFixture(physicalHost,{dropUploadOnceAt:65536,dropDownloadOnceAt:65536}),port=await fixture.ready,root=fs.mkdtempSync(path.join(os.tmpdir(),'tenxagents-ftp-'));
  try{
    const child=spawn('dotnet',['run','--project','tests/FtpHarness/FtpHarness.csproj','--no-restore','--',physicalHost,String(port),root,'resilience'],{cwd:path.resolve(import.meta.dirname,'..'),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
    const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve)});
    assert.equal(code,0,stderr||stdout);
    const line=stdout.trim().split(/\r?\n/).findLast(value=>value.startsWith('{'));
    const result=JSON.parse(line);
    assert.equal(result.success,true);
    assert(Object.values(result.checks).every(Boolean));
    assert.equal(fixture.stats.droppedUpload,true,'expected upload drop to be injected');
    assert(fixture.stats.appeCount>=1,'expected APPE resume after mid-stream upload drop');
    assert.equal(fixture.stats.droppedDownload,true,'expected download drop to be injected');
    assert(fixture.stats.restCount>=1,'expected REST resume after mid-stream download drop');
  }finally{
    await fixture.close();
    const resolvedRoot=path.resolve(root),resolvedTemp=path.resolve(os.tmpdir());
    if(!resolvedRoot.startsWith(`${resolvedTemp}${path.sep}`)||!path.basename(resolvedRoot).startsWith('tenxagents-ftp-'))throw new Error(`Refusing to remove unexpected fixture path: ${resolvedRoot}`);
    fs.rmSync(resolvedRoot,{recursive:true,force:true});
  }
});
