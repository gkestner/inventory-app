/* eslint-disable @typescript-eslint/no-require-imports -- Node regression guard compares tracked source. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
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

test("invoice issuance requires the approved final review; existing undo and print layout stay exact", () => {
  const file = "app/admin/invoices/page.tsx";
  const baselineActions = namedServerActions(atBase(file), file);
  assert.ok(baselineActions.undoLastGeneratedAction, "Guard must cover the historical undo action");
  assert.ok(baselineActions.generateInvoicesAction, "The previous direct generation entry is explicitly replaced");
  delete baselineActions.generateInvoicesAction;
  assert.deepEqual(namedServerActions(read(file), file), baselineActions);

  const printFile = "app/admin/invoices/print-batch/page.tsx";
  const template = (source) => source.slice(source.indexOf('  const templateStamp = "print-batch'));
  assert.equal(template(read(printFile)), template(atBase(printFile)), "Keep the print document and exports unchanged");
  const singlePrintFile = "app/admin/invoices/[id]/print/page.tsx";
  assert.equal(read(singlePrintFile), atBase(singlePrintFile));

  // Pin the exact approved functional changes. Future modifications need their own
  // review rather than a broad exception for invoice generation or authorization.
  const approvedSources = {
    "app/admin/invoices/page.tsx": "57dd284789887e9bb19cedc36028487ccfbc0be749a915c6e44994c24932ca70",
    "app/admin/invoices/actions.ts": "4f02be9fa96bc9c60c5e9709c0bd280f099f2d534aab4fc850e30385461f5ea9",
    "app/admin/invoices/print-batch/page.tsx": "c3ad38517e4bbe06f81177050ea4d67aa8697cce5897863268db78a4681c36e9",
    "app/admin/invoices/review/page.tsx": "f9d201728c1e966eb0ebefc98fc81dba94d7b18515c1744d8ec3e5384c5ce1ce",
    "app/admin/invoices/review/filters.ts": "662f27f953234a01335c6de7fc23f60d5a4cf6ebaad44e57684ac498399b56c4",
  };
  for (const [source, digest] of Object.entries(approvedSources)) {
    assert.equal(createHash("sha256").update(read(source)).digest("hex"), digest, source);
  }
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
