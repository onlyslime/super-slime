import type { KeywordCase, SqlLanguage } from 'sql-formatter'
import type { Context, Result, Tool } from '../../shared/plugin.js'
import { checkbox, number, select, textField } from '../../shared/fields.js'
import { type CsvEngine, bounded, convertData, markdownTable, prettyJSON, required } from './formats.js'
import { tidyLines, timestamp, unicode, url } from './text-core.js'

export type TextJob = Pick<Context, 'text' | 'options' | 'signal'>
export type TextResult = Omit<Result, 'files'>
export interface TextTool extends Omit<Tool, 'input'> {
  input: 'text' | 'none'
  run(ctx: TextJob): TextResult | Promise<TextResult>
}

interface Runtime {
  regex: TextTool['run']
  base64: TextTool['run']
  uuid: () => string
  csv: CsvEngine
}

function tool(spec: Omit<TextTool,'category'|'output'|'input'> & Partial<Pick<TextTool,'category'|'output'|'input'>>):TextTool {
  return {input:'text',output:'text',category:'dev',...spec}
}
const operation = select('operation','操作方式',[['encode','编码'],['decode','解码']])
const formats = [['json','JSON'],['yaml','YAML'],['xml','XML'],['csv','CSV'],['jsonl','JSON Lines']]
const csvChoice = select('separator','CSV 分隔符',[[',','逗号'],['\t','制表符'],[';','分号'],['|','竖线']])

