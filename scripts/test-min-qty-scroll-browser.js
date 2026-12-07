/* eslint-disable @typescript-eslint/no-require-imports -- Builds the actual React form in a browser fixture. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

async function main() {
  const contents = `
    import React, { useState } from "react";
    import { createRoot } from "react-dom/client";
    import { PreservingMinQtyForm, RestoreMinQtyScroll } from "./app/admin/reports/min-qty-differences/PreservingMinQtyForm";
    function Fixture(){
      const [removed,setRemoved]=useState([]);
      const [token,setToken]=useState("");
      async function simulate(data){
        const id=Number(data.get("id"));
        const action=data.get("mode") || data.get("submitIntent");
        const restore=data.get("restoreScroll");
        if (data.get("q") !== "gasket" || !restore) throw new Error("Action lost search or scroll token");
        // Reproduce the result of a Next server-action redirect synchronously.
        if(action==="copy") setRemoved(r=>[...r,id]);
        history.replaceState({}, "", "/min-qty-differences?q=gasket&restore="+restore);
        window.scrollTo(0,0);
        document.querySelector("[data-min-qty-scroll]").scrollLeft=0;
        setToken(restore);
        window.fixtureAction=action;
      }
      return <>
        <div style={{height:480}}>Report controls</div>
        <RestoreMinQtyScroll token={token}/>
        <div data-min-qty-scroll style={{overflowX:"auto",width:"100%"}}>
          <table style={{width:1300}}><tbody>
            {Array.from({length:75},(_,i)=>i).filter(i=>!removed.includes(i)).map(i=>
              <tr key={i} id={"min-qty-"+i} data-min-qty-row style={{height:50}}><td>Part {i}</td>
              <td style={{width:240}}><PreservingMinQtyForm action={simulate}>
                <input name="id" type="hidden" value={i}/><input name="q" type="hidden" value="gasket"/>
                <button type="submit" name="mode" value="save">Save</button>
                <button type="submit" name="mode" value="automatic">Use Auto</button>
                <button type="submit" name="mode" value="copy">Copy</button>
              </PreservingMinQtyForm></td></tr>)}
          </tbody></table>
        </div>
      </>;
    }
    createRoot(document.querySelector("#root")).render(<Fixture/>);
  `;
  const js = await build({stdin:{contents,loader:"tsx",resolveDir:process.cwd()},bundle:true,write:false,platform:"browser",jsx:"automatic"});
  const exe = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,"/tmp/chromium","/usr/bin/chromium"].find(p=>p&&fs.existsSync(p)) || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({executablePath:exe,headless:true});
  try {
    const page = await browser.newPage({viewport:{width:800,height:750}});
    const errors=[]; page.on("pageerror", e=>errors.push(e.message));
    await page.route("https://min-qty-fixture.test/**", route=>route.request().url().endsWith("/test.js")
      ? route.fulfill({contentType:"text/javascript",body:js.outputFiles[0].text})
      : route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/test.js"></script>'}));
    await page.goto("https://min-qty-fixture.test/min-qty-differences?q=gasket");
    const row=page.locator("#min-qty-40");
    await row.waitFor();
    await page.evaluate(() => {
      window.scrollTo(0,document.querySelector("#min-qty-40").offsetTop+310);
      document.querySelector("[data-min-qty-scroll]").scrollLeft=500;
    });
    const snapshot= id=>page.locator("#min-qty-"+id).evaluate(node=>({y:node.getBoundingClientRect().top,x:document.querySelector("[data-min-qty-scroll]").scrollLeft}));
    for (const [label,mode,anchor] of [["Save","save",40],["Use Auto","automatic",40],["Copy","copy",41]]) {
      const button=row.getByRole("button",{name:label,exact:true});
      await button.scrollIntoViewIfNeeded();
      const before=await snapshot(anchor);
      await button.click();
      await page.waitForFunction((m)=>window.fixtureAction===m,mode,{timeout:4500}).catch(async e=>{console.error(label, errors, await page.evaluate(()=>({action:window.fixtureAction,storage:Object.keys(sessionStorage),canCrypto:typeof crypto.randomUUID,fields:[...document.querySelectorAll("#min-qty-40 input")].map(el=>[el.name,el.value])})));throw e;});
      await page.waitForFunction(({anchor,before})=>{
        const box=document.getElementById("min-qty-"+anchor).getBoundingClientRect();
        return Math.abs(box.top-before.y)<=2 && document.querySelector("[data-min-qty-scroll]").scrollLeft===before.x;
      },{anchor,before});
    }
    assert.equal(await row.count(),0);
    assert.equal(new URL(page.url()).searchParams.get("q"),"gasket");
    assert.deepEqual(errors,[]);
    console.log("PASS Min Qty: Save, Use Auto and Copy keep vertical and horizontal position, even when the row disappears.");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
