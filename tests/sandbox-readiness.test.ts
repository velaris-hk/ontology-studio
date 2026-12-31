import test from 'node:test'
import assert from 'node:assert/strict'
import {sandboxFlags,sandboxMode,sandboxReadiness,inContainer} from '../modules/sandbox.ts'
import {isolated} from '../modules/metric-runner.ts'
const envKeys=['STUDIO_SANDBOX_IMAGE','STUDIO_REQUIRE_CONTAINER'] as const
const graph={definition:{types:[{key:'asset',label:'设备',fields:[{key:'part',label:'部件',type:'string' as const,required:true}]}],links:[]},nodes:[],edges:[],cases:[]}
test('optional local computation remains available while explicit container policy never silently downgrades',async()=>{
 const saved=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]))
 try{
  delete process.env.STUDIO_REQUIRE_CONTAINER;delete process.env.STUDIO_SANDBOX_IMAGE
  assert.equal(sandboxMode(),'thread')
  assert.deepEqual(await sandboxReadiness(),{mode:'thread',ready:true})
  assert.ok(await isolated(['fields'],graph,12000))
  process.env.STUDIO_REQUIRE_CONTAINER='1'
  assert.equal(sandboxMode(),'blocked')
  assert.equal((await sandboxReadiness()).ready,false)
  await assert.rejects(isolated(['fields'],graph,12000),/固定镜像/)
  process.env.STUDIO_SANDBOX_IMAGE='untrusted:latest'
  assert.equal((await sandboxReadiness()).ready,false)
  process.env.STUDIO_SANDBOX_IMAGE='sha256:'+'0'.repeat(64)
  assert.equal(sandboxMode(),'container')
  const state=await sandboxReadiness()
  assert.equal(state.mode,'container')
  assert.equal(state.ready,false)
  await assert.rejects(inContainer({metrics:['fields'],graph},10000),/容器运行环境或固定镜像/)
 }finally{for(const k of envKeys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]}}
})
test('the OCI command retains original isolation controls and never pulls an image',()=>{
 const flags=sandboxFlags('studio-counter-probe')
 for(const flag of ['--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65532:65532','--pids-limit=32','--memory=192m','--memory-swap=192m','--cpus=0.5','--ulimit=nofile=64:64'])assert(flags.includes(flag),flag)
 assert(!flags.some(x=>x.startsWith('--mount')||x==='-v'))
})
