// Exercise real browser submission and multipart encoding using isolated HTTP mocks.
/* eslint-disable @typescript-eslint/no-require-imports -- Registers tsx before loading TypeScript server helpers in this CommonJS Node harness. */
require('tsx/cjs');
const assert = require('node:assert/strict');
const {build} = require('esbuild');
const {existsSync} = require('node:fs');
const {chromium} = require('playwright-core');
const {saveWorkOrderNotes,saveWorkOrderFormNotes} = require('../app/lib/work-order-notes.ts');
const {workOrderCompletionErrorPath} = require('../app/lib/work-order-completion.ts');

(async()=>{
  const bundle=await build({stdin:{contents:`import React from 'react';
    import {createRoot} from 'react-dom/client';
    import WorkOrderNotes from './app/components/WorkOrderNotes';
    import {workOrderCompletionMileage} from './app/lib/work-order-completion';
    const props=window.initial;
    const recovery=Object.fromEntries(new URLSearchParams(location.search));
    const action=(button)=>async(form)=>{
      const response=await fetch('/complete?button='+button,{method:'POST',body:form});
      const result=await response.json();
      if(result.redirect)location.assign(result.redirect);
    };
    createRoot(document.getElementById('root')).render(props.status==='SUBMITTED'?<h1>Work order ended</h1>:<main>
      <div role="alert">{recovery.err}</div><form action={action('end')}>
        <input name="id" type="hidden" value={props.workOrderId}/>
        <label>Ending Mileage<input key={props.workOrderId+':'+workOrderCompletionMileage({id:props.workOrderId,endingMileage:props.endingMileage},recovery)} name="endingMileage" type="number" required
          defaultValue={workOrderCompletionMileage({id:props.workOrderId,endingMileage:props.endingMileage},recovery)}/></label>
        <label>Notes<WorkOrderNotes {...props} mode="complete" showStatusFirst/></label>
        <button type="submit">End Work Order</button><button type="submit" formAction={action('day')}>End Day</button>
      </form></main>);`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'}});
  let row, failure=false, serverEdit=false, holdNotes;
  const submissions=[];
  function reset(notes){row={id:'order-123',notes,updatedAt:new Date('2026-12-03T12:00:00Z'),status:'DRAFT',endingMileage:null,endTime:null,carryMileage:100};}
  const db={workOrder:{
    async findUnique(){return{notes:row.notes,updatedAt:row.updatedAt};},
    async updateMany({where,data}){
      if(where.OR&&!where.OR.some(x=>x.notes===row.notes))return{count:0};
      Object.assign(row,data,{updatedAt:new Date()});return{count:1};
    }
  }};
  const executablePath=[process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', chromium.executablePath()].find(candidate=>candidate&&existsSync(candidate));
  if(!executablePath)throw new Error('Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to an installed Chrome/Chromium executable.');
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const context=await browser.newContext(); const page=await context.newPage(); const errors=[];
    page.on('pageerror',err=>errors.push(err.message));page.on('dialog',dialog=>dialog.accept());
    await context.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
      if(url.pathname==='/api/maintenance/work-orders/notes'){
        if(holdNotes) await holdNotes;
        const body=request.postDataJSON();const result=await saveWorkOrderNotes(db,row.id,body.notes,body.baseNotes);
        return route.fulfill({status:result.saved?200:409,json:result});
      }
      if(url.pathname==='/complete'){
        const decoded=await new Request('https://work-order.test/complete',{method:'POST',headers:{'Content-Type':request.headers()['content-type']},body:request.postDataBuffer()}).formData();
        submissions.push({button:url.searchParams.get('button'),base:decoded.get('notesBase'),mileage:decoded.get('endingMileage')});
        try{
          if(failure){failure=false;throw new Error('Temporary completion error. Please retry.');}
          if(serverEdit){serverEdit=false;row.notes='Changed by another editor';row.updatedAt=new Date();}
          await saveWorkOrderFormNotes(db,row.id,decoded);
          row.endingMileage=Number(decoded.get('endingMileage'));row.status='SUBMITTED';row.endTime=new Date();
          row.carryMileage=url.searchParams.get('button')==='day'?null:row.endingMileage;
          return route.fulfill({json:{redirect:'/work-orders'}});
        }catch(error){return route.fulfill({json:{redirect:workOrderCompletionErrorPath(error.message,decoded)}});}
      }
      const initial={userId:'tech',workOrderId:row.id,initialNotes:row.notes,updatedAt:row.updatedAt.toISOString(),status:row.status,endingMileage:row.endingMileage};
      return route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><div id="root"></div><script>window.initial='+JSON.stringify(initial)+'</script><script src="/app.js"></script>'});
    });

    reset('Checked oven.\nReplaced part.');await page.goto('http://completion.test/work-orders');
    let releaseNotes;
    holdNotes = new Promise(resolve => { releaseNotes = resolve; });
    await page.locator('textarea').fill('Checked oven.\nReplaced part.\nFinal inspection complete.');
    await page.getByRole('status').filter({hasText:'Syncing notes'}).waitFor();
    assert.equal(await page.getByText('Notes are up to date.', { exact: false }).count(),0);
    releaseNotes();
    holdNotes = undefined;
    await page.locator('[name=endingMileage]').fill('12555');
    await page.getByRole('button',{name:'End Work Order',exact:true}).click();
    await page.getByRole('heading',{name:'Work order ended'}).waitFor({timeout:10000}).catch(async error=>{console.log(JSON.stringify({row,submissions,errors,url:page.url(),body:await page.locator('body').innerText(),values:await page.locator('input,textarea').evaluateAll(nodes=>nodes.map(n=>({name:n.name,value:n.value})))}));throw error;});
    assert.equal(row.endingMileage,12555);assert.equal(row.carryMileage,12555);
    assert.equal(row.notes,'Checked oven.\nReplaced part.\nFinal inspection complete.');
    assert.ok(submissions.at(-1).base.includes('\r\n'));
    console.log('PASS: End Work Order with autosaved multiline notes and real browser multipart encoding');

    reset('Existing Windows notes.\r\nSecond line.\nThird line.');await page.goto('http://completion.test/work-orders');
    await page.locator('[name=endingMileage]').fill('12600');
    await page.getByRole('button',{name:'End Day',exact:true}).click();
    await page.getByRole('heading',{name:'Work order ended'}).waitFor({timeout:10000}).catch(async error=>{console.log(JSON.stringify({row,submissions,errors,url:page.url(),body:await page.locator('body').innerText(),values:await page.locator('input,textarea').evaluateAll(nodes=>nodes.map(n=>({name:n.name,value:n.value})))}));throw error;});
    assert.equal(row.endingMileage,12600);assert.equal(row.carryMileage,null);
    assert.equal(row.notes,'Existing Windows notes.\nSecond line.\nThird line.');
    console.log('PASS: End Day with legacy mixed line endings and cleared next-day carryover');

    reset('First line.\nSecond line.');failure=true;await page.goto('http://completion.test/work-orders');
    await page.locator('[name=endingMileage]').fill('12777');
    await page.getByRole('button',{name:'End Day',exact:true}).click();
    await page.waitForURL('**/work-orders?err=**');
    await page.locator('textarea').waitFor();
    assert.equal(await page.locator('[name=endingMileage]').inputValue(),'12777');
    assert.equal(await page.locator('textarea').inputValue(),'First line.\nSecond line.');
    assert.equal(row.status,'DRAFT');assert.equal(row.endTime,null);
    await page.getByRole('button',{name:'End Day',exact:true}).click();
    await page.getByRole('heading',{name:'Work order ended'}).waitFor({timeout:10000}).catch(async error=>{console.log(JSON.stringify({row,submissions,errors,url:page.url(),body:await page.locator('body').innerText(),values:await page.locator('input,textarea').evaluateAll(nodes=>nodes.map(n=>({name:n.name,value:n.value})))}));throw error;});
    assert.equal(row.endingMileage,12777);
    console.log('PASS: failed submission preserves ending mileage and notes; retry ends the day');

    reset('My saved notes.\nSecond line.');serverEdit=true;await page.goto('http://completion.test/work-orders');
    await page.locator('[name=endingMileage]').fill('12888');
    await page.getByRole('button',{name:'End Work Order',exact:true}).click();
    await page.waitForURL('**/work-orders?err=**');await page.locator('textarea').waitFor();
    assert.equal(row.notes,'Changed by another editor');assert.equal(row.status,'DRAFT');
    assert.equal(await page.locator('[name=endingMileage]').inputValue(),'12888');
    assert.deepEqual(errors,[]);
    console.log('PASS: real concurrent edits remain protected and mileage is retained');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
