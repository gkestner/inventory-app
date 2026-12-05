// Only browser UI routes belong here. Keep print geometry and redirect handoffs intentional.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const printOnly = new Set([
  "app/admin/invoices/[id]/print/page.tsx",
  "app/admin/invoices/print-batch/page.tsx",
  "app/admin/items/labels/page.tsx",
]);
const sharedRenderers = new Map([
  ["app/admin/reports/create/page.tsx", "app/admin/reports/create/CustomReportBuilder.tsx"],
  ["app/admin/preventative-maintenance/compliance/page.tsx", "app/components/compliance/ComplianceDashboard.tsx"],
  ["app/maintenance/preventative-maintenance/compliance/page.tsx", "app/components/compliance/ComplianceDashboard.tsx"],
  ["app/office/page.tsx", "app/components/RoleHome.tsx"],
  ["app/store/page.tsx", "app/components/RoleHome.tsx"],
  ["app/store/compliance/page.tsx", "app/components/RoleHome.tsx"],
  ["app/admin/accounting/page.tsx", "app/admin/accounting/accounting.module.css"],
]);
const files = fs.readdirSync("app", { recursive: true })
  .map((file) => path.join("app", file).split(path.sep).join("/"))
  .filter((file) => file.endsWith("/page.tsx")).sort();
const counts = { design: 0, shared: 0, aliases: 0, print: 0 };
const missing = [];
const marker = /sp-route-title|sp-module-title|data-admin-dashboard-root|tech-heading/;

function isRedirectOnly(file, source) {
  if (!/\bredirect\(/.test(source)) return false;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let jsx = false;
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) jsx = true;
    if (!jsx) ts.forEachChild(node, visit);
  }
  visit(parsed);
  return !jsx;
}

for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  if (printOnly.has(file)) {
    counts.print++;
  } else if (sharedRenderers.has(file)) {
    const component = sharedRenderers.get(file);
    assert.match(fs.readFileSync(component, "utf8"), /sp-route-title|sp-navy|role-home\.module\.css/);
    counts.shared++;
  } else if (
    /^\s*export\s*\{\s*default\s*\}\s*from/m.test(source) ||
    (isRedirectOnly(file, source))
  ) {
    counts.aliases++;
  } else if (marker.test(source)) {
    counts.design++;
  } else {
    missing.push(file);
  }
}
assert.deepEqual(missing, [], "Every interactive route needs the shared look or an explicit exception.");
console.log("Screen inventory:", files.length, counts);
