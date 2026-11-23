import {copyFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
mkdirSync(new URL('../public/',import.meta.url),{recursive:true});
copyFileSync(new URL('../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url),new URL('../public/pdf.worker.min.mjs',import.meta.url));
copyFileSync(new URL('../node_modules/pdfjs-dist/LICENSE',import.meta.url),new URL('../public/pdfjs-LICENSE',import.meta.url));
console.log('Renderer PDF siap.');
