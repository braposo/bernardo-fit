// Owner-approved CV content for independent work since May 2026 (2026-12-02).
// Dry-run by default; pass --apply to write. Revision-guarded and idempotent.
import {pathToFileURL} from 'node:url';
import {createStorageClient} from '../lib/sanity/client.js';

const ref=id=>({_type:'reference',_ref:id});
const canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
const same=(a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
const required=(test,message)=>{if(!test)throw Error(message);};

export const ROLE_ID='application-cv-role-independent';
export const SOURCE_ID='application-cv-two-page-statements';
export const OVERVIEW_TEXT='Building AI products end to end as an independent engineer: UM Studio, the pilot for the Hermans Club app; Fit, a job-search product; and House Explorer, a 3D renovation-coordination tool.';
export const UM_TEXT='UM Studio, the pilot for the Hermans Club app: a content engine that turns a facilitator training programme into narrated audiobooks, precisely timed guided meditations and an offline listening app (**124 tracks**), now being rolled out to the programme’s facilitators. Its Trigger.dev and ElevenLabs pipeline caches every paid segment and **waits for approval before spending**. Shipped in **two and a half weeks**.';
export const FIT_TEXT='Fit: a job-search product that writes a fit page, tailored CV, cover letter, company research and interview pack for each job. Scheduled tasks found **over 1,000 roles** in three months and screened out **69%** automatically, with a **model router** choosing Anthropic or OpenAI models on durable workflows.';
export const HOUSE_TEXT='House Explorer: a private 3D model of my house (Three.js) that builders, engineers and installers use, including on site, to coordinate a renovation, with **structural change schedules**, services plans exported for each trade and a **solar simulator** built on 10 years of hourly data.';
export const WEB3_SUMMARY='Built GraphQLana, a GraphQL layer that makes Solana blockchain data easy to query, and a Next.js starter kit for Solana apps (100+ GitHub stars, 28 forks). Built a wallet-scoring app that rated people across multiple wallets and chains on their NFT, DeFi and token holdings, with Solana Blinks integration, handling over $200,000 in on-chain transactions for The Hermans NFT mint, which created the IP behind Hermans Club.';
export const OLD_OPEN_SOURCE_SUMMARY='figma-transformer, react-text-loop and react-responsive-picture have over 9.6 million npm downloads since 2019, still about 31,000 a week. Also figma-graphql and nextjs-solana-starter-kit.';
export const NEW_OPEN_SOURCE_SUMMARY='figma-transformer, react-text-loop and react-responsive-picture have over 9.6 million npm downloads since 2019, still about 31,000 a week. Also figma-graphql.';
export const OPEN_SOURCE_ID='application-cv-445296b5-0cd5-4fa0-ada1-119d104381bb';
export const SPEAKING_ID='application-cv-1c93a964-4296-449b-97cd-af2700b2cd36';
export const FIT_PROJECT_ID='QOtL0av0c8qinXoJ4yIIvF';
export const NOTES={
  independentFacts20261202:'Owner facts, 2 December 2026: since May 2026 he has built his own AI products as an independent engineer. UM Studio is the pilot for the Hermans Club app, currently used by him and being rolled out to facilitators on the training programme (124 tracks; built 13–30 November 2026 across 18 PRs with Codex writing and Claude reviewing). House Explorer is a private 3D model of his house used by his builders, engineers and installers, including on site. These are his own projects, not client or consulting work.',
  web3Facts20261202:'Owner facts, 2 December 2026: Aeminium Labs is only a GitHub organisation. GraphQLana (2023) and nextjs-solana-starter-kit (2021; 101 stars and 28 forks on 2 December 2026). In 2024–2025 he built a multi-wallet, multi-chain wallet-scoring app with Solana Blinks integration that handled over $200,000 in on-chain transactions for The Hermans NFT mint and other initiatives; the mint created the IP behind Hermans Club.',
  independentOverview20261202:OVERVIEW_TEXT,
  independentUm20261202:UM_TEXT,
  independentFit20261202:FIT_TEXT,
  independentHouse20261202:HOUSE_TEXT,
  web3Summary20261202:WEB3_SUMMARY,
};
const evidence=(id,order,seedKey,text)=>({_id:id,_type:'applicationCvEvidence',role:ref(ROLE_ID),source:ref(SOURCE_ID),
  contribution:'personal',status:'delivered',approvedPublic:true,skills:[],order,seedKey,text,sourcePassage:text});
export const CREATES=[
  evidence('application-cv-independent-overview',0,'public:independent:overview',OVERVIEW_TEXT),
  evidence('application-cv-two-page-independent-umstudio',300,'two-page:independent:umstudio',UM_TEXT),
  evidence('application-cv-two-page-independent-fit',301,'two-page:independent:fit',FIT_TEXT),
  evidence('application-cv-two-page-independent-house-explorer',302,'two-page:independent:house-explorer',HOUSE_TEXT),
  {_id:ROLE_ID,_type:'applicationCvRole',approvedPublic:true,seedKey:'role:independent',key:'independent',match:'Independent',order:0,
    depth:'full',title:'Independent AI engineer',company:'Self-employed',dates:'May 2026 – present',location:'Remote, UK | AI products',
    overviewEvidence:ref('application-cv-independent-overview'),
    scope:'Building AI products that solve specific problems end to end, from product and design to multi-agent architecture and production infrastructure.',
    stack:['TypeScript','React','Three.js','Sanity','Trigger.dev','Cloudflare Workers and R2','Vercel','Python','Anthropic, OpenAI and ElevenLabs APIs'],
    responsibilities:['**Direct AI coding agents like a team**: one model plans or writes the code, another reviews it, and every change ships through a tested, reviewed PR.',
      'Run them in production with CI on every PR, authenticated access, and approval or monitoring for paid AI usage.'],
    achievements:[['umstudio','application-cv-two-page-independent-umstudio'],['fit','application-cv-two-page-independent-fit'],
      ['house-explorer','application-cv-two-page-independent-house-explorer']].map(([k,id])=>({_key:k,...ref(id)}))},
  {_id:'application-cv-project-web3',_type:'applicationCvProject',approvedPublic:true,seedKey:'project:web3',title:'Web3 on Solana',
    dates:'2021–2025',location:'',order:3,summary:WEB3_SUMMARY,
    links:[{_key:'link0',_type:'object',label:'GraphQLana',href:'https://github.com/aeminium-labs/GraphQLana'},
      {_key:'link1',_type:'object',label:'nextjs-solana-starter-kit',href:'https://github.com/aeminium-labs/nextjs-solana-starter-kit'}]},
];
// [id, expected current fields, new fields, fields to unset]
export const PATCHES=[
  ['HMHjmfMfrwKpGyON4tUWvC',{order:0},{order:1},[]],
  ['gqa1Mkwo5ifeRcwR4MdJlh',{order:1,startsPage:undefined},{order:2,startsPage:true},[]],
  ['tq7BTrlFd6TZUY20tKIzH8',{order:2,startsPage:true},{order:3},['startsPage']],
  ['HMHjmfMfrwKpGyON4tUYgm',{order:3},{order:4},[]],
  ['tq7BTrlFd6TZUY20tKIzRk',{order:4},{order:5},[]],
  [FIT_PROJECT_ID,{featured:true,approvedPublic:true},{featured:false,approvedPublic:false},[]],
  [SPEAKING_ID,{order:3},{order:4},[]],
];
const OPEN_LINKS_OLD=['figma-transformer','react-text-loop','react-responsive-picture','figma-graphql','nextjs-solana-starter-kit'];
const norm=v=>v===null?undefined:v;
const matches=(doc,fields)=>Object.entries(fields).every(([k,v])=>same(norm(doc[k]),v));
const baseId=id=>id.replace(/^drafts\./,'').replace(/^versions\.[^.]+\./,'');
const STRAY_FIELDS=['_id','_type','_rev','_createdAt','_updatedAt','_system','approvedPublic','seedKey','order','title','company','dates','location'];
export const relatedIds=()=>[...CREATES.map(d=>d._id),...PATCHES.map(p=>p[0]),OPEN_SOURCE_ID,SOURCE_ID];

export function planIndependentWork({docs}) {
  const ids=new Set(relatedIds());
  const published=new Map(docs.filter(d=>!/^(drafts|versions)\./.test(d._id)).map(d=>[d._id,d]));
  const deletes=[];
  for(const d of docs.filter(d=>/^(drafts|versions)\./.test(d._id) && ids.has(baseId(d._id)))) {
    const extra=Object.keys(d).filter(k=>!STRAY_FIELDS.includes(k));
    required(d._id==='drafts.'+ROLE_ID && !extra.length,'Related CV draft or version must be resolved first: '+d._id);
    deletes.push(d);
  }
  const creates=[];
  for(const target of CREATES) {
    const cur=published.get(target._id);
    if(!cur){creates.push(target);continue;}
    const {_id,...fields}=target;
    required(matches(cur,fields),'Existing document differs from the approved content: '+target._id);
  }
  const patches=[];
  const addPatch=(id,set,unset=[])=>patches.push({id,rev:published.get(id)._rev,set,unset});
  for(const [id,old,next,unset] of PATCHES) {
    const doc=published.get(id);
    required(doc,'Missing published document: '+id);
    if(matches(doc,{...next,...Object.fromEntries(unset.map(k=>[k,undefined]))}))continue;
    required(matches(doc,old),`Value was edited; review ${id} before changing it.`);
    addPatch(id,next,unset);
  }
  const open=published.get(OPEN_SOURCE_ID);
  required(open,'Missing open source project.');
  const labels=(open.links||[]).map(l=>l.label);
  if(!(open.summary===NEW_OPEN_SOURCE_SUMMARY && !labels.includes('nextjs-solana-starter-kit'))) {
    required(open.summary===OLD_OPEN_SOURCE_SUMMARY && same(labels,OPEN_LINKS_OLD),'Open source project was edited; review before changing it.');
    addPatch(OPEN_SOURCE_ID,{summary:NEW_OPEN_SOURCE_SUMMARY,links:open.links.filter(l=>l.label!=='nextjs-solana-starter-kit')});
  }
  const source=published.get(SOURCE_ID);
  required(Array.isArray(source?.body),'Source notes are required.');
  const have=new Set(source.body.map(b=>b._key));
  const blocks=Object.entries(NOTES).filter(([k])=>!have.has(k)).map(([k,text])=>
    ({_key:k,_type:'block',style:'normal',markDefs:[],children:[{_key:'t',_type:'span',marks:[],text}]}));
  if(blocks.length)addPatch(SOURCE_ID,{body:[...source.body,...blocks]},[],blocks.map(b=>b._key));
  return {needed:!!(deletes.length||creates.length||patches.length),deletes,creates,patches};
}

export async function addCvIndependentWork({client=createStorageClient(),apply=false}={}) {
  const raw=client.withConfig({perspective:'raw'});
  const ids=relatedIds();
  const docs=await raw.fetch('*[_id in $ids || _id in $drafts || _id match "versions.*"]',{ids,drafts:ids.map(i=>'drafts.'+i)});
  const plan=planIndependentWork({docs});
  const result={needed:plan.needed,applied:false,delete:plan.deletes.map(d=>d._id),create:plan.creates.map(d=>d._id),
    patch:plan.patches.map(p=>p.id===SOURCE_ID
      ?{id:p.id,appendBlocks:p.set.body.slice(-Object.keys(NOTES).length).filter(b=>NOTES[b._key]).map(b=>b._key)}
      :{id:p.id,set:p.set,unset:p.unset})};
  if(!apply||!plan.needed)return result;
  let tx=client.transaction();
  for(const d of plan.deletes)tx=tx.delete(d._id);
  for(const d of plan.creates)tx=tx.create(d);
  for(const p of plan.patches)tx=tx.patch(p.id,x=>{const y=x.ifRevisionId(p.rev).set(p.set);return p.unset.length?y.unset(p.unset):y;});
  await tx.commit({visibility:'sync'});
  return {...result,needed:false,applied:true};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await addCvIndependentWork({apply:process.argv.includes('--apply')}),null,2));
