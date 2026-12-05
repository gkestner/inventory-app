/* eslint-disable @typescript-eslint/no-require-imports -- Node regression guard compares tracked source. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { readFileSync, readdirSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

const root = resolve(__dirname, "..");
const baseline = "3b5bc8c1871b4bd26436a7dfaa066782dd384d0c";
const read = (path) => readFileSync(resolve(root, path), "utf8");
const atBase = (path) => execFileSync("git", ["show", baseline + ":" + path], {
  cwd: root, encoding: "utf8", maxBuffer: 10 * 1024 * 1024,
});
function namedServerActions(text, file) {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const result = {};
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      const first = node.body.statements[0];
      if (first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression)
        && first.expression.text === "use server") {
        result[node.name.text] = node.getText(ast);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return result;
}

test("redesign does not alter pending invoice generation, undo, printing or permission actions", () => {
  const file = "app/admin/invoices/page.tsx";
  const before = atBase(file);
  const after = read(file);
  const baselineActions = namedServerActions(before, file);
  assert.ok(baselineActions.undoLastGeneratedAction, "Guard must cover the historical undo action");
  assert.ok(Object.keys(baselineActions).length >= 5);
  assert.deepEqual(namedServerActions(after, file), baselineActions);
  // Allow only the exact heading class and the three layout anchors; all other source must match.
  const normalizedInvoice = after
    .replaceAll('<h1 className="sp-route-title" style={{ fontSize: 26, fontWeight: 900, margin: 0 }}>Admin: Invoices</h1>',
      '<h1 style={{ fontSize: 26, fontWeight: 900, margin: 0 }}>Admin: Invoices</h1>')
    .replace(/^\s*id="invoice-last-batch"\r?\n/m, "")
    .replace(') : <div id="invoice-last-batch" />}', ") : null}")
    .replace(/ id="invoice-(generation|pending|history)"/g, "");
  assert.equal(normalizedInvoice, before);
  for (const untouched of [
    "app/admin/invoices/actions.ts",
    "app/admin/invoices/print-batch/page.tsx",
    "app/admin/invoices/[id]/print/page.tsx",
  ]) assert.equal(read(untouched), atBase(untouched), untouched);
});

test("parts station presentation does not change checkout and return mutations", () => {
  const file = "app/maintenance/checkout/page.tsx";
  const targets = (source) => [...source.matchAll(/action="(\/api\/maintenance\/checkout[^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(targets(read(file)), targets(atBase(file)));
  assert.deepEqual(targets(read(file)), ["/api/maintenance/checkout", "/api/maintenance/checkout/return"]);
  for (const endpoint of targets(read(file))) {
    const handler = "app" + endpoint + "/route.ts";
    assert.equal(read(handler), atBase(handler), handler);
  }
});

test("redesign leaves database schema, migrations, app landing redirects and deployment unchanged", () => {
  for (const file of ["prisma/schema.prisma", "app/page.tsx", "vercel.json"]) {
    assert.equal(read(file), atBase(file), file);
  }
  const migrations = readdirSync(resolve(root, "prisma/migrations")).sort();
  const previous = execFileSync("git", ["ls-tree", "--name-only", baseline + ":prisma/migrations"], {
    cwd: root, encoding: "utf8",
  }).trim().split("\n").sort();
  assert.deepEqual(migrations, previous);
  for (const file of execFileSync("git", ["ls-tree", "-r", "--name-only", baseline, "prisma/migrations"], {
    cwd: root, encoding: "utf8",
  }).trim().split("\n")) assert.equal(read(file), atBase(file), file);
});
