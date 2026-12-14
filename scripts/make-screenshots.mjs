#!/usr/bin/env node
// Capture real production routes in a fresh, offline browser profile.
// No user ledger, network connection, local server or device is needed.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { PALETTES } from '../src/ui/palettes.mjs';
import { encodePng, drawIcon } from './make-icons.mjs';

const origin='https://lab-calc.test';
const dist=path.resolve('dist');
const output=path.resolve('docs/images');
fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.LAB_CALC_CHROME});
const pages=[
  ['dashboard','dashboard','.dash-card'],
  ['weigh','weigh','.lc-result'],
  ['curve','curve','.lc-plot-toolbar'],
  ['elements','elements','.is-elements'],
  ['uncertainty','uncertainty','.work input'],
  ['chempad','chempad','.pad-answer'],
  ['workflow','workflow','.lc-dag-stage'],
  ['plate','series','.lc-workbench'],
  ['light','weigh','.lc-result','light'],
  ['darkroom','weigh','.lc-result','darkroom'],
  ['split','chempad','.pad-answer'],
  ['mobile','weigh','.lc-result','light',390,844],
  ['wide','weigh','.lc-result','dark',1280,720],
  ['narrow','weigh','.lc-result','light',360,640,2],
];
const failures=[];
async function capture([name,tab,ready,theme='dark',width=1440,height=1000,scale=1]) {
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});
  try {
    await context.route('**/*',route=>{
      const u=new URL(route.request().url());
      const p=path.resolve(dist,'.'+(u.pathname==='/'?'/index.html':decodeURIComponent(u.pathname)));
      return u.origin===origin&&p.startsWith(dist+path.sep)&&fs.existsSync(p)?route.fulfill({path:p}):route.abort();
    });
    await context.addInitScript(theme=>localStorage.setItem('lab-calc.preferences.v3',JSON.stringify({
      locale:'zh',theme,disclaimerAccepted:true,onboardingDone:true,
    })),theme);
    const page=await context.newPage();
    page.setDefaultTimeout(6500);
    page.on('pageerror',error=>failures.push(name+' '+error.message));
    await page.goto(origin+'/?tab='+tab);
    if (tab==='curve') {
      await page.locator('.work .lc-workbench-actions .lc-btn--primary').first().click();
      await page.locator('.work .lc-plot-wrap').first().evaluate(el=>el.scrollIntoView({block:'center'}));
    }
    await page.locator(ready).first().waitFor();
    if (name==='plate') {
      await page.getByRole('button',{name:'孔板工作室',exact:true}).click();
      await page.locator('[data-plate-matrix]').click();
      await page.locator('[data-plate-mode="matrix"] .lc-studio-figure').evaluate(el=>el.scrollIntoView({block:'center'}));
    }
    if (name==='split') {
      await page.keyboard.press('Control+Backslash');
      await page.locator('[data-pane="secondary"] .lc-result').waitFor();
    }
    await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
    if(theme==='dark')assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--bg')),PALETTES.dark.tokens.bg);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow');
    const store=['wide','narrow'].includes(name);
    const dest=store?'public/screenshot-'+name+'.png':path.join(output,'app-'+name+'.png');
    const png=await page.screenshot({animations:'disabled'});
    if(['weigh','curve','elements','uncertainty','darkroom'].includes(name)) {
      const {url,leaks,red}=await page.evaluate(async base64=>{
        const img=new Image();
        img.src='data:image/png;base64,'+base64;
        await img.decode();
        const canvas=document.createElement('canvas');
        canvas.width=img.width;canvas.height=img.height;
        const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
        const data=ctx.getImageData(0,0,img.width,img.height).data;
        let leaks=0,red=0;
        for(let i=0;i<data.length;i+=4) {
          if(data[i+1]>data[i]*.25||data[i+2]>data[i]*.25)leaks++;
          if(data[i]>200)red++;
        }
        return {url:canvas.toDataURL('image/webp',.95),leaks,red};
      },png.toString('base64'));
      if(name==='darkroom') {
        assert.ok(red>500,'empty display');
        assert.equal(leaks,0,'non-red pixels');
        console.log('Red channel test passed, '+width*height+' pixels');
      } else fs.writeFileSync(dest.replace('.png','.webp'),Buffer.from(url.split(',')[1],'base64'));
    }
    if(!['curve','elements','uncertainty'].includes(name))fs.writeFileSync(dest,png);
    console.log(name,width*scale,height*scale);
  } finally {await context.close();}
}
try {
  const subset=process.argv.slice(2);
  for (const task of pages.filter(([name])=>!subset.length||subset.includes(name))) {
    try { await capture(task); } catch(e) { failures.push(task[0]+': '+e.message); }
  }
  if (!subset.length) fs.writeFileSync('public/store-icon.png',encodePng(512,512,drawIcon(512,{maskable:true})));
} finally {await browser.close();}
if (failures.length) throw new Error(failures.join('\n'));
