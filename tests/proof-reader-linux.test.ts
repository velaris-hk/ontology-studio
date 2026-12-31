import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {readVoucher,renderPDF,compare,ledger} from '../src/recognition.ts'
import {original} from './voucher-original.ts'
const linux=process.platform==='linux'
test('Linux native PDF preview returns actual PNG and refuses out of range pages',{skip:!linux},async()=>{
 const p=await readFile('examples/vouchers/D1010-L1-native-O09.pdf')
 const rendered=await renderPDF(p,1)
 assert.equal(rendered.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 await assert.rejects(renderPDF(p,2),{status:422})
 await assert.rejects(renderPDF(await readFile('tests/unissued/over.pdf'),1),{status:422})
})
test('Linux OCR exposes actual text, page and confidence without granting unregistered copies',{skip:!linux},async()=>{
 const bytes=await readFile('tests/unissued/scan.jpg'), lines=await readVoucher('scan.jpg',bytes)
 assert(lines.every(x=>x.page===1&&x.confidence>=0&&x.confidence<=1))
 assert(lines.some(x=>x.text.includes('D1011-L1')))
 const issued=await ledger(), item=issued.find(x=>x.name==='D1011-L1-native-O04.png')!
 const report=compare(original(item),'scan.jpg',bytes,lines,issued)
 assert.equal(report.verified,false)
 assert.equal(report.id,undefined)
})
test('Linux reader rejects corrupt PNG and oversized dimensions before OCR',{skip:!linux},async()=>{
 const fake=Buffer.from('89504e470d0a1a0a0000000d4948445200010000000100000802000000','hex')
 await assert.rejects(readVoucher('bad.png',fake),{status:422})
})
