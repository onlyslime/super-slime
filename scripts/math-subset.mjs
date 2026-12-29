import {build} from 'esbuild'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'

// A single-file bundle keeps dynamically imported namespaces alive. Reduce math.js
// to the named public API first so no unrelated algebra or sparse solvers are shipped.
export function validateMath(meta){
  const extra=new Set()
  for(const item of Object.values(meta.outputs)){
    for(const [name,info]of Object.entries(item.inputs)){
      if(info.bytesInOutput&&/mathjs\/(?:lib\/(?:esm|cjs)\/function\/algebra\/sparse\/|lib\/browser\/)/.test(name))extra.add(name)
    }
  }
  assert.equal(extra.size,0,'检测到非预期数学模块 '+Array.from(extra).join(','))
}
export async function subset(){
  const entry="export {parse, isConstantNode, isSymbolNode, isOperatorNode, isFunctionNode, isParenthesisNode, factorial, mean,median,min,max,std,sum,quantileSeq} from 'mathjs/number';export {unit} from 'mathjs'"
  const built=await build({stdin:{contents:entry,resolveDir:process.cwd(),sourcefile:'mobile/math-entry.mjs'},bundle:true,minify:true,format:'esm',platform:'browser',target:'chrome120',charset:'utf8',legalComments:'eof',write:false,metafile:true})
  validateMath(built.metafile)
  const plugin={name:'math-subset',setup(b){
    b.onResolve({filter:/^mathjs(?:\/number)?$/},()=>({path:'subset',namespace:'math'}))
    b.onLoad({filter:/.*/,namespace:'math'},()=>({contents:built.outputFiles[0].text,resolveDir:resolve('.')}))
  }}
  function annotate(meta){
    const result=Object.values(meta.outputs).find(out=>out.inputs['math:subset'])
    assert.ok(result,'数学模块未正确集成')
    const direct=Object.values(built.metafile.outputs)[0]
    // Retain the pre-bundle source graph and its contributed byte counts for licensing.
    for(const [name,input]of Object.entries(direct.inputs)){
      if(!input.bytesInOutput||!name.startsWith('node_modules/'))continue
      meta.inputs[name]??=built.metafile.inputs[name]
      result.inputs[name]={bytesInOutput:(result.inputs[name]?.bytesInOutput||0)+input.bytesInOutput}
    }
    delete result.inputs['math:subset']
    validateMath(meta)
  }
  return {plugin,annotate}
}
