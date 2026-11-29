import {test,expect} from '@playwright/test';
import * as XLSX from 'xlsx';

test('matching template shows only needed letter data and relevant assets, with explicit network and gardu choices',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');await expect(page.locator('.auth-form h2')).toBeVisible({timeout:15_000});
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA UJI UI');
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
  const headers={'X-Requested-With':'arus'},token=String(Date.now()),filename=`WO-fit-ui-${token}.xlsx`;
  const initial=await(await page.request.get('/api/workspace')).json(),p=initial.profiles.find((p:any)=>p.ulp==='CIREBON KOTA'),{id:profileId,version,...body}=p;
  expect((await page.request.put('/api/profiles/'+profileId,{headers,data:{...body,office:'KANTOR FIT UJI',code:'FIT-UJI',confirmed:true,unitsConfirmed:true,validFrom:'2026-01-01',validUntil:'2026-12-31',officials:[{role:'maker',name:'PEMBUAT FIT UI',title:'TL Teknik',validFrom:'2026-01-01',validUntil:'2026-12-31'}]}})).status()).toBe(200);
  const lines=['{{perusahaan}}','{{unit_induk}}','{{up3}} / ULP {{ulp}}','{{kantor}}','BERITA ACARA SESUAI DATA UJI','{{nomor_surat}}','{{tanggal_ba}}','{{aktiva}}','{{nama_pembuat}} / {{jabatan_pembuat}}'];
  const layout={format:'builtin',sourceName:'FORMAT FIT UI',sourceHash:'b'.repeat(64),warnings:[],rows:lines.map((text,i)=>({height:20,cells:[{id:'F'+i,text,x:0,width:1}]}))};
  const draftResponse=await page.request.post('/api/template-drafts',{headers,data:{kind:'pt',title:'FORMAT SESUAI DATA UI '+token,layout}});expect(draftResponse.status()).toBe(200);const draft=await draftResponse.json();
  expect((await page.request.get(`/api/template-drafts/${draft.id}/preview`)).status()).toBe(200);
  const activated=await page.request.post('/api/templates/pt/activate',{headers,data:{draftId:draft.id,proofHash:draft.hash,baseVersion:draft.baseVersion,confirmed:true}});expect(activated.status()).toBe(200);
  await page.reload();await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible({timeout:15_000});await page.getByRole('button',{name:'Buat dokumen',exact:true}).click();await page.getByLabel('Dokumen yang akan dibuat').selectOption('pt');
  const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['NO WO','ULP','TANGGAL BA PT','NOMOR BA PT','NAMA PEMBUAT','JABATAN PEMBUAT','JTR','JTM','TRAFO 100'],[`FIT-UI-${token}-A`,'CIREBON KOTA','2026-11-17',`FIT-${token}-A`,'PEMBUAT FIT UI','TL Teknik',.125,0,0],[`FIT-UI-${token}-B`,'CIREBON KOTA','2026-11-17',`FIT-${token}-B`,'PEMBUAT FIT UI','TL Teknik',0,.2,1]]),'WO');
  try {
    await page.locator('input[type=file]').setInputFiles({name:filename,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(b,{type:'buffer',bookType:'xlsx'})});await page.getByRole('button',{name:'Konfirmasi & impor',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.template-fit')).toContainText('0 jenis data perlu dilengkapi');
    await page.getByRole('checkbox',{name:`Pilih WO FIT-UI-${token}-A baris 2`,exact:true}).check();
    await expect(page.getByLabel('Template Pemasukan Tegangan',{exact:true})).toHaveValue((await activated.json()).id);
    await expect(page.getByRole('button',{name:'Terapkan template',exact:true})).toBeDisabled();
    await page.locator('.template-fit summary').click();await page.locator('.process-template-panel').screenshot({path:'../docs/screenshots/30-kecocokan-template-data.png'});
    await page.getByRole('button',{name:`Lengkapi WO FIT-UI-${token}-A baris 2`,exact:true}).click();await page.getByRole('button',{name:'Data surat',exact:true}).click();
    await expect(page.locator('.letter-data-row')).toHaveCount(4);await expect(page.getByLabel('Jabatan yang menyatakan pengoperasian',{exact:true})).toHaveCount(0);await expect(page.getByLabel('Nama pihak pertama',{exact:true})).toHaveCount(0);
    await expect(page.getByLabel('Nama pembuat',{exact:true})).toHaveValue('');
    await expect(page.locator('[data-field="makerName"]')).toContainText('Opsional');
    await page.getByRole('button',{name:'Aktiva',exact:true}).click();await expect(page.locator('.asset-row')).toHaveCount(1);await expect(page.getByLabel('Status SUTM',{exact:true})).toHaveCount(0);
    await page.getByLabel('Status SUTR',{exact:true}).selectOption('present');await expect(page.getByLabel('Volume SUTR',{exact:true})).toHaveValue('0.125');
    await page.getByRole('checkbox',{name:/Saya telah memeriksa daftar aktiva terpasang/}).check();await page.screenshot({path:'../docs/screenshots/31-aktiva-relevan.png',fullPage:true});
    await page.getByRole('button',{name:'Simpan perubahan',exact:true}).click();await expect(page.getByRole('button',{name:'Ajukan persetujuan',exact:true})).toBeVisible();
    await page.keyboard.press('Escape');await page.getByRole('button',{name:`Lengkapi WO FIT-UI-${token}-B baris 3`,exact:true}).click();await expect(page.getByRole('heading',{name:`WO FIT-UI-${token}-B`,exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Data surat',exact:true}).click();
    await page.getByLabel('Nama pembuat',{exact:true}).fill('PEMBUAT FIT UI');
    await page.getByRole('button',{name:'Aktiva',exact:true}).click();
    await page.getByLabel('Jenis jaringan untuk JTM',{exact:true}).selectOption('SKTM');await page.getByLabel('Jenis gardu untuk trafo',{exact:true}).selectOption('Gardu Cantol');await page.getByLabel('Volume Gardu Cantol',{exact:true}).fill('1');
    await expect(page.getByLabel('Volume SKTM',{exact:true})).toHaveValue('0.2');await expect(page.getByLabel('Kapasitas trafo Gardu Cantol 1',{exact:true})).toHaveValue('100');await expect(page.locator('.asset-row')).toHaveCount(2);
    await page.setViewportSize({width:390,height:844});await page.screenshot({path:'../docs/screenshots/32-aktiva-relevan-mobile.png',fullPage:true});await expect.poll(()=>page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole('checkbox',{name:/Saya telah memeriksa daftar aktiva terpasang/}).check();await page.getByRole('button',{name:'Simpan perubahan',exact:true}).click();await expect(page.getByRole('button',{name:'Ajukan persetujuan',exact:true})).toBeVisible();
    const workspace=await(await page.request.get('/api/workspace?mode=pt')).json(),works=workspace.records.filter((w:any)=>String(w.raw.wo).startsWith('FIT-UI-'+token));expect(works).toHaveLength(2);expect(works.every((w:any)=>w.status==='ready'&&w.assets.some((a:any)=>a.state==='unknown'))).toBe(true);expect(errors).toEqual([]);
  } finally {
    const workspace=await(await page.request.get('/api/workspace')).json();for(const batch of workspace.batches.filter((b:any)=>b.name===filename)){const plan=await(await page.request.post('/api/imports/delete-preview',{headers,data:{type:'batch',batchId:batch.id}})).json();expect((await page.request.delete('/api/imports/'+batch.id,{headers,data:{planHash:plan.planHash,confirmed:true}})).status()).toBe(200);}
  }
});
