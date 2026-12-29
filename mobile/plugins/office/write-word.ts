import { zipSync } from 'fflate'
import { MiB, turn } from '../files/shared.js'
import { bold, code, escapeText, italic, strike, underline, type Block, type Paragraph, type Run, type Table } from './model.js'
import { mime, office, packaging, typePrefix, word } from './word-format.js'

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const fixed: Record<string, string> = {
  '[Content_Types].xml': `<Types xmlns="${packaging}/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="${mime}.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="${typePrefix}styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="${typePrefix}numbering+xml"/>
</Types>`,
  '_rels/.rels': `<Relationships xmlns="${packaging}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/_rels/document.xml.rels': `<Relationships xmlns="${packaging}/relationships">
<Relationship Id="rId1" Type="${office}/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="${office}/numbering" Target="numbering.xml"/>
</Relationships>`,
  'word/styles.xml': `<w:styles xmlns:w="${word}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>
<w:color w:val="26384A"/><w:sz w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="340" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[40, 34, 30, 26, 24, 22].map((size, i) => `<w:style w:type="paragraph" w:styleId="Heading${i+1}">
<w:name w:val="heading ${i+1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="250" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr>
<w:rPr><w:b/><w:color w:val="163D56"/><w:sz w:val="${size}"/></w:rPr></w:style>`).join('')}
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/>
<w:pPr><w:ind w:left="500" w:right="240"/></w:pPr><w:rPr><w:i/><w:color w:val="377980"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="SourceCode"><w:name w:val="Source Code"/><w:basedOn w:val="Normal"/>
<w:pPr><w:shd w:val="clear" w:fill="EEF4F6"/><w:ind w:left="160"/></w:pPr></w:style>
<w:style w:type="character" w:styleId="Code"><w:name w:val="Code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/></w:rPr></w:style>
</w:styles>`,
}

function numbering(sequences: boolean[]) {
  const data = ['bullet', 'decimal'].map((name, i) => `<w:abstractNum w:abstractNumId="${i}">
<w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${name}"/>
<w:lvlText w:val="${i ? '%1.' : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="540"/></w:tabs>
<w:ind w:left="540" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`)
  const ids = sequences.map((ordered, i) => `<w:num w:numId="${i+1}"><w:abstractNumId w:val="${ordered ? 1 : 0}"/></w:num>`)
  return `<w:numbering xmlns:w="${word}">${data.join('')}${ids.join('')}</w:numbering>`
}

function runsXML(runs: Run[], header = false) {
  return runs.map(({ text, style }) => {
    if (!text) return ''
    const props = [
      style & code ? '<w:rStyle w:val="Code"/>' : '',
      header || style & bold ? '<w:b/>' : '',
      style & italic ? '<w:i/>' : '',
      style & strike ? '<w:strike/>' : '',
      style & underline ? '<w:u w:val="single"/>' : '',
    ].join('')
    const data = text.split(/([\n\t])/).map(value => value === '\n' ? '<w:br/>' : value === '\t' ? '<w:tab/>' :
      value ? `<w:t xml:space="preserve">${escapeText(value)}</w:t>` : '').join('')
    return `<w:r>${props ? '<w:rPr>' + props + '</w:rPr>' : ''}${data}</w:r>`
  }).join('')
}

function paraXML(block: Paragraph, sequence: number) {
  const style = block.kind === 'heading' ? 'Heading' + block.level : block.kind === 'quote' ? 'Quote' : block.kind === 'code' ? 'SourceCode' : ''
  const props = sequence ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${sequence}"/></w:numPr>`
    : style ? `<w:pStyle w:val="${style}"/>` : ''
  return `<w:p>${props ? '<w:pPr>' + props + '</w:pPr>' : ''}${runsXML(block.runs)}</w:p>`
}

function tableXML(table: Table) {
  const width = Math.max(...table.rows.map(row => row.length))
  const dimension = Math.floor(9500 / width)
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(side => `<w:${side} w:val="single" w:sz="4" w:color="CAD6DE"/>`).join('')
  const cols = `<w:gridCol w:w="${dimension}"/>`.repeat(width)
  const rows = table.rows.map((row, i) => {
    const header = i === 0 && table.header
    const cells = row.map(runs => `<w:tc><w:tcPr><w:tcW w:w="${dimension}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:fill="EEF4F6"/>' : ''}</w:tcPr><w:p>${runsXML(runs, header)}</w:p></w:tc>`).join('')
    return `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`
  })
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${cols}</w:tblGrid>${rows.join('')}</w:tbl>`
}

export async function writeWord(blocks: Block[], signal: AbortSignal) {
  const sequences: boolean[] = []
  const content = [`<w:document xmlns:w="${word}"><w:body>`]
  let current = 0
  for (const [index, block] of blocks.entries()) {
    if (index % 250 === 0) await turn(signal)
    if (block.kind !== 'li') current = 0
    else if (!current || block.index === 1 || sequences[current - 1] !== !!block.ordered) {
      current = sequences.push(!!block.ordered)
    }
    if (block.kind === 'table' && blocks[index - 1]?.kind === 'table') content.push('<w:p/>')
    content.push(block.kind === 'table' ? tableXML(block) : paraXML(block, current))
  }
  content.push('<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1240" w:right="1200" w:bottom="1240" w:left="1200" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>')
  const encoder = new TextEncoder()
  const main = content.join('')
  const data: Record<string, Uint8Array> = {}
  for (const [name, xml] of Object.entries({ ...fixed, 'word/numbering.xml': numbering(sequences), 'word/document.xml': main })) {
    data[name] = encoder.encode(declaration + xml)
  }
  let tags = 1
  for (let i = main.indexOf('<'); i >= 0; i = main.indexOf('<', i + 1)) tags++
  if (data['word/document.xml'].length > 3 * MiB || tags > 140000) {
    throw new Error('生成的 Word 正文格式过多，请分段转换')
  }
  await turn(signal)
  const bytes = zipSync(data, { level: 1 })
  if (bytes.length > 3 * MiB) throw new Error('生成的 DOCX 超过 3 MB，请拆分文档')
  signal.throwIfAborted()
  return new Blob([bytes], { type: mime })
}
