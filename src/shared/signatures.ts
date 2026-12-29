// Cheap checks before requesting a large engine. Only reject known mismatches.
// The selected decoder remains responsible for validating the complete file.
export function headerMismatch(ext:string,bytes:Uint8Array):string{
  if(!bytes.length)return '文件是空的'
  const starts=(...expected:number[])=>expected.every((b,i)=>bytes[i]===b)
  const ascii=(start:number,count:number)=>String.fromCharCode(...bytes.subarray(start,start+count))
  let valid=true,kind=ext.toUpperCase()
  switch(ext.toLowerCase()){
    case 'pdf':valid=ascii(0,1024).includes('%PDF-');break
    case 'png':valid=starts(137,80,78,71,13,10,26,10)&&ascii(12,4)==='IHDR';break
    case 'jpg':case 'jpeg':case 'jfif':valid=starts(255,216,255);kind='JPEG';break
    case 'gif':valid=['GIF87a','GIF89a'].includes(ascii(0,6));break
    case 'webp':valid=ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP';break
    case 'mkv':case 'webm':valid=starts(0x1a,0x45,0xdf,0xa3);break
    case 'mp4':case 'm4a':case 'm4v':case 'mov':
      // A QuickTime file may start with extended, legacy or vendor-specific
      // atoms, so allow any well-formed first atom with a plausible size.
      valid=bytes.length>=8&&/^[ -~]{4}$/.test(ascii(4,4))&&
        (bytes[0]<32||['ftyp','moov','mdat','skip','wide','free'].includes(ascii(4,4)))
      break
    case 'wav':valid=['RIFF','RF64','RIFX','BW64'].includes(ascii(0,4))&&ascii(8,4)==='WAVE';break
    case 'avi':valid=ascii(0,4)==='RIFF'&&ascii(8,4)==='AVI ';break
  }
  return valid?'':'文件头与 '+kind+' 格式不符'
}
