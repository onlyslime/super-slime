// Split files are raw byte slices. The ordinal and count live in the filename,
// keeping existing Windows parts compatible without a sidecar or a file header.
const counted=/^(.+)\.part(\d{4})of(\d{4})$/i
const numbered=/^(.+)\.(\d{3})$/
const pad=(n:number)=>String(n).padStart(4,'0')
export const partName=(name:string,n:number,count:number)=>name+'.part'+pad(n)+'of'+pad(count)
export const partSource=(name:string)=>counted.exec(name)?.[1]??numbered.exec(name)?.[1]??name
type Format='counted'|'legacy'|'raw'
export function joinOrder<T>(input:readonly T[],name:(item:T)=>string,auto:boolean):{items:T[];source:string;format:Format}{
  if(!input.length)throw Error('请选择要合并的文件')
  if(auto){
    const names=input.map(name)
    const pattern=names.some(n=>counted.test(n))?counted:names.some(n=>numbered.test(n))?numbered:null
    if(pattern){
      const rows=input.map((item,i)=>({item,match:pattern.exec(names[i])}))
      const first=rows[0].match
      if(!first||pattern===counted&&input.length!==Number(first[3])||
        rows.some(({match})=>!match||match[1]!==first[1]||match[3]!==first[3]))
        throw Error('分片缺失或混入其他文件，请只选择同一组完整分片')
      rows.sort((a,b)=>Number(a.match![2])-Number(b.match![2]))
      if(rows.some((r,i)=>Number(r.match![2])!==i+1))throw Error('分片序号不连续，请检查缺失或重复的文件')
      if(pattern===numbered&&rows.length<2)throw Error('旧版分片没有总数，请选择至少两个连续分片')
      return {items:rows.map(r=>r.item),source:first[1],format:pattern===counted?'counted':'legacy'}
    }
  }
  if(input.length<2)throw Error('请至少选择两个文件进行拼接')
  return {items:[...input],source:partSource(name(input[0])),format:'raw'}
}

export function checkPartSizes(sizes:readonly number[]){
  if(sizes.some((n,i)=>!n||n>sizes[0]||i!==sizes.length-1&&n!==sizes[0]))
    throw Error('分片大小异常，请核对原始分片是否完整')
}
export function joinedSummary(format:Format,n:number){
  if(format==='legacy')return n+' 个旧式分片已合并，文件名未记录总数，请核对末片和原文件摘要'
  if(format==='counted')return n+' 个分片已按编号还原，请与原文件核对摘要'
  return n+' 项已按输入顺序拼接'
}
