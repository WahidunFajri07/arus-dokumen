'use client';
import type {WorkView} from '../../shared/domain';
import {sharedSetupGroups} from '../../shared/workflow';
import type {MasterTarget} from './workflow';
export function SetupSummary({works,canSetup,setup}:{works:WorkView[];canSetup:boolean;setup:(target:MasterTarget)=>void}) {
  const groups=sharedSetupGroups(works);
  if(!groups.length)return null;
  return <section className="panel shared-setup-summary" aria-label="Pengaturan bersama"><h3>Pengaturan bersama</h3><p className="muted small">Selesaikan sekali untuk seluruh pekerjaan terdampak. Data surat yang kosong dapat dilengkapi sebelum penerbitan.</p><div className="shared-setup-grid">{groups.map(g=><article key={g.key}><strong>{g.ulp?'ULP '+g.ulp:g.kind==='pt'?'Template Pemasukan Tegangan':'Template BA STOP'}</strong><small>{g.count} pekerjaan terdampak</small><ul>{g.messages.map(m=><li key={m}>{m}</li>)}</ul>{canSetup?<button className="text-button" onClick={()=>setup(g.kind?{type:'template',kind:g.kind}:{type:'profile',ulp:g.ulp!})}>{g.kind?'Atur template':'Atur profil / satuan'}</button>:<small>Admin dapat melengkapi pengaturan ini.</small>}</article>)}</div></section>;
}
