// Hermetic fixture: no model, download, localhost server, or outbound browser traffic.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
const artifact = await build({
  configFile: false, plugins:[react()], logLevel:'error', define:{ 'process.env.NODE_ENV': '"production"' },
  build:{ write:false, lib:{ entry:fileURLToPath(new URL('./fixtures/aiSummary.tsx',import.meta.url)), formats:['iife'],name:'SummaryFixture'} },
});
const js=(Array.isArray(artifact)?artifact[0]:artifact).output.find(a=>a.type==='chunk').code;
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
try {
  const page=await browser.newPage();
  await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');
  await page.evaluate(()=>{
    window.probe={ creates:0, checks:0, input:[], destroys:0, held:false };
    Object.defineProperty(window,'Summarizer',{ configurable:true, value:{
      availability:async()=>{window.probe.checks++;return 'downloadable';},
      create:async()=>{window.probe.creates++;return {
        summarize:async input=>{window.probe.input.push(input);return window.probe.held
          ? new Promise(resolve=>{window.probe.release=resolve;}) : '<strong>plain output</strong>';},
        destroy:()=>{window.probe.destroys++;},
      };},
    }});
  });
  await page.addScriptTag({content:js});
  const open=page.getByRole('button',{name:'Review',exact:true});
  await open.click();
  const d=page.getByRole('dialog',{name:'On-device AI summary'});
  const generate=d.getByRole('button',{name:'Download model and generate'});
  await generate.waitFor();
  assert.equal(await page.evaluate(()=>window.probe.creates),0);
  await generate.click();
  await d.getByText('<strong>plain output</strong>',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.probe.input),['Changed 2: first block']);
  assert.equal(await page.evaluate(()=>window.probe.destroys),1);
  await d.getByLabel('What to summarize').selectOption('whole');
  assert.equal(await d.getByText('<strong>plain output</strong>',{exact:true}).count(),0);
  await page.evaluate(()=>{window.probe.held=true;});
  await generate.click();
  await page.waitForFunction(()=>window.probe.input.length===2);
  assert.deepEqual(await page.evaluate(()=>window.probe.input[1]),'Changed 2: first block\nChanged 4: second block');
  await d.getByRole('button',{name:'Cancel and close'}).click();
  assert.equal(await page.evaluate(()=>window.probe.destroys),2);
  await open.click();
  await page.evaluate(()=>window.probe.release('STALE RESULT'));
  assert.equal(await d.getByText('STALE RESULT').count(),0);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{Object.defineProperty(window,'Summarizer',{configurable:true,value:undefined});});
  await open.click();
  await d.getByText('On-device AI is unavailable in this browser or on this device.').waitFor();
  assert.ok(await d.getByRole('button',{name:'Generate on device'}).isDisabled());
  console.log('On-device summary browser fixture passed (explicit generation, scopes, cancel/teardown, unsupported state).');
} finally { await browser.close(); }
