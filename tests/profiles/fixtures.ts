import { deflateSync } from 'node:zlib';
import { REQUIRED_BODY_PARTS } from '../../src/profiles/openpop/constants.js';
import { pngCrc } from '../../src/profiles/openpop/png.js';
import type { CharacterManifest, CharacterPolicy } from '../../src/profiles/openpop/character.js';

export const POLICY:CharacterPolicy={mesh:{max_total_vertices:10000,max_total_indices:30000,max_bytes:1024*1024},texture:{max_width:64,max_height:64,max_decoded_bytes:64*64*4,max_file_bytes:1024*1024},max_materials:4,max_total_texture_bytes:1024*1024,allow_geometry:true,preserve_alignment:true,allowed_new_files:[]};
export function manifest():CharacterManifest{return {version:1,id:'magma_golem',label:'Magma Golem',sourceIndex:22,gloveMaterialIndex:0,leftWrist:[0,.02,-.05],rightWrist:[0,.02,-.05],eyeToShoulder:.18,bodyRear:.06,materials:[{color:[1,1,1,1],emissionColor:[0,0,0],baseColor:'magma_golem-base.png'}]};}
const int=(n:number)=>{const b=Buffer.alloc(4);b.writeInt32LE(n);return b;};
export function mesh(options:{compact?:boolean;badIndex?:boolean;badMaterial?:boolean;missing?:string;extraVertex?:boolean;duplicate?:boolean}={}):Buffer {
  const labels=REQUIRED_BODY_PARTS.filter(x=>x!==options.missing);if(options.duplicate)labels.push('Jacket');
  const parts:Buffer[]=[int(options.compact?0x52323450:0x52323341),int(labels.length)];
  for(const name of labels) {
    const count=options.extraVertex?4:3,vertices=Buffer.alloc(count*(options.compact?13:32));
    if(!options.compact)for(let v=0;v<count;v++){vertices.writeFloatLE(v*.1,v*32);vertices.writeFloatLE(1,v*32+16);}
    parts.push(int(name.length),Buffer.from(name),int(count),int(3),int(options.badMaterial?5:0),vertices);
    if(options.compact){const indices=Buffer.alloc(6);indices.writeUInt16LE(options.badIndex?count:0,0);indices.writeUInt16LE(1,2);indices.writeUInt16LE(2,4);parts.push(indices);}else parts.push(int(options.badIndex?count:0),int(1),int(2));
  }
  return Buffer.concat(parts);
}
export function png(width=2,height=2,color=100):Buffer {
  const chunk=(name:string,data:Buffer)=>{const header=Buffer.alloc(4);header.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(name),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(pngCrc(body));return Buffer.concat([header,body,crc]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  const pixels=Buffer.alloc(height*(width*4+1),color);for(let y=0;y<height;y++)pixels[y*(width*4+1)]=0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
