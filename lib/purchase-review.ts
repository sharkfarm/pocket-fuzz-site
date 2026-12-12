import Papa from "papaparse";
export type CsvRow = Record<string, string>;
export type Item = {
  key: string;
  order: string;
  product: string;
  title: string;
  date: string;
  suggestion: string;
  category: string;
  status: string;
  candidate: string;
  decision: string;
  amount: string;
  charge: string;
  notes: string;
};
export type Charge = {
  row: string;
  date: string;
  account: string;
  payee: string;
  amount: number;
};
export const decisions = [
  "Needs review",
  "Band use",
  "Personal music",
  "Personal",
  "Skip",
];
export function csvRows(csv: string, required: string[]): CsvRow[] {
  const parsed = Papa.parse<CsvRow>(csv.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: "greedy",
  });
  if (
    parsed.errors.length ||
    !required.every((h) => parsed.meta.fields?.includes(h))
  )
    throw Error("Choose a CSV containing " + required.join(", ") + ".");
  return parsed.data;
}
export function readItems(csv: string): Item[] {
  const seen = new Set<string>();
  return csvRows(csv, ["Order ID", "Product ID", "Purchased product"]).map(
    (r) => {
      const order = r["Order ID"],
        product = r["Product ID"] || "UNKNOWN";
      if (
        !/^\d{3}-\d{7}-\d{7}$/.test(order) ||
        !/^([A-Z0-9]{10}|UNKNOWN)$/.test(product)
      )
        throw Error("Invalid order or product ID.");
      const key = order + "-" + product;
      if (seen.has(key)) throw Error("Repeated item reference: " + key);
      seen.add(key);
      const raw = (r["Confirmed purpose"] || "").trim();
      const decision = decisions.includes(raw)
        ? raw
        : /^pocket fuzz$/i.test(raw)
          ? "Band use"
          : "Needs review";
      return {
        key,
        order,
        product,
        title: r["Purchased product"],
        date: r["Order date"],
        suggestion: r["Suggested purpose"],
        category: r["Final Quicken category"] || r["Suggested category"] || "",
        status: r["Order-level status"] || "",
        candidate: r["Candidate Quicken rows"] || "",
        decision,
        amount: (r["Confirmed band amount (signed)"] || "").replace(/^-/, ""),
        charge: r["Confirmed Quicken row"] || "",
        notes: r["Notes"] || "",
      };
    },
  );
}
export function readCharges(csv: string): Charge[] {
  const seen = new Set<string>();
  return csvRows(csv, [
    "Quicken source row",
    "Date",
    "Account",
    "Payee",
    "Signed amount",
  ]).map((r) => {
    const row = r["Quicken source row"],
      amount = Number(r["Signed amount"]);
    if (
      !row ||
      seen.has(row) ||
      !Number.isFinite(amount) ||
      !r["Signed amount"].trim()
    )
      throw Error("Invalid or duplicate charge row.");
    seen.add(row);
    return { row, date: r.Date, account: r.Account, payee: r.Payee, amount };
  });
}
export const dollars = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    n,
  );
export function approvedRows(items: Item[], charges: Charge[]) {
  const totals = new Map<string, number>();
  return items
    .filter((i) => i.decision === "Band use")
    .map((i) => {
      const c = charges.find((c) => c.row === i.charge);
      const fail = (why: string) =>
        new Error(i.title.slice(0, 60) + " — " + why);
      if (!c) throw fail("confirm the matching Quicken charge.");
      if (!i.category.trim() || i.category === "Uncategorized")
        throw fail("enter a category.");
      if (!/^\d+(\.\d{1,2})?$/.test(i.amount) || Number(i.amount) <= 0)
        throw fail("enter the verified band portion in dollars.");
      if (/cancelled by seller; no charge/i.test(i.status))
        throw fail("the order was cancelled without a charge.");
      const cents = Math.round(Number(i.amount) * 100),
        total = cents + (totals.get(c.row) || 0);
      if (total > Math.round(Math.abs(c.amount) * 100))
        throw fail("approved allocations exceed the charge.");
      totals.set(c.row, total);
      return {
        item: i,
        charge: c,
        signed: ((Math.sign(c.amount) * cents) / 100).toFixed(2),
        memo: "PFITEM-" + i.key + " " + i.title,
      };
    });
}
export function reviewCsv(items: Item[]) {
  return Papa.unparse(
    items.map((i) => ({
      "Order ID": i.order,
      "Product ID": i.product,
      "Purchased product": i.title,
      "Order date": i.date,
      "Suggested purpose": i.suggestion,
      "Candidate Quicken rows": i.candidate,
      "Order-level status": i.status,
      "Confirmed purpose": i.decision,
      "Final Quicken category": i.category,
      "Confirmed band amount (signed)": i.amount,
      "Confirmed Quicken row": i.charge,
      Notes: i.notes,
    })),
    { escapeFormulae: true },
  );
}
export function outputCsv(
  items: Item[],
  charges: Charge[],
  mode: "register" | "finance",
) {
  if (mode === "register") {
    const band = items.filter((i) => i.decision === "Band use");
    if (!band.length)
      throw Error(
        "Choose Band use on at least one item to create your edit sheet.",
      );
    const groups = new Map<string, Item[]>();
    for (const i of band)
      groups.set(i.charge, [...(groups.get(i.charge) || []), i]);
    const issues = new Map<string, string>();
    for (const [row, group] of groups) {
      try {
        approvedRows(group, charges);
      } catch (error) {
        issues.set(row, (error as Error).message);
      }
    }
    return Papa.unparse(
      band.map((i) => {
        const c = charges.find((c) => c.row === i.charge);
        const issue = issues.get(i.charge);
        return {
          "Review status": issue ? "Draft - " + issue : "Ready to edit",
          Date: c?.date || "",
          Account: c?.account || "",
          Description: c?.payee || "",
          Category: i.category,
          Tag: issue ? "" : "PocketFuzz",
          Memo: "PFITEM-" + i.key + " " + i.title,
          Amount: !issue && c ? Math.sign(c.amount) * Number(i.amount) : "",
          "Existing register row": c?.row || "",
          "Original charge": c?.amount ?? "",
          "Split item": i.title,
          "Order date": i.date,
          "Order ID": i.order,
          Reimbursement: "Unreimbursed",
        };
      }),
      { escapeFormulae: true },
    );
  }
  const approved = approvedRows(items, charges);
  if (!approved.length)
    throw Error("Approve at least one band item before exporting.");
  return Papa.unparse(
    approved.map(({ item, charge, signed, memo }) => ({
      Date: charge.date,
      Account: charge.account,
      Description: charge.payee,
      Category: item.category,
      Tag: "PocketFuzz",
      Memo: memo,
      Amount: Number(signed),
    })),
    { escapeFormulae: true },
  );
}
