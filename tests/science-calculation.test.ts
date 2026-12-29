import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Options } from '../src/shared/plugin.js'
import science from '../src/plugins/science/index.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 科研 计算 '))
after(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 3 }) })
function run(id: string, text: string, options: Options = {}) {
  const plugin = science.find(tool => tool.id === 'science.' + id)
  assert.ok(plugin, id)
  return execute(plugin, { text, options, dir })
}
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} 与 ${expected} 相差过大`)
}

test('science.calculator · 实数、运算优先级、阶乘、对数、弧度和角度', async () => {
  const result = await run('calculator', '2+3*4\n(2+3)^2\nsqrt(9+16)\n5!\nlog(1024,2)\nsin(π/6)\n2×3÷4\n2^-3')
  assert.equal(result.text, '14\n25\n5\n120\n10\n0.5\n1.5\n0.125')
  assert.equal(result.table?.rows.length, 8)
  const angles = await run('calculator', 'sin(30)\natan2(1,1)\nacos(-1)', { angle: 'deg' })
  assert.equal(angles.text, '0.5\n45\n180')
  assert.equal((await run('calculator', '1/3', { digits: 5 })).text, '0.33333')
  assert.equal((await run('calculator', 'min(3,7,2)+hypot(3,4)')).text, '7')
  assert.equal((await run('calculator', '0!')).text, '1')
  assert.equal((await run('calculator', '1%1e20\n-5%3\n5%-3\n100 + 10%')).text, '1\n1\n-1\n110')
})

test('science.calculator · 非标量、未授权符号、定义域和计算量限制', async () => {
  for (const expr of [
    '', '3 +', '2/0', 'sqrt(-1)', 'log(1,1)', '10^500', '171!', '(-2)!', 'foo(2)', 'x+1', 'x=1', '2:100',
    '[1,2]', 'pi.value', 'evaluate("2+2")', 'ones(1000)', '1;2', 'sin('.repeat(31) + '0' + ')'.repeat(31),
    '1+'.repeat(100) + '1', '1'.repeat(321), Array(65).fill('1').join('\n'),
  ]) await assert.rejects(run('calculator', expr), Error, expr)
  await assert.rejects(run('calculator', 'tan(90)', { angle: 'deg' }), /有限实数/)
  await assert.rejects(run('calculator', '1+1', { digits: 2.5 }), /整数/)
})

test('science.unit · 12 类单位及所有预设、科学记数法、摄氏和二进制换算', async () => {
  const result = await run('unit', '0，1.5 -2\n1e4')
  assert.equal(result.text, '0\n150\n-200\n1000000')
  assert.equal((await run('unit', '0 100 -40', { group: 'temperature' })).text, '32\n212\n-40')
  assert.equal((await run('unit', '32', { group: 'temperature', temperatureFrom: 'degF', temperatureTo: 'degC' })).text, '0')
  assert.equal((await run('unit', '36', { group: 'speed' })).text, '10')
  assert.equal((await run('unit', '1', { group: 'storage', storageTo: 'MiB' })).text, '1024')
  const fields = science.find(t => t.id === 'science.unit')!.fields!
  const groups = fields.find(f => f.key === 'group')!.choices!
  assert.equal(groups.length, 12)
  for (const { value: group } of groups) {
    const pairs = fields.find(f => f.key === group + 'To')!.choices!
    for (const { value: to } of pairs) {
      const value = await run('unit', '1.234', { group, [group + 'To']: to })
      assert.ok(Number.isFinite(Number(value.text)), to)
    }
  }
  await assert.rejects(run('unit', '12米'))
  await assert.rejects(run('unit', '1 2', { lengthTo: 'kg' }))
  await assert.rejects(run('unit', '1 '.repeat(1001)), /1000/)
})

test('science.plot · 曲线坐标、端点、样本数和无效函数拒绝', async () => {
  const { chart } = await run('plot', 'y = x^2\nf(x) = 2x + 1', { xMin: -2, xMax: 2, points: 5 })
  assert.equal(chart?.type, 'line')
  assert.deepEqual(chart?.labels, ['-2', '-1', '0', '1', '2'])
  assert.deepEqual(chart?.series[0].values, [4, 1, 0, 1, 4])
  assert.deepEqual(chart?.series[1].values, [-3, -1, 1, 3, 5])
  const sin = await run('plot', 'sin(x)', { xMin: 0, xMax: 90, angle: 'deg', points: 4 })
  close(sin.chart!.series[0].values[1], 0.5)
  await assert.rejects(run('plot', '1/x', { xMin: -1, xMax: 1, points: 5 }), /x = 0/)
  await assert.rejects(run('plot', 'x', { xMin: 4, xMax: 4 }), /左端点/)
  await assert.rejects(run('plot', 'x\nx\nx\nx\nx'))
  await assert.rejects(run('plot', 'x', { points: 2000 }))
  await assert.rejects(run('plot', 'x', { points: 33.2 }))
  await assert.rejects(run('plot', 'x[0]'))
})

test('science.latex · 离线 KaTeX 公式解析、分隔符和外部指令拒绝', async () => {
  const expression = String.raw`\frac{1}{\sqrt{2}}\sum_{i=1}^{n} x_i`
  const result = await run('latex', '$$' + expression + '$$')
  assert.equal(result.latex, expression)
  assert.match(result.formulaMarkup!, /class="katex"/)
  assert.match(result.formulaMarkup!, /<mfrac>/)
  assert.match(result.formulaMarkup!, /<svg/)
  assert.doesNotMatch(result.formulaMarkup!, /<script|<iframe|<img/i)
  assert.equal(result.text, expression)
  const katex = (await import('katex')).default
  const html = katex.renderToString(result.latex!, { trust: false, throwOnError: true, maxExpand: 500, maxSize: 20 })
  assert.match(html, /class="katex"/)
  assert.match(html, /<mfrac>/)
  await assert.rejects(run('latex', '\\sqrt{'), /无法排版/)
  await assert.rejects(run('latex', '\\includegraphics{https://example.invalid/a.png}'), /外部资源/)
  await assert.rejects(run('latex', '\\href{x}{y}'))
  await assert.rejects(run('latex', 'x'.repeat(4097)))
  await assert.rejects(run('latex', '$$$$'))
})
