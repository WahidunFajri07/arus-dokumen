import {test,expect} from '@playwright/test';
import {openLegacyBatch,signInTestAdmin} from './workspace-fixture.ts';
import {cirebonTemplateWorkbook} from '../fixtures/workbooks.ts';

test('Cirebon XLSX applies mapping on upload and can update an older draft',async({page})=>{
 await signInTestAdmin(page);
 await page.getByRole('button',{name:'Template & master',exact:true}).click();
 const bytes=cirebonTemplateWorkbook();
 await page.getByRole('button',{name:'Tambah template',exact:true}).click();
 const upload=page.getByRole('dialog',{name:'Unggah template surat'});
 await upload.locator('input[type=file]').setInputFiles({name:'Formulir uji.xlsx',mimeType:'application/octet-stream',buffer:bytes});
 await expect(upload.getByLabel('Sheet template',{exact:true})).toHaveValue('Formulir');
 await upload.getByLabel('Area surat',{exact:true}).fill('A1:L55');
 await upload.getByRole('button',{name:'Baca area surat',exact:true}).click();
 await expect(upload.getByLabel('Isi J43',{exact:true})).toHaveValue('({{nama_pembuat}})');
 await expect(upload.getByText('Isian yang perlu dilengkapi')).toHaveCount(0);
 await upload.getByRole('button',{name:'Tutup',exact:true}).click();

 const headers={'X-Requested-With':'arus'};
 const inspected=await page.request.post('/api/master-files/inspect',{headers,multipart:{purpose:'template',file:{name:'Draf lama uji.xlsx',mimeType:'application/octet-stream',buffer:bytes}}});
 expect(inspected.ok()).toBe(true);
 const {uploadId}=await inspected.json();
 const raw=await page.request.post('/api/master-files/layout',{headers,data:{uploadId,sheet:'Formulir',range:'A57:M106',kind:'pt'}});
 expect(raw.ok()).toBe(true);
 const draft=await page.request.post('/api/template-drafts',{headers,data:{kind:'stop',title:'DRAF STOP LAMA UJI',layout:await raw.json()}});
 expect(draft.ok()).toBe(true);
 const {id}=await draft.json();
 await page.reload();
 await page.getByRole('button',{name:'Template & master',exact:true}).click();
 await page.locator('[data-upload-draft-id="'+id+'"]').getByRole('button',{name:'Edit',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Edit template surat',exact:true});
 await expect(editor.getByLabel('Isi C105',{exact:true})).toHaveValue('({{nama_pihak_pertama}})');
 await expect(editor.getByText('Isian yang perlu dilengkapi')).toHaveCount(0);
 await editor.getByRole('button',{name:'Simpan draf',exact:true}).click();
 await expect(editor).toHaveCount(0);
 const saved=await(await page.request.get('/api/template-drafts/'+id)).json();
 expect(saved.template.layout.rows.flatMap((row:any)=>row.cells).find((cell:any)=>cell.id==='F88').text).toBe('{{pelaksana}}');
});

test('master files: Excel and DOCX proof activation, protected profile comparison, and numbering choices',async({page})=>{
 test.setTimeout(120000);
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await signInTestAdmin(page);
 await page.getByRole('button',{name:'Template & master',exact:true}).click();
 for(const [kind,format] of [['pt','excel'],['stop','docx']] as const){
  const response=await page.request.get(`/api/master-files/example?format=${format}&kind=${kind}`);expect(response.status()).toBe(200);const bytes=await response.body();
  await page.getByRole('button',{name:'Tambah template',exact:true}).click();let modal=page.getByRole('dialog',{name:'Unggah template surat',exact:true});await modal.getByLabel('Jenis template',{exact:true}).selectOption(kind);
  await modal.locator('input[type=file]').setInputFiles({name:`template-${kind}.${format==='excel'?'xlsx':'docx'}`,mimeType:'application/octet-stream',buffer:bytes});
  if(format==='excel'){await expect(modal.getByLabel('Sheet template',{exact:true})).toBeVisible();await modal.getByRole('button',{name:'Baca area surat',exact:true}).click();}
  await expect(modal.locator('.master-cell-editor')).toBeVisible();
  // Closing immediately after parsing must retain a visible inactive card, without an extra save/preview action.
  await modal.getByRole('button',{name:'Tutup',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  const summaries=await(await page.request.get('/api/template-drafts')).json(),pending=summaries.find((d:any)=>d.sourceName===`template-${kind}.${format==='excel'?'xlsx':'docx'}`&&!d.publishedTemplateId);expect(pending).toBeTruthy();
  const pendingCard=page.locator(`[data-upload-draft-id="${pending.id}"]`);await expect(pendingCard).toBeVisible();await expect(pendingCard.getByText('Nonaktif',{exact:true})).toBeVisible();await expect(pendingCard.getByRole('button',{name:'Aktifkan',exact:true})).toBeEnabled();await expect(page.locator(`.template-draft-panel [data-draft-id="${pending.id}"]`)).toHaveCount(0);
  const pendingWorkspace=await(await page.request.get('/api/workspace')).json();expect(pendingWorkspace.templateOptions.some((t:any)=>t.id===pending.templateId)).toBe(false);
  if(format==='excel')await pendingCard.screenshot({path:'../docs/screenshots/18-kartu-unggahan-nonaktif.png'});
  await pendingCard.getByRole('button',{name:'Aktifkan',exact:true}).click();modal=page.getByRole('dialog',{name:'Edit template surat',exact:true});await expect.poll(()=>modal.getByLabel('PDF dummy template',{exact:true}).evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);
  await expect(modal.getByRole('button',{name:'Aktifkan versi baru',exact:true})).toBeDisabled();await modal.getByRole('checkbox',{name:/Saya telah memeriksa isi, isian dinamis/}).check();
  if(format==='docx')await page.screenshot({path:'../docs/screenshots/09-template-word.png',fullPage:true});
  await modal.getByRole('button',{name:'Aktifkan versi baru',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  const ws=await(await page.request.get('/api/workspace')).json();expect(ws.templates.find((t:any)=>t.kind===kind).layout.format).toBe(format==='excel'?'excel':'docx');
  await expect(pendingCard).toHaveCount(0);const publishedCard=page.locator(`[data-template-id="${pending.templateId}"]`);await expect(publishedCard).toHaveCount(1);await expect(publishedCard.getByRole('button',{name:'Nonaktifkan',exact:true})).toBeVisible();
  if(format==='excel'){await publishedCard.getByRole('button',{name:'Nonaktifkan',exact:true}).click();let status=page.getByRole('dialog',{name:'Nonaktifkan template?',exact:true});await status.getByRole('checkbox').check();await status.getByRole('button',{name:'Nonaktifkan template',exact:true}).click();await expect(publishedCard.getByRole('button',{name:'Aktifkan',exact:true})).toBeVisible();await publishedCard.getByRole('button',{name:'Aktifkan',exact:true}).click();status=page.getByRole('dialog',{name:'Aktifkan template?',exact:true});await status.getByRole('checkbox').check();await status.getByRole('button',{name:'Aktifkan template',exact:true}).click();await expect(publishedCard.getByRole('button',{name:'Nonaktifkan',exact:true})).toBeVisible();}

 }
 const original=await(await page.request.get('/api/templates/pt')).json();
 const card=page.locator(`[data-template-id="${original.id}"]`);
 await card.getByRole('button',{name:'Pratinjau',exact:true}).click();let modal=page.getByRole('dialog',{name:'Pratinjau template',exact:true});await expect.poll(()=>modal.getByLabel('PDF dummy template',{exact:true}).evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);await modal.getByRole('button',{name:'Tutup',exact:true}).click();
 const title='TEMPLATE CRUD UI '+Date.now();
 await card.getByRole('button',{name:'Edit',exact:true}).click();modal=page.getByRole('dialog',{name:'Edit template surat',exact:true});await expect(modal.locator('.master-cell-editor')).toBeVisible();await modal.getByLabel('Nama template',{exact:true}).fill(title);const firstCell=modal.locator('.master-cell textarea').first();await firstCell.fill((await firstCell.inputValue())+' - UJI EDIT CRUD');await modal.getByRole('button',{name:'Simpan draf',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
 expect((await(await page.request.get('/api/templates/pt')).json()).version).toBe(original.version);
 let draftRow=page.locator('.template-draft-panel tbody tr').filter({hasText:title});await expect(draftRow).toBeVisible();const draftId=await draftRow.getAttribute('data-draft-id');
 await draftRow.getByRole('button',{name:'Edit draf '+title,exact:true}).click();modal=page.getByRole('dialog',{name:'Edit template surat',exact:true});await expect(modal.locator('.master-cell textarea').first()).toHaveValue(/UJI EDIT CRUD/);await modal.getByRole('button',{name:'Pratinjau dengan data dummy',exact:true}).click();await expect.poll(()=>modal.getByLabel('PDF dummy template',{exact:true}).evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);await modal.getByRole('checkbox',{name:/Saya telah memeriksa isi, isian dinamis/}).check();await modal.getByRole('button',{name:'Aktifkan versi baru',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
 const activated=await(await page.request.get('/api/templates/pt')).json();expect(activated.title).toBe(title);expect(activated.version).toBe(original.version+1);
 draftRow=page.locator(`[data-draft-id="${draftId}"]`);await draftRow.getByRole('button',{name:'Hapus draf '+title,exact:true}).click();modal=page.getByRole('dialog',{name:'Hapus draf template?',exact:true});await expect(modal.getByRole('button',{name:'Hapus draf',exact:true})).toBeDisabled();await modal.getByRole('button',{name:'Batal',exact:true}).click();await expect(draftRow).toBeVisible();await draftRow.getByRole('button',{name:'Hapus draf '+title,exact:true}).click();modal=page.getByRole('dialog',{name:'Hapus draf template?',exact:true});await modal.getByRole('checkbox').check();await modal.getByRole('button',{name:'Hapus draf',exact:true}).click();await expect(draftRow).toHaveCount(0);await expect(page.getByText('Draf berhasil dihapus. Template aktif tetap tersedia.',{exact:true})).toBeVisible();expect((await(await page.request.get('/api/templates/pt')).json()).active).toBe(true);
 await card.getByRole('button',{name:'Hapus template BA Pemasukan Tegangan',exact:true}).click();modal=page.getByRole('dialog',{name:'Hapus template?',exact:true});await modal.getByRole('button',{name:'Batal',exact:true}).click();await expect(card.getByRole('button',{name:'Edit',exact:true})).toBeVisible();await card.getByRole('button',{name:'Hapus template BA Pemasukan Tegangan',exact:true}).click();modal=page.getByRole('dialog',{name:'Hapus template?',exact:true});await expect(modal.getByRole('button',{name:'Hapus template',exact:true})).toBeDisabled();await modal.getByRole('checkbox').check();await page.screenshot({path:'../docs/screenshots/12-hapus-template.png',fullPage:true});await modal.getByRole('button',{name:'Hapus template',exact:true}).click();await expect(card).toHaveCount(0);expect((await page.request.get('/api/template-library/'+original.id)).status()).toBe(404);
 // Create a replacement through the same public flow so later browser tests retain both BA types.
 await page.getByRole('button',{name:'Tambah template',exact:true}).click();modal=page.getByRole('dialog',{name:'Unggah template surat',exact:true});const replacement=await page.request.get('/api/master-files/example?format=excel&kind=pt');await modal.locator('input[type=file]').setInputFiles({name:'template-pt-pengganti.xlsx',mimeType:'application/octet-stream',buffer:await replacement.body()});await modal.getByRole('button',{name:'Baca area surat',exact:true}).click();await modal.getByRole('button',{name:'Pratinjau dengan data dummy',exact:true}).click();await expect.poll(()=>modal.getByLabel('PDF dummy template',{exact:true}).evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);await modal.getByRole('checkbox',{name:/Saya telah memeriksa isi, isian dinamis/}).check();await modal.getByRole('button',{name:'Aktifkan versi baru',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
 if(await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).isVisible())await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).click();
 await page.getByRole('button',{name:'Master profil ULP',exact:true}).click();const before=await(await page.request.get('/api/workspace')).json(),old=before.profiles.find((p:any)=>p.ulp==='CIREBON KOTA');
 const source=await page.request.get('/api/master-files/example?format=profiles');await page.getByRole('button',{name:'Impor profil dari file',exact:true}).click();const importDialog=page.getByRole('dialog',{name:'Impor profil dari file',exact:true});
 await importDialog.locator('input[type=file]').setInputFiles({name:'PROFIL-DUMMY.xlsx',mimeType:'application/octet-stream',buffer:await source.body()});await expect(importDialog.getByLabel('Terapkan ke ULP',{exact:true})).toBeVisible();
 if(old.office)await expect(importDialog.getByRole('checkbox',{name:'Terapkan Kantor / tempat BA',exact:true})).not.toBeChecked();else await expect(importDialog.getByRole('checkbox',{name:'Terapkan Kantor / tempat BA',exact:true})).toBeChecked();
 await importDialog.getByRole('checkbox',{name:'Terapkan Kantor / tempat BA',exact:true}).check();await page.screenshot({path:'../docs/screenshots/10-impor-profil.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await page.screenshot({path:'../docs/screenshots/11-impor-profil-mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1000});
 await importDialog.getByRole('button',{name:'Periksa di formulir profil',exact:true}).click();await expect(page.getByRole('dialog',{name:'Profil ULP CIREBON KOTA',exact:true})).toBeVisible();await expect(page.getByLabel('Nama kantor / tempat BA',{exact:true})).toHaveValue('KANTOR DUMMY');await expect(page.getByRole('checkbox',{name:/Saya mengesahkan identitas/})).not.toBeChecked();await page.keyboard.press('Escape');
 const after=await(await page.request.get('/api/workspace')).json();expect(after.profiles.find((p:any)=>p.id===old.id)).toEqual(old);
 await openLegacyBatch(page);
 await page.getByRole('checkbox',{name:'Pilih WO 260001 baris 6',exact:true}).check();await page.getByRole('button',{name:'Atur nomor surat',exact:true}).click();await expect(page.getByLabel('Cara penomoran',{exact:true})).toHaveValue('continue');await page.getByLabel('Cara penomoran',{exact:true}).selectOption('manual');await expect(page.getByLabel('Nomor urut awal PT',{exact:true})).toBeVisible();await page.getByLabel('Cara penomoran',{exact:true}).selectOption('excel');await expect(page.getByLabel('Nomor urut awal PT',{exact:true})).toHaveCount(0);await page.keyboard.press('Escape');
 expect(errors).toEqual([]);
});
