import { ensure, type Facts } from './shared.ts'

// Small total interpreter. Names are exact keys in a flat field map, never JS property lookups.
type Atom = Facts[string]
type Lexeme = { op: string; value?: Atom }
const priority = new Map([
  ['||', 1],
  ['&&', 2],
  ['==', 3],
  ['!=', 3],
  ['<', 4],
  ['>', 4],
  ['<=', 4],
  ['>=', 4],
  ['+', 5],
  ['-', 5],
])
function tokenize(source: string) {
  ensure(source.trim() && source.length <= 480, '请填写 1 至 480 个字符的表达式', 400)
  const scanner =
    /\s+|[a-zA-Z][a-zA-Z0-9_]*\.[a-zA-Z][a-zA-Z0-9_]*|true\b|false\b|\d+|"[^"\\\n\r]{0,80}"|&&|\|\||==|!=|<=|>=|[()!+<>-]/gy
  const tokens: string[] = []
  let i = 0
  while (i < source.length) {
    scanner.lastIndex = i
    const m = scanner.exec(source)
    ensure(m, '表达式第 ' + (i + 1) + ' 个字符无法识别', 400)
    i = scanner.lastIndex
    if (m[0].trim()) tokens.push(m[0])
    ensure(tokens.length <= 120, '表达式过长', 400)
  }
  return tokens
}
function number(x: unknown): number {
  ensure(
    typeof x === 'number' && Number.isSafeInteger(x) && Math.abs(x) < 1e13,
    '只允许范围内的整数运算，金额使用分',
    400,
  )
  return x
}
function apply(op: string, left: Atom, right: Atom): Atom {
  switch (op) {
    case '==':
    case '!=':
      ensure(typeof left === typeof right, '比较类型不一致', 400)
      return op === '==' ? left === right : left !== right
    case '&&':
    case '||':
      ensure(typeof left === 'boolean' && typeof right === 'boolean', '逻辑运算需要两个判断结果', 400)
      return op === '&&' ? left && right : left || right
  }
  const a = number(left),
    b = number(right)
  switch (op) {
    case '+':
      return number(a + b)
    case '-':
      return number(a - b)
    case '<':
      return a < b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '>=':
      return a >= b
    default:
      throw Error('invalid operator')
  }
}
export function compile(source: string, allowed: string[]) {
  const tokens = tokenize(source)
  const ops: Lexeme[] = [],
    used = new Set<string>()
  let i = 0
  function parse(level: number, depth: number) {
    ensure(depth < 24, '括号或运算嵌套过深', 400)
    const first = tokens[i++]
    ensure(first, '表达式不完整', 400)
    if (first === '(') {
      parse(1, depth + 1)
      ensure(tokens[i++] === ')', '缺少右括号', 400)
    } else if (first === '!' || first === '-') {
      parse(6, depth + 1)
      ops.push({ op: first === '!' ? 'not' : 'neg' })
    } else if (first.startsWith('"')) ops.push({ op: 'const', value: first.slice(1, -1) })
    else if (first === 'true' || first === 'false') ops.push({ op: 'const', value: first === 'true' })
    else if (/^\d+$/.test(first)) ops.push({ op: 'const', value: number(Number(first)) })
    else {
      ensure(allowed.includes(first), '该步骤不能使用字段 ' + first, 400)
      used.add(first)
      ops.push({ op: 'field', value: first })
    }
    while ((priority.get(tokens[i]) ?? 0) >= level) {
      const op = tokens[i++]
      parse(priority.get(op)! + 1, depth + 1)
      ops.push({ op })
    }
  }
  parse(1, 0)
  ensure(i === tokens.length, '表达式包含多余字符', 400)
  ensure(used.size > 0, '表达式至少需要引用一个业务字段', 400)
  return {
    paths: [...used],
    evaluate(values: Facts) {
      const stack: Atom[] = []
      for (const { op, value } of ops) {
        if (op === 'field') {
          const k = String(value)
          ensure(
            Object.hasOwn(values, k) && ['number', 'boolean', 'string'].includes(typeof values[k]),
            '缺少字段 ' + k,
          )
          stack.push(typeof values[k] === 'number' ? number(values[k]) : values[k])
        } else if (op === 'const') stack.push(value!)
        else if (op === 'neg') stack.push(-number(stack.pop()))
        else if (op === 'not') {
          const v = stack.pop()
          ensure(typeof v === 'boolean', '取反仅适用于布尔值', 400)
          stack.push(!v)
        } else {
          const b = stack.pop()!,
            a = stack.pop()!
          stack.push(apply(op, a, b))
        }
      }
      ensure(stack.length === 1, '无法计算表达式', 400)
      return stack[0]
    },
  }
}
