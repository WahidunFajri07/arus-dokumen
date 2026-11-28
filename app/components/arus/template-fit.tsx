'use client';
import type {Kind,Mode,Template,WorkView} from '../../shared/domain';
import {assessTemplateFit} from '../../shared/template-fit';
export function TemplateFit({works,template,kind,mode}:{works:WorkView[];template:Template;kind:Kind;mode:Mode}) {
  if(!works.length)return null;
  const fits=works.map(w=>assessTemplateFit(w,w.profile,template,kind,mode));
  const fields=new Map<string,{label:string;available:number;master:number;missing:number;review:number;source:Set<string>}>();
  for(const fit of fits)for(const f of fit.fields){const row=fields.get(f.field)??{label:f.label,available:0,master:0,missing:0,review:0,source:new Set<string>()};if(f.status!=='optional')row[f.status]++;row.source.add(f.source);fields.set(f.field,row);}
  const missing=[...fields.values()].filter(f=>f.missing>0).length,master=[...fields.values()].filter(f=>f.master>0).length,review=[...fields.values()].filter(f=>f.review>0).length,unsupported=[...new Set(fits.flatMap(f=>f.unsupportedAssets))];
  return <div className="template-fit" aria-label={`Kecocokan ${kind==='pt'?'Pemasukan Tegangan':'STOP'}`}><strong>{template.title}</strong><p>{fits.length} pekerjaan · {missing} jenis data perlu dilengkapi · {master} dapat diambil dari master{review?` · ${review} perlu diperiksa`:''}</p>
    {!!unsupported.length&&<div className="callout warning"><p>Template ini belum menampung aktiva {unsupported.join(', ')}. Pilih format yang memuat jenis tersebut atau seluruh rincian aktiva.</p></div>}
    <details><summary>Lihat data yang dibutuhkan surat ini</summary><div className="table-scroll"><table><thead><tr><th>Data surat</th><th>Tersedia</th><th>Dari master</th><th>Perlu diisi</th><th>Perlu diperiksa</th></tr></thead><tbody>{[...fields].map(([key,f])=><tr key={key}><td>{f.label}<small className="block muted">{[...f.source].slice(0,2).join(' · ')}</small></td><td>{f.available}</td><td>{f.master}</td><td>{f.missing}</td><td>{f.review}</td></tr>)}</tbody></table></div></details><p className="small muted">Aktiva diperiksa sebagai daftar terpasang. Jenis yang tidak relevan tidak perlu dikonfirmasi satu per satu.</p>
  </div>;
}
