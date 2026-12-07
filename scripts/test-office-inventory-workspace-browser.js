/* eslint-disable @typescript-eslint/no-require-imports -- Server route fixture with read-only inventory. */
require("tsx/cjs");
const assert=require("node:assert/strict");
const Module=require("node:module");
const fs=require("node:fs");
const React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
const {chromium}=require("playwright-core");
const date=new Date("2026-12-04T15:00:00Z");
const src=[
  {id:"zero",sku:"010901 - 0088",name:"BUNN faucet assembly with a fairly long catalog name",partNumber:"26685.0100",onHandQty:0,minQty:2,active:true,orderFrom:"BUNN",manufacturer:"BUNN"},
  {id:"negative",sku:"010905 - 0204",name:"Digital timer kit",partNumber:"32400.0002",onHandQty:-1,minQty:1,active:true,orderFrom:"BUNN"},
  {id:"low",sku:"010904 - 8344",name:"Funnel tip and screen",partNumber:"01037.0002",onHandQty:1,minQty:3,active:true},
  {id:"stocked",sku:"010909 - 1117",name:"Faucet spring",partNumber:"00601.0000",onHandQty:3,minQty:0,active:true},
  {id:"archived",sku:"010903 - 7842",name:"Retired funnel",partNumber:"04314.0007",onHandQty:0,minQty:5,active:false},
].map(x=>({updatedAt:date,vendor:"SUCCESS_PLUS",category:"Tea maker",cost:null,price:null,...x}));
function match(x,w) {
  return Object.entries(w??{}).every(([k,v])=> k==="AND" ? v.every(c=>match(x,c)) : k==="OR" ? v.some(c=>match(x,c)) : typeof v==="object"&&v?.contains!==undefined ? String(x[k]??"").toLowerCase().includes(v.contains.toLowerCase()) : v===x[k]);
}
const mocks={
  "next/link":({href,children,...props})=>React.createElement("a",{href,...props},children),
  "next-auth":{getServerSession:async()=>({user:{email:"test@example.test"}})},
  "@/app/lib/auth":{authOptions:{}},
  "@/app/lib/permissions":{loadUserPermissions:async()=>({allowAll:true})},
  "@/app/lib/inventory-demand":{getInventoryDemandRecommendations:async()=>[]},
  "@/app/components/LiveInventorySearchField":({defaultValue,name,placeholder,style})=>React.createElement("input",{type:"search",name,defaultValue,placeholder,style}),
  "@/app/lib/prisma":{prisma:{
    item:{findMany:async({where})=>src.filter(x=>match(x,where))},user:{findUnique:async()=>({id:"test",active:true})},
    inventoryOrder:{groupBy:async()=>[{itemId:"zero",status:"ORDERED",_sum:{quantity:2}}]},
    inventoryItemComment:{findMany:async()=>[{itemId:"zero",comment:"Confirm old faucet shank size",updatedAt:date}]},
  }}
};
const oldLoad=Module._load;
Module._load=function(name,...args){return Object.hasOwn(mocks,name)?mocks[name]:oldLoad.call(this,name,...args);};
let Inv;
try {Inv=require("../app/inventory/page.tsx").default;} finally {Module._load=oldLoad;}
async function main(){
  const exe=[process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,"/tmp/chromium","/usr/bin/chromium"].find(p=>p&&fs.existsSync(p))||await require("@sparticuz/chromium").executablePath();
  const browser=await chromium.launch({executablePath:exe,headless:true});
  try {
    const page=await browser.newPage({viewport:{width:360,height:850}});
    let problem;
    await page.route("https://office-inventory.test/**",async route=>{
      try {
        assert.equal(route.request().method(),"GET");
        const url=new URL(route.request().url());
        const body=renderToStaticMarkup(await Inv({searchParams:Promise.resolve(Object.fromEntries(url.searchParams))}));
        await route.fulfill({contentType:"text/html",body:'<!doctype html><meta name="viewport" content="width=device-width"><style>'+fs.readFileSync("app/globals.css","utf8")+'</style>'+body});
      }catch(err){problem=err;await route.fulfill({status:500,body:String(err)});}
    });
    await page.goto("https://office-inventory.test/inventory");
    await page.getByRole("heading",{name:"Inventory",exact:true}).waitFor();
    assert.equal(await page.getByRole("article").count(),5);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.getByRole("link",{name:"Out of stock",exact:true}).click();
    assert.equal(await page.getByRole("article").count(),2);
    await page.getByText("Check count",{exact:true}).waitFor();
    await page.getByText("Details & my note", {exact:false}).first().click();
    const note=page.getByRole("textbox",{name:"My note for BUNN faucet assembly with a fairly long catalog name"});
    await note.waitFor();
    assert.equal(await note.inputValue(),"Confirm old faucet shank size");
    await page.getByRole("link",{name:"Below minimum",exact:true}).click();
    assert.equal(await page.getByRole("article").count(),1);
    await page.getByRole("heading",{name:"Funnel tip and screen"}).waitFor();
    await page.getByRole("link",{name:"Archived",exact:true}).click();
    assert.equal(await page.getByRole("article").count(),1);
    await page.getByRole("heading",{name:"Retired funnel"}).waitFor();
    await page.goto("https://office-inventory.test/inventory?q=26685");
    assert.equal(await page.getByRole("article").count(),1);
    assert.equal(await page.getByRole("link",{name:"Item Catalog"}).getAttribute("href"),"/admin/items");
    await page.setViewportSize({width:1440,height:900});
    await page.goto("https://office-inventory.test/inventory");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    if(process.env.INVENTORY_SCREENSHOT) await page.screenshot({path:process.env.INVENTORY_SCREENSHOT,fullPage:true});
    assert.equal(problem,undefined);
    console.log("PASS Office Inventory route: phone and desktop layout, stock filters, search and saved-note details.");
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