/** Shared by Node, the Android WebView and the small offline Windows worker. */
export function createLightTools(runtime: Omit<Runtime, 'csv'>): TextTool[] {
  return [
    tool({
      id:'dev.json',name:'JSON 格式化',description:'美化、压缩和校验 JSON 数据', icon:'Braces',keywords:['json','pretty','beautify','压缩','校验'],
      sample:'{"name":"super-slime","theme":"coffee","tools":["PDF","图片","音频"],"offline":true}',
      fields:[select('indent','缩进',[['2','2 个空格'],['4','4 个空格'],['tab','制表符'],['0','紧凑单行']]),checkbox('sort','按键名排序')],
      run({text,options:o}) {
        const result=prettyJSON(text,String(o.indent),!!o.sort)
        return {text:result,summary:'格式正确 · '+result.split('\n').length+' 行'}
      }
    }),
    tool({
      id:'dev.regex',name:'正则表达式测试',description:'查找匹配项、位置和捕获组',icon:'Regex',output:'table',keywords:['regex','regexp','正则匹配'],
      sample:'订单 SB-1206 已发出，订单 SB-1832 待确认。',
      fields:[textField('pattern','正则表达式','SB-(\\d+)'),textField('flags','修饰符','gi',false)],
      hint:'使用 JavaScript 正则，不需要首尾斜杠。g 查找全部，i 忽略大小写。位置按 UTF-16 计算，最多显示 2,000 项。',run:runtime.regex,
    }),
    tool({
      id:'dev.timestamp',name:'时间戳转换',description:'Unix 秒、毫秒与日期时间互转',icon:'Clock3',keywords:['epoch','unix','timestamp','时间转换'],
      sample:'1704067200',placeholder:'输入时间戳或 ISO 日期，留空使用当前时间',
      fields:[select('unit','数字单位',[['auto','自动识别'],['s','秒'],['ms','毫秒']])],
      hint:'自动将 12 位及以上的整数识别为毫秒。无时区的日期按本地时间解释，例如 2024-06-01 08:30。',run:timestamp,
    }),
    tool({
      id:'dev.base64',name:'Base64 编解码',description:'转换 UTF-8 文本与 Base64 字符串',icon:'Binary',keywords:['base64','encode','decode'],
      fields:[operation,checkbox('url','使用 URL 安全模式')],sample:'你好，super-slime！',run:runtime.base64,
    }),
    tool({
      id:'dev.url',name:'URL 编解码',description:'处理网址、参数和中文字符',icon:'Link',keywords:['url','encode','uri','percent'],
      fields:[operation,checkbox('full','保留网址结构符号')],sample:'工具箱 & Slime',
      hint:'单个参数使用默认模式。完整网址可勾选保留结构符号，解码时保留已转义的斜线等保留字符。',run:url,
    }),
    tool({
      id:'dev.unicode',name:'Unicode 转换',description:'字符与 Unicode 转义序列互转',icon:'Languages',keywords:['unicode','utf16','字符编码'],
      fields:[operation,{...select('style','转义格式',[['unit','UTF-16 · \\uXXXX'],['point','码点 · \\u{XXXX}']]),showIf:{key:'operation',value:'encode'}}],
      sample:'薄荷绿 🌱',run:unicode,
    }),
    tool({
      id:'dev.color',name:'颜色转换',description:'转换 HEX、RGB、HSL 和 CSS 色值',icon:'Palette',keywords:['hex','rgb','hsl','color','颜色','oklch','hwb','css'],
      sample:'#11966b',placeholder:'#11966b、rgb(17, 150, 107) 或 hsl(161, 80%, 33%)',
      fields:[checkbox('extended','同时显示 HWB、OKLCH 和匹配的颜色名称')],
      hint:'支持 CSS 颜色名称和透明度。超出范围的通道值会被限制到有效范围。',
      async run({text,options:o}) {
        const source = required(text).trim()
        if(source.length>256) throw new Error('单个颜色值最多支持 256 个字符')
        const [{colord,extend},names,hwb,oklch] = await Promise.all([
          import('colord'), import('colord/plugins/names'), import('colord/plugins/hwb'), import('colord/plugins/oklch'),
        ])
        extend([names.default,hwb.default,oklch.default])
        const c=colord(source)
        if(!c.isValid()) throw new Error('请输入有效的 HEX、RGB、HSL、HWB、OKLCH 或 CSS 颜色名称')
        const lines = [c.toHex(),c.toRgbString(),c.toHslString()]
        if(o.extended) {
          lines.push(c.toHwbString(),c.toOklchString())
          const name = c.toName()
          if(name) lines.push(name)
        }
        return {text:lines.join('\n')}
      }
    }),
    tool({
      id:'dev.uuid',name:'UUID 生成',description:'批量生成随机 UUID v4',icon:'Fingerprint',input:'none',keywords:['uuid','guid','随机标识符'],
      fields:[number('count','生成数量',5,1,5000),checkbox('upper','大写'),checkbox('compact','去掉连字符')],
      run({options:o}) {
        if(!Number.isInteger(o.count)||Number(o.count)<1||Number(o.count)>5000) throw new Error('生成数量应为 1 到 5000 的整数')
        const ids=Array.from({length:Number(o.count)},()=>runtime.uuid()).join('\n')
        const value=o.upper?ids.toUpperCase():ids
        return {text:o.compact?value.replaceAll('-',''):value,summary:'已生成 '+o.count+' 个 UUID'}
      }
    }),
    tool({
      id:'dev.radix',name:'进制转换',description:'转换 2 到 36 进制的大整数',icon:'Hash',keywords:['hex','binary','oct','decimal','base','十六进制'],
      fields:[number('from','原始进制',10,2,36),number('to','目标进制',16,2,36)],sample:'65535',
      hint:'可使用与原始进制相符的 0x、0o 和 0b 前缀。支持正负整数，不含小数。',
      run({text,options:o}) {
        const input=required(text).trim().toLowerCase()
        const prefix = o.from===16?'0x':o.from===8?'0o':o.from===2?'0b':''
        const raw=input.replace(/^[+-]/,'')
        const digits=prefix && raw.startsWith(prefix) ? raw.slice(2) : raw
        if(![o.from,o.to].every(v=>Number.isInteger(v)&&Number(v)>=2&&Number(v)<=36)||!/^[a-z0-9]{1,4096}$/.test(digits)) throw new Error('请输入 1 到 4096 位整数，进制为 2 到 36 的整数')
        let integer=0n
        for(const c of digits) {
          const value=Number.parseInt(c,36)
          if(value>=Number(o.from)) throw new Error('字符 '+c+' 不属于 '+o.from+' 进制')
          integer=integer*BigInt(Number(o.from))+BigInt(value)
        }
        return {text:(input.startsWith('-')?-integer:integer).toString(Number(o.to)).toUpperCase()}
      }
    }),
    tool({
      id:'dev.lines',name:'文本行整理',description:'按行去重、去空白、自然排序与换行符转换',icon:'ListOrdered',
      keywords:['line','sort','duplicate','trim','文本排序','行去重','换行','CRLF','LF'],
      fields:[
        select('order','行顺序',[['keep','保留原顺序'],['asc','自然升序'],['desc','自然降序']]),
        select('newline','换行符',[['keep','沿用首个换行符'],['lf','LF · Unix'],['crlf','CRLF · Windows']]),
        checkbox('unique','去掉重复行',true),checkbox('ignoreCase','去重和排序时忽略大小写'),
        checkbox('trim','去掉每行首尾空白'),checkbox('blank','去掉空白行'),
      ],
      hint:'先整理空白，再去重、排序。重复行保留首次出现的内容。自然排序会把第 2 项排在第 10 项前。',
      sample:'报告 10\n报告 2\n报告 10\n\n报告 1',run:tidyLines,
    }),
  ]
}

