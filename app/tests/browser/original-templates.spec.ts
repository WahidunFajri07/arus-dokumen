import {test,expect} from '@playwright/test';

test('ASLI built-in cards show their source and source-form PDF apart from dummy templates',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.getByLabel('Email',{exact:true}).fill('ui@arus.test');await page.getByLabel('Kata sandi',{exact:true}).fill('ui-test-password-long');await page.getByRole('button',{name:'Masuk workspace',exact:true}).click();
 await page.getByRole('button',{name:'Template & master',exact:true}).click();
 for(const kind of ['pt','stop'] as const){
  const card=page.locator(`[data-template-id="asli-bastop-cab-${kind}-v1"]`);
  await expect(card.getByText('ASLI',{exact:true})).toBeVisible();await expect(card.getByText('Format sumber BASTOP CAB',{exact:true})).toBeVisible();await expect(card.getByText(`BASTOP CAB / ${kind==='pt'?'A1:L43':'A57:M106'}`,{exact:true})).toBeVisible();
  await card.getByRole('button',{name:'Pratinjau',exact:true}).click();const modal=page.getByRole('dialog',{name:'Pratinjau template',exact:true});
  await expect.poll(()=>modal.getByLabel('PDF dummy template',{exact:true}).evaluate((c:HTMLCanvasElement)=>c.width)).toBeGreaterThan(600);await expect(modal.getByText('Halaman 1 dari 1',{exact:true})).toBeVisible();
  await modal.screenshot({path:`../docs/screenshots/${kind==='pt'?'21':'22'}-template-asli-${kind}.png`});await modal.getByRole('button',{name:'Tutup',exact:true}).click();
  await card.getByRole('button',{name:'Aktifkan',exact:true}).click();const status=page.getByRole('dialog',{name:'Aktifkan template?',exact:true});await expect(status.getByRole('button',{name:'Aktifkan template',exact:true})).toBeDisabled();await status.getByRole('button',{name:'Batal',exact:true}).click();
 }
 await page.setViewportSize({width:390,height:844});const card=page.locator('[data-template-id="asli-bastop-cab-pt-v1"]');await card.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await card.screenshot({path:'../docs/screenshots/23-template-asli-mobile.png'});expect(errors).toEqual([]);
});
