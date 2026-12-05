import { inflateSync } from 'node:zlib';
import { profileError } from './files.js';

const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
export function pngCrc(bytes:Uint8Array):number {let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]!^(c>>>8);return (c^0xffffffff)>>>0;}
export interface PngPolicy { max_width:number;max_height:number;max_decoded_bytes:number;max_file_bytes:number }
export interface PngInfo {width:number;height:number;bit_depth:number;color_type:number;decoded_rgba_bytes:number;decoded_with_mips_bytes:number}
/** Structural PNG and bounded zlib verification; Unity render/load remains a separate live check. */
export function inspectPng(bytes:Buffer,policy:PngPolicy):PngInfo {
  if(bytes.length>policy.max_file_bytes||bytes.length<33||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))profileError('PNG_FORMAT','Texture is not a bounded PNG file.');
  let offset=8,width=0,height=0,depth=0,color=0,interlace=0,ended=false,seenIdat=false,endedIdat=false,seenPalette=false;const compressed:Buffer[]=[];let chunks=0;
  while(offset<bytes.length) {
    if(++chunks>100000||offset+12>bytes.length)profileError('PNG_FORMAT','PNG chunk table is malformed.');
    const length=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8);
    if(length>0x7fffffff||offset+12+length>bytes.length||!/^[A-Za-z]{4}$/.test(type))profileError('PNG_FORMAT','PNG chunk length or type is invalid.');
    const data=bytes.subarray(offset+8,offset+8+length);
    if(pngCrc(bytes.subarray(offset+4,offset+8+length))!==bytes.readUInt32BE(offset+8+length))profileError('PNG_CRC','PNG chunk checksum does not match.');
    if(chunks===1&&type!=='IHDR')profileError('PNG_FORMAT','PNG must begin with IHDR.');
    if(type==='IHDR') {
      if(chunks!==1||length!==13)profileError('PNG_FORMAT','PNG has an invalid or duplicate header.');
      width=data.readUInt32BE(0);height=data.readUInt32BE(4);depth=data[8]!;color=data[9]!;interlace=data[12]!;
      const depths:Record<number,number[]>={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if(!width||!height||width>policy.max_width||height>policy.max_height||width*height*4>policy.max_decoded_bytes)profileError('PNG_BUDGET','Texture dimensions or decoded memory exceed published budgets.');
      if(!depths[color]?.includes(depth)||data[10]!==0||data[11]!==0||interlace>1)profileError('PNG_FORMAT','PNG uses invalid sample or compression settings.');
    } else if(type==='PLTE') {
      if(seenPalette||seenIdat||length===0||length%3!==0||length>768||color===0||color===4)profileError('PNG_FORMAT','PNG palette is invalid.');seenPalette=true;
    } else if(type==='IDAT') {
      if(endedIdat||color===3&&!seenPalette)profileError('PNG_FORMAT','PNG pixel data is out of order.');seenIdat=true;compressed.push(data);
    } else if(type==='IEND') {
      if(length!==0||!seenIdat||offset+12!==bytes.length)profileError('PNG_FORMAT','PNG end marker is invalid.');ended=true;
    } else {
      if(seenIdat)endedIdat=true;
      if(type[0]===type[0]!.toUpperCase())profileError('PNG_FORMAT','PNG contains an unsupported critical chunk.');
    }
    offset+=length+12;
  }
  if(!ended)profileError('PNG_FORMAT','PNG has no complete end marker.');
  const channels=({0:1,2:3,3:1,4:2,6:4} as Record<number,number>)[color]!;
  const passes=interlace===0?[[0,0,1,1]]:[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
  const rows:{width:number;height:number;bytes:number}[]=passes.map(([x,y,dx,dy])=>{const w=Math.max(0,Math.ceil((width-x!)/dx!)),h=Math.max(0,Math.ceil((height-y!)/dy!));return {width:w,height:h,bytes:Math.ceil(w*channels*depth/8)};}).filter(p=>p.width&&p.height);
  const expected=rows.reduce((s,p)=>s+(p.bytes+1)*p.height,0);
  if(expected>policy.max_decoded_bytes*2+height*7)profileError('PNG_BUDGET','PNG scanline allocation exceeds the declared decode envelope.');
  let decoded:Buffer;try{decoded=inflateSync(Buffer.concat(compressed),{maxOutputLength:expected+1});}catch{profileError('PNG_DECODE','PNG compressed pixels cannot be decoded within their declared size.');}
  if(decoded.length!==expected)profileError('PNG_DECODE','PNG pixel data does not match its dimensions.');
  let p=0;for(const row of rows)for(let y=0;y<row.height;y++){if(decoded[p]!>4)profileError('PNG_DECODE','PNG uses an invalid row filter.');p+=row.bytes+1;}
  let mips=0,w=width,h=height;while(true){mips+=w*h*4;if(w===1&&h===1)break;w=Math.max(1,Math.floor(w/2));h=Math.max(1,Math.floor(h/2));}
  return {width,height,bit_depth:depth,color_type:color,decoded_rgba_bytes:width*height*4,decoded_with_mips_bytes:mips};
}
