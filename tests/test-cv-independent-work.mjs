import assert from 'node:assert/strict';
import {planIndependentWork,CREATES,PATCHES,SOURCE_ID,OPEN_SOURCE_ID,OLD_OPEN_SOURCE_SUMMARY,NEW_OPEN_SOURCE_SUMMARY,NOTES,ROLE_ID} from '../scripts/add-cv-independent-work.mjs';
const link=l=>({_key:l,_type:'object',label:l,href:'https://x/'+l});
const before=()=>{
  const docs=PATCHES.map(([id,old])=>({_id:id,_rev:'r-'+id,...Object.fromEntries(Object.entries(old).filter(([,v])=>v!==undefined))}));
  docs.push({_id:OPEN_SOURCE_ID,_rev:'r-open',summary:OLD_OPEN_SOURCE_SUMMARY,
    links:['figma-transformer','react-text-loop','react-responsive-picture','figma-graphql','nextjs-solana-starter-kit'].map(link)});
  docs.push({_id:SOURCE_ID,_rev:'r-src',body:[{_key:'existing',_type:'block'}]});
  return docs;
};
const plan=planIndependentWork({docs:before()});
assert.equal(plan.creates.length,CREATES.length);
assert.equal(plan.patches.length,PATCHES.length+2);
const edited=plan.patches.find(p=>p.id==='tq7BTrlFd6TZUY20tKIzH8');
assert.deepEqual([edited.set,edited.unset],[{order:3},['startsPage']]);
const open=plan.patches.find(p=>p.id===OPEN_SOURCE_ID);
assert.equal(open.set.summary,NEW_OPEN_SOURCE_SUMMARY);
assert.deepEqual(open.set.links.map(l=>l.label),['figma-transformer','react-text-loop','react-responsive-picture','figma-graphql']);
assert.equal(plan.patches.find(p=>p.id===SOURCE_ID).set.body.length,1+Object.keys(NOTES).length);

// Apply the plan to the fixture, then a rerun plans nothing.
const after=before().map(d=>{const p=plan.patches.find(x=>x.id===d._id);if(!p)return d;
  const n={...d,...p.set};p.unset.forEach(k=>delete n[k]);return n;}).concat(CREATES);
assert.equal(planIndependentWork({docs:after}).needed,false,'second run plans nothing');

// The known stray draft is deleted; any other draft or an edited value stops the run.
const stray={_id:'drafts.'+ROLE_ID,_type:'applicationCvRole',approvedPublic:true,seedKey:'role:independent',order:0,title:'x'};
assert.deepEqual(planIndependentWork({docs:[...before(),stray]}).deletes.map(d=>d._id),[stray._id]);
assert.throws(()=>planIndependentWork({docs:[...before(),{...stray,scope:'edited'}]}),/must be resolved/);
assert.throws(()=>planIndependentWork({docs:[...before(),{_id:'drafts.'+SOURCE_ID,_type:'candidateEvidence'}]}),/must be resolved/);
assert.throws(()=>planIndependentWork({docs:before().map(d=>d._id==='HMHjmfMfrwKpGyON4tUWvC'?{...d,order:7}:d)}),/was edited/);
console.log('passed 8, failed 0');
