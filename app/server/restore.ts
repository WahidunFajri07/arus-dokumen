import {existsSync,readdirSync,mkdirSync,cpSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
const source=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!existsSync(path.join(source,'backup.json'))||!existsSync(path.join(source,'arus.sqlite')))throw new Error('Gunakan: node server/restore.ts <folder-backup>');
const target=path.resolve(process.env.ARUS_DATA_DIR||'data');
if(existsSync(target)&&readdirSync(target).length)throw new Error('Tujuan pemulihan harus kosong. Hentikan aplikasi dan pilih ARUS_DATA_DIR kosong. File aktif tidak ditimpa.');
mkdirSync(target,{recursive:true});
for(const name of ['arus.sqlite','uploads','artifacts'])cpSync(path.join(source,name),path.join(target,name),{recursive:true});
const db=new DatabaseSync(path.join(target,'arus.sqlite'));
db.exec('BEGIN IMMEDIATE');
try {for(const table of ['uploads','artifacts'])for(const row of db.prepare(`SELECT id,path FROM ${table}`).all() as any[])db.prepare(`UPDATE ${table} SET path=? WHERE id=?`).run(path.join(target,table,path.basename(row.path)),row.id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
db.close();console.log(`Pemulihan selesai: ${target}. Akun, nomor surat, dan metadata dipertahankan.`);
