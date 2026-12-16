import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRedactionRules } from '../../src/shared/package.js';
import type { RedactionRule } from '../../src/evidence/export.js';
const rule = (pointer:string, category:RedactionRule['category']='other'):RedactionRule => ({artifact_id:'segment-1-hooks',record_ordinal:0,json_pointer:pointer,category});
test('explicit parent withholding subsumes automatic private children without unmatched redaction targets',()=>{
  assert.deepEqual(mergeRedactionRules([rule('/payload/transcript_path','home_path')],[rule('/payload')]),[rule('/payload')]);
});
test('explicit child does not remove automatic protection of an entire private instruction block',()=>{
  assert.deepEqual(mergeRedactionRules([rule('/payload','unrelated')],[rule('/payload/transcript_path')]),[rule('/payload','unrelated')]);
});
test('redaction merging preserves unrelated records, escaped-pointer boundaries and explicit equal selection',()=>{
  const separate={...rule('/payload'),record_ordinal:1};
  assert.deepEqual(mergeRedactionRules([rule('/payload','unrelated'),rule('/payload~1text'),separate],[rule('/payload','other')]),[rule('/payload~1text'),separate,rule('/payload','other')]);
});
