'use client';
import type {Profile,Official,WorkView} from '../../shared/domain';
import {Button} from './ui';
export function OfficialSuggestions({profile,works,onChange}:{profile:Profile;works:WorkView[];onChange:(p:Profile)=>void}) {
  const relevant=works.filter(w=>w.raw.ulp===profile.ulp),suggestions:Official[]=[];
  for(const work of relevant){const s=work.supplement;for(const [role,name,title,date] of [['maker',s.makerName,s.makerTitle,s.datePT],['party1',s.party1Name,s.party1Title,s.dateSTOP],['party2',s.party2Name,s.party2Title,s.dateSTOP]] as const){if(!name.trim()||!title.trim()||!date)continue;const existing=[...(profile.officials??[]),...suggestions];if(!existing.some(o=>o.role===role&&o.name===name&&o.title===title))suggestions.push({role,name,title,validFrom:profile.validFrom||date,validUntil:profile.validUntil||date});}}
  const dates=relevant.flatMap(w=>[w.supplement.datePT,w.supplement.dateSTOP]).filter(Boolean).sort();
  const outside=dates.length&&((profile.validFrom&&dates[0]<profile.validFrom)||(profile.validUntil&&dates.at(-1)!>profile.validUntil));
  return <>{outside&&<div className="callout warning"><p>Tanggal BA pekerjaan berada pada {dates[0]} sampai {dates.at(-1)}. Periksa periode berlaku profil dan penugasan agar sesuai tanggal kejadian.</p></div>}{suggestions.length>0&&<div className="callout"><div><strong>{suggestions.length} penandatangan sudah tercantum pada data pekerjaan.</strong><p>Gunakan sebagai isian awal, lalu periksa nama, jabatan, dan masa berlakunya sebelum menyimpan profil.</p><Button variant="secondary" onClick={()=>onChange({...profile,officials:[...(profile.officials??[]),...suggestions]})}>Isi pejabat dari pekerjaan</Button></div></div>}</>;
}
