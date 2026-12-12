import type { BandLedgerEntry } from "./band-ledger";
export const classes = [
  "Needs review",
  "Shared band expense",
  "Individual expense",
  "Band income",
  "Excluded",
] as const;
export type Draft = {
  fingerprint: string;
  entry_date: string;
  vendor: string;
  description: string;
  signed_cents: number;
  allocated_cents: number;
  classification: string;
  category: string;
  kind: string;
  paid_by: string | null;
  recurrence: number;
};
export type Transaction = Draft & {
  id: string;
  owner_id: string;
  ledger_id: string | null;
};
export type Rule = { pattern: string; vendor: string };
export type Candidate = Draft & {
  account: string;
  tagged?: boolean;
  suggested: boolean;
  transfer: boolean;
};
export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
function cellText(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "richText" in value &&
    Array.isArray(value.richText)
  )
    return value.richText.map((run) => String(run.text ?? "")).join("");
  return String(value ?? "");
}
const norm = (v: unknown) => cellText(v).trim().toLowerCase();
function isoDate(raw: unknown) {
  if (raw instanceof Date)
    return Number.isFinite(raw.valueOf()) ? raw.toISOString().slice(0, 10) : "";
  const s = String(raw ?? "").trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  const date = m
    ? (m[3].length === 2 ? "20" : "") +
      m[3] +
      "-" +
      m[1].padStart(2, "0") +
      "-" +
      m[2].padStart(2, "0")
    : s;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const d = new Date(date + "T00:00:00Z");
  return Number.isFinite(d.valueOf()) && d.toISOString().startsWith(date)
    ? date
    : "";
}
function cents(raw: unknown) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[$,]/g, "")
    .replace(/^\((.*)\)$/, "-$1");
  return /^[-+]?\d+(\.\d+)?$/.test(cleaned)
    ? Math.round(Number(cleaned) * 100)
    : NaN;
}
export async function parseRows(
  rows: unknown[][],
  rules: Rule[],
  sheet = "",
): Promise<Candidate[]> {
  const header = rows.findIndex(
    (row) =>
      row.some((x) => norm(x) === "date") &&
      row.some((x) => ["description", "payee"].includes(norm(x))),
  );
  if (header < 0) return [];
  const keys = rows[header].map(norm);
  const out: Candidate[] = [];
  const counts = new Map<string, number>();
  let parent:
    { date: string; account: string; description: string } | undefined;
  for (const row of rows.slice(header + 1)) {
    const get = (...names: string[]) =>
      row[keys.findIndex((k) => names.includes(k))];
    const memo = cellText(get("memo")).trim();
    const tag = cellText(get("tag", "tags"))
      .split(/[:,;]/)
      .some((t) => norm(t) === "pocketfuzz");
    const ref = memo
      .match(/\bPFITEM-\d{3}-\d{7}-\d{7}-(?:[A-Z0-9]{10}|UNKNOWN)\b/i)?.[0]
      .toUpperCase();
    const rawDate = get("date");
    const dated = isoDate(rawDate);
    if (cellText(rawDate).trim() && !dated) parent = undefined;
    const split =
      !dated && !cellText(rawDate).trim() && (tag || ref) ? parent : undefined;
    const entry_date = dated || split?.date || "";
    const desc =
      cellText(get("payee", "description")).trim() || split?.description || "";
    const account =
      cellText(get("account", "account name")).trim() ||
      split?.account ||
      sheet;
    if (dated)
      parent = desc ? { date: dated, account, description: desc } : undefined;
    const amount = keys.includes("amount")
      ? cents(get("amount"))
      : (cents(get("deposit", "credit")) || 0) -
        (cents(get("payment", "debit")) || 0);
    if (!entry_date || !desc || !amount || !Number.isSafeInteger(amount))
      continue;
    const category = String(get("category") ?? "").trim();
    const transfer =
      /^\[.+\]$|^transfer\b|credit card payment/i.test(category) ||
      /\b(credit card payment|payment thank you|payment received thank you|automatic payment thank you|transfer (to|from))\b/i.test(
        desc,
      );
    const rule = rules.find((r) => norm(desc).includes(norm(r.pattern)));
    const base = JSON.stringify([
      norm(account),
      entry_date,
      amount,
      norm(desc),
      norm(get("num", "number")),
      norm(get("memo")),
    ]);
    const ordinal = counts.get(base) ?? 0;
    counts.set(base, ordinal + 1);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        ref ? "purchase-review:" + ref : base + "#" + ordinal,
      ),
    );
    out.push({
      fingerprint: Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join(""),
      account,
      entry_date,
      vendor: (rule?.vendor || desc).slice(0, 150),
      description: (ref ? "[Unreimbursed] " + memo : desc).slice(0, 1000),
      signed_cents: amount,
      allocated_cents: Math.abs(amount),
      classification: transfer ? "Excluded" : "Needs review",
      category: category.slice(0, 100) || "Uncategorized",
      kind: /refund|return credit/i.test(desc + " " + category)
        ? "Refund"
        : /reimburs/i.test(desc + " " + category)
          ? "Reimbursement"
          : "Operating",
      paid_by: null,
      recurrence: 0,
      tagged: tag || Boolean(ref),
      suggested:
        tag ||
        !!ref ||
        !!rule ||
        /pocket fuzz/i.test(desc + " " + get("memo") + " " + category),
      transfer,
    });
  }
  return out;
}
export type ReportRow = {
  date: string;
  vendor: string;
  category: string;
  scope: string;
  kind: string;
  net: number;
  income: number;
  expense: number;
  cadence: number;
  member: string | null;
  description: string;
};
export function reportRows(
  transactions: Transaction[],
  ledger: BandLedgerEntry[],
): ReportRow[] {
  const linked = new Set(transactions.map((t) => t.ledger_id));
  const active = new Set(ledger.filter((e) => !e.voided_at).map((e) => e.id));
  const rows: ReportRow[] = [];
  for (const t of transactions) {
    if (
      t.classification === "Needs review" ||
      (t.ledger_id && !active.has(t.ledger_id))
    )
      continue;
    const net = Math.sign(t.signed_cents) * t.allocated_cents;
    const pendingMatch =
      !t.ledger_id &&
      !t.paid_by &&
      t.classification !== "Individual expense" &&
      ledger.some(
        (e) =>
          !e.voided_at &&
          !linked.has(e.id) &&
          Math.round((Number(e.deposit) - Number(e.payment)) * 100) === net &&
          Math.abs(Date.parse(e.entry_date) - Date.parse(t.entry_date)) <=
            3 * 86400000,
      );
    const operating =
      !pendingMatch && (t.kind === "Operating" || t.kind === "Refund");
    const income = operating && t.classification === "Band income" ? net : 0;
    const expense = operating && t.classification !== "Band income" ? -net : 0;
    rows.push({
      date: t.entry_date,
      vendor: t.vendor,
      category: t.category,
      scope: t.classification,
      kind: pendingMatch ? "Review" : t.kind,
      net,
      income,
      expense,
      cadence: t.recurrence,
      member: t.paid_by,
      description: t.description,
    });
  }
  for (const e of ledger) {
    if (
      e.voided_at ||
      linked.has(e.id) ||
      ["opening_balance", "transfer"].includes(e.category)
    )
      continue;
    const net = Math.round((Number(e.deposit) - Number(e.payment)) * 100);
    const ambiguous = [
      "deposit",
      "venmo",
      "other",
      "refund",
      "member_payout",
    ].includes(e.category);
    rows.push({
      date: e.entry_date,
      vendor: e.payee,
      category: e.category,
      scope: ambiguous
        ? "Unreconciled ledger"
        : net > 0
          ? "Band income"
          : "Shared band expense",
      kind: ambiguous ? "Review" : "Operating",
      net,
      income: ambiguous ? 0 : Math.max(0, net),
      expense: ambiguous ? 0 : Math.max(0, -net),
      cadence: 0,
      member: null,
      description: e.memo || "",
    });
  }
  return rows;
}
