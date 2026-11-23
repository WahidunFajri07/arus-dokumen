import {chromium,expect} from '@playwright/test';
import {existsSync} from 'node:fs';
const base=process.env.ARUS_SMOKE_URL||'http://127.0.0.1:5176';
const browser=await chromium.launch({headless:true,channel:existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')?'msedge':undefined});
try {
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await expect(page.locator('.auth-form h2')).toBeVisible();
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA BUILD UJI');
  await page.getByLabel('Email',{exact:true}).fill('build@arus.test');
  await page.getByLabel('Kata sandi',{exact:true}).fill('build-smoke-password-long');
  await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Semua berawal/})).toBeVisible();
  if(await page.getByRole('button',{name:'Coba dengan file contoh',exact:false}).isVisible())await page.getByRole('button',{name:'Coba dengan file contoh',exact:false}).click();
  else await page.getByRole('button',{name:'Unggah & generate',exact:false}).click();
  await expect(page.getByText('346 kandidat',{exact:false})).toBeVisible();
  await expect.poll(()=>page.locator('canvas').evaluate(c=>c.width)).toBeGreaterThan(600);
  expect(errors).toEqual([]);
  console.log(JSON.stringify({productionBuild:true,gateway:true,authenticatedAPI:true,candidates:346,pdfCanvas:true,browserErrors:errors.length}));
} finally {await browser.close();}
