import type {Issue,WorkView} from './domain.ts';
import {SOURCE_FIELDS} from './domain.ts';
export type IssueGroup='setup'|'surat'|'assets'|'source';
export function issueGroup(issue:Issue):IssueGroup {
  if(issue.code==='V-12'||issue.field==='units'||issue.field.startsWith('template:'))return 'setup';
  if(issue.code==='V-10'||(issue.code==='V-09'&&!SOURCE_FIELDS.some(([field])=>field===issue.field)))return 'assets';
  if(issue.field==='assets'||issue.field==='assetVolume'||issue.field==='jtm'||issue.field==='gardu'||issue.field==='garduAllocation'||issue.field==='assetCoverage'||issue.field==='networkVolume'||issue.field==='transformers'||['SUTM','SUTR','SKTM','SLTM INDOOR','Gardu Cantol','Gardu Portal','Gardu Tembok','PMCB','LBS','TP','CB','VT metering','BOX APP 3 FASA'].includes(issue.field))return 'assets';
  if(['startDate','datePT','dateSTOP','numberPT','numberSTOP','makerName','makerTitle','supervisorTitle','party1Name','party1Title','party2Name','party2Title','spkFull','attachmentReference'].includes(issue.field))return 'surat';
  return 'source';
}
export function openIssues(work:WorkView) {return work.issues.filter(i=>!i.resolved&&i.severity!=='info');}
export function isSharedSetupIssue(issue:Issue) {return issue.field==='profile'||issue.field==='units'||issue.field.startsWith('template:');}
export function sharedSetupGroups(works:WorkView[]) {
  const groups=new Map<string,{key:string;ulp?:string;kind?:'pt'|'stop';messages:string[];count:number}>();
  for(const work of works) {
    const counted=new Set<string>();
    for(const issue of openIssues(work).filter(isSharedSetupIssue)) {
      const kind=issue.field.startsWith('template:')?issue.field.split(':')[1] as 'pt'|'stop':undefined;
      const templateId=kind?work.templateSelection?.[kind]??'default':'';
      const ulp=kind?undefined:String(work.raw.ulp),key=kind?'template:'+kind+':'+templateId:'ulp:'+ulp;
      const group=groups.get(key)??{key,ulp,kind,messages:[],count:0};
      if(!group.messages.includes(issue.message))group.messages.push(issue.message);
      if(!counted.has(key)){group.count++;counted.add(key);}
      groups.set(key,group);
    }
  }
  return [...groups.values()];
}
export function nextTask(work:WorkView) {
  const issues=openIssues(work),groups=new Set(issues.map(issueGroup));
  if(groups.has('surat'))return {label:'Lengkapi data surat',tab:'surat'};
  if(groups.has('assets'))return {label:'Periksa rincian aktiva',tab:'assets'};
  if(groups.has('source'))return {label:'Selesaikan catatan data',tab:'issues'};
  if(groups.has('setup'))return {label:'Atur profil / template',tab:'issues'};
  if(work.status==='submitted')return {label:'Menunggu persetujuan',tab:'surat'};
  if(work.status==='approved')return {label:'Siap dibuat PDF',tab:'surat'};
  return {label:'Siap diperiksa',tab:'surat'};
}
