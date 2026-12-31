import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';
import {pool} from '../src/db.ts';
test('actual Studio HTTP server: unified identity, authenticated bridge, replay, real SQL readback',{skip:!process.env.ZM_RD_EVIDENCE||!process.env.ZM_RD_SENDER},async t=>{
 const record=JSON.parse(await readFile(process.env.ZM_RD_EVIDENCE,'utf8')),final=record.final;
 const person={id:'isolated-owner',name:'隔离管理员',departments:[]};
 const directory={success:true,result:{tenant:71,organization:'隔离智脉',me:person,admin:true,administrators:[person.id],people:[person],departments:[]}};
 const jeecg=createServer((req,res)=>{if(req.url!=='/zhimai/directory/studio'||req.headers['x-access-token']!=='synthetic-token'||req.headers['x-tenant-id']!=='71'){res.statusCode=401;res.end();return;}res.setHeader('content-type','application/json');res.end(JSON.stringify(directory));});
 await new Promise(ok=>jeecg.listen(0,'127.0.0.1',ok));t.after(()=>jeecg.close());
 const free=createServer();await new Promise(ok=>free.listen(0,'127.0.0.1',ok));const port=free.address().port;await new Promise(ok=>free.close(ok));
 const secret=randomUUID()+randomUUID(),origin='http://127.0.0.1:'+port,login='https://login.example.org',studio='https://ontology.example.org';
 const child=spawn(process.execPath,['src/server.ts'],{env:{...process.env,STUDIO_AUTH:'jeecg',JEECG_URL:'http://127.0.0.1:'+jeecg.address().port,ZM_TENANT:'71',ZM_COMPANY_ID:record.companyId,ZM_ORG_URL:login,STUDIO_CLOUD_ORIGIN:studio,STUDIO_RD_PROJECT:record.projectId,STUDIO_RD_SPACE:'studio',STUDIO_RD_SECRET:secret,STUDIO_AI_PROVIDER:'off',PORT:String(port)},stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',x=>log+=x);child.stderr.on('data',x=>log+=x);t.after(()=>child.kill());
 const http=async (path,body,headers={})=>fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{...headers,...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
 let health;for(let i=0;i<100;i++){try{health=await http('/api/health');if(health.ok)break}catch{}await new Promise(ok=>setTimeout(ok,100));}
 assert(health?.ok,log);assert.equal((await health.json()).passwordLogin,true);
 assert.equal((await http('/api/state')).status,401);
 const session=await http('/organization/session',{tenant:71},{origin:login,'x-access-token':'synthetic-token'});
 assert.equal(session.status,200,await session.clone().text());const cookie=session.headers.get('set-cookie').split(';')[0];
 const initial=await http('/api/state',undefined,{cookie});assert.equal(initial.status,200,await initial.clone().text());
 const r={companyId:final.companyId,projectId:final.projectId,definitionVersion:record.definitionVersion,caseId:final.caseId,issueId:final.issueId,rev:final.rev,candidate:final.candidate,test:final.test,artifact:final.artifact,release:final.release,verified:final.verified,accepted:final.accepted,history:final.history};
 assert.equal((await http('/v1/rd/receipt',r)).status,403);
 assert.equal((await http('/v1/rd/receipt',{...r,projectId:randomUUID()},{authorization:'Bearer '+secret})).status,403);
 const sourceSender=await import(process.env.ZM_RD_SENDER);
 const result=await sourceSender.syncRdOntology({PAPERCLIP_RD_ONTOLOGY_ORIGIN:origin,PAPERCLIP_RD_ONTOLOGY_SECRET:secret},final);
 assert.equal(result.state,'received',JSON.stringify(result));
 const replay=await sourceSender.syncRdOntology({PAPERCLIP_RD_ONTOLOGY_ORIGIN:origin,PAPERCLIP_RD_ONTOLOGY_SECRET:secret},final);
 assert.deepEqual(result,replay);
 const refreshed=await http('/api/state',undefined,{cookie});assert.equal(refreshed.status,200,await refreshed.clone().text());
 const state=await refreshed.json();
 const db=pool();try{
  const [counts]=await db`select (select count(*)::int from objects where space='studio') objects,(select count(*)::int from links where space='studio') links,(select count(*)::int from sources where space='studio' and state='pending') pending`;
  assert.deepEqual(counts,{objects:4,links:3,pending:4});
 }finally{await db.end()}
 console.log('RD_HTTP',JSON.stringify({caseId:final.caseId,auth:'synthetic-Jeecg-real-Studio-session',state:result.state,receipt:result.receipt,uiSession:state.access?.current?.key}));
});
