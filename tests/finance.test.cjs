const assert = require("node:assert/strict");
const { test } = require("node:test");
const { parseRows, reportRows } = require("../lib/finance.ts");
const header = ["Date", "Account", "Description", "Category", "Amount"];
const row = ["1/2/2026", "Checking", "Amazon", "Equipment", "(89.95)"];
test("preview retains true repeats, normalizes dates, and leaves matched vendors for verification", async () => {
  const input = [
    ["Quicken report"],
    header,
    row,
    row,
    [row[0], "Card", ...row.slice(2)],
    ["1/3/2026", "Card", "Payment thank you", "[Checking]", 100],
  ];
  const rules = [{ pattern: "amazon", vendor: "Amazon" }];
  const a = await parseRows(input, rules),
    b = await parseRows(input, rules);
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map((r) => r.fingerprint)).size, 4);
  assert.equal(a[0].classification, "Needs review");
  assert.equal(a[0].signed_cents, -8995);
  assert.equal(a[0].entry_date, "2026-01-02");
  assert.equal(a[0].suggested, true);
  assert.equal(a[3].transfer, true);
});
test("partial expense, refund and reimbursement each have distinct reporting effects", async () => {
  const [base] = await parseRows([header, row], []);
  const expense = {
    ...base,
    classification: "Shared band expense",
    allocated_cents: 3500,
    ledger_id: null,
  };
  const refund = {
    ...expense,
    kind: "Refund",
    signed_cents: 2000,
    allocated_cents: 2000,
  };
  const paid = { ...expense, kind: "Reimbursement" };
  const report = reportRows([expense, refund, paid], []);
  assert.equal(
    report.reduce((s, r) => s + r.expense, 0),
    1500,
  );
});
test("existing cash and matched Quicken receipts count once before and after reconciliation", async () => {
  const [base] = await parseRows([header, row], []);
  const tx = {
    ...base,
    classification: "Shared band expense",
    ledger_id: null,
  };
  const cash = {
    id: "cash",
    entry_date: base.entry_date,
    payee: "Amazon",
    payment: 89.95,
    deposit: 0,
    category: "expense",
    voided_at: null,
  };
  for (const link of [null, "cash"]) {
    const rows = reportRows([{ ...tx, ledger_id: link }], [cash]);
    assert.equal(
      rows.reduce((s, r) => s + r.expense, 0),
      8995,
    );
  }
  assert.deepEqual(
    reportRows(
      [{ ...tx, ledger_id: "cash" }],
      [{ ...cash, voided_at: "2026-02-01" }],
    ),
    [],
  );
});
