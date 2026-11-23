import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {sampleExcel,sampleWord,sampleProfiles} from '../server/master-samples.ts';
const dir=fileURLToPath(new URL('../../docs/contoh-master/',import.meta.url));mkdirSync(dir,{recursive:true});
for(const kind of ['pt','stop'] as const){writeFileSync(dir+`TEMPLATE_${kind.toUpperCase()}_DUMMY.xlsx`,sampleExcel(kind));writeFileSync(dir+`TEMPLATE_${kind.toUpperCase()}_DUMMY.docx`,await sampleWord(kind));}
writeFileSync(dir+'MASTER_PROFIL_PEJABAT_DUMMY.xlsx',sampleProfiles());
console.log('Lima contoh template/master dummy tersedia di docs/contoh-master.');
