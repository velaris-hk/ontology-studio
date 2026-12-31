import {createHash,timingSafeEqual} from 'node:crypto'
import {z} from 'zod'
import {blueprint,verify,type Blueprint} from '../modules/contract.ts'
import {ensure,type Actor} from './shared.ts'
import {lock,model,saveModel,addObject,submit,addLink} from './catalog.ts'
import {askModel,provider} from './model-gateway.ts'
import {audit,type Pool} from './db.ts'
const hash=z.string().regex(/^[a-f0-9]{64}$/)
const steps=['D00','D01','G01','D02','D03','G03','D04','G04','RELEASE','G_RELEASE','D05','G05'] as const
const fact=z.strictObject({
 companyId:z.uuid(),projectId:z.uuid(),definitionVersion:z.literal('rd-iteration-v1'),caseId:z.uuid(),issueId:z.uuid(),
 rev:z.number().int().positive(),candidate:hash,artifact:hash,accepted:z.literal(true),verified:z.literal(true),
 test:z.strictObject({candidate:hash,verdict:z.literal('pass'),passed:z.number().int().positive(),failed:z.literal(0)}),
 release:z.strictObject({deployed:hash,health:z.literal('pass'),matched:z.literal(true)}),
 history:z.array(z.enum(steps)).min(12).max(180),
})
export type RdScope={space:string;company:string;project:string;issuer:string}
const field=(key:string,type:'string'|'integer'|'boolean'='string')=>({key,label:key,type,required:true})
const definition={
 types:[
  {key:'rd_case',label:'研发实例',fields:[field('company'),field('project'),field('issue'),field('revision','integer'),field('accepted','boolean'),field('version')]},
  {key:'rd_candidate',label:'候选版本',fields:[field('candidate')]},
  {key:'rd_test',label:'测试记录',fields:[field('passed','integer'),field('failed','integer'),field('verdict')]},
  {key:'rd_release',label:'发布回执',fields:[field('artifact'),field('health'),field('verified','boolean')]},
 ],
 links:[
  {key:'developed',label:'开发候选',from:'rd_case',to:'rd_candidate'},
  {key:'tested',label:'候选测试',from:'rd_candidate',to:'rd_test'},
  {key:'released',label:'验证发布',from:'rd_candidate',to:'rd_release'},
 ],
}
function sha(s:string){return createHash('sha256').update(s).digest('hex')}
export function rdBlueprint(raw:unknown,scope:RdScope){
 const r=fact.parse(raw)
 ensure(r.companyId===scope.company&&r.projectId===scope.project,'研发组织或项目不匹配',403)
 ensure(r.candidate===r.test.candidate&&r.artifact===r.release.deployed,'测试或发布版本不匹配',409)
 // Verify ordered completion including branched loops, not merely a set of step names.
 let pos=0
 for(const step of r.history){
  if(step===steps[pos])pos++
  else if(step==='D01'&&[3,12].includes(pos))pos=2
  else if(step==='D02'&&[6,8].includes(pos))pos=4
  else if(step==='D04'&&pos===8)pos=7
  else ensure(false,'研发步骤顺序不匹配',409)
 }
 ensure(pos===steps.length,'研发实例未闭环',409)
 const base=r.caseId,locator='智脉研发凭证 '+base+' rev '+r.rev
 const node=(kind:string,suffix:string,title:string,values:Record<string,string|boolean|number>)=>({kind,code:base+suffix,title,locator,excerpt:'已验收研发实例的服务端回执；不代替本体的独立资料审核。',values,audience:'business'})
 const b:Blueprint=blueprint.parse({definition,nodes:[
  node('rd_case','','研发实例',{company:r.companyId,project:r.projectId,issue:r.issueId,revision:r.rev,accepted:true,version:r.definitionVersion}),
  node('rd_candidate','-candidate','候选版本',{candidate:r.candidate}),
  node('rd_test','-test','测试结果',{passed:r.test.passed,failed:r.test.failed,verdict:r.test.verdict}),
  node('rd_release','-release','发布与复验',{artifact:r.artifact,health:r.release.health,verified:r.verified}),
 ],edges:[
  {from:base,to:base+'-candidate',relation:'developed',basis:'同实例与版本'},
  {from:base+'-candidate',to:base+'-test',relation:'tested',basis:'测试候选摘要一致'},
  {from:base+'-candidate',to:base+'-release',relation:'released',basis:'实际制品摘要一致'},
 ],cases:[{code:base,label:'研发验收实例',ids:{rd_case:base,rd_candidate:base+'-candidate',rd_test:base+'-test',rd_release:base+'-release'}}]})
 verify(b)
 return {r,b,fingerprint:sha(JSON.stringify(r))}
}
export async function rdModelNote(passed:number,send:typeof fetch=(input,init)=>fetch(input,{...init,signal:AbortSignal.any([AbortSignal.timeout(4000), ...(init?.signal?[init.signal]:[])])})){
 if(!provider())return {state:'not_configured'}
 try{
  const hint=await askModel('Return JSON {"note": "brief Chinese QA summary"}. Only summarize the given verified counts. Do not make approval, deployment or identity claims.',
   JSON.stringify({passed,failed:0}),z.strictObject({note:z.string().trim().min(1).max(200)}),send)
  return {state:'completed',note:hint.value.note}
 }catch{return {state:'unavailable'}}
}
const author:Actor={id:'rd-service',role:'service'}
export async function receiveRd(db:Pool,scope:RdScope,raw:unknown){
 const {r,b,fingerprint}=rdBlueprint(raw,scope)
 return db.begin(async tx=>{
  const space=await lock(tx,scope.space)
  const [policy]=await tx`select issuer from access_versions where space=${scope.space} order by version desc limit 1`
  ensure(policy?.issuer===scope.issuer,'工作区身份源不匹配',403)
  const [old]=await tx`select digest,receipt from rd_bridge_receipts where space=${scope.space} and case_id=${r.caseId}`
  if(old){ensure(old.digest===fingerprint,'同一实例回执冲突，需人工核对',409);return old.receipt}
  if(!space.model_rev) await saveModel(tx,scope.space,author,{seq:space.edit_seq,definition:b.definition,note:'已配置的研发凭证模型初始化'},true)
  else{
   const current=await model(tx,scope.space)
   ensure(sha(JSON.stringify(current.definition))===sha(JSON.stringify(b.definition)) ||
    JSON.stringify(current.definition.types.map(t=>t.key).sort())===JSON.stringify(b.definition.types.map(t=>t.key).sort())&&JSON.stringify(current.definition.links.map(l=>[l.key,l.from,l.to]).sort())===JSON.stringify(b.definition.links.map(l=>[l.key,l.from,l.to]).sort()),'此空间不是研发凭证模型，请使用专用空间',409)
   verify({...b,definition:current.definition})
  }
  const ids=new Map<string,string>()
  for(const n of b.nodes){
   const o=await addObject(tx,scope.space,author,{kind:n.kind,namespace:'zhimai-rd',code:n.code,title:n.title})
   ids.set(n.code,o.id)
   await submit(tx,scope.space,author,{objectId:o.id,ref:n.code,title:n.title,locator:n.locator,excerpt:n.excerpt,values:n.values,audience:n.audience})
  }
  for(const e of b.edges) await addLink(tx,scope.space,author,{fromId:ids.get(e.from),toId:ids.get(e.to),relation:e.relation,basis:e.basis})
  const c=b.cases[0]
  await tx`insert into scenarios(space,code,label,object_ids) values(${scope.space},${c.code},${c.label},${tx.json(Object.fromEntries(Object.entries(c.ids).map(([k,v])=>[k,ids.get(v)!])))})`
  const annotation=await rdModelNote(r.test.passed)
  const receipt={caseId:r.caseId,rev:r.rev,mode:'deterministic',annotation,digest:fingerprint,review:'pending',objects:b.nodes.length,links:b.edges.length}
  await tx`insert into rd_bridge_receipts(space,case_id,digest,receipt) values(${scope.space},${r.caseId},${fingerprint},${tx.json(receipt)})`
  await audit(tx,scope.space,author.id,'研发回执导入',r.caseId,{rev:r.rev,digest:fingerprint})
  return receipt
 })
}
export function rdAuthorized(value:string|undefined,secret:string|undefined){
 if(!secret||secret.length<32||!value)return false
 return timingSafeEqual(Buffer.from(sha(value)),Buffer.from(sha('Bearer '+secret)))
}
