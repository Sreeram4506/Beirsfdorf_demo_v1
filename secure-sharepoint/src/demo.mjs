import {keywords} from './search.mjs';
const docs=[
 {title:'Study 26-014 | Hydration pilot',folder:'Clinical / Hydration',role:'clinical',excerpt:'Fictional pilot protocol: skin hydration measurements were scheduled at baseline and after two weeks. The protocol contains no final efficacy results.'},
 {title:'Evidence register | Hydration',folder:'Marketing / Claims',role:'all',excerpt:'Fictional claims register: hydration wording is provisional. Cite the signed clinical report and approval date before claiming a measured improvement.'},
 {title:'Study 26-031 | Sensitive skin review',folder:'Clinical / Tolerability',role:'clinical',excerpt:'Fictional tolerability plan: review skin irritation and redness observations after application. No clinical safety conclusion is established in this example.'},
 {title:'Marketing claims checklist',folder:'Marketing / Governance',role:'all',excerpt:'Fictional checklist: claims must reference the approved study, population, endpoint, results and limitations. A draft is not an approved claim.'},
 {title:'Literature review | Barrier function',folder:'Clinical / Literature',role:'clinical',excerpt:'Fictional study outline: assess skin barrier function using transepidermal water loss. The example contains no findings or measured effect sizes.'},
 {title:'Document retention and access guide',folder:'Shared / Governance',role:'all',excerpt:'Fictional governance guide: store original documents in SharePoint, grant access by team, and review sharing regularly. Never re-upload confidential documents.'}
];
export function searchDemo(question,role) {
 const terms=keywords(question);
 return docs.filter(d=>d.role==='all'||role==='clinical').map(d=>({...d,score:terms.filter(w=>(d.title+' '+d.excerpt).toLowerCase().includes(w)).length})).filter(d=>d.score>0).sort((a,b)=>b.score-a.score).map(({title,folder,excerpt})=>({title,folder,excerpt,url:null,modified:null}));
}
