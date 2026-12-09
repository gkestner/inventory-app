/* eslint-disable @typescript-eslint/no-require-imports -- Uses a browser fixture for the real client component. */
const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium } = require("playwright-core");

async function run() {
  const contents = `
    import React, { useState } from "react";
    import { createRoot } from "react-dom/client";
    import Assignments from "./app/components/compliance/ComplianceLocationAssignments";
    import { RecipientDirectory } from "./app/components/compliance/RecipientPicker";
    const names = { "user-1": "Alex North", "user-2": "Robin South" };
    const users = Object.entries(names).map(([id,name]) => ({id,name,email:id+"@example.test"}));
    function Fixture() {
      const [rows,setRows] = useState(Array.from({length: 65}, (_,i) => ({
        id: "store-"+i, label: "Store "+i, assigned: i!==38, recipientIds: [], recipientNames: [], useLocationRecipients:false, locationEmails:[], effectiveEmailCount:0,
      })));
      async function saveAssignment(data) {
        const id = data.get("locationId");
        const assigned = data.get("assigned") === "1";
        if (data.get("listId") !== "fixture") throw Error("Missing category ID");
        if (id === "store-40") return {ok:false,error:"Simulated failure."};
        setRows(old => old.map(row => row.id === id ? {...row,assigned} : row));
        return {ok:true};
      }
      async function saveRecipients(data) {
        const id = data.get("locationId");
        const own = data.get("useLocationRecipients") === "1";
        const ids = own ? data.getAll("locationRecipientIds") : [];
        if (!ids.length) return {ok:false,error:"Select a user."};
        setRows(old => old.map(row => row.id === id ? {...row,recipientNames:ids.map(i=>names[i]),recipientIds:ids,useLocationRecipients:own} : row));
        return {ok:true};
      }
      return <RecipientDirectory users={users}>
        <div style={{height: 450}}>Compliance options</div>
        <Assignments listId="fixture" active rows={rows} saveAssignment={saveAssignment} saveRecipients={saveRecipients} />
        <div style={{height: 500}}></div>
      </RecipientDirectory>;
    }
    createRoot(document.querySelector("#root")).render(<Fixture />);
  `;
  const b = await build({stdin:{contents,loader:"tsx",resolveDir:process.cwd()},bundle:true,write:false,outfile:"fixture.js",platform:"browser",jsx:"automatic",loader:{".css":"local-css"}});
  const binary = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || await require("@sparticuz/chromium").executablePath();
  const browser = await chromium.launch({executablePath:binary, headless:true, args:["--no-sandbox"]});
  try {
    for (const width of [390, 1100]) {
      const page = await browser.newPage({viewport:{width,height:720}});
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const js=b.outputFiles.find(f=>f.path.endsWith(".js"));
      const css=b.outputFiles.find(f=>f.path.endsWith(".css"));
      await page.route("https://compliance-fixture.test/**", (route) => route.request().url().endsWith("fixture.js")
        ? route.fulfill({body:js.text,contentType:"text/javascript"})
        : route.request().url().endsWith("fixture.css") ? route.fulfill({body:css.text,contentType:"text/css"})
        : route.fulfill({body:'<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>',contentType:"text/html"}));
      await page.goto("https://compliance-fixture.test/");
      await page.getByText("Manage locations & notifications").click();
      const changed = page.getByRole("checkbox", {name:"Assign Store 38",exact:true});
      await changed.scrollIntoViewIfNeeded();
      const y = await page.evaluate(() => scrollY);
      assert(y > 450);
      await changed.check();
      await page.waitForFunction(() => {const el=document.querySelector('input[aria-label="Assign Store 38"]'); return el.checked && !el.disabled;});
      assert(Math.abs(await page.evaluate(() => scrollY)-y) <= 2);
      assert(await changed.isChecked());
      const failed = page.getByRole("checkbox", {name:"Assign Store 40",exact:true});
      await failed.click();
      await page.getByRole("alert").filter({hasText:"Simulated failure."}).waitFor();
      await page.waitForFunction(() => {const el=document.querySelector('input[aria-label="Assign Store 40"]'); return el.checked && !el.disabled;});
      assert(await failed.isChecked());
      for (const [i,user] of [[38,"Alex North"],[39,"Robin South"]]) {
        await page.getByRole("button",{name:`Notification recipients for Store ${i}`,exact:true}).click();
        const form = page.getByRole("form",{name:`Recipients for Store ${i}`,exact:true});
        await form.getByRole("combobox",{name:"Notify"}).selectOption("1");
        await form.getByText("Choose app users").click();
        await form.getByRole("checkbox",{name:new RegExp(user)}).check();
        await form.getByRole("button",{name:"Save recipients"}).click();
        await form.getByText("Recipients saved.").waitFor();
      }
      await page.waitForFunction(() => {
        const rows = [...document.querySelectorAll('[aria-live="polite"]')].map(el => el.textContent);
        return rows.includes("Alex North") && rows.includes("Robin South");
      });
      const recipients = await page.locator('[aria-live="polite"]').allTextContents();
      assert.equal(recipients.filter(x=>x==="Alex North").length, 1);
      assert.equal(recipients.filter(x=>x==="Robin South").length, 1);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log("PASS compliance assignment stays in place, rolls back a failed save, and selects recipients per store (mobile and desktop).");
  } finally { await browser.close(); }
}
run().catch((error)=>{console.error(error);process.exitCode=1;});
