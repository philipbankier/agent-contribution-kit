import type { TaskInput } from '../../contracts/types.js';
import { ContributeError } from '../../shared/errors.js';

export const OPENPOP_VERSION = '1.0.4';
export const UNITY_VERSION = '6000.6.8f1';
export const UNITY_CHANGESET = '237b6593792b';
export const PREPARATION_REVISION = 'community-preparation-v1';
export const CHECKSUM_FILE_SHA256 = '88ee26194ecc38c71520e2fca458760b1d78521af0cd7e0027f23e089247b8f1';
// Canonical sorted path/size/SHA-256 inventory independently measured from both complete pinned ZIPs.
export const OPENPOP_INVENTORY_SHA256 = 'bab1ec29d4fb30da7c2430174b507a92848b2b03c6f997626c1bf51e1b09d2c8';
export const APPEARANCE_ROOT = 'Assets/StreamingAssets/PlayableR23/Appearance';
export const STOCK_PACKAGE_IDS = ['org.alingold.openpop', 'org.alingold.openpop.v1_0_4'];
export const OPENPOP_INPUTS: readonly TaskInput[] = [
  {id:'unity-project',filename:'01-Unity-project-openpop-1.0.4.zip',locator:{provider:'google_drive',file_id:'1lpwIPUH2GhYWpTgYfuBQKJW-CZ5X7f9a'},size_bytes:4249241109,sha256:'1441f2e6a0d9771bde9fa7b54d78320ffbf42bdc2ca77979a961f3b1b0c4bcfd',extraction_root:'openpop',required:true},
  {id:'authoring',filename:'02-Authoring-and-tests-openpop-1.0.4.zip',locator:{provider:'google_drive',file_id:'1t4vV7sqMPOyJg5iHNsQsjN7j0F09gdun'},size_bytes:4335069607,sha256:'bc06d09cd1983c872eeb8aa9d934d640341eba9b51a8657eaf03b7a5ee310a4b',extraction_root:'openpop',required:true},
];
export interface CharacterStyle { id:string; label:string; sourceIndex:number }
const ids=['cinder_scout','slag_warden','ember_courier','kiln_duelist','glasswalker','tephra_diver','caldera_knight','soot_sparrow','pumice_monk','verdant_reclaimer','neon_smelter','frostline_surveyor','dune_signal','tidewrecker','circuit_jester','lantern_keeper','rivet_bruiser','aurora_medic','thunderhead','mirage_thief','koi_lancer','static_owl','magma_golem','paper_crane'];
export const ORIGINAL_CHARACTERS: readonly CharacterStyle[] = ids.map((id,sourceIndex)=>({id,label:id.replaceAll('_',' ').toUpperCase(),sourceIndex}));
export const CHARACTER_REFERENCES:readonly CharacterStyle[]=[...ORIGINAL_CHARACTERS,{id:'pban',label:'PBAN',sourceIndex:24},{id:'obsidian',label:'OBSIDIAN',sourceIndex:25},{id:'claude',label:'WITCH DOCTOR',sourceIndex:26}];
export const COMMUNITY_HEADSET_PARAGRAPH = 'No physical headset is available during development. Use the supplied desktop and multi-peer tools to inspect, capture, test, and iterate on your build. Do not claim headset installation, worn-headset comfort, or Quest performance was verified. Preserve the stock game, other entries, and personal data. My friend and I will install the exact submitted APK and perform Quest 3 and two-player testing after submission. Separately report what you verified on the final build and which checks still need a headset or two people.';
export const REQUIRED_BODY_PARTS = ['Jacket','ChestPlate','Belt','LUpperArm','RUpperArm','LForearm','RForearm','LThigh','RThigh','LShin','RShin','LBoot','RBoot','AvatarHead'] as const;

export function originalCharacter(id:string):CharacterStyle {
  const style=ORIGINAL_CHARACTERS.find(s=>s.id===id);
  if(!style) throw new ContributeError('CHARACTER_SELECTION','Choose a character from the original 24-style catalog.',2,'Choose a listed target character.');
  return style;
}
export function characterReference(id:string):CharacterStyle {
  const style=CHARACTER_REFERENCES.find(s=>s.id===id);
  if(!style)throw new ContributeError('CHARACTER_REFERENCE','Choose an existing source character as the approved visual reference.',2,'Choose a listed reference character.');
  return style;
}
