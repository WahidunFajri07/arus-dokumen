import {timeLabel,type Batch} from '../../shared/client';
import {correctionFieldLabel,correctionGuidance,duplicateWONote} from '../../shared/correction-guidance';
import {text,type Issue,type Mode,type WorkView} from '../../shared/domain';

export function correctionMessage(issue:Issue,work:WorkView) {
  if(issue.code==='V-05')return `WO ${text(work.raw.wo)} dipakai pada beberapa baris.`;
  if(issue.code==='V-07')return 'Status pekerjaan dari Excel perlu diperiksa.';
  const label=correctionFieldLabel(issue.field);
  return label===issue.field?issue.message:issue.message.replace(new RegExp(`\\b${issue.field}\\b`),label);
}

export function CorrectionDetails({work,issue,mode,batches,matches=[]}:{work:WorkView;issue:Issue;mode:Mode;batches:ReadonlyMap<string,Batch>;matches?:readonly WorkView[]}) {
  const {details,instruction}=correctionGuidance(work,issue,mode,batches.get(work.batchId)?.mapping);
  const compareWO=issue.code==='V-05'||(issue.code==='V-07'&&duplicateWONote.test(text(work.raw.energization)));
  const comparisons=compareWO?matches.filter(match=>match.id!==work.id):[];
  const workRow=(match:WorkView)=>{
    const batch=batches.get(match.batchId),column=batch?.mapping?.wo;
    const otherImport=match.batchId!==work.batchId;
    const sameSource=otherImport&&match.sourceHash===work.sourceHash&&match.sourceSheet===work.sourceSheet&&match.sourceRow===work.sourceRow;
    return <li key={match.id}>
      <span>{batch?.name&&`${batch.name} · `}{match.sourceSheet}, <strong>baris {match.sourceRow}</strong>{column&&` (${column}${match.sourceRow})`}</span>
      <span>{[text(match.raw.ulp),text(match.raw.description)||text(match.raw.customer)].filter(Boolean).join(' · ')}</span>
      {otherImport&&(sameSource||batch)&&<span>{sameSource?'Baris Excel yang sama, diimpor ulang':'Batch lain'}{batch&&` · ${timeLabel(batch.created)}`}</span>}
    </li>;
  };
  return <div className="correction-details">
    {details.length>0&&<dl>{details.map(({label,value})=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {compareWO&&(comparisons.length?<div className="correction-comparisons">
      <strong>Baris pembanding</strong>
      <ul>{comparisons.slice(0,4).map(workRow)}</ul>
      {comparisons.length>4&&<details><summary>Lihat {comparisons.length-4} baris pembanding lainnya</summary><ul>{comparisons.slice(4).map(workRow)}</ul></details>}
    </div>:<p>{issue.code==='V-05'?'Baris pembanding tidak tersedia dalam akses akun ini.':'Dalam daftar yang dapat diakses, WO ini muncul pada satu baris.'}</p>)}
    <p className="correction-instruction"><strong>Yang perlu dilakukan</strong> {instruction}</p>
  </div>;
}
