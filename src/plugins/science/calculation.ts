import { number, select } from '../../shared/fields.js'
import type { Field } from '../../shared/plugin.js'
import { decimal, int, scalar, computation as science } from './core.js'

const angle = select('angle', '三角函数角度制', [['rad', '弧度 · rad'], ['deg', '角度 · °']])
const precision = number('digits', '有效数字位数', 12, 1, 15)

function lines(text: string, count: number) {
  if (text.length > count * 324) throw new Error('输入过长，请分批计算')
  const values = text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean)
  if (!values.length) throw new Error('请输入要计算的表达式')
  if (values.length > count) throw new Error(`每次最多输入 ${count} 个表达式`)
  return values
}

const calculator = science({
  id: 'science.calculator', name: '科学计算器', icon: 'Calculator',
  description: '逐行计算实数表达式，支持三角函数、对数和阶乘',
  keywords: ['calculator', '数学', '算式', '三角函数', '开方', '阶乘'],
  input: 'text', output: 'text', sample: 'sqrt(3^2 + 4^2)\nsin(pi/6)\nlog(1024, 2)\n5!',
  placeholder: '每行一个表达式，例如 sin(pi / 4) + sqrt(2)',
  fields: [angle, precision],
  hint: '使用 ^ 表示乘方，ln(x) 为自然对数，log(x, b) 以 b 为底。按双精度实数计算，每次最多 64 行。',
  async run(ctx) {
    const formulas = lines(ctx.text, 64)
    const digits = int(ctx.options.digits, 1, 15, '有效数字位数')
    const { expression } = await import('./expression.js')
    const values = formulas.map((formula, i) => {
      ctx.progress(i / formulas.length, `第 ${i + 1} 个算式`)
      try { return decimal(expression(formula, false, ctx.options.angle === 'deg')(0), digits) }
      catch (e) { throw new Error(`第 ${i + 1} 个算式 · ${(e as Error).message}`) }
    })
    return {
      text: values.join('\n'), summary: `已计算 ${values.length} 个实数表达式`,
      ...(values.length > 1 && { table: { columns: ['表达式', '结果'], rows: formulas.map((formula, i) => [formula, values[i]]) } }),
    }
  },
})

const plot = science({
  id: 'science.plot', name: '函数绘图', icon: 'ChartSpline',
  description: '在同一坐标系中比较最多四条函数曲线',
  keywords: ['曲线', '函数图像', 'plot', 'graph', '三角函数', '坐标'],
  input: 'text', output: 'chart', sample: 'sin(x)\ncos(x)',
  placeholder: '每行输入一个关于 x 的表达式，例如 x^2 - 1',
  fields: [number('xMin', '左端点', -6, -1e12, 1e12, 0.01), number('xMax', '右端点', 6, -1e12, 1e12, 0.01),
    number('points', '采样点数', 241, 2, 1001), angle],
  hint: '在闭区间等距取样并连接相邻点。请把定义域不连续的函数分区间绘制，以免跨越间断点。',
  async run(ctx) {
    const formulas = lines(ctx.text, 4).map(line => line.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, ''))
    const count = int(ctx.options.points, 2, 1001, '采样点数')
    const start = Number(ctx.options.xMin), end = Number(ctx.options.xMax)
    if (!(start < end) || start < -1e12 || end > 1e12) throw new Error('左端点必须小于右端点，端点绝对值不超过 10¹²')
    const { expression } = await import('./expression.js')
    const points = Array.from({ length: count }, (_, i) => i === count - 1 ? end : start + (end - start) * (i / (count - 1)))
    let labels = points.map(n => decimal(n))
    if (new Set(labels).size < count) labels = points.map(String)
    if (new Set(labels).size < count) throw new Error('采样点距离过近，请扩大区间或减少采样点数')
    const series = formulas.map((formula, index) => {
      const evaluate = expression(formula, true, ctx.options.angle === 'deg')
      const values = points.map((x, i) => {
        if (i % 50 === 0) ctx.progress((index + i / count) / formulas.length, `采样第 ${index + 1} 条曲线`)
        try { return evaluate(x) }
        catch (e) { throw new Error(`第 ${index + 1} 条曲线在 x = ${labels[i]} 处无有效值。${(e as Error).message}`) }
      })
      return { name: formula, values }
    })
    return { chart: { type: 'line', labels, series }, summary: `${series.length} 条曲线 · 每条 ${count} 个采样点` }
  },
})