export function createTextTools(runtime: Runtime): TextTool[] {
  const [json, regex, timestamp, base64, url, unicode, color, uuid, radix, lines] = createLightTools(runtime)
  return [
    json,
    tool({
      id:'dev.convert',name:'数据格式转换',description:'转换 JSON、YAML、XML、CSV 和 JSON Lines',icon:'FileCode2',keywords:['yaml','xml','csv','json','yml','convert','jsonl','ndjson'],
      fields:[select('from','输入格式',formats),select('to','输出格式',formats,'yaml'),csvChoice],
      sample:'[{"城市":"杭州","气温":23},{"城市":"成都","气温":21}]',
      hint:'CSV 首行为列名，导出时转义公式前缀。XML 属性使用 @_，文本使用 #text。JSON Lines 每行一条记录。',
      async run({text,options:o}) { return {text:await convertData(text,String(o.from),String(o.to),String(o.separator),runtime.csv)} }
    }),
    regex,
    timestamp,
    base64,
    url,
    unicode,
    color,
    tool({
      id:'dev.sql',name:'SQL 格式化',description:'整理 SQL 语句与关键字大小写',icon:'Database',keywords:['sql','mysql','postgresql','sqlite'],
      fields:[select('language','方言',[
        ['sql','标准 SQL'],['mysql','MySQL'],['postgresql','PostgreSQL'],['sqlite','SQLite'],['transactsql','SQL Server'],
        ['plsql','Oracle PL/SQL'],['mariadb','MariaDB'],['duckdb','DuckDB'],['bigquery','BigQuery'],['clickhouse','ClickHouse'],
      ]),select('keyword','关键字',[['upper','大写'],['lower','小写'],['preserve','保留原样']])],
      sample:'select city, count(*) as count from places where active=1 group by city order by count desc;',
      async run({text,options:o}) {
        if (text.length > 200_000) throw new Error('单次 SQL 格式化最多支持 20 万字符，请按语句拆分')
        const {format}=await import('sql-formatter')
        required(text)
        let result: string
        try { result=format(text,{language:o.language as SqlLanguage,keywordCase:o.keyword as KeywordCase}) }
        catch { throw new Error('无法格式化 SQL，请检查方言、引号和括号') }
        return {text:bounded(result)}
      }
    }),
    uuid,
    radix,
    tool({
      id:'dev.table',name:'Markdown 表格',description:'将 CSV 或制表符文本转为表格',icon:'Table2',keywords:['markdown','csv','tsv','md'],
      fields:[csvChoice],sample:'工具,类别,状态\nsuper-slime,桌面,可用\nFFmpeg,音视频,按需',
      async run({text,options:o}) { return {text:await markdownTable(text,String(o.separator),runtime.csv)} },
    }),
    lines,
  ]
}
