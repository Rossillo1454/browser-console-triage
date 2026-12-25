import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp,rm,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiClient,cloudConfig,managedCloud,waitFor } from '../cloud-session.mjs';
import { validateTargets,safeUrl,refuseExisting } from '../support.mjs';

test('source URL credentials and query rejected',()=>{assert.throws(()=>safeUrl('https://u:p@example.com/'));assert.throws(()=>safeUrl('https://example.com/?token=x'));});
test('source list bounded and distinct',()=>{assert.throws(()=>validateTargets([]));assert.throws(()=>validateTargets(['https://example.com/','https://example.com/']));assert.throws(()=>validateTargets(Array(6).fill('https://example.com/')));});
test('missing cloud key stops before request',()=>assert.throws(()=>cloudConfig({})));
test('team whitespace rejected',()=>assert.throws(()=>cloudConfig({NSTDATA_API_KEY:'fictional',NSTDATA_TEAM_ID:' x '})));
test('existing output preserved',async()=>{const folder=await mkdtemp(join(tmpdir(),'browser-output-test-'));try{await assert.rejects(refuseExisting(folder));}finally{await rm(folder,{recursive:true});}});
test('bounded lifecycle wait detects unexpected state',async()=>{await assert.rejects(waitFor(async()=>({state:'failed'}),'fixture','ready',async()=>{},1));});
test('bounded lifecycle wait times out',async()=>{await assert.rejects(waitFor(async()=>({state:'creating'}),'fixture','ready',async()=>{},2));});
test('actual HTTP session lifecycle and temporary auth',async()=>{
 const requests=[];let ended=false;
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  requests.push({url:req.url,method:req.method,key:req.headers['x-api-key'],body:raw?JSON.parse(raw):null});
  let data;
  if(req.url.endsWith('/sessions/options'))data={resourceClasses:[{value:'fixture'}],proxyCountries:[{value:'us'}],defaults:{resourceClass:'fixture',proxyCountry:'us',ttlSeconds:60},session:{minSeconds:30,maxSeconds:120}};
  else if(req.method==='POST'&&req.url.endsWith('/sessions'))data={sessionId:'local-fixture-session'};
  else if(req.url.endsWith('/automation-credentials'))data={sessionId:'local-fixture-session',cdpUrl:'wss://browser.example.test/session',headerName:'Authorization',accessToken:'fictional-temporary',expiresAt:new Date(Date.now()+60000).toISOString()};
  else if(req.method==='DELETE'){ended=true;data={state:'stopping'};}
  else data={state:ended?'ended':'ready'};
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({data}));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const fetcher=(url,options)=>fetch(`http://127.0.0.1:${server.address().port}`+new URL(url).pathname,options);
  const status={};let taskCredentials;
  await managedCloud({config:{apiKey:'fictional-api-key'},status,persist:async()=>{},pause:async()=>{},api:apiClient({apiKey:'fictional-api-key'},fetcher),task:async creds=>{taskCredentials=creds;}});
  assert.equal(status.session_stop,'confirmed_ended');assert.equal(taskCredentials.headers.Authorization,'Bearer fictional-temporary');
  assert.equal(requests.filter(r=>r.method==='POST'&&r.url.endsWith('/sessions')).length,1);
  assert.ok(requests.every(r=>r.key==='fictional-api-key'));assert.ok(requests.some(r=>r.method==='DELETE'));
  assert.ok(!JSON.stringify(status).includes('fictional-temporary'));assert.equal(typeof status.request_id,'string');
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('task failure still requests session end',async()=>{
 const status={};const calls=[];
 const api=async(path,method='GET')=>{calls.push([path,method]);if(path==='/sessions/options')return{resourceClasses:[{value:'x'}],proxyCountries:[{value:'us'}],defaults:{ttlSeconds:60},session:{minSeconds:1,maxSeconds:120}};if(path==='/sessions')return{sessionId:'fixture'};if(path.endsWith('automation-credentials'))return{sessionId:'fixture',cdpUrl:'wss://example.test/cdp',headerName:'x-cdp-key',accessToken:'fictional',expiresAt:new Date(Date.now()+60000).toISOString()};return{state:method==='DELETE'?'stopping':calls.some(c=>c[1]==='DELETE')?'ended':'ready'};};
 await assert.rejects(managedCloud({config:{},status,persist:async()=>{},pause:async()=>{},api,task:async()=>{throw new Error('original task fixture');}}));
 assert.equal(status.session_stop,'confirmed_ended');assert.ok(calls.some(c=>c[1]==='DELETE'));
});
test('uncertain create is not retried',async()=>{
 let creates=0;const status={};
 const api=async path=>{if(path==='/sessions/options')return{resourceClasses:[{value:'x'}],proxyCountries:[{value:'us'}],defaults:{ttlSeconds:60},session:{minSeconds:1,maxSeconds:120}};creates++;throw new Error('original uncertain fixture');};
 await assert.rejects(managedCloud({config:{},status,persist:async()=>{},api,task:async()=>{}}));assert.equal(creates,1);assert.equal(status.session_stop,'unknown_creation_outcome');
});
