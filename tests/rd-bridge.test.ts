import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {pool,migrate} from '../src/db.ts'
import {readState,decide} from '../src/catalog.ts'
import {receiveRd,rdBlueprint} from '../src/rd-bridge.ts'
assert.equal(new URL(process.env.DATABASE_URL!).pathname,'/studio_test')
test('accepted RD evidence produces typed draft, isolated by company, replay-safe, and independently reviewed',async()=>{
 const companyId=randomUUID(),projectId=randomUUID(),caseId=randomUUID(),issueId=randomUUID()
 const r=process.env.ZM_RD_EVIDENCE?JSON.parse(await readFile(process.env.ZM_RD_EVIDENCE,'utf8')):{
  companyId,projectId,caseId,issueId,definitionVersion:'rd-iteration-v1',
  final:{rev:12,candidate:'b'.repeat(64),artifact:'c'.repeat(64),test:{candidate:'b'.repeat(64),verdict:'pass',passed:1,failed:0},
   release:{deployed:'c'.repeat(64),health:'pass',matched:true},verified:true,accepted:true,
   history:['D00','D01','G01','D02','D03','G03','D04','G04','RELEASE','G_RELEASE','D05','G05']}
 },record=r.final
 const db=pool(), space='rd-'+randomUUID(), issuer='test-rd-issuer'
 try {
  await migrate(db)
  await db`insert into spaces(id,title) values(${space},'研发闭环隔离验收')`
  const scope={space,company:r.companyId,project:r.projectId,issuer}
  await db`insert into access_versions(space,version,issuer,policy,author,reason) values(${space},1,${issuer},'{}','test','isolated')`
  const body={companyId:r.companyId,projectId:r.projectId,definitionVersion:r.definitionVersion,caseId:r.caseId,issueId:r.issueId,rev:record.rev,candidate:record.candidate,test:record.test,artifact:record.artifact,release:record.release,verified:record.verified,accepted:record.accepted,history:record.history}
  assert.throws(()=>rdBlueprint({...body,accepted:false},scope))
  assert.throws(()=>rdBlueprint({...body,companyId:randomUUID()},scope))
  assert.throws(()=>rdBlueprint({...body,release:{...body.release,deployed:'a'.repeat(64)}},scope))
  const receipt=await receiveRd(db,scope,body)
  assert.equal(receipt.mode,'deterministic')
  assert.deepEqual(await receiveRd(db,scope,body),receipt)
  await assert.rejects(receiveRd(db,scope,{...body,rev:body.rev+1}))
  let state=await readState(db,space,{id:'reviewer',role:'reviewer'})
  assert.equal(state.objects.length,4);assert.equal(state.links.length,3)
  assert(state.sources.every(s=>s.state==='pending'))
  await assert.rejects(decide(db,space,{id:'rd-service',role:'owner'},state.sources[0].id,{decision:'publish',reason:'test'}))
  for(const s of state.sources)await decide(db,space,{id:'independent-reviewer',role:'reviewer'},s.id,{decision:'publish',reason:'隔离环境独立审核测试回执'})
  state=await readState(db,space,{id:'employee',role:'viewer'})
  assert(state.sources.every(s=>s.state==='published'));assert.equal(state.sources.length,4)
  assert(state.facts.some(f=>f.property==='candidate'&&f.val===body.candidate))
  assert(state.facts.some(f=>f.property==='accepted'&&f.val===true))
  console.log('ONTOLOGY_RD',JSON.stringify({caseId:r.caseId,receipt,objects:state.objects.length,links:state.links.length,facts:state.facts.length,reviewed:state.sources.length}))
 }finally{await db.end()}
})
test('model absent is deterministic, provider failure never changes source facts or acceptance',async()=>{
 const {rdModelNote}=await import('../src/rd-bridge.ts')
 const old={...process.env};try{
  process.env.STUDIO_AI_PROVIDER='off'
  assert.deepEqual(await rdModelNote(6,()=>assert.fail('unexpected request')),{state:'not_configured'})
  process.env.STUDIO_AI_PROVIDER='gemini';process.env.GEMINI_API_KEY='synthetic-fixture';process.env.STUDIO_AI_MODEL='gemini-fixture'
  const result=await rdModelNote(6,async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"note":"6项测试通过。"}'}]}}]}))
  assert.equal(result.state,'completed')
  assert.deepEqual(await rdModelNote(6,async()=>new Response('',{status:503})),{state:'unavailable'})
 }finally{process.env=old}
})
