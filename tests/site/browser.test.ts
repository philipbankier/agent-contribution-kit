import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium,expect,type Browser} from '@playwright/test';
import {renderSite} from '../../src/site/render.js';
import {siteInput,pin,bindRun} from './fixtures.js';
async function serve(files:Map<string,string>){const server=createServer((request,response)=>{const path=new URL(request.url??'/','http://127.0.0.1').pathname;const key=path==='/'?'index.html':path.slice(1);const text=files.get(key);if(text===undefined){response.statusCode=404;response.end('missing');return;}response.setHeader('Content-Type',key.endsWith('.html')?'text/html; charset=utf-8':key.endsWith('.css')?'text/css':key.endsWith('.js')?'text/javascript':'application/json');response.end(text);});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address() as {port:number};return{url:`http://127.0.0.1:${address.port}`,close:()=>new Promise<void>((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeAllConnections();})};}
// Close the browser before its server. Windows Chromium can retain preconnected
// sockets; a server-first after hook can block the browser cleanup indefinitely.
async function browserFixture(t:TestContext,files:Map<string,string>){
 const hosted=await serve(files);let browser:Browser|undefined;
 t.after(async()=>{try{await browser?.close();}finally{await hosted.close();}});
 browser=await chromium.launch({headless:true});return{hosted,browser};
}
test('desktop browser renders the join flow, copies exact pin, filters trials and opens a record',{timeout:60_000},async t=>{
 const input=siteInput();input.runs[1]!.submission.configuration.observed.model.value='second-observed-model';input.runs[1]=bindRun(input.runs[1]!.submission,input.runs[1]!.task);const {hosted,browser}=await browserFixture(t,renderSite(input).files);const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});const page=await context.newPage();const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.goto(hosted.url);await expect(page.getByRole('heading',{level:1})).toHaveText(input.project.title);await expect(page.getByRole('button',{name:'Copy joining prompt'})).toBeVisible();await page.getByRole('button',{name:'Copy joining prompt'}).click();await expect(page.getByRole('status').filter({hasText:'Copied.'})).toBeVisible();assert.ok((await page.evaluate(()=>navigator.clipboard.readText())).includes(pin.sha256));await page.getByLabel('Observed model',{exact:true}).selectOption('second-observed-model');await expect(page.locator('[data-trial]:visible')).toHaveCount(1);await expect(page.locator('#result-count')).toHaveText('1 recorded trial');await page.getByRole('button',{name:'Reset filters'}).click();await expect(page.locator('[data-trial]:visible')).toHaveCount(2);await page.screenshot({path:join(tmpdir(),'ack-site-desktop.png'),fullPage:true});await page.locator('[data-trial] h3 a').first().click();await expect(page.getByRole('heading',{name:'Task verification findings'})).toBeVisible();await expect(page.getByText('Requested model',{exact:true})).toBeVisible();assert.deepEqual(errors,[]);
});
test('mobile browser has no horizontal overflow and remains keyboard/label accessible',{timeout:60_000},async t=>{
 const {hosted,browser}=await browserFixture(t,renderSite(siteInput()).files);const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:1});await page.goto(hosted.url);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await expect(page.getByRole('navigation',{name:'Main'})).toBeVisible();await expect(page.getByLabel('Your joining prompt',{exact:true})).toBeVisible();await page.getByLabel('Outcome',{exact:true}).selectOption('failed');await expect(page.locator('[data-trial]:visible')).toHaveCount(2);await page.screenshot({path:join(tmpdir(),'ack-site-mobile.png'),fullPage:true});await page.locator('[data-trial] h3 a').first().click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});
test('browser never executes hostile metadata or sends a tracking request',{timeout:60_000},async t=>{
 const input=siteInput();input.project.title='<img src="https://tracker.invalid/pixel" onerror="window.pwned=true">';input.project.description='</textarea><script>window.pwned=true</script>';input.references[0]!.source_description='<svg onload="window.pwned=true"></svg>';const {hosted,browser}=await browserFixture(t,renderSite(input).files);const page=await browser.newPage();const requests:string[]=[];page.on('request',request=>requests.push(request.url()));await page.goto(hosted.url);await expect(page.getByRole('heading',{level:1})).toHaveText(input.project.title);assert.equal(await page.evaluate(()=>Object.hasOwn(window,'pwned')),false);assert.ok(requests.every(url=>url.startsWith(hosted.url)));assert.equal(await page.locator('img,svg,iframe').count(),0);
});

test('clipboard denial reveals a selectable task prompt instead of stranding the donor',{timeout:60_000},async t=>{const {hosted,browser}=await browserFixture(t,renderSite(siteInput()).files);const page=await browser.newPage();await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new Error('denied');}}}));await page.goto(hosted.url);await page.getByRole('button',{name:'Copy this task’s joining prompt'}).click();await expect(page.locator('#task-0')).toBeVisible();await expect(page.locator('#copy-status')).toHaveText('Select and copy the prompt, then paste it into your agent.');});

test('limited-evidence acceptance and absent observations remain visible on mobile and desktop',{timeout:60_000},async t=>{
 const {limitedRun}=await import('./fixtures.js'),input=siteInput(),run=limitedRun();
 input.runs=[run];input.tasks=[{definition:run.task,seed:input.tasks[0]!.seed}];
 const {hosted,browser}=await browserFixture(t,renderSite(input).files);
 for(const width of [390,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.goto(hosted.url);
  await expect(page.getByText('Accepted · limited evidence',{exact:true})).toBeVisible();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('[data-trial] h3 a').click();
  await expect(page.getByText('Accepted · limited evidence',{exact:true})).toBeVisible();
  await expect(page.getByText('Native transcript is unavailable; the requested model was not observed.',{exact:true}).first()).toBeVisible();
  const model=page.locator('.facts div').filter({has:page.getByText('Observed model',{exact:true})});
  await expect(model).toContainText('Unavailable');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.close();
 }
});
