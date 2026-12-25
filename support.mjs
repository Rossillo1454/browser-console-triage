import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { cloudConfig, managedCloud } from './cloud-session.mjs';

export function safeUrl(value) {
  const url=new URL(value);
  if(!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)throw new Error('Source URLs must be HTTP(S) without credentials, query or fragment.');
  return url.href;
}
export function validateTargets(targets) {
  if(!Array.isArray(targets) || targets.length<1 || targets.length>5)throw new Error('Use one to five explicit target URLs.');
  const values=targets.map(safeUrl);
  if(new Set(values).size!==values.length)throw new Error('Target URLs must be distinct.');
  return values;
}
export async function prepare(out) {await mkdir(out,{recursive:false});}
export async function refuseExisting(out) {try {await access(out);throw new Error('Output already exists; choose a new directory.');}catch(error){if(error.code!=='ENOENT')throw error;}}
export async function dump(out,name,value){await writeFile(join(out,name),JSON.stringify(value,null,2)+'\n');}
export async function fixtureServer(root,extra) {
  const server=createServer(async(req,res)=>{
    try {
      if(extra && await extra(req,res))return;
      const path=new URL(req.url,'http://localhost').pathname;
      if(path==='/fixture') {res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(await readFile(join(root,'fixtures/index.html')));}
      else if(path==='/favicon.ico'){res.writeHead(204);res.end();}
      else{res.writeHead(404);res.end('Original fixture missing route');}
    }catch{res.writeHead(500);res.end('Fixture error');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,close:()=>new Promise(resolve=>server.close(resolve))};
}
export async function browserRun({mode,out,task,localOrigin}) {
  const lifecycle={mode,browser_disconnected:false,session_stop:mode==='demo'?'not_applicable':'not_confirmed'};
  const persist=()=>dump(out,'lifecycle.json',lifecycle);
  await persist();let output;
  async function use(browser){
    try{output=await task(browser);}finally{try{await browser.close();lifecycle.browser_disconnected=true;}catch{lifecycle.browser_disconnected=false;}await persist();}
  }
  if(mode==='demo')await use(await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined}));
  else await managedCloud({config:cloudConfig(process.env),status:lifecycle,persist,task:async credentials=>use(await chromium.connectOverCDP(credentials.cdpUrl,{headers:credentials.headers,timeout:20000}))});
  await persist();return {output,lifecycle};
}
export async function newPage(browser,options={},origin){
  const context=await browser.newContext(options);
  if(origin)await context.route('**/*',async route=>{if(new URL(route.request().url()).origin===origin)await route.continue();else await route.abort();});
  const page=await context.newPage();page.setDefaultTimeout(5000);page.setDefaultNavigationTimeout(10000);
  return {context,page};
}
export function cli(argv){
  const [mode,...rest]=argv;
  if(!['demo','cloud'].includes(mode))throw new Error('Usage: node run.mjs demo|cloud --out DIRECTORY [--config config.json]');
  const options={mode};
  for(let index=0;index<rest.length;index+=2){if(!['--out','--config'].includes(rest[index]) || !rest[index+1])throw new Error('Invalid command arguments.');options[rest[index].slice(2)]=rest[index+1];}
  if(!options.out)throw new Error('--out is required.');
  return options;
}
export async function finish(out,report){await dump(out,'report.json',report);}
