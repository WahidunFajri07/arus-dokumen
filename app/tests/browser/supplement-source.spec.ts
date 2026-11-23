import {test,expect} from '@playwright/test';
import * as XLSX from 'xlsx';

test('letter data compares source, restores values and preserves corrected values on desktop and mobile',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');await expect(page.locator('.auth-form h2')).toBeVisible();
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA UJI UI');
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Semua berawal/})).toBeVisible();
  const token=String(Date.now()),wo='SURAT-UI-'+token,name='WO-surat-ui-'+token+'.xlsx';
  const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['NO WO','ULP','NAMA PELANGGAN','VENDOR','PEKERJAAN','TANGGAL BA PT','NOMOR BA PT'],[wo,'CIREBON KOTA','PELANGGAN SURAT UI','VENDOR UJI','PEKERJAAN UJI','03/02/2026','NO-BA-UJI']]),'DATA');
  try {
    await page.locator('input[type=file]').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(b,{type:'buffer',bookType:'xlsx'})});
    await page.getByRole('button',{name:'Konfirmasi & impor',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button',{name:`Lengkapi WO ${wo} baris 2`,exact:true}).click();
    await page.getByRole('button',{name:'Data surat',exact:true}).click();
    const row=page.locator('.letter-data-row[data-field="datePT"]');
    await expect(row.locator('.letter-data-original')).toContainText('03/02/2026');await expect(row.locator('.letter-data-original')).toContainText('Excel: DATA, F2');
    const input=page.getByLabel('Tanggal pemasukan tegangan',{exact:true});await expect(input).toHaveValue('2026-02-03');
    await input.fill('2026-02-04');await expect(row.locator('.letter-data-status')).toHaveText('Diubah');
    await page.getByRole('button',{name:'Gunakan nilai awal Tanggal pemasukan tegangan',exact:true}).click();await expect(input).toHaveValue('2026-02-03');await expect(row.locator('.letter-data-status')).toHaveCount(0);
    await input.fill('2026-02-04');await page.getByLabel('Catatan perubahan data surat (opsional)').fill('Tanggal diperiksa sesuai dokumen realisasi.');
    await page.screenshot({path:'../docs/screenshots/28-data-surat-sumber-koreksi.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});await row.scrollIntoViewIfNeeded();
    await page.screenshot({path:'../docs/screenshots/29-data-surat-sumber-koreksi-mobile.png',fullPage:true});
    await expect.poll(()=>page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole('button',{name:'Simpan perubahan',exact:true}).click();await expect(page.getByText('Perubahan tersimpan.',{exact:false})).toBeVisible();
    await page.keyboard.press('Escape');await page.getByRole('button',{name:`Lengkapi WO ${wo} baris 2`,exact:true}).click();await page.getByRole('button',{name:'Data surat',exact:true}).click();
    await expect(page.getByLabel('Tanggal pemasukan tegangan',{exact:true})).toHaveValue('2026-02-04');await expect(row.locator('.letter-data-original')).toContainText('03/02/2026');await expect(row.locator('.letter-data-status')).toHaveText('Diubah');
    const ws=await (await page.request.get('/api/workspace')).json(),work=ws.records.find((w:any)=>w.raw.wo===wo);expect(work.supplementSources.datePT.value).toBe('2026-02-03');expect(work.supplement.datePT).toBe('2026-02-04');expect(work.approval).toBeNull();expect(errors).toEqual([]);
  } finally {
    const ws=await (await page.request.get('/api/workspace')).json();for(const batch of ws.batches.filter((b:any)=>b.name===name)){
      const preview=await (await page.request.post('/api/imports/delete-preview',{headers:{'X-Requested-With':'arus'},data:{type:'batch',batchId:batch.id}})).json();expect((await page.request.delete('/api/imports/'+batch.id,{headers:{'X-Requested-With':'arus'},data:{planHash:preview.planHash,confirmed:true}})).status()).toBe(200);
    }
  }
});