const quantities: [string, string, string[][]][] = [
  ['length', '长度', [['m', '米 m'], ['cm', '厘米 cm'], ['km', '千米 km'], ['mm', '毫米 mm'], ['um', '微米 μm'],
    ['nm', '纳米 nm'], ['inch', '英寸 in'], ['ft', '英尺 ft'], ['yd', '码 yd'], ['mile', '英里 mi']]],
  ['mass', '质量', [['kg', '千克 kg'], ['g', '克 g'], ['mg', '毫克 mg'], ['ug', '微克 μg'], ['tonne', '公吨 t'],
    ['lb', '磅 lb'], ['oz', '盎司 oz']]],
  ['time', '时间', [['h', '小时 h'], ['min', '分钟 min'], ['s', '秒 s'], ['ms', '毫秒 ms'], ['us', '微秒 μs'],
    ['day', '天'], ['week', '周']]],
  ['area', '面积', [['m2', '平方米 m²'], ['cm2', '平方厘米 cm²'], ['mm2', '平方毫米 mm²'], ['km2', '平方千米 km²'],
    ['hectare', '公顷 ha'], ['acre', '英亩']]],
  ['volume', '体积', [['L', '升 L'], ['mL', '毫升 mL'], ['uL', '微升 μL'], ['m3', '立方米 m³'], ['cm3', '立方厘米 cm³'], ['gallon', '美制加仑 gal']]],
  ['speed', '速度', [['km/h', '千米每小时 km/h'], ['m/s', '米每秒 m/s'], ['mi/h', '英里每小时 mph']]],
  ['temperature', '温度', [['degC', '摄氏度 °C'], ['degF', '华氏度 °F'], ['K', '开尔文 K']]],
  ['angle', '角度', [['deg', '度 °'], ['rad', '弧度 rad'], ['grad', '百分度 gon']]],
  ['energy', '能量', [['kWh', '千瓦时 kWh'], ['J', '焦耳 J'], ['kJ', '千焦 kJ'], ['Wh', '瓦时 Wh'], ['eV', '电子伏 eV']]],
  ['power', '功率', [['kW', '千瓦 kW'], ['W', '瓦 W'], ['MW', '兆瓦 MW'], ['hp', '英制马力 hp']]],
  ['pressure', '压强', [['atm', '标准大气压 atm'], ['Pa', '帕斯卡 Pa'], ['kPa', '千帕 kPa'], ['MPa', '兆帕 MPa'],
    ['bar', '巴 bar'], ['mmHg', '毫米汞柱 mmHg'], ['psi', '磅每平方英寸 psi']]],
  ['storage', '数据量', [['GiB', '吉比字节 GiB'], ['MB', '兆字节 MB'], ['bit', '比特 bit'], ['B', '字节 B'],
    ['kB', '千字节 kB'], ['GB', '吉字节 GB'], ['KiB', '千比字节 KiB'], ['MiB', '兆比字节 MiB']]],
]
const quantityFields: Field[] = quantities.flatMap(([group, , choices]) => [
  { ...select(group + 'From', '原单位', choices), showIf: { key: 'group', value: group } },
  { ...select(group + 'To', '目标单位', choices, choices[1][0]), showIf: { key: 'group', value: group } },
])

