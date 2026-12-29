// Keep the mature math.js grammar. No user expression is passed to evaluate, compile or JS.
import {
  parse, isConstantNode, isSymbolNode, isOperatorNode, isFunctionNode, isParenthesisNode, factorial,
  type MathNode,
} from 'mathjs/number'

type Scope = (x: number) => number
type Operation = (...values: number[]) => number

const unary: Record<string, Operation> = {
  abs: Math.abs, sqrt: Math.sqrt, cbrt: Math.cbrt, exp: Math.exp, ln: Math.log,
  log2: Math.log2, log10: Math.log10, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, sign: Math.sign, trunc: Math.trunc,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
}
const binary: Record<string, Operation> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b,
  '/': (a, b) => a / b, '^': Math.pow,
  '%': (a, b) => {
    // Add the divisor only for opposite signs. An unnecessary addition loses a tiny remainder.
    const remainder = a % b
    return remainder === 0 || (remainder > 0) === (b > 0) ? remainder : remainder + b
  },
}
const many: Record<string, Operation> = { min: Math.min, max: Math.max, hypot: Math.hypot }
const constants: Record<string, number> = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 }

function real(n: number): number {
  if (!Number.isFinite(n)) throw new Error('结果超出有限实数范围，请检查除数、定义域和数值大小')
  return n
}
function fac(x: number) {
  if (!Number.isInteger(x) || x < 0 || x > 170) throw new Error('阶乘仅支持 0 至 170 的整数')
  return factorial(x) as number
}

function named(name: string, count: number, scale: number): Operation {
  if (count === 1) {
    if (Object.hasOwn(unary, name)) return unary[name]
    if (name === 'log') return Math.log
    if (name === 'sin') return x => Math.sin(x * scale)
    if (name === 'cos') return x => Math.cos(x * scale)
    if (name === 'tan') return x => Math.abs(Math.cos(x * scale)) < 1e-15 ? NaN : Math.tan(x * scale)
    if (name === 'asin') return x => Math.asin(x) / scale
    if (name === 'acos') return x => Math.acos(x) / scale
    if (name === 'atan') return x => Math.atan(x) / scale
  }
  if (count === 2) {
    if (name === 'pow') return Math.pow
    if (name === 'atan2') return (y, x) => Math.atan2(y, x) / scale
    if (name === 'log') return (x, base) => base > 0 && base !== 1 ? Math.log(x) / Math.log(base) : NaN
  }
  if (count >= 1 && count <= 16 && Object.hasOwn(many, name)) return many[name]
  throw new Error(`不支持函数 ${name} 或参数个数不符`)
}

export function expression(source: string, allowX: boolean, degrees: boolean): Scope {
  if (source.length > 320) throw new Error('单个表达式最多 320 个字符')
  const text = source.replaceAll('π', ' pi ').replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-')
  if (!text.trim() || /[^A-Za-z0-9.+*/^%!(), \t-]/.test(text)) throw new Error('仅支持实数、算术运算符和指定的数学函数')
  let node: MathNode
  try { node = parse(text) }
  catch { throw new Error('表达式语法有误，请检查括号和运算符') }
  const scale = degrees ? Math.PI / 180 : 1
  let visited = 0
  function visit(part: MathNode, depth: number): Scope {
    if (++visited > 128 || depth > 24) throw new Error('表达式过于复杂，请分段计算')
    if (isParenthesisNode(part)) return visit(part.content, depth + 1)
    if (isConstantNode(part) && typeof part.value === 'number') {
      const value = real(part.value)
      return () => value
    }
    if (isSymbolNode(part)) {
      const name = part.name
      if (allowX && name === 'x') return x => x
      if (Object.hasOwn(constants, name)) return () => constants[name]
      throw new Error(`不支持符号 ${name}`)
    }
    if (isOperatorNode(part)) {
      const op = part.op
      const a = visit(part.args[0], depth + 1)
      if (part.args.length === 1) {
        if (op === '+') return a
        if (op === '-') return x => -a(x)
        if (op === '!') return x => fac(a(x))
      }
      if (part.args.length === 2 && Object.hasOwn(binary, op)) {
        const b = visit(part.args[1], depth + 1), operation = binary[op]
        return x => real(operation(a(x), b(x)))
      }
    }
    if (isFunctionNode(part) && isSymbolNode(part.fn)) {
      const operation = named(part.fn.name, part.args.length, scale)
      const args = part.args.map(arg => visit(arg, depth + 1))
      return x => real(operation(...args.map(f => f(x))))
    }
    throw new Error('不支持该表达式类型，请仅使用标量及数学函数')
  }
  return visit(node, 1)
}
