/* eslint-disable @typescript-eslint/no-require-imports -- Loads the app's TS and a React browser bundle. */
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");
const path = require("node:path");

async function main() {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import LiveInventorySearchField from "./app/components/LiveInventorySearchField";
        import QuickCountSearchField from "./app/maintenance/room-diagrams/quick-count/QuickCountSearchField";
        import { inventoryItemSearchMatches } from "./app/lib/inventory-search";
        import { useState, useEffect } from "react";
        const items = [
          { id: "a", name: "Igniter", category: "Oven", sku: "P13690" },
          { id: "b", name: "Brush", category: "Cleaning", partNumber: "PX369" },
          { id: "c", name: "Element", category: "Oven", sku: "P-100" },
        ];
        function App() {
          const [params,setParams]=useState(new URLSearchParams(location.search));
          useEffect(()=>{window.fixtureUpdate=()=>setParams(new URLSearchParams(location.search));},[]);
          const q=params.get("q")||"";
          return <main>
            <form method="get" action="/items">
              <input name="active" type="hidden" value="true"/>
              <input name="page" type="hidden" value="4"/>
              <select name="sort" aria-label="Sort" defaultValue="sku"><option value="sku">SKU</option><option value="name">Name</option></select>
              <LiveInventorySearchField aria-label="Find parts" defaultValue={q} help />
            </form>
            <ul>{items.filter(i=>inventoryItemSearchMatches(i,q)).map(i=><li key={i.id}>{i.name}</li>)}</ul>
            <section data-quick-count-search>
              <form method="get">
                <QuickCountSearchField defaultValue="" items={items}/>
                <a href="/items" data-quick-count-clear>Clear bin filter</a>
              </form>
              <p data-quick-count-no-match hidden>No items match in this bin</p>
              <table><tbody>{items.map(i=><tr key={i.id} data-quick-count-item={i.id}><td>
                <input aria-label={"Draft count " + i.name} defaultValue="4"/>
                <input name="returnTo" type="hidden" defaultValue="/items?bin=A"/>
              </td></tr>)}</tbody></table>
            </section>
          </main>;
        }
        createRoot(document.getElementById("root")).render(<App/>);
      `, resolveDir: path.resolve(__dirname,".."), loader: "tsx",
    },
    platform: "browser", bundle: true, write: false, jsx: "automatic",
    plugins: [{ name: "next-router-fixture", setup(e) {
      e.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "nav", namespace: "fixture" }));
      e.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: 'export function useRouter(){return {replace(to){history.replaceState({}, "", to); window.fixtureUpdate();}}}',
      }));
    } }],
  });
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/chromium", chromium.executablePath()]
    .find((candidate) => candidate && existsSync(candidate));
  assert(executablePath,"Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (r) => r.request().url().endsWith("/app.js")
      ? r.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0].text })
      : r.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' }));
    await page.goto("https://inventory-live.test/items?active=true&page=4");
    const input=page.getByRole("searchbox",{name:"Find parts"});
    await page.getByRole("combobox",{name:"Sort"}).selectOption("name");
    await input.fill("369");
    await page.waitForURL((u)=>u.searchParams.get("q")==="369");
    assert.deepEqual(await page.getByRole("listitem").allTextContents(),["Igniter","Brush"]);
    let search=new URL(page.url()).searchParams;
    assert.equal(search.get("active"),"true");
    assert.equal(search.get("sort"),"name");
    assert.equal(search.has("page"),false);
    await input.fill("oven, 369");
    await page.waitForURL((u)=>u.searchParams.get("q")==="oven, 369");
    assert.deepEqual(await page.getByRole("listitem").allTextContents(),["Igniter"]);
    assert.equal(await input.inputValue(),"oven, 369");
    await input.fill("");
    await page.waitForURL((u)=>!u.searchParams.has("q"));
    assert.equal(await page.getByRole("listitem").count(),3);
    const beforeBinSearch = page.url();
    const binFilter = page.getByRole("searchbox",{name:"Filter parts in this bin"});
    await page.getByRole("textbox",{name:"Draft count Brush"}).fill("9");
    await binFilter.fill("oven, 369");
    const brush = page.locator("[data-quick-count-item=b]");
    await brush.waitFor({state:"hidden"});
    assert.equal(await brush.count(),1);
    assert.equal(await page.locator("[data-quick-count-item=a]").isVisible(),true);
    assert.equal(new URL(await page.locator("[data-quick-count-item=a] input[name=returnTo]").inputValue(), beforeBinSearch).searchParams.get("q"),"oven, 369");
    await binFilter.press("Enter");
    assert.equal(page.url(),beforeBinSearch);
    await binFilter.fill("not-found");
    await page.getByText("No items match in this bin").waitFor();
    await page.getByRole("link",{name:"Clear bin filter"}).click();
    await brush.waitFor();
    assert.equal(await page.getByRole("textbox",{name:"Draft count Brush"}).inputValue(),"9");
    assert.equal(page.url(),beforeBinSearch);
    console.log("PASS Quick Count: combined terms, no navigation, clear, draft count preserved");
    console.log("PASS live search: no Enter, compound terms, clearing, retained filters, reset page");
  } finally {
    await browser.close();
  }
}
main().catch(e=>{ console.error(e); process.exitCode=1; });
