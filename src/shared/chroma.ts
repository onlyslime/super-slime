/** Apply the same RMS colour tolerance to straight RGBA pixels in Sharp and Canvas.
 * The ramp multiplies existing alpha so a transparent source never becomes opaque. */
export function colorKey(hex:string,tolerance:number,softness:number) {
  if(!/^#[a-f0-9]{6}$/i.test(hex)||![tolerance,softness].every(x=>Number.isFinite(x)&&x>=0&&x<=100))
    throw Error('背景颜色、容差或柔化值无效')
  const [red,green,blue]=[1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16))
  const threshold=tolerance*255/100, fade=softness*255/100
  const solid=3*threshold**2, opaque=3*(threshold+fade)**2
  return (data:Uint8Array|Uint8ClampedArray)=>{
    for(let i=0;i<data.length;i+=4){
      const dr=data[i]-red, dg=data[i+1]-green, db=data[i+2]-blue
      const squared=dr*dr+dg*dg+db*db
      if(squared<=solid)data[i+3]=0
      else if(squared<opaque)data[i+3]=Math.round(data[i+3]*(Math.sqrt(squared/3)-threshold)/fade)
    }
  }
}
