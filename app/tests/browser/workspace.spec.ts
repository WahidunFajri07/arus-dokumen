import {test,expect} from '@playwright/test';
import {legacyWorkWorkbook} from '../fixtures/workbooks.ts';
import {legacyBatchName,openLegacyBatch,signInTestAdmin} from './workspace-fixture.ts';

test('mobile navigation stays at the bottom when the on-screen keyboard opens',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await signInTestAdmin(page);
  const navigation=page.locator('.bottom-navigation');
  await navigation.getByRole('button',{name:'Lainnya',exact:true}).click();
  await page.getByRole('dialog',{name:'Lainnya',exact:true}).getByRole('button',{name:'Pengaturan',exact:true}).click();
  await expect(page.getByRole('banner').getByText('arus.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Pengaturan',exact:true})).toBeVisible();
  const field=page.getByLabel('Masa simpan file (hari)',{exact:true});
  await field.focus();
  await expect(navigation).toBeVisible();

  // Some browsers shrink the layout viewport as the keyboard animates.
  await page.setViewportSize({width:390,height:810});
  await expect.poll(()=>navigation.evaluate(element=>Math.round(element.getBoundingClientRect().bottom))).toBe(844);
  await page.setViewportSize({width:390,height:520});
  await expect(navigation).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  await expect(navigation).toBeVisible();
  await expect(field).toBeFocused();

  // Safari can shrink only the visual viewport.
  await page.evaluate(()=>{
    const viewport=window.visualViewport!;
    Object.defineProperty(viewport,'height',{configurable:true,value:520});
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect(navigation).toBeHidden();
  await page.evaluate(()=>{
    const viewport=window.visualViewport!;
    Reflect.deleteProperty(viewport,'height');
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect(navigation).toBeVisible();
});

test('login opens navigation while workspace data loads and offers retry on failure',async({page})=>{
  let finishRequest!:()=>void;
  const pending=new Promise<void>(resolve=>{finishRequest=resolve;});
  await page.route('**/api/workspace?mode=*',async route=>{
    await pending;
    await route.fulfill({status:503,json:{error:'Workspace belum tersedia.'}});
  },{times:1});
  try{
    await signInTestAdmin(page,false);
    await expect(page.getByRole('button',{name:'Ikhtisar',exact:true})).toBeVisible();
    await expect(page.getByText('Memuat data ruang kerja…',{exact:true})).toBeVisible();
  }finally{finishRequest();}
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Workspace belum tersedia.');
  await page.getByRole('button',{name:'Coba lagi',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
});

test('workspace: login, Excel, PDF preview, validation, mapping, navigation, and mobile',async({page})=> {
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await signInTestAdmin(page);
  await openLegacyBatch(page);
  await page.getByRole('checkbox',{name:'Pilih WO 260001 baris 6',exact:true}).check();
  await page.getByRole('button',{name:'Lanjut: periksa surat',exact:true}).click();
  await expect.poll(()=>page.locator('canvas').evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);
  if(await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).isVisible())await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).click();
  await page.screenshot({path:'../docs/screenshots/06-periksa-surat.png',fullPage:true});
  await page.getByRole('button',{name:'Kembali: lengkapi isian',exact:true}).click();
  await page.screenshot({path:'../docs/screenshots/02-unggah-validasi-desktop.png',fullPage:true});
  await page.locator('input[type=file]').setInputFiles({name:'pemetaan-uji.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:legacyWorkWorkbook()});
  await expect(page.getByRole('dialog',{name:'Periksa sumber data'})).toBeVisible();
  await expect(page.getByLabel('Sheet sumber',{exact:true})).toHaveValue('Sheet1 (2)');
  await page.getByLabel('Tampilkan sheet tersembunyi').check();
  await page.getByLabel('Sheet sumber',{exact:true}).selectOption('Sheet1');
  await expect(page.getByRole('button',{name:'Konfirmasi & impor'})).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByLabel('Cari pekerjaan').fill('260037');
  await expect(page.locator('table.work-table tbody tr')).toHaveCount(2);
  await page.getByRole('button',{name:'Lengkapi WO 260037 baris 38',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button',{name:'Aktiva',exact:true}).click();
  await page.getByLabel('Status SUTR',{exact:true}).selectOption('present');
  await page.getByRole('button',{name:'Simpan perubahan',exact:true}).click();
  await expect(page.getByText('Perubahan tersimpan.',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).click();
  await page.getByRole('button',{name:/Validasi \(/}).click();
  await expect(page.getByText(/WO 260037 dipakai/)).toBeVisible();
  await page.screenshot({path:'../docs/screenshots/03-detail-validasi.png',fullPage:true});
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button',{name:'Ikhtisar',exact:true}).click();
  await expect(page.locator('.stat-card').filter({hasText:'Catatan pada sumber'}).locator(':scope > strong')).toHaveText('22');
  await page.screenshot({path:'../docs/screenshots/01-ikhtisar-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Template & master',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Template & master',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Master profil ULP',exact:true}).click();
  await expect(page.locator('.profile-master-panel tbody tr')).toHaveCount(5);
  await page.locator('.profile-master-panel').getByRole('button',{name:'Kelola',exact:true}).first().click();
  await expect(page.getByRole('dialog',{name:/Profil ULP/}).getByLabel('Nama kantor / tempat BA',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Riwayat dokumen',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Proses penerbitan',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Pengaturan',exact:true}).click();
  await page.getByRole('button',{name:'Pengguna & akses',exact:true}).click();
  await expect(page.getByRole('cell',{name:'ui@arus.test',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ikhtisar',exact:true}).click();
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.screenshot({path:'../docs/screenshots/04-ikhtisar-mobile.png',fullPage:true});
  const navigation=page.getByRole('navigation',{name:'Navigasi utama'});
  const menu=navigation.getByRole('button',{name:'Lainnya',exact:true});
  await expect(navigation.getByRole('button',{name:'Ikhtisar',exact:true})).toHaveAttribute('aria-current','page');
  await menu.focus();
  await page.keyboard.press('Enter');
  const more=page.getByRole('dialog',{name:'Lainnya'});
  const close=more.getByRole('button',{name:'Tutup dialog'});
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(more.getByRole('button',{name:'Pengaturan',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(more).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded','false');
  await navigation.getByRole('button',{name:'Buat BA',exact:true}).click();
  await page.locator('.workflow-batches button').filter({hasText:legacyBatchName}).click();
  await page.getByLabel('Cari pekerjaan').fill('260037');
  await expect(page.locator('table.work-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.work-mobile-status').first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.getByRole('checkbox',{name:'Pilih WO 260037 baris 38',exact:true}).check();
  await page.getByRole('button',{name:'Lanjut: periksa surat',exact:true}).click();
  const stepper=page.getByRole('navigation',{name:'Langkah pembuatan dokumen'});
  await expect(stepper.getByRole('button',{name:/Periksa surat/})).toHaveAttribute('aria-current','step');
  await page.getByRole('button',{name:'BA STOP',exact:true}).click();
  await navigation.getByRole('button',{name:'Riwayat',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Riwayat dokumen/})).toBeVisible();
  await page.goBack();
  await expect(navigation.getByRole('button',{name:'Buat BA',exact:true})).toHaveAttribute('aria-current','page');
  await expect(stepper.getByRole('button',{name:/Periksa surat/})).toHaveAttribute('aria-current','step');
  await expect(page.getByLabel('Pekerjaan yang diperiksa')).toHaveValue(/.+/);
  await expect(page.getByRole('button',{name:'BA STOP',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.goForward();
  await expect(navigation.getByRole('button',{name:'Riwayat',exact:true})).toHaveAttribute('aria-current','page');
  await page.reload();
  await expect(navigation.getByRole('button',{name:'Riwayat',exact:true})).toHaveAttribute('aria-current','page');
  expect(errors).toEqual([]);
});

test('correction guidance shows the Excel cell and a duplicate outside the selection',async({page})=>{
  await signInTestAdmin(page);
  await openLegacyBatch(page);
  const table=page.locator('.work-table');
  await expect(table.locator('thead th').nth(1)).toHaveText('No. data');
  await expect(table.getByRole('columnheader',{name:'NO. WO',exact:true})).toBeVisible();
  await expect(table.getByRole('row').filter({has:page.getByRole('checkbox',{name:'Pilih WO 260001 baris 6',exact:true})}).locator('td').nth(1)).toHaveText('1');
  await page.getByLabel('Cari pekerjaan').fill('260037');
  await expect(table.locator('tbody td.work-data-number')).toHaveText(['33','34']);
  await page.getByRole('checkbox',{name:'Pilih WO 260037 baris 38',exact:true}).check();
  await page.getByRole('button',{name:/Periksa catatan/}).click();
  const corrections=page.getByRole('region',{name:'Daftar perbaikan'});
  await expect(corrections.getByRole('list',{name:'Pekerjaan yang perlu diperbaiki'}).locator('article')).toHaveCount(1);
  await expect(corrections.getByText('NO WO · K38',{exact:true})).toBeVisible();
  await expect(corrections.locator('.correction-comparisons')).toContainText('baris 39');
  await expect(corrections.locator('.correction-comparisons')).toContainText('K39');
  await expect(corrections.locator('.correction-instruction')).toContainText('BA terpisah');
  await page.setViewportSize({width:390,height:844});
  await expect(table.getByText('No. data 33',{exact:true})).toBeVisible();
  await expect(table.getByText('No. data 34',{exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await corrections.getByRole('button',{name:/Buka validasi/}).click();
  const editor=page.getByRole('dialog');
  await expect(editor.locator('.correction-comparisons')).toContainText('baris 39');
  await expect(editor.getByText('NO WO · K38',{exact:true})).toBeVisible();
  await expect.poll(()=>editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});

test('bulk selection preserves other pages and filters, and review follows the selected letter type',async({page})=>{
  await signInTestAdmin(page);
  await openLegacyBatch(page);
  const status=page.locator('.work-selection-status');
  const footer=page.locator('.selection-footer');
  const next=footer.getByRole('button',{name:'Lanjut: periksa surat',exact:true});
  const pageCheckbox=page.getByRole('checkbox',{name:'Pilih semua pada halaman',exact:true});
  await expect(next).toBeDisabled();
  await expect(next).toHaveCSS('background-color','rgb(238, 241, 237)');
  await page.getByRole('checkbox',{name:'Pilih WO 260001 baris 6',exact:true}).check();
  await expect(pageCheckbox).toHaveJSProperty('indeterminate',true);
  await page.getByRole('button',{name:'Halaman tabel berikutnya',exact:true}).click();
  await pageCheckbox.check();
  await expect(footer).toContainText('11 pekerjaan dipilih');
  await expect(next).toHaveCSS('background-color','rgb(34, 106, 84)');

  const search=page.getByLabel('Cari pekerjaan',{exact:true});
  await search.fill(' 260037 ');
  await expect(status).toContainText('0 dari 2 hasil dipilih');
  await expect(status).toContainText('11 pilihan di luar hasil filter');
  await page.getByRole('button',{name:'Pilih semua hasil (2)',exact:true}).click();
  await expect(pageCheckbox).toBeChecked();
  await expect(footer).toContainText('13 pekerjaan dipilih');
  const remove=footer.getByRole('button',{name:'Hapus terpilih',exact:true});
  await expect(remove).toHaveCSS('color','rgb(155, 61, 53)');
  await remove.click();
  const confirmation=page.getByRole('dialog',{name:'Hapus pekerjaan terpilih?'});
  await expect(confirmation.getByRole('button',{name:'Hapus 13 pekerjaan'})).toBeDisabled();
  await confirmation.getByRole('button',{name:'Batal',exact:true}).click();
  await page.getByRole('button',{name:'Lepas pilihan hasil (2)',exact:true}).click();
  await expect(footer).toContainText('11 pekerjaan dipilih');

  await search.clear();
  await page.getByRole('button',{name:'Pilih semua hasil (346)',exact:true}).click();
  await expect(status).toContainText('346 dari 346 hasil dipilih');
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button',{name:'Kosongkan pilihan',exact:true}).click();
  await expect(next).toBeDisabled();

  for(const [mode,unusedNumber] of [['pt','Nomor BA STOP'],['stop','Nomor pemasukan tegangan']] as const){
    await page.getByRole('navigation',{name:'Langkah pembuatan dokumen'}).getByRole('button',{name:/Pilih data/}).click();
    await page.getByLabel('Dokumen yang akan dibuat',{exact:true}).selectOption(mode);
    await page.locator('.workflow-batches button').filter({hasText:legacyBatchName}).click();
    await page.getByRole('checkbox',{name:'Pilih WO 260001 baris 6',exact:true}).check();
    await next.click();
    await expect(page.getByRole('group',{name:'Jenis surat untuk pratinjau'})).toHaveCount(0);
    await expect(page.getByRole('link',{name:'Buka PDF di tab baru',exact:true})).toHaveAttribute('href',new RegExp(`kind=${mode}$`));
    await expect(page.locator('.workflow-proof-summary').getByText(unusedNumber,{exact:true})).toHaveCount(0);
  }
});

test('account avatar toggles the profile dropdown and signs out on desktop and mobile',async({page})=>{
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    await signInTestAdmin(page);
    const topbar=page.getByRole('banner');
    const mobile=width===390;
    const topbarLabel=topbar.getByText(mobile?'arus.':'Ikhtisar',{exact:true});
    await expect(topbarLabel).toBeVisible();
    await expect(topbar.getByText(mobile?'Ikhtisar':'arus.',{exact:true})).toBeHidden();
    const avatar=page.getByRole('button',{name:'Profil akun',exact:true});
    const profile=page.getByRole('group',{name:'Profil akun'});
    const logout=profile.getByRole('button',{name:'Keluar akun',exact:true});
    await expect(avatar).toHaveAttribute('aria-expanded','false');
    await avatar.focus();
    await page.keyboard.press('Enter');
    await expect(avatar).toHaveAttribute('aria-expanded','true');
    await expect(profile.getByText('ui@arus.test',{exact:true})).toBeVisible();
    await expect(profile.getByText('Administrator',{exact:true})).toBeVisible();
    const avatarBounds=(await avatar.boundingBox())!;
    const profileBounds=(await profile.boundingBox())!;
    expect(profileBounds.y).toBeGreaterThanOrEqual(avatarBounds.y+avatarBounds.height);
    expect(profileBounds.x).toBeGreaterThanOrEqual(0);
    expect(profileBounds.x+profileBounds.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Tab');
    await expect(logout).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(profile).toBeHidden();
    await expect(avatar).toBeFocused();
    await avatar.click();
    await expect(profile).toBeVisible();
    await avatar.click();
    await expect(profile).toBeHidden();
    await avatar.click();
    await topbarLabel.click();
    await expect(profile).toBeHidden();
    await avatar.click();
    await logout.click();
    await expect(page.getByRole('button',{name:'Masuk workspace',exact:true})).toBeVisible();
    expect((await page.request.get('/api/workspace')).status()).toBe(401);
    expect((await page.context().cookies()).some(cookie=>cookie.name==='arus_session')).toBe(false);
    await page.reload();
    await expect(page.getByRole('button',{name:'Masuk workspace',exact:true})).toBeVisible();
  }
});

test('sign-in password can be shown and hidden without submitting the form',async({page})=>{
  await signInTestAdmin(page);
  expect((await page.request.post('/api/auth/logout',{headers:{'X-Requested-With':'arus'}})).status()).toBe(200);
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Masuk workspace',exact:true})).toBeVisible();

  const password=page.getByLabel('Kata sandi',{exact:true});
  await expect(password).toHaveAttribute('type','password');
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');
  await password.fill('ui-test-password-long');
  let loginRequests=0;
  page.on('request',request=>{
    if(new URL(request.url()).pathname==='/api/auth/login')loginRequests++;
  });
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900});
    await page.getByRole('button',{name:'Tampilkan kata sandi',exact:true}).click();
    await expect(password).toHaveAttribute('type','text');
    await expect(password).toHaveValue('ui-test-password-long');
    await expect(page.getByRole('button',{name:'Sembunyikan kata sandi',exact:true})).toBeFocused();
    await page.keyboard.press('Space');
    await expect(password).toHaveAttribute('type','password');
    await expect(password).toHaveValue('ui-test-password-long');
  }
  expect(loginRequests).toBe(0);
  await page.getByRole('button',{name:'Tampilkan kata sandi',exact:true}).click();
  await page.getByRole('button',{name:'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
  expect(loginRequests).toBe(1);
});
