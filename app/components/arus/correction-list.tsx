'use client';

import {ArrowRight} from 'lucide-react';
import {SOURCE_FIELDS,workLabel,type Issue,type WorkView} from '../../shared/domain';
import {isSharedSetupIssue,issueGroup,type IssueGroup} from '../../shared/workflow';
import {Badge,Empty} from './ui';
import type {MasterTarget} from './workflow';

export type CorrectionFilter='all'|IssueGroup;
export type CorrectionEntry={work:WorkView;issues:Issue[]};

const filterOptions:readonly [CorrectionFilter,string][]=[
  ['all','Semua'],['setup','Profil dan pejabat'],['surat','Data surat'],['assets','Rincian aktiva'],['source','Catatan pekerjaan'],
];

function correctionAction(work:WorkView,issue:Issue) {
  if(isSharedSetupIssue(issue)){
    const kind=issue.field==='template:pt'?'pt':issue.field==='template:stop'?'stop':null;
    const target:MasterTarget=kind?{type:'template',kind}:{type:'profile',ulp:String(work.raw.ulp)};
    return {label:kind?`Atur template ${kind==='pt'?'BA Pemasukan Tegangan':'BA STOP'}`:`Atur profil ULP ${work.raw.ulp}`,target};
  }
  if(issue.severity==='review'||issue.field==='assetCoverage')return {label:'Buka validasi',tab:'issues'};
  const sourceField=SOURCE_FIELDS.some(([key])=>key===issue.field);
  if(issue.code==='V-09'&&sourceField)return {label:'Buka sumber & koreksi',tab:'source'};
  const group=issueGroup(issue);
  if(group==='surat')return {label:'Buka data surat',tab:'surat'};
  if(group==='assets')return {label:'Buka rincian aktiva',tab:'assets'};
  if(sourceField)return {label:'Buka sumber & koreksi',tab:'source'};
  return {label:'Buka validasi',tab:'issues'};
}

export function CorrectionList({entries,filter,setFilter,close,edit,setup,canSetup}:{
  entries:CorrectionEntry[];filter:CorrectionFilter;setFilter:(filter:CorrectionFilter)=>void;close:()=>void;
  edit:(id:string,tab:string)=>void;setup:(target:MasterTarget)=>void;canSetup:boolean;
}) {
  const visible=filter==='all'?entries:entries.map(({work,issues})=>({work,issues:issues.filter(issue=>issueGroup(issue)===filter)})).filter(({issues})=>issues.length);
  const count=visible.reduce((total,{issues})=>total+issues.length,0);
  return <section id="workflow-corrections" className="panel workflow-corrections" aria-labelledby="correction-list-title">
    <div className="panel-heading">
      <div><h3 id="correction-list-title">Daftar perbaikan</h3><p>{visible.length} pekerjaan · {count} temuan terbuka</p></div>
      <button type="button" className="text-button" onClick={close}>Tutup daftar</button>
    </div>
    <div className="tab-bar" role="group" aria-label="Kategori perbaikan">
      {filterOptions.map(([key,label])=><button key={key} type="button" aria-pressed={filter===key} className={filter===key?'active':''} onClick={()=>setFilter(key)}>{label}</button>)}
    </div>
    {visible.length?<div className="workflow-correction-entries" role="list" aria-label="Pekerjaan yang perlu diperbaiki">
      {visible.map(({work,issues})=><article key={work.id} role="listitem">
        <header><strong>WO {work.raw.wo} · {workLabel(work)}</strong><small>{work.raw.ulp} · {work.sourceSheet}, baris {work.sourceRow}</small></header>
        <ul>{issues.map(issue=>{
          const {label,target,tab}=correctionAction(work,issue);
          return <li key={issue.fingerprint}>
            <div><Badge tone={issue.severity==='review'?'amber':'red'}>{issue.code}</Badge><p>{issue.message}</p></div>
            {target?(canSetup?<button type="button" className="text-button" onClick={()=>setup(target)}>{label} <ArrowRight size={13}/></button>:<small>Hubungi Admin</small>):<button type="button" className="text-button" onClick={()=>edit(work.id,tab)}>{label} <ArrowRight size={13}/></button>}
          </li>;
        })}</ul>
      </article>)}
    </div>:<Empty title="Tidak ada temuan terbuka" description="Pilih kategori lain untuk melihat perbaikan yang masih diperlukan."/>}
  </section>;
}
