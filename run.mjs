import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname,resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTargets,refuseExisting,fixtureServer,browserRun,newPage,cli,finish } from './support.mjs';
const root=dirname(fileURLToPath(import.meta.url));
export function sanitizedUrl(value){try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol))return {url:null,query_removed:false,fragment_removed:false};return {url:url.origin+url.pathname,query_removed:!!url.search,fragment_removed:!!url.hash};}catch{return {url:null,query_removed:false,fragment_removed:false};}}
export function fingerprint(text){return createHash('sha256').update(String(text)).digest('hex');}
export function validate(config){
  const targets=validateTargets(config.targets);
  if(!Number.isInteger(config.max_events)||config.max_events<1||config.max_events>200||!Number.isInteger(config.settle_ms)||config.settle_ms<0||config.settle_ms>2000)throw new Error('Invalid event cap or observation interval.');
  if(typeof config.ready_selector!=='string'||!config.ready_selector.trim())throw new Error('Readiness selector is required.');
  return {...config,targets};
}
export function attach(page,limit){
  const events=[];let dropped=0;
  const add=row=>{if(events.length<limit)events.push(row);else dropped++;};
  const consoleListener=message=>{if(message.type()==='error')add({kind:'console_error',message_sha256:fingerprint(message.text()),message_characters:message.text().length,argument_count:message.args().length,location:sanitizedUrl(message.location().url)});};
  const errorListener=error=>add({kind:'page_error',error_name:['Error','TypeError','ReferenceError','SyntaxError','RangeError','URIError','EvalError'].includes(error.name)?error.name:'OtherError',message_sha256:fingerprint(error.message),message_characters:error.message.length});
  const responseListener=response=>{if(response.status()>=400)add({kind:'http_error',status:response.status(),...sanitizedUrl(response.url())});};
  const requestListener=request=>add({kind:'request_failed',failure_kind:request.failure()?.errorText?.includes('ERR_ABORTED')?'aborted':'network_failure',...sanitizedUrl(request.url())});
  page.on('console',consoleListener);page.on('pageerror',errorListener);page.on('response',responseListener);page.on('requestfailed',requestListener);
  return {events,get dropped(){return dropped;},detach(){page.off('console',consoleListener);page.off('pageerror',errorListener);page.off('response',responseListener);page.off('requestfailed',requestListener);}};
}
export function counts(events){const result={};for(const event of events)result[event.kind]=(result[event.kind]||0)+1;return result;}
export async function execute({mode,out,configPath}){
  await refuseExisting(out);let server;let config=validate(JSON.parse(await readFile(configPath||join(root,'config.json'),'utf8')));
  await mkdir(dirname(out),{recursive:true});await mkdir(out);
  if(mode==='demo'){
    server=await fixtureServer(root,async(req,res)=>{const path=new URL(req.url,'http://localhost').pathname;if(path==='/http-error'){res.writeHead(503);res.end('Original503 fixture');return true;}if(path==='/transport'){req.socket.destroy();return true;}return false;});
    config.targets=[server.origin+'/fixture'];config.ready_selector='#done';
  }
  try{
    const {output,lifecycle}=await browserRun({mode,out,task:async browser=>{
      const rows=[];
      for(const url of config.targets){const {context,page}=await newPage(browser,{},server?.origin);const recorder=attach(page,config.max_events);
        let status='observed';let http_status=null;
        try{const response=await page.goto(url,{waitUntil:'domcontentloaded'});http_status=response?.status()??null;await page.locator(config.ready_selector).first().waitFor({state:'visible'});await page.waitForTimeout(config.settle_ms);}catch{status='needs_review';}
        finally{recorder.detach();await context.close();}
        rows.push({source_url:url,status,http_status,events:recorder.events,dropped_events:recorder.dropped,counts:counts(recorder.events)});
      }return rows;
    }});
    const summary={pages:output.length,counts:counts(output.flatMap(page=>page.events)),dropped_events:output.reduce((a,p)=>a+p.dropped_events,0),review_pages:output.filter(p=>p.status==='needs_review').length};
    const report={mode,summary,pages:output,lifecycle,redaction:'Raw messages, stacks, arguments, headers and bodies are omitted. URL queries/fragments/credentials are not retained; URL paths still need review.'};
    await finish(out,report);
    await writeFile(join(out,'report.md'),'# Browser diagnostic triage\n\nMode: '+mode+'.\n\n| Event class | Count |\n|---|---|\n'+Object.entries(summary.counts).map(([name,count])=>'| '+name+' | '+count+' |').join('\n')+'\n\nA message fingerprint groups equal text; it is not a readable diagnostic or an authenticity proof. Use an authorized local debugging session for original messages.\n');return report;
  }finally{if(server)await server.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=cli(process.argv.slice(2));const result=await execute({...args,configPath:args.config});console.log(JSON.stringify(result.summary));process.exitCode=args.mode==='demo'?0:(result.lifecycle.session_stop!=='confirmed_ended'?1:result.summary.review_pages||Object.keys(result.summary.counts).length||result.summary.dropped_events?2:0);}catch{console.error('Run failed; inspect lifecycle.json if present.');process.exitCode=1;}
}
