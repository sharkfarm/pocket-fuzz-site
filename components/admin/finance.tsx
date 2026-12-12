"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import PurchaseReview from "./purchase-review";
import { createClient } from "@/lib/supabase/client";
import {
  classes,
  money,
  parseRows,
  reportRows,
  type Candidate,
  type Draft,
  type Rule,
  type Transaction,
} from "@/lib/finance";
import type { BandLedgerEntry } from "@/lib/band-ledger";

const field =
  "rounded border border-stone-700 bg-stone-900 px-2 py-1.5 text-sm";
const button =
  "rounded border border-stone-600 px-3 py-2 text-sm font-bold hover:border-red-400 disabled:opacity-40";
const panel = "my-5 rounded-xl border border-stone-800 bg-stone-900/40 p-4";
type Member = { id: string; name: string };
type Data = {
  saved: Transaction[];
  ledger: BandLedgerEntry[];
  rules: Rule[];
  members: Member[];
  outstanding: number;
};
type Review = Draft & {
  id?: string;
  owner_id?: string;
  ledger_id?: string | null;
  account?: string;
  transfer?: boolean;
  tagged?: boolean;
  suggested?: boolean;
};
function writable(r: Review): Draft {
  const {
    fingerprint,
    entry_date,
    vendor,
    description,
    signed_cents,
    allocated_cents,
    classification,
    category,
    kind,
    paid_by,
    recurrence,
  } = r;
  return {
    fingerprint,
    entry_date,
    vendor,
    description,
    signed_cents,
    allocated_cents,
    classification,
    category,
    kind,
    paid_by,
    recurrence,
  };
}
export default function Finance({ owner }: { owner: string }) {
  const db = useMemo(() => createClient(), []);
  const [data, setData] = useState<Data | null>(null),
    [preview, setPreview] = useState<Candidate[]>([]),
    [edits, setEdits] = useState<Record<string, Partial<Draft>>>({});
  const [tab, setTab] = useState("Overview"),
    [year, setYear] = useState(String(new Date().getFullYear())),
    [month, setMonth] = useState("");
  const [selected, select] = useState<string[]>([]),
    [filter, setFilter] = useState("Candidates"),
    [search, setSearch] = useState(""),
    [limit, setLimit] = useState(40);
  const [message, notice] = useState(""),
    [busy, working] = useState(false),
    [bulk, setBulk] = useState("Needs review");
  const [pattern, setPattern] = useState(""),
    [vendor, setVendor] = useState(""),
    [posting, setPosting] = useState<Transaction | null>(null),
    [existing, setExisting] = useState("");
  const load = useCallback(async () => {
    async function all<T>(table: string, columns: string, order: string) {
      const result: T[] = [];
      for (let i = 0; ; i += 500) {
        const { data, error } = await db
          .from(table)
          .select(columns)
          .order(order)
          .range(i, i + 499);
        if (error) throw Error(error.message);
        result.push(...(data as unknown as T[]));
        if (data.length < 500) return result;
      }
    }
    const [saved, ledger, rules, members, expenses] = await Promise.all([
      all<Transaction>("finance_transactions", "*", "id"),
      all<BandLedgerEntry>("band_ledger_entries", "*", "sequence"),
      all<Rule>("finance_rules", "*", "pattern"),
      all<Member>("band_members", "id,name", "id"),
      all<{ actual_amount: number; reimbursed: boolean }>(
        "expenses",
        "id,actual_amount,reimbursed",
        "id",
      ),
    ]);
    return {
      saved,
      ledger,
      rules,
      members,
      outstanding: expenses.reduce(
        (sum, r) =>
          sum + (r.reimbursed ? 0 : Math.round(Number(r.actual_amount) * 100)),
        0,
      ),
    };
  }, [db]);
  async function refresh() {
    setData(await load());
  }
  useEffect(() => {
    let active = true;
    load()
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) notice(e.message);
      });
    return () => {
      active = false;
    };
  }, [load]);
  async function run(fn: () => Promise<void>) {
    working(true);
    notice("");
    try {
      await fn();
    } catch (e) {
      notice(e instanceof Error ? e.message : String(e));
    } finally {
      working(false);
    }
  }
  function change(key: string, patch: Partial<Draft>) {
    setEdits((old) => ({ ...old, [key]: { ...old[key], ...patch } }));
  }
  const report = useMemo(
    () => (data ? reportRows(data.saved, data.ledger) : []),
    [data],
  );
  const annual = report.filter((r) => r.date.startsWith(year)),
    period = annual.filter((r) => !month || r.date.slice(5, 7) === month);
  const band = period.filter((r) => r.scope !== "Individual expense");
  const total = (key: "income" | "expense", rows = band) =>
    rows.reduce((sum, r) => sum + r[key], 0);
  const schedules = new Map<string, (typeof report)[number]>();
  for (const r of [...report]
    .filter(
      (r) =>
        r.date <= year + "-" + (month || "12") + "-31" &&
        r.kind === "Operating" &&
        r.scope === "Shared band expense",
    )
    .sort((a, b) => a.date.localeCompare(b.date)))
    if (r.cadence)
      schedules.set(JSON.stringify([r.vendor, r.category, r.member]), r);
  const overview = [
    ["Income", total("income")],
    ["Band expenses", total("expense")],
    ["Net profit / loss", total("income") - total("expense")],
    [
      "Individual expenses",
      total(
        "expense",
        period.filter((r) => r.scope === "Individual expense"),
      ),
    ],
    [
      "Annualized recurring costs",
      [...schedules.values()].reduce((s, r) => s + r.expense * r.cadence, 0),
    ],
  ] as const;
  const by = (key: "vendor" | "category") => {
    const m = new Map<string, number>();
    for (const r of band)
      if (r.expense) m.set(r[key], (m.get(r[key]) || 0) + r.expense);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  async function readFile(file: File) {
    if (!data) return;
    if (file.size > 25 * 1024 * 1024)
      throw Error("Choose a file smaller than 25 MB.");
    let imported: Candidate[] = [];
    if (/\.csv$/i.test(file.name)) {
      const Papa = (await import("papaparse")).default;
      const parsed = Papa.parse<string[]>(await file.text(), {
        skipEmptyLines: true,
      });
      if (parsed.errors.some((e) => e.code === "MissingQuotes"))
        throw Error("Unclosed quote in CSV.");
      imported = await parseRows(parsed.data, data.rules);
    } else {
      const { readFinanceWorkbook } = await import("@/lib/finance-workbook");
      const book = await readFinanceWorkbook(await file.arrayBuffer());
      for (const sheet of book.worksheets) {
        const rows: unknown[][] = [];
        sheet.eachRow((r) => rows.push(Array.from(r.values as unknown[])));
        imported.push(...(await parseRows(rows, data.rules, sheet.name)));
      }
    }
    if (!imported.length)
      throw Error(
        "No dated transactions found. Check Date, Description or Payee, and Amount columns.",
      );
    const known = new Set(data.saved.map((r) => r.fingerprint));
    const fresh = imported.filter((r) => !known.has(r.fingerprint));
    setPreview(fresh);
    setFilter(fresh.some((r) => r.tagged) ? "PocketFuzz tagged" : "Candidates");
    select([]);
    setEdits({});
    setTab("Import & review");
    notice(
      imported.length +
        " transaction rows read. " +
        (imported.length - fresh.length) +
        " previously saved. " +
        fresh.filter((r) => r.suggested && !r.transfer).length +
        " potential band transactions.",
    );
  }
  const source: Review[] = filter === "Saved" ? (data?.saved ?? []) : preview;
  const rows = source
    .filter(
      (r) =>
        (filter !== "PocketFuzz tagged" || (r.tagged && !r.transfer)) &&
        (filter !== "Candidates" || (r.suggested && !r.transfer)) &&
        (!search ||
          [r.vendor, r.description, r.account, r.entry_date]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase())),
    )
    .map((r) => ({ ...r, ...edits[r.fingerprint] }));
  async function save() {
    const chosen = rows.filter((r) => selected.includes(r.fingerprint));
    for (const r of chosen) {
      if (
        r.classification !== "Excluded" &&
        /^\[Unreimbursed\] PFITEM-/i.test(r.description) &&
        !r.paid_by
      )
        throw Error(
          "Choose the paying member for each approved unreimbursed purchase.",
        );
    }
    const newRows = chosen
      .filter((r) => !r.id && !r.transfer && r.classification !== "Excluded")
      .map(writable);
    for (const r of [...newRows, ...chosen.filter((r) => r.id)])
      if (
        !r.vendor.trim() ||
        !r.category.trim() ||
        !Number.isInteger(r.allocated_cents) ||
        r.allocated_cents < 1 ||
        r.allocated_cents > Math.abs(r.signed_cents)
      )
        throw Error(
          "Check vendor, category and allocation on every selected row.",
        );
    if (newRows.length) {
      const { error } = await db.from("finance_transactions").insert(newRows);
      if (error) throw Error(error.message);
    }
    for (const r of chosen.filter((r) => r.id && !r.ledger_id)) {
      if (r.owner_id !== owner) continue;
      const {
        vendor,
        description,
        allocated_cents,
        classification,
        category,
        kind,
        paid_by,
        recurrence,
      } = r;
      if (classification === "Excluded") {
        const bucket = db.storage.from("finance-receipts");
        for (;;) {
          const files = await bucket.list(r.id!, { limit: 100 });
          if (files.error) throw Error(files.error.message);
          if (!files.data.length) break;
          const removed = await bucket.remove(
            files.data.map((file) => r.id + "/" + file.name),
          );
          if (removed.error) throw Error(removed.error.message);
          if (!removed.data?.length) throw Error("Receipt removal failed.");
        }
      }
      const q =
        classification === "Excluded"
          ? db.from("finance_transactions").delete()
          : db.from("finance_transactions").update({
              vendor,
              description,
              allocated_cents,
              classification,
              category,
              kind,
              paid_by,
              recurrence,
            });
      const { error } = await q.eq("id", r.id!);
      if (error) throw Error(error.message);
    }
    await refresh();
    setPreview((p) =>
      p.filter((r) => !chosen.some((c) => c.fingerprint === r.fingerprint)),
    );
    select([]);
    setEdits({});
    notice("Review saved.");
  }
  async function exportBook() {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    const summary = book.addWorksheet("Summary");
    summary.addRows([
      ["Period", year + (month ? "-" + month : "")],
      ...overview.map(([k, v]) => [k, v / 100]),
    ]);
    const detail = book.addWorksheet("Tax year detail");
    detail.addRow([
      "Date",
      "Vendor",
      "Category",
      "Classification",
      "Treatment",
      "Paid by",
      "Description",
      "Cash or allocation",
      "Income",
      "Expense",
    ]);
    for (const r of period)
      detail.addRow([
        r.date,
        r.vendor,
        r.category,
        r.scope,
        r.kind,
        data?.members.find((m) => m.id === r.member)?.name || "",
        r.description,
        r.net / 100,
        r.income / 100,
        r.expense / 100,
      ]);
    const tax = book.addWorksheet("Category totals");
    tax.addRow([
      "Category",
      "Band income",
      "Band operating expense",
      "Asset purchases",
      "Refund activity (signed)",
    ]);
    for (const category of [...new Set(band.map((r) => r.category))].sort()) {
      const entries = band.filter((r) => r.category === category);
      tax.addRow([
        category,
        total("income", entries) / 100,
        total("expense", entries) / 100,
        -entries
          .filter((r) => r.kind === "Asset")
          .reduce((s, r) => s + r.net, 0) / 100,
        entries
          .filter((r) => r.kind === "Refund")
          .reduce((s, r) => s + r.net, 0) / 100,
      ]);
    }
    const recurring = book.addWorksheet("Recurring");
    recurring.addRow([
      "Vendor",
      "Category",
      "Payments per year",
      "Annualized cost",
    ]);
    for (const r of schedules.values())
      recurring.addRow([
        r.vendor,
        r.category,
        r.cadence,
        (r.expense * r.cadence) / 100,
      ]);
    for (const sheet of book.worksheets) {
      sheet.getRow(1).font = { bold: true };
      sheet.columns.forEach((c) => {
        c.width = 22;
      });
      sheet.views = [{ state: "frozen", ySplit: 1 }];
    }
    const bytes = await book.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
    const a = document.createElement("a");
    a.href = url;
    a.download =
      "Pocket-Fuzz-finance-" + year + (month ? "-" + month : "") + ".xlsx";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <>
      <nav className="flex flex-wrap gap-2">
        {["Overview", "Purchase review", "Import & review", "Vendor rules"].map(
          (t) => (
            <button
              className={button + (tab === t ? " bg-red-900" : "")}
              key={t}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ),
        )}
      </nav>
      {message && (
        <p role="status" className="my-4 rounded border border-amber-800 p-3">
          {message}
        </p>
      )}
      {!data ? (
        <p className={panel}>
          {message
            ? "Finance data unavailable. Check migration 11 and finance permissions."
            : "Loading finance records…"}
        </p>
      ) : (
        <>
          <div hidden={tab !== "Purchase review"}>
            <PurchaseReview owner={owner} />
          </div>
          {tab === "Overview" && (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <label>
                  Year{" "}
                  <input
                    className={field}
                    type="number"
                    min="1900"
                    max="2200"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                  />
                </label>
                <label>
                  Month{" "}
                  <select
                    className={field}
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                  >
                    <option value="">Full year</option>
                    {Array.from({ length: 12 }, (_, i) =>
                      String(i + 1).padStart(2, "0"),
                    ).map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => run(exportBook)}
                >
                  Export Excel
                </button>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {overview.map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-stone-800 bg-stone-900 p-4"
                  >
                    <span className="text-sm text-stone-400">{label}</span>
                    <p className="mt-2 text-2xl font-bold tabular-nums">
                      {money(value)}
                    </p>
                  </div>
                ))}
              </div>
              <p className="my-4 text-sm text-stone-300">
                Outstanding show reimbursements across all dates ·{" "}
                {money(data.outstanding)}
              </p>
              <div className="grid gap-4 md:grid-cols-2">
                {(["category", "vendor"] as const).map((k) => (
                  <section className={panel} key={k}>
                    <h2 className="mb-3 text-lg font-bold">Expenses by {k}</h2>
                    {by(k).length
                      ? by(k).map(([name, n]) => (
                          <p
                            key={name}
                            className="flex justify-between border-t border-stone-800 py-2"
                          >
                            <span>{name}</span>
                            <b>{money(n)}</b>
                          </p>
                        ))
                      : "No classified expenses in this period."}
                  </section>
                ))}
              </div>
              <section className={panel}>
                <h2 className="font-bold">Recurring expenses</h2>
                {[...schedules.values()].map((r) => (
                  <p key={JSON.stringify([r.vendor, r.category, r.member])}>
                    {r.vendor} · {money(r.expense)} × {r.cadence}/year
                  </p>
                ))}
              </section>
              {["Asset", "Reimbursement", "Refund", "Review"].map((kind) => (
                <section className={panel} key={kind}>
                  <h2 className="font-bold">
                    {
                      {
                        Asset: "Equipment and asset purchases",
                        Review: "Activity awaiting ledger reconciliation",
                        Refund: "Refunds",
                        Reimbursement: "Reimbursements",
                      }[kind]
                    }
                  </h2>
                  {period
                    .filter((r) => r.kind === kind)
                    .map((r, i) => (
                      <p key={i}>
                        {r.date} · {r.vendor} · {money(r.net)}
                      </p>
                    ))}
                  {!period.some((r) => r.kind === kind) && (
                    <p className="text-stone-400">None in this period.</p>
                  )}
                </section>
              ))}
            </>
          )}
          {tab === "Vendor rules" && (
            <section className={panel}>
              <h2 className="mb-3 font-bold">Vendor matching rules</h2>
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const { error } = await db.from("finance_rules").upsert({
                      pattern: pattern.trim().toLowerCase(),
                      vendor: vendor.trim(),
                    });
                    if (error) throw Error(error.message);
                    await refresh();
                  });
                }}
              >
                <input
                  required
                  minLength={2}
                  aria-label="Text to match"
                  placeholder="Text to match"
                  className={field}
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                />
                <input
                  required
                  placeholder="Vendor name"
                  aria-label="Vendor name"
                  className={field}
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                />
                <button className={button} disabled={busy}>
                  Save rule
                </button>
              </form>
              {data.rules.map((r) => (
                <div
                  key={r.pattern}
                  className="mt-2 flex items-center gap-3 border-t border-stone-800 py-1"
                >
                  <span className="grow">
                    {r.pattern} → {r.vendor}
                  </span>
                  <button
                    className={button}
                    onClick={() => {
                      setPattern(r.pattern);
                      setVendor(r.vendor);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const { error } = await db
                          .from("finance_rules")
                          .delete()
                          .eq("pattern", r.pattern);
                        if (error) throw Error(error.message);
                        await refresh();
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </section>
          )}
          {tab === "Import & review" && (
            <section className={panel}>
              <label className="block font-bold">
                Preview Quicken file{" "}
                <input
                  className={field}
                  disabled={busy}
                  type="file"
                  accept=".csv,.xlsx"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) run(() => readFile(f));
                  }}
                />
              </label>
              <p className="my-2 text-sm text-stone-400">
                Only save band-related activity. Verify mixed-use purchases and
                hosting charges individually. Use Excluded to discard a row.
              </p>
              <div className="my-4 flex flex-wrap gap-2">
                <select
                  aria-label="Review list"
                  className={field}
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value);
                    select([]);
                    setLimit(40);
                  }}
                >
                  {[
                    "Candidates",
                    "PocketFuzz tagged",
                    "All preview rows",
                    "Saved",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <input
                  className={field}
                  placeholder="Search transactions"
                  aria-label="Search transactions"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    select([]);
                  }}
                />
                <button
                  className={button}
                  onClick={() =>
                    select(
                      rows
                        .slice(0, limit)
                        .filter(
                          (r) =>
                            !r.transfer &&
                            !r.ledger_id &&
                            (!r.owner_id || r.owner_id === owner),
                        )
                        .map((r) => r.fingerprint),
                    )
                  }
                >
                  Select displayed
                </button>
                <select
                  className={field}
                  aria-label="Bulk classification"
                  value={bulk}
                  onChange={(e) => setBulk(e.target.value)}
                >
                  {classes.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <button
                  className={button}
                  onClick={() => {
                    for (const r of rows.filter((r) =>
                      selected.includes(r.fingerprint),
                    ))
                      if (
                        /^\[Unreimbursed\] PFITEM-/i.test(r.description) ||
                        !/amazon|vercel|supabase|cloudflare|hosting/i.test(
                          r.vendor + " " + r.description,
                        ) ||
                        ["Needs review", "Excluded"].includes(bulk)
                      )
                        change(r.fingerprint, { classification: bulk });
                  }}
                >
                  Apply classification
                </button>
                <label>
                  Paid by for selected rows{" "}
                  <select
                    className={field}
                    value=""
                    disabled={!selected.length}
                    onChange={(e) => {
                      if (e.target.value)
                        for (const r of rows.filter((r) =>
                          selected.includes(r.fingerprint),
                        ))
                          change(r.fingerprint, { paid_by: e.target.value });
                    }}
                  >
                    <option value="">Choose member</option>
                    {data.members.map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={busy || !selected.length}
                  className={button}
                  onClick={() => run(save)}
                >
                  Save selected ({selected.length})
                </button>
              </div>
              <p className="text-sm text-stone-400">
                {rows.length} transactions
              </p>
              {rows.slice(0, limit).map((r) => (
                <article
                  key={r.id || r.fingerprint}
                  className="my-3 rounded-lg border border-stone-700 p-3"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={"Select " + r.vendor}
                      checked={selected.includes(r.fingerprint)}
                      disabled={
                        !!r.transfer ||
                        !!r.ledger_id ||
                        (!!r.owner_id && owner !== r.owner_id)
                      }
                      onChange={(e) =>
                        select((old) =>
                          e.target.checked
                            ? [...old, r.fingerprint]
                            : old.filter((k) => k !== r.fingerprint),
                        )
                      }
                    />
                    <b>{r.vendor}</b>
                    <span>
                      {r.entry_date} · {money(r.signed_cents)}
                    </span>
                    <small>
                      {r.account} {r.transfer ? "Transfer or card payment" : ""}{" "}
                      {r.ledger_id ? "Linked to ledger" : ""}
                    </small>
                  </div>
                  <fieldset
                    disabled={
                      busy ||
                      r.transfer ||
                      !!r.ledger_id ||
                      (!!r.owner_id && owner !== r.owner_id)
                    }
                    className="mt-2 flex flex-wrap gap-2"
                  >
                    {(["vendor", "description", "category"] as const).map(
                      (k) => (
                        <label key={k} className="grid text-xs">
                          {k}
                          <input
                            className={field}
                            value={r[k]}
                            onChange={(e) =>
                              change(r.fingerprint, { [k]: e.target.value })
                            }
                          />
                        </label>
                      ),
                    )}
                    <label className="grid text-xs">
                      Classification
                      <select
                        className={field}
                        value={r.classification}
                        onChange={(e) =>
                          change(r.fingerprint, {
                            classification: e.target.value,
                          })
                        }
                      >
                        {classes.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                    <label className="grid text-xs">
                      Treatment
                      <select
                        className={field}
                        value={r.kind}
                        onChange={(e) =>
                          change(r.fingerprint, { kind: e.target.value })
                        }
                      >
                        {["Operating", "Refund", "Reimbursement", "Asset"].map(
                          (x) => (
                            <option key={x}>{x}</option>
                          ),
                        )}
                      </select>
                    </label>
                    <label className="grid text-xs">
                      Allocated dollars
                      <input
                        className={field}
                        type="number"
                        step=".01"
                        min=".01"
                        max={Math.abs(r.signed_cents) / 100}
                        value={r.allocated_cents / 100}
                        onChange={(e) =>
                          change(r.fingerprint, {
                            allocated_cents: Math.round(
                              Number(e.target.value) * 100,
                            ),
                          })
                        }
                      />
                    </label>
                    <label className="grid text-xs">
                      Paid by
                      <select
                        className={field}
                        value={r.paid_by || ""}
                        onChange={(e) =>
                          change(r.fingerprint, {
                            paid_by: e.target.value || null,
                          })
                        }
                      >
                        <option value="">Band account</option>
                        {data.members.map((m) => (
                          <option value={m.id} key={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid text-xs">
                      Frequency
                      <select
                        className={field}
                        value={r.recurrence}
                        onChange={(e) =>
                          change(r.fingerprint, {
                            recurrence: Number(e.target.value),
                          })
                        }
                      >
                        {[
                          "One time",
                          "Annual",
                          "Quarterly",
                          "Monthly",
                          "Weekly",
                        ].map((x, i) => (
                          <option key={x} value={[0, 1, 4, 12, 52][i]}>
                            {x}
                          </option>
                        ))}
                      </select>
                    </label>
                  </fieldset>
                  {r.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {r.owner_id === owner && (
                        <label className="text-xs">
                          Attach receipt{" "}
                          <input
                            type="file"
                            className={field}
                            accept="application/pdf,image/png,image/jpeg"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file)
                                run(async () => {
                                  const { error } = await db.storage
                                    .from("finance-receipts")
                                    .upload(
                                      r.id +
                                        "/" +
                                        crypto.randomUUID() +
                                        "." +
                                        file.name.split(".").pop(),
                                      file,
                                    );
                                  if (error) throw Error(error.message);
                                  notice("Receipt attached.");
                                });
                            }}
                          />
                        </label>
                      )}
                      <button
                        className={button}
                        onClick={() =>
                          run(async () => {
                            const bucket = db.storage.from("finance-receipts");
                            const files = await bucket.list(r.id!);
                            if (files.error) throw Error(files.error.message);
                            if (!files.data?.length) {
                              notice("No receipts attached.");
                              return;
                            }
                            for (const f of files.data) {
                              const { data: blob, error } =
                                await bucket.download(r.id + "/" + f.name);
                              if (error) throw Error(error.message);
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = f.name;
                              a.click();
                              setTimeout(() => URL.revokeObjectURL(url), 1000);
                            }
                          })
                        }
                      >
                        Download receipts
                      </button>
                      {!r.ledger_id &&
                        r.owner_id === owner &&
                        ["Shared band expense", "Band income"].includes(
                          r.classification,
                        ) &&
                        (!r.paid_by || r.kind === "Reimbursement") && (
                          <button
                            disabled={!!edits[r.fingerprint]}
                            className={button}
                            onClick={() => {
                              setPosting(
                                data.saved.find((t) => t.id === r.id)!,
                              );
                              setExisting("");
                            }}
                          >
                            Review posting
                          </button>
                        )}
                    </div>
                  )}
                </article>
              ))}
              {rows.length > limit && (
                <button className={button} onClick={() => setLimit(limit + 40)}>
                  Show more
                </button>
              )}
            </section>
          )}
          {posting && (
            <dialog
              open
              aria-label="Approve ledger posting"
              className="fixed inset-0 z-50 m-auto max-w-lg rounded-xl border border-stone-600 bg-stone-900 p-6 text-stone-100 shadow-2xl"
            >
              <h2 className="text-xl font-bold">Approve ledger posting</h2>
              <p className="my-4">
                {posting.entry_date} · {posting.vendor} ·{" "}
                {money(
                  Math.sign(posting.signed_cents) * posting.allocated_cents,
                )}
              </p>
              <label>
                Ledger entry
                <select
                  className={field}
                  value={existing}
                  onChange={(e) => setExisting(e.target.value)}
                >
                  <option value="">Post a new entry</option>
                  {data.ledger
                    .filter(
                      (e) =>
                        !e.voided_at &&
                        Math.round(
                          (Number(e.deposit) - Number(e.payment)) * 100,
                        ) ===
                          Math.sign(posting.signed_cents) *
                            posting.allocated_cents,
                    )
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.entry_date} · {e.payee} · #{e.sequence}
                      </option>
                    ))}
                </select>
              </label>
              <div className="mt-4 flex gap-2">
                <button className={button} onClick={() => setPosting(null)}>
                  Cancel
                </button>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const { error } = await db.rpc("approve_finance_post", {
                        p_id: posting.id,
                        p_existing: existing || null,
                        p_snapshot: writable(posting),
                      });
                      setPosting(null);
                      if (error) throw Error(error.message);
                      await refresh();
                      notice("Ledger posting approved.");
                    })
                  }
                >
                  {existing ? "Approve link" : "Approve and post"}
                </button>
              </div>
            </dialog>
          )}
        </>
      )}
    </>
  );
}
