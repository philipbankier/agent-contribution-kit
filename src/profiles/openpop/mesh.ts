import { REQUIRED_BODY_PARTS } from './constants.js';
import { profileError } from './files.js';

export interface MeshPart { label:string; vertices:number; indices:number; material:number; bounds_min:number[];bounds_max:number[] }
export interface CharacterMesh { format:'R23A'|'R24P'; parts:MeshPart[];total_vertices:number;total_indices:number;bytes:number }
export interface MeshPolicy { max_total_vertices:number;max_total_indices:number;max_bytes:number }
/** Mirrors R23PlayerAppearance.Kit.Build. Budgets are explicit creator policy. */
export function parseCharacterMesh(bytes:Buffer,materialCount:number,sourceIndex:number,policy:MeshPolicy):CharacterMesh {
  if(!Number.isInteger(materialCount)||materialCount<1)profileError('MESH_MATERIAL','A mesh needs a valid material inventory.');
  if(bytes.length>policy.max_bytes)profileError('MESH_BUDGET','Character mesh exceeds the published byte budget.');
  let offset=0;function need(n:number){if(n<0||offset+n>bytes.length)profileError('MESH_TRUNCATED','Character mesh is truncated.');}
  const i32=()=>{need(4);const v=bytes.readInt32LE(offset);offset+=4;return v;};
  const magic=i32(),compact=magic===0x52323450;
  if(!compact&&magic!==0x52323341)profileError('MESH_MAGIC','Character mesh header does not match the runtime reader.');
  const count=i32();if(count<1||count>128)profileError('MESH_COUNT','Character surface count is outside runtime limits.');
  const parts:MeshPart[]=[];let vertices=0,indices=0;
  for(let p=0;p<count;p++) {
    const len=i32();if(len<1||len>128)profileError('MESH_LABEL','Character part name is outside runtime limits.');need(len);
    let label:string;try{label=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(offset,offset+len));}catch{profileError('MESH_LABEL','Character part name is not valid UTF-8.');}offset+=len;
    if(!label || /[\x00-\x1f/\\]/.test(label))profileError('MESH_LABEL','Character part name contains unsafe characters.');
    const nv=i32(),nt=i32(),mi=i32();
    if(nv<3||nv>100000||nt<3||nt>300000||nt%3!==0||mi<0||mi>=materialCount)profileError('MESH_LIMIT','A mesh part violates runtime vertex, index or material limits.');
    vertices+=nv;indices+=nt;if(vertices>policy.max_total_vertices||indices>policy.max_total_indices)profileError('MESH_BUDGET','Character geometry exceeds published budgets.');
    need(nv*(compact?13:32)+nt*(compact?2:4));
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(let v=0;v<nv;v++) {
      for(let axis=0;axis<3;axis++) {const value=compact?bytes.readInt16LE(offset+axis*2)/4096:bytes.readFloatLE(offset+axis*4);if(!Number.isFinite(value))profileError('MESH_NONFINITE','Character mesh has non-finite geometry.');lo[axis]=Math.min(lo[axis]!,value);hi[axis]=Math.max(hi[axis]!,value);}
      if(!compact)for(let field=3;field<8;field++)if(!Number.isFinite(bytes.readFloatLE(offset+field*4)))profileError('MESH_NONFINITE','Character mesh has non-finite normals or UVs.');
      offset+=compact?13:32;
    }
    for(let t=0;t<nt;t++){const index=compact?bytes.readUInt16LE(offset):bytes.readInt32LE(offset);offset+=compact?2:4;if(index<0||index>=nv)profileError('MESH_INDEX','Character mesh index references a missing vertex.');}
    parts.push({label,vertices:nv,indices:nt,material:mi,bounds_min:lo,bounds_max:hi});
  }
  if(offset!==bytes.length)profileError('MESH_TRAILING','Character mesh contains trailing bytes.');
  for(const label of REQUIRED_BODY_PARTS)if(!parts.some(p=>p.label===label)&&!(label==='ChestPlate'&&sourceIndex>=3))profileError('MESH_BODY_PART',`Character mesh is missing required runtime part ${label}.`);
  return {format:compact?'R24P':'R23A',parts,total_vertices:vertices,total_indices:indices,bytes:bytes.length};
}