const units = science({
  id: 'science.unit', name: '单位换算', icon: 'Ruler',
  description: '批量换算长度、温度、压强、能量等 12 类单位',
  keywords: ['转换', '面积', '温度', '体积', '质量', '存储', '容量', '时间', '角度', '速度', 'unit', 'convert'],
  input: 'text', output: 'text', sample: '1\n2.5\n100',
  placeholder: '请输入数值，多个数值用换行、空格或逗号分隔',
  fields: [select('group', '物理量', quantities.map(([id, name]) => [id, name])), ...quantityFields, precision],
  hint: '使用小数点或科学计数法，每批最多 1000 个数值。温度按温标换算，数据量区分十进制 MB 和二进制 MiB。',
  async run(ctx) {
    if (ctx.text.length > 64000) throw new Error('输入过长，请分批换算')
    const values = ctx.text.split(/[\s,，]+/).filter(Boolean)
    if (!values.length || values.length > 1000) throw new Error('请输入 1 至 1000 个数值')
    const group = String(ctx.options.group)
    const choices = quantities.find(q => q[0] === group)?.[2] ?? []
    const from = choices.find(q => q[0] === ctx.options[group + 'From'])
    const to = choices.find(q => q[0] === ctx.options[group + 'To'])
    if (!from || !to) throw new Error('请选择原单位和目标单位')
    const digits = int(ctx.options.digits, 1, 15, '有效数字位数')
    const { unit } = await import('./math.js')
    const converted = values.map((value, index) => {
      if (index % 20 === 0) ctx.progress(index / values.length, '正在换算')
      const n = scalar(value)
      if (n === undefined) throw new Error(`第 ${index + 1} 项不是有效数值`)
      const result = unit(n, from[0]).toNumber(to[0])
      if (!Number.isFinite(result)) throw new Error(`第 ${index + 1} 项换算后超出数值范围`)
      return decimal(group === 'temperature' && Math.abs(result) < 1e-12 ? 0 : result, digits)
    })
    return {
      summary: `${from[1]} → ${to[1]} · 共 ${converted.length} 项`, text: converted.join('\n'),
      table: { columns: [from[1], to[1]], rows: converted.map((v, i) => [values[i], v]) },
    }
  },
})

const latex = science({
  id: 'science.latex', name: 'LaTeX 公式预览', icon: 'Sigma',
  description: '用本机 KaTeX 排版公式，并检查公式语法',
  keywords: ['数学', '公式', 'katex', 'latex', 'tex', '渲染'],
  input: 'text', output: 'text', sample: String.raw`\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}`,
  placeholder: '输入单个 LaTeX 公式，也可粘贴带 $$ 的公式',
  hint: '适用于单个数学公式。最多 4096 个字符，禁用外部资源、链接及 HTML 命令。',
  async run(ctx) {
    let formula = ctx.text.trim()
    if (formula.length > 4096) throw new Error('单个公式不能超过 4096 个字符')
    for (const [open, close] of [['$$', '$$'], ['$', '$'], ['\\[', '\\]'], ['\\(', '\\)']]) {
      if (formula.startsWith(open) && formula.endsWith(close)) {
        formula = formula.slice(open.length, -close.length).trim()
        break
      }
    }
    if (!formula) throw new Error('请输入一个 LaTeX 公式')
    if (/\\(?:href|url|includegraphics|html\w*|def|edef|gdef|xdef|newcommand|renewcommand|providecommand)\b/i.test(formula)) {
      throw new Error('请移除外部资源、链接、HTML 命令和自定义宏')
    }
    const { default: katex } = await import('katex')
    let formulaMarkup:string
    try {
      formulaMarkup=katex.renderToString(formula, { displayMode: true, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 20 })
    } catch (e) {
      const position = /position (\d+)/.exec((e as Error).message)?.[1]
      throw new Error(`公式无法排版${position ? '，请检查第 ' + position + ' 个字符附近' : ''}，请检查命令和括号`)
    }
    if(formulaMarkup.length>2_000_000)throw new Error('公式排版内容过长，请减少表达式复杂度')
    return { latex: formula, formulaMarkup, text: formula, summary: 'KaTeX · 已在本地排版' }
  },
})

export const calculation = [calculator, units, plot, latex]
