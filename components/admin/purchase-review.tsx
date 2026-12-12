"use client";
import { useMemo, useState } from "react";
import {
  approvedRows,
  csvRows,
  decisions,
  dollars,
  outputCsv,
  readCharges,
  readItems,
  reviewCsv,
  type Item,
  type Charge,
} from "../../lib/purchase-review";
import "./purchase-review.css";
type Seed = { items: string; charges: string };
type Edits = Pick<
  Item,
  "decision" | "amount" | "category" | "charge" | "notes"
>;
function editable(i: Item): Edits {
  return {
    decision: i.decision,
    amount: i.amount,
    category: i.category,
    charge: i.charge,
    notes: i.notes,
  };
}
function download(name: string, csv: string) {
  const href = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
export default function PurchaseReview({
  seed,
  owner,
}: {
  seed?: Seed;
  owner: string;
}) {
  const storage = "pf-review-v1-" + owner;
  const [items, setItems] = useState<Item[]>(() =>
    seed ? restore(readItems(seed.items)) : [],
  );
  const [charges, setCharges] = useState<Charge[]>(() =>
    seed ? readCharges(seed.charges) : [],
  );
  const [query, search] = useState(""),
    [filter, setFilter] = useState("All decisions"),
    [purpose, setPurpose] = useState("All purposes"),
    [page, setPage] = useState(0),
    [msg, notice] = useState("");
  function restore(rows: Item[]) {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) || "{}");
      return rows.map((r) => ({ ...r, ...saved[r.key] }));
    } catch {
      return rows;
    }
  }
  function saveChanges(rows: Item[]) {
    setItems(rows);
    try {
      const saved = JSON.parse(localStorage.getItem(storage) || "{}");
      for (const i of rows) saved[i.key] = editable(i);
      localStorage.setItem(storage, JSON.stringify(saved));
      notice("");
    } catch {
      notice(
        "Browser storage unavailable. Download a review backup before closing.",
      );
    }
  }
  function update(i: Item, patch: Partial<Edits>) {
    saveChanges(
      items.map((row) => (row.key === i.key ? { ...row, ...patch } : row)),
    );
  }
  async function load(files: FileList | null) {
    try {
      let nextItems: Item[] | undefined,
        nextCharges: Charge[] | undefined,
        backup = false;
      for (const f of Array.from(files || [])) {
        const csv = await f.text();
        const header = csvRows(csv, [])[0] || {};
        if ("Purchased product" in header) {
          nextItems = readItems(csv);
          backup = "Confirmed Quicken row" in header;
        } else if ("Quicken source row" in header)
          nextCharges = readCharges(csv);
        else throw Error("Choose the review items and match charges CSVs.");
      }
      if (nextCharges) setCharges(nextCharges);
      if (nextItems) {
        if (backup) saveChanges(nextItems);
        else setItems(restore(nextItems));
      }
      setPage(0);
      notice("Files loaded.");
    } catch (e) {
      notice((e as Error).message);
    }
  }
  const visible = items.filter(
    (i) =>
      (filter === "All decisions" || i.decision === filter) &&
      (purpose === "All purposes" || i.suggestion === purpose) &&
      [i.title, i.category, i.order, i.charge]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(visible.length / 12));
  const current = Math.min(page, pages - 1);
  const band = items.filter((i) => i.decision === "Band use");
  const editSheet = useMemo(
    () =>
      items.some((i) => i.decision === "Band use")
        ? "data:text/csv;charset=utf-8,%EF%BB%BF" +
          encodeURIComponent(outputCsv(items, charges, "register"))
        : "",
    [items, charges],
  );
  function exportFile(mode: "register" | "finance") {
    try {
      download(
        mode === "finance"
          ? "Pocket-Fuzz-approved-items.csv"
          : "Quicken-existing-charge-edits.csv",
        outputCsv(items, charges, mode),
      );
      notice(
        mode === "finance"
          ? "Ready for Finance → Import & review. Select the paying member before saving."
          : "Use these rows to edit the original Quicken charges. Apply the category, tag, amount and memo to each approved split.",
      );
    } catch (e) {
      notice((e as Error).message);
    }
  }
  let ready = false;
  try {
    ready = approvedRows(items, charges).length > 0;
  } catch {}
  return (
    <section className="pf-review">
      <header>
        <div>
          <small>POCKET FUZZ · BOOKKEEPING</small>
          <h2>Purchase review</h2>
        </div>
        <label className="pf-file">
          Load review CSVs
          <input
            type="file"
            multiple
            accept=".csv"
            onChange={(e) => {
              void load(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </header>
      {!items.length ? (
        <p>
          Choose <b>1 - Review items.csv</b> and <b>2 - Match charges.csv</b>{" "}
          together. Your files are reviewed in this browser.
        </p>
      ) : (
        <>
          <div className="pf-stats">
            {[
              ["Items", items.length],
              [
                "Needs review",
                items.filter((i) => i.decision === "Needs review").length,
              ],
              ["Approved for band", band.length],
            ].map(([k, v]) => (
              <div key={k}>
                <span>{k}</span>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <div className="pf-tools">
            <input
              aria-label="Search purchases"
              placeholder="Search product, category or order"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setPage(0);
              }}
            />
            <select
              aria-label="Decision"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              {["All decisions", ...decisions].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select
              aria-label="Suggested purpose"
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                setPage(0);
              }}
            >
              {["All purposes", ...new Set(items.map((i) => i.suggestion))].map(
                (v) => (
                  <option key={v}>{v}</option>
                ),
              )}
            </select>
          </div>
          {visible.slice(current * 12, current * 12 + 12).map((i) => {
            const candidate = charges.find((c) => c.row === i.candidate),
              linked = charges.find((c) => c.row === i.charge);
            const only =
              items.filter((other) => other.order === i.order).length === 1;
            return (
              <article key={i.key}>
                <div className="pf-meta">
                  {i.date} · {i.order} · {i.suggestion}
                </div>
                <h3>{i.title}</h3>
                {i.status && <p>{i.status}</p>}
                <div className="pf-grid">
                  <label>
                    Review decision
                    <select
                      value={i.decision}
                      onChange={(e) => update(i, { decision: e.target.value })}
                    >
                      {decisions.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quicken category
                    <input
                      value={i.category}
                      onChange={(e) => update(i, { category: e.target.value })}
                    />
                  </label>
                  <label>
                    Matched register charge
                    <select
                      value={i.charge}
                      onChange={(e) => update(i, { charge: e.target.value })}
                    >
                      <option value="">Choose verified charge</option>
                      {charges.map((c) => (
                        <option key={c.row} value={c.row}>
                          {c.row === candidate?.row ? "Suggested · " : ""}
                          {c.date} · {dollars(c.amount)} · {c.account} · #
                          {c.row}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Band portion ($)
                    <input
                      type="number"
                      min="0.01"
                      step=".01"
                      value={i.amount}
                      placeholder="Item incl. tax"
                      onChange={(e) => update(i, { amount: e.target.value })}
                    />
                  </label>
                </div>
                {candidate && !linked && (
                  <button onClick={() => update(i, { charge: candidate.row })}>
                    Confirm suggested charge · {candidate.date} ·{" "}
                    {dollars(candidate.amount)}
                  </button>
                )}
                {only && linked && (
                  <button
                    onClick={() =>
                      update(i, { amount: Math.abs(linked.amount).toFixed(2) })
                    }
                  >
                    Use full charge · {dollars(Math.abs(linked.amount))}
                  </button>
                )}
              </article>
            );
          })}
          <div className="pf-tools">
            <button disabled={!current} onClick={() => setPage(current - 1)}>
              Previous
            </button>
            <span>
              {visible.length} items · Page {current + 1} of {pages}
            </span>
            <button
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </div>
          <footer>
            <h3>Review outputs</h3>
            <p>
              Approved items are unreimbursed. In Quicken, edit each existing
              charge or split using its category, <b>PocketFuzz</b> tag and item
              reference in the memo. Preserve the original charge total.
            </p>
            <div className="pf-tools">
              <button
                onClick={() =>
                  download("Amazon-item-review-backup.csv", reviewCsv(items))
                }
              >
                Save review backup
              </button>
              {editSheet ? (
                <a
                  className="pf-export"
                  download="Quicken-existing-charge-edits.csv"
                  href={editSheet}
                  onClick={() =>
                    notice(
                      "Requested Quicken-existing-charge-edits.csv. Check the browser downloads list (Ctrl + J).",
                    )
                  }
                >
                  Export Quicken edit sheet
                </a>
              ) : (
                <button disabled>Export Quicken edit sheet</button>
              )}
              <button onClick={() => exportFile("finance")}>
                Export approved finance CSV
              </button>
            </div>
            <p>
              {band.length
                ? band.length +
                  " band-use items in the Quicken sheet. Incomplete charges appear as drafts."
                : "Choose Band use on an item above to enable the Quicken download."}
            </p>
            {band.length > 0 && !ready && (
              <p>
                Confirm the category for each approved item, matching charge and
                band portion to export the finance CSV.
              </p>
            )}
          </footer>
        </>
      )}
      {msg && (
        <p role="status" className="pf-status">
          {msg}
        </p>
      )}
    </section>
  );
}
