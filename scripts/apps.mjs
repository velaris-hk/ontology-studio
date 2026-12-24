import { register, disable } from '../src/apps.ts'
const [operation, id, space, purpose] = process.argv.slice(2)
if (operation === 'issue') {
  await register(id, space, purpose)
  console.log('已创建只读凭证，保存在本机 .local/apps/' + id + '.json')
} else if (operation === 'disable') {
  await disable(id)
  console.log('应用已停用')
} else throw Error('Usage: node scripts/apps.mjs issue ID SPACE PURPOSE | disable ID')
