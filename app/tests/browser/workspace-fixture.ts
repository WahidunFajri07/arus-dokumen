import {expect,type Page} from '@playwright/test';
import {legacyWorkWorkbook} from '../fixtures/workbooks.ts';
import type {Workspace} from '../../shared/client.ts';

export const legacyBatchName='pekerjaan-e2e.xlsx';

export async function signInTestAdmin(page:Page,waitForWorkspace=true) {
  await page.goto('/');
  await expect(page.locator('.auth-form h2')).toBeVisible({timeout:15_000});
  const setup=await page.getByRole('heading',{name:'Siapkan ruang kerja Anda.'}).isVisible();
  if(setup)await page.getByLabel('Nama lengkap',{exact:true}).fill('PENGGUNA UJI UI');
  await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');
  await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');
  await page.getByRole('button',{name:setup?'Buat workspace':'Masuk workspace',exact:true}).click();
  if(waitForWorkspace)await expect(page.getByRole('heading',{name:'Ikhtisar',exact:true})).toBeVisible();
}

export async function openLegacyBatch(page:Page) {
  const response=await page.request.get('/api/workspace');
  expect(response.status()).toBe(200);
  const workspace:Workspace=await response.json();
  const batch=workspace.batches.find(b=>b.name===legacyBatchName);
  await page.getByRole('button',{name:/Unggah & generate/}).click();
  if(batch){
    const choices=page.locator('.workflow-batches button').filter({hasText:legacyBatchName});
    const batchSelect=page.getByLabel('Batch data',{exact:true});
    await expect(batchSelect.or(choices)).toBeVisible();
    if(await batchSelect.isVisible())await batchSelect.selectOption(batch.id);
    else await choices.click();
  }else{
    await page.locator('input[type=file]').setInputFiles({
      name:legacyBatchName,
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer:legacyWorkWorkbook(),
    });
    await page.getByRole('dialog',{name:'Periksa sumber data'}).getByRole('button',{name:'Konfirmasi & impor'}).click();
  }
  await expect(page.getByText('346 kandidat',{exact:false})).toBeVisible();
}
