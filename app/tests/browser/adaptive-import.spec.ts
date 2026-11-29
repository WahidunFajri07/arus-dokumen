import {test,expect,type Page} from '@playwright/test';
import * as XLSX from 'xlsx';

async function cleanBatches(page:Page) {
  const workspace=await (await page.request.get('/api/workspace')).json();
  for(const batch of workspace.batches.filter((b:any)=>b.name.startsWith('WO-adaptif-'))) {
    const preview=await page.request.post('/api/imports/delete-preview',{headers:{'X-Requested-With':'arus'},data:{type:'batch',batchId:batch.id}}),plan=await preview.json();
    expect(preview.status()).toBe(200);
    const removed=await page.request.delete('/api/imports/'+batch.id,{headers:{'X-Requested-With':'arus'},data:{planHash:plan.planHash,confirmed:true}});
    expect(removed.status()).toBe(200);
  }
}

test('adaptive upload, saved reordered mapping, grouped setup and reviewed shared data on desktop and mobile',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');await expect(page.locator('.auth-form h2')).toBeVisible();
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA UJI UI');
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');
  await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
  await cleanBatches(page);
  const initial=await (await page.request.get('/api/workspace')).json(),profile=initial.profiles.find((p:any)=>p.ulp==='CIREBON KOTA');
  const {id,version,...profileData}=profile;
  try {
  expect((await page.request.put('/api/profiles/'+id,{headers:{'X-Requested-With':'arus'},data:{...profileData,confirmed:false}})).status()).toBe(200);
  await page.getByRole('button',{name:'Buat dokumen',exact:true}).click();
  await page.getByLabel('Dokumen yang akan dibuat').selectOption('pt');
  const token=String(Date.now()),headers=['WORK ORDER','UNIT ULP','CUSTOMER','PELAKSANA','URAIAN PEKERJAAN','KONTRAK SUMBER','TANGGAL BA'];
  const values=[[`UI-${token}-A`,'CIREBON KOTA','Pelanggan A','Vendor A','Pekerjaan A','KONTRAK-A','2026-11-17'],[`UI-${token}-B`,'CIREBON KOTA','Pelanggan B','Vendor B','Pekerjaan B','KONTRAK-B','2026-11-17']];
  const bytes=(order:number[])=>{const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['LAPORAN WO'],order.map(i=>headers[i]),...values.map(r=>order.map(i=>r[i]))]),'WO');return XLSX.write(b,{type:'buffer',bookType:'xlsx'});};
  await page.locator('input[type=file]').setInputFiles({name:`WO-adaptif-${token}.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes([0,1,2,3,4,5,6])});
  await expect(page.getByRole('dialog',{name:'Periksa sumber data'})).toBeVisible();
  await expect(page.getByLabel('Baris header terakhir',{exact:true})).toHaveValue('2');
  await page.getByLabel('Baris header terakhir',{exact:true}).fill('1');
  await expect(page.getByLabel('NO WO *',{exact:true})).toHaveValue('');
  await expect(page.getByRole('button',{name:'Konfirmasi & impor'})).toBeDisabled();
  await page.getByLabel('Baris header terakhir',{exact:true}).fill('2');
  await expect(page.getByLabel('NO WO *',{exact:true})).toHaveValue('A');
  const details=page.locator('details.import-advanced');if(await details.getAttribute('open')===null)await details.locator('summary').click();
  await page.getByLabel('Nomor SP/SPK lengkap',{exact:true}).selectOption('F');
  await page.getByRole('checkbox',{name:'Simpan pemetaan untuk unggahan berikutnya pada akun saya',exact:true}).check();
  await page.getByLabel('Nama format impor').fill('WO adaptif UI');
  await page.screenshot({path:'../docs/screenshots/24-pemetaan-adaptif.png',fullPage:true});
  await page.getByRole('button',{name:'Konfirmasi & impor',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByText('2 kandidat',{exact:false})).toBeVisible();
  await expect(page.locator('.shared-setup-summary')).toContainText('ULP CIREBON KOTA');
  await expect(page.locator('.shared-setup-summary').getByText('ULP CIREBON KOTA',{exact:true})).toHaveCount(1);
  await page.getByRole('button',{name:'Pilih semua hasil (2)',exact:true}).click();
  await page.getByRole('button',{name:'Isi data yang sama sekaligus',exact:true}).click();
  await expect(page.getByRole('checkbox',{name:/Lengkapi penandatangan dari master/})).toHaveCount(0);
  await expect(page.getByLabel('Tanggal BA Pemasukan',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Tanggal BA STOP',{exact:true})).toHaveCount(0);
  await page.getByLabel('Nama pembuat',{exact:true}).fill('PEMBUAT UJI UI');
  await page.getByRole('button',{name:'Periksa perubahan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'2 pekerjaan · 2 perubahan isian',exact:true})).toBeVisible();
  await page.screenshot({path:'../docs/screenshots/25-isian-bersama-pratinjau.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'../docs/screenshots/26-isian-bersama-mobile.png',fullPage:true});
  await expect.poll(()=>page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.getByRole('checkbox',{name:/Saya telah memeriksa perubahan/}).check();
  await page.getByRole('button',{name:'Terapkan ke 2 pekerjaan',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const workspace=await (await page.request.get('/api/workspace?mode=pt')).json(),works=workspace.records.filter((w:any)=>String(w.raw.wo).startsWith(`UI-${token}`));
  expect(works).toHaveLength(2);expect(works.every((w:any)=>w.supplement.datePT==='2026-11-17'&&w.supplement.makerName==='PEMBUAT UJI UI'&&w.supplement.spkFull.startsWith('KONTRAK-')&&!w.assetsConfirmed&&!w.approval)).toBe(true);
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('input[type=file]').setInputFiles({name:'WO-urutan-baru.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes([5,3,0,1,4,2,6])});
  await expect(page.getByText('Format tersimpan: WO adaptif UI',{exact:true})).toBeVisible();
  const advanced=page.locator('details.import-advanced');await advanced.locator('summary').click();
  await expect(page.getByLabel('NO WO *',{exact:true})).toHaveValue('C');await expect(page.getByLabel('Nomor SP/SPK lengkap',{exact:true})).toHaveValue('A');
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:'../docs/screenshots/27-format-tersimpan-mobile.png',fullPage:true});
  await expect.poll(()=>page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(errors).toEqual([]);
  } finally {
    await cleanBatches(page);
    expect((await page.request.put('/api/profiles/'+id,{headers:{'X-Requested-With':'arus'},data:profileData})).status()).toBe(200);
  }
});
