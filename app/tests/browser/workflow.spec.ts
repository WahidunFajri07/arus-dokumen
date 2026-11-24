import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import * as XLSX from 'xlsx';
test('guided flow: companion import, targeted setup, asset review, approval and PDF download',async({page})=>{
  await page.goto('/');await expect(page.locator('.auth-form h2')).toBeVisible();
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');await page.getByRole('button',{name:'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Semua berawal/})).toBeVisible();
  const initial=await (await page.request.get('/api/workspace')).json();
  const {id:profileId,version,...draftProfile}=initial.profiles.find((p:any)=>p.ulp==='CIREBON KOTA');
  expect((await page.request.put('/api/profiles/'+profileId,{headers:{'X-Requested-With':'arus'},data:{...draftProfile,confirmed:false,officials:[]}})).status()).toBe(200);
  for(const template of initial.templates)expect((await page.request.put('/api/templates/'+template.kind,{headers:{'X-Requested-With':'arus'},data:{title:template.title,active:false}})).status()).toBe(200);
  const token=String(Date.now()),book=XLSX.read(readFileSync('../FORM_BA_STOP_DUMMY_10_BARIS.xlsx'),{type:'buffer'});
  for(const sheet of Object.values(book.Sheets))for(const [coordinate,cell] of Object.entries(sheet))if(!coordinate.startsWith('!')&&typeof cell.v==='string'){
    cell.v=cell.v.replace(/DUMMY-WO-2026-/g,`DUMMY-WO-${token}-`).replace(/\.BA.PT\//g,`.BA.PT-UJI${token}/`).replace(/\.BA.STOP\//g,`.BA.STOP-UJI${token}/`);delete cell.w;
  }
  await page.locator('input[type=file]').setInputFiles({name:`e2e-flow-${token}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'})});
  await expect(page.getByRole('checkbox',{name:/Sertakan isian dari DATA SURAT/})).toBeChecked();
  await page.getByRole('button',{name:'Konfirmasi & impor'}).click();await expect(page.getByText('10 kandidat',{exact:false})).toBeVisible();
  const batchId=await page.getByLabel('Batch data',{exact:true}).inputValue();
  await page.getByRole('checkbox',{name:`Pilih WO DUMMY-WO-${token}-001 baris 6`,exact:true}).check();
  await expect(page.getByRole('navigation',{name:'Langkah pembuatan dokumen'}).getByRole('button',{name:/Lengkapi isian/})).toHaveAttribute('aria-current','step');
  await page.getByRole('button',{name:'Atur profil / template',exact:true}).click();
  await page.getByRole('region',{name:'Daftar perbaikan'}).getByRole('button',{name:'Atur profil ULP CIREBON KOTA'}).first().click();
  await expect(page.getByRole('dialog',{name:'Profil ULP CIREBON KOTA',exact:true})).toBeVisible();
  await page.getByLabel('Nama kantor / tempat BA',{exact:true}).fill('KANTOR DUMMY UJI ALUR');
  await page.getByLabel('Kode ULP resmi',{exact:true}).fill('CIKO-UJI');
  await page.getByLabel('Berlaku sejak',{exact:true}).fill('2026-01-01');await page.getByLabel('Berlaku sampai',{exact:true}).fill('2026-12-31');
  const suggest=page.getByRole('button',{name:'Isi pejabat dari pekerjaan',exact:true});if(await suggest.isVisible())await suggest.click();
  await page.getByRole('checkbox',{name:/Satuan sumber sudah diperiksa/}).check();await page.getByRole('checkbox',{name:/Saya mengesahkan identitas/}).check();
  await page.getByRole('button',{name:'Simpan profil',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await page.getByRole('button',{name:'Kembali ke pekerjaan',exact:true}).click();
  // Active templates are shared configuration; configure missing templates through the guided link.
  for(let i=0;i<2;i++){
    const response=await page.request.get('/api/workspace');const ws=await response.json();if(ws.templates.every((t:any)=>t.active))break;
    await page.getByRole('button',{name:'Atur profil / template',exact:true}).click();
    await page.getByRole('region',{name:'Daftar perbaikan'}).getByRole('button',{name:/Atur template BA/}).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('checkbox',{name:/Saya mengesahkan format A4/}).check();await page.getByRole('button',{name:'Simpan versi baru',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await page.getByRole('button',{name:'Kembali ke pekerjaan',exact:true}).click();
  }
  await page.getByRole('button',{name:'Periksa semua aktiva terpilih',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Periksa aktiva pekerjaan terpilih',exact:true})).toBeVisible();
  await page.getByRole('checkbox',{name:/Saya telah memeriksa jenis, volume/}).check();
  await page.getByRole('button',{name:'Konfirmasi aktiva 1 pekerjaan',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await page.request.put('/api/admin/numbering',{headers:{'X-Requested-With':'arus'},data:{pt:'{seq}.BA.PT/ULP-{code}/{month}/{year}',stop:'{seq}.BA.STOP/ULP-{code}/{month}/{year}',width:3,confirmed:true}})).status()).toBe(200);
  await page.getByRole('button',{name:'Atur nomor surat',exact:true}).click();
  await expect(page.getByLabel('Cara penomoran',{exact:true})).toHaveValue('continue');
  await page.getByRole('button',{name:'Pratinjau penomoran',exact:true}).click();
  await page.getByRole('button',{name:'Terapkan usulan nomor',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Lanjut: periksa surat',exact:true}).click();
  await expect.poll(()=>page.locator('canvas').evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);
  await page.getByRole('button',{name:'Ajukan 1 pekerjaan',exact:true}).click();
  await page.getByRole('checkbox',{name:/Saya telah memeriksa isi surat untuk 1 pekerjaan/}).check();
  await page.getByRole('button',{name:'Setujui 1 pekerjaan',exact:true}).click();
  await page.getByRole('button',{name:'Lanjut: buat PDF',exact:true}).click();
  await page.getByRole('button',{name:'Buat 2 PDF',exact:true}).click();
  const download=page.getByRole('link',{name:'Unduh semua PDF (.zip)',exact:true});await expect(download).toBeVisible({timeout:20000});
  const response=await page.request.get((await download.getAttribute('href'))!);expect(response.status()).toBe(200);expect((await response.body()).subarray(0,2).toString()).toBe('PK');
  const jobId=(await download.getAttribute('href'))!.split('/')[3];
  await expect(page.getByRole('heading',{name:'Berita acara selesai dibuat.',exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Langkah pembuatan dokumen'})).toHaveCount(0);
  await page.screenshot({path:'../docs/screenshots/07-hasil-proses.png',fullPage:true});
  await page.reload();
  await expect(page.getByRole('heading',{name:'Berita acara selesai dibuat.',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Buat proses baru',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Mulai dengan data pekerjaan.',exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Langkah pembuatan dokumen'}).getByRole('button',{name:/Pilih data/})).toHaveAttribute('aria-current','step');
  await expect(page.locator('table.work-table')).toHaveCount(0);
  await page.getByRole('button',{name:'Riwayat dokumen',exact:true}).click();
  const historyButton=page.getByRole('button',{name:'Hapus riwayat '+jobId.slice(0,8),exact:true});
  await historyButton.click();
  await expect(page.getByRole('button',{name:'Hapus 1 riwayat',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Batal',exact:true}).click();await expect(historyButton).toBeVisible();
  await historyButton.click();await page.getByRole('checkbox',{name:/Hapus 1 proses ini dari riwayat saya/}).check();
  await page.screenshot({path:'../docs/screenshots/08-hapus-riwayat.png',fullPage:true});
  await page.getByRole('button',{name:'Hapus 1 riwayat',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(historyButton).toHaveCount(0);
  const personal=await (await page.request.get('/api/workspace')).json();expect(personal.jobs.some((j:any)=>j.id===jobId)).toBe(false);expect(personal.metrics.generatedPDFs).toBeGreaterThanOrEqual(2);
  expect((await page.request.get(`/api/jobs/${jobId}/download`)).status()).toBe(200);
  // Leave the published fixture intact and remove only unpublished rows from this test batch.
  const ws=await (await page.request.get('/api/workspace')).json();const ids=ws.records.filter((w:any)=>w.batchId===batchId&&w.raw.wo!==`DUMMY-WO-${token}-001`).map((w:any)=>w.id);
  if(ids.length){const plan=await (await page.request.post('/api/imports/delete-preview',{headers:{'X-Requested-With':'arus'},data:{type:'records',ids}})).json();const removed=await page.request.delete('/api/records',{headers:{'X-Requested-With':'arus'},data:{ids,planHash:plan.planHash,confirmed:true}});expect(removed.status()).toBe(200);}
});
