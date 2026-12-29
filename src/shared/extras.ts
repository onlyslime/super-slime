import {checkbox,number,select,textField} from './fields.js'
import type {TextTool} from '../plugins/desk/portable.js'

// Unbiased shuffle using the platform random source, shared across engines.
function picker(){
  const values=new Uint32Array(256)
  let at=values.length
  return (low:number,high:number)=>{
    const n=high-low, limit=Math.floor(2**32/n)*n
    for(;;){
      if(at===values.length){crypto.getRandomValues(values);at=0}
      const draw=values[at++]
      if(draw<limit)return low+draw%n
    }
  }
}

export const shuffle:TextTool={
  id:'other.draw',name:'随机抽取与分组',category:'other',input:'text',output:'text',icon:'Shuffle',
  keywords:['抽签','随机数','名单','shuffle','抽样','分组','抽奖'],
  sample:'青松\n白露\n明月\n金桂\n溪水\n烟雨',placeholder:'每行一个名字或选项',
  description:'打乱名单，随机抽签或均衡分组',
  fields:[select('mode','操作',[['draw','随机抽取'],['group','平均分组'],['shuffle','打乱顺序']]),
    {...number('count','抽取数量',1,1,100000),showIf:{key:'mode',value:'draw'}},
    {...number('groups','分组数量',2,2,1000),showIf:{key:'mode',value:'group'}},
    checkbox('unique','忽略重复行',true)],
  run(ctx){
    if(ctx.text.length>2_000_000)throw new Error('名单过大，请减少输入')
    const all=ctx.text.split(/\r\n|\r|\n/).map(x=>x.trim()).filter(Boolean)
    const list=ctx.options.unique?[...new Set(all)]:all
    if(!list.length||list.length>100000) throw new Error('请输入 1 至 100000 项')
    const {mode}=ctx.options
    const count=mode==='draw'?Number(ctx.options.count):list.length
    const groups=mode==='group'?Number(ctx.options.groups):1
    if(!Number.isInteger(count)||count<1||!Number.isInteger(groups)||groups<1||groups>1000)throw new Error('请输入有效的抽取或分组数量')
    if(count>list.length||groups>list.length)throw new Error('数量不能大于有效名单长度')
    const randomInt=picker()
    for(let i=0;i<count;i++){
      const j=randomInt(i,list.length)
      ;[list[i],list[j]]=[list[j],list[i]]
    }
    const buckets=Array.from({length:groups},()=>[] as string[])
    for(let i=0;i<count;i++)buckets[i%groups].push(list[i])
    const text=buckets.map((items,i)=>(groups>1?'第 '+(i+1)+' 组\n':'')+items.join('\n')).join('\n\n')
    return {text,summary:'有效 '+list.length+' 项 · 选取 '+count+' 项'+(groups>1?' · '+groups+' 组':'')}
  }
}

function asDate(s:string) {
  if(!s){
    const d=new Date()
    return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())
  }
  if(!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s))throw new Error('请输入 YYYY-MM-DD 格式的日期')
  const t=Date.parse(s+'T00:00:00Z')
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==s)throw new Error('日期不存在，请检查年月日')
  return t
}
export const dates:TextTool={
  id:'other.dates',name:'日期计算',category:'other',input:'none',output:'table',icon:'CalendarDays',
  description:'计算日期间隔、周一至周五天数和到期日',keywords:['倒计时','日历','calendar','天数','时间差','纪念日'],
  fields:[select('mode','计算方式',[['shift','加减指定天数'],['diff','日期间隔']]),
    {...textField('start','起始日期','',false),placeholder:'YYYY-MM-DD，默认今天'},
    {...number('days','增减天数',30,-1000000,1000000),showIf:{key:'mode',value:'shift'}},
    {...textField('end','结束日期','',false),placeholder:'YYYY-MM-DD，默认今天',showIf:{key:'mode',value:'diff'}}],
  hint:'按本地日期计算。区间包含较早的一天，不包含较晚的一天。周一至周五统计不调整法定节假日与调休。',
  run(ctx){
    const day=86400000
    const a=asDate(String(ctx.options.start??'').trim())
    const b=ctx.options.mode==='shift'?a+Number(ctx.options.days)*day:asDate(String(ctx.options.end??'').trim())
    if(!Number.isSafeInteger(b))throw new Error('请输入有效的天数')
    if(b<Date.UTC(1000,0,1)||b>=Date.UTC(10000,0,1))throw new Error('计算结果超出 1000 至 9999 年')
    const n=Math.abs(b-a)/day
    let weekdays=Math.floor(n/7)*5
    const first=new Date(Math.min(a,b)).getUTCDay()
    for(let i=0;i<n%7;i++)if((first+i)%7>0&&(first+i)%7<6)weekdays++
    const format=(n:number)=>new Date(n).toISOString().slice(0,10)+'  周'+'日一二三四五六'[new Date(n).getUTCDay()]
    return {table:{columns:['项目','结果'],rows:[['起始日期',format(a)],['结束日期',format(b)],['间隔天数',n],['周一至周五',weekdays],['周末天数',n-weekdays]]},
      summary:(ctx.options.mode==='shift'?format(b):n+' 天')+(b<a?' · 向前':'')}
  }
}
