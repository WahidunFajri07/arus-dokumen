import {chromium,expect} from '@playwright/test';
import {existsSync} from 'node:fs';
const base=process.env.ARUS_SMOKE_URL||'http://127.0.0.1:5176';
const browser=await chromium.launch({headless:true,channel:existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')?'msedge':undefined});
try {
  const page=await browser.newPage({baseURL:base});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await expect(page.locator('.auth-form h2')).toBeVisible();
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA BUILD UJI');
  await page.getByLabel('Email',{exact:true}).fill('build@arus.test');
  await page.getByLabel('Kata sandi',{exact:true}).fill('build-smoke-password-long');
  await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
  const workspaceResponse=await page.request.get('/api/workspace');
  expect(workspaceResponse.status()).toBe(200);
  const workspace=await workspaceResponse.json();
  let candidates;
  if(workspace.batches.length){
    const batch=workspace.batches[0];
    candidates=workspace.records.filter(record=>record.batchId===batch.id).length;
    await page.getByRole('button',{name:/Unggah & generate/}).click();
    await page.locator('.workflow-batches button').filter({hasText:batch.name}).first().click();
  }else{
    const request=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/imports/sample'&&response.request().method()==='POST');
    await page.getByRole('button',{name:'Coba dengan file contoh',exact:false}).click();
    const response=await request;
    expect(response.status()).toBe(200);
    candidates=(await response.json()).count;
  }
  expect(candidates).toBeGreaterThan(0);
  await expect(page.getByText(candidates+' kandidat',{exact:false})).toBeVisible();
  await page.getByRole('checkbox',{name:/^Pilih WO /}).first().check();
  await page.getByRole('button',{name:'Lanjut: periksa surat',exact:true}).click();
  await expect.poll(()=>page.locator('canvas').evaluate(c=>c.width)).toBeGreaterThan(600);
  await expect(page.locator('.preview-loading,.preview-error')).toHaveCount(0);
  const stopRequest=page.waitForResponse(response=>new URL(response.url()).searchParams.get('kind')==='stop'&&response.url().includes('/preview?'));
  await page.getByRole('button',{name:'BA STOP',exact:true}).click();
  expect((await stopRequest).status()).toBe(200);
  await expect(page.locator('.preview-loading,.preview-error')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log(JSON.stringify({productionBuild:true,gateway:true,authenticatedAPI:true,candidates,pdfCanvas:true,previewKinds:['pt','stop'],browserErrors:errors.length}));
} finally {await browser.close();}
