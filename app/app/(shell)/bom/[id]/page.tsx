import Link from "next/link";
import { notFound } from "next/navigation";
import { DocStatus } from "@/components/DocStatus";
import { QuoteUpload } from "@/components/QuoteUpload";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { BOM_CATEGORIES, BOM_OPEN, RECEIVE_ISSUES, UNCATEGORISED } from "@/lib/warehouse/bom";
import { loadBomView, type QuoteLineView } from "@/lib/warehouse/bom-data";
import { rand } from "@/lib/warehouse/returns";
import { randomUUID } from "node:crypto";
import { addBomLine, addQuote, bomStep, cancelBom, chooseLowest, orderFromSupplier, receiveLine, saveBomHeader, saveBomLines, unorderLine, updateQuote, withdrawQuote } from "../actions";

export const metadata = { title: "BOM" };

const qty = (n: number | null | undefined) => (n === null || n === undefined ? "—" : Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 3 }));
const when = (iso: string) => new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });

export default async function BomPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) notFound();
  const view = await loadBomView(ctx, id);
  if (!view) notFound();
  const { bom, lines, quotes, quoteLines, totals, vatRate, bySupplier, orders, noSupplier } = view;

  const open = BOM_OPEN.includes(bom.status);
  const canEditBom = open && ctx.can("boms", "edit");
  const canApprove = ctx.can("boms", "approve");
  const mine = (bom.submitted_by_email ?? "").toLowerCase() === ctx.email.toLowerCase();
  // Who may order and receive (the database checks the same: bom_may_buy, bom_may_receive).
  const mayBuy = ctx.canManageUsers || ctx.can("quotes", "edit");
  const mayReceive = mayBuy || ctx.can("stock_screen", "view");
  const canEditLines = open && ctx.can("bom_lines", "edit");
  const canAddLine = open && ctx.can("bom_lines", "create");
  const canQuote = open && ctx.can("quotes", "create") && ctx.can("quote_lines", "create");
  const canEditQuote = open && ctx.can("quotes", "edit") && ctx.can("quote_lines", "edit");
  const toBuy = lines.filter((l) => l.toOrder > 0);
  const standingQuotes = quotes.filter((q) => q.status === "Received");
  const quotedSuppliers = new Set(standingQuotes.map((q) => q.supplier_id));

  const { data: supplierRows } = canQuote
    ? await ctx.supabase.from("suppliers").select("id, name").eq("company_id", ctx.companyId).eq("active", true).order("name")
    : { data: [] as any[] };
  const suppliers = ((supplierRows ?? []) as any[]).filter((s) => !quotedSuppliers.has(s.id));
  const uploadLines = toBuy.map((l) => ({ id: l.id, line_no: l.line_no, code: l.code ?? null, description: l.description }));
  const priceOn = (quoteId: string, lineId: string) => quoteLines.find((ql) => ql.quote_id === quoteId && ql.bom_line_id === lineId);

  // Lines grouped by category, in sheet order.
  const groups: { category: string; lines: typeof lines }[] = [];
  for (const l of lines) {
    const g = groups[groups.length - 1];
    if (g && g.category === l.category) g.lines.push(l);
    else groups.push({ category: l.category, lines: [l] });
  }

  const priceTable = (quoteId: string | null) => (
    <div className="tablewrap">
      <table className="list">
        <thead><tr><th>#</th><th>Item</th><th className="num">To buy</th><th>Unit price ex VAT (R)</th><th>Lead time (days)</th><th>Note</th></tr></thead>
        <tbody>
          {toBuy.map((l) => {
            const ql = quoteId ? priceOn(quoteId, l.id) : undefined;
            return (
              <tr key={l.id}>
                <td>{l.line_no}</td>
                <td>{l.code ? <strong>{l.code} </strong> : null}{l.description}<div className="small muted">{l.category}</div></td>
                <td className="num">{qty(l.toOrder)} {l.unit ?? ""}</td>
                <td><input name={`price_${l.id}`} inputMode="decimal" defaultValue={ql ? String(ql.unit_price) : ""} style={{ width: 120 }} aria-label={`Unit price, line ${l.line_no}`} /></td>
                <td><input name={`lead_${l.id}`} inputMode="numeric" defaultValue={ql?.lead_time_days ?? ""} style={{ width: 80 }} aria-label={`Lead time, line ${l.line_no}`} /></td>
                <td><input name={`qnote_${l.id}`} defaultValue={ql?.note ?? ""} style={{ minWidth: 120 }} aria-label={`Note, line ${l.line_no}`} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="stack">
      <p className="small"><Link href="/app/bom">← BOMs</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">BOM</p>
          <h1>{bom.number} <DocStatus value={bom.status} /></h1>
          <p className="muted">
            From <Link href={`/app/requests/${bom.request_id}`}>{bom.request_number}</Link>
            {bom.site_name ? ` · ${bom.site_name}` : ""}{bom.title ? ` · ${bom.title}` : ""}
          </p>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/print/bom/${bom.id}`}>Print BOM sheet</a>
          <a className="btn ghost small" href={`/print/bom/${bom.id}?qty=1`}>Print quantities only</a>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {bom.status === "Cancelled" && <p className="notice">Cancelled: {bom.cancel_reason}</p>}

      <section className="grid cols-3">
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">From the shelf (warehouse value)</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(totals.warehouseValue)}</span></span>
          {totals.linesNoCost > 0 && <span className="small muted">{totals.linesNoCost} line{totals.linesNoCost === 1 ? "" : "s"} from stock with no unit cost on the stock list.</span>}
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">To buy, ex VAT</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(totals.toBuyExVat)}</span></span>
          <span className="small muted">
            {totals.linesToBuy} line{totals.linesToBuy === 1 ? "" : "s"} to buy
            {totals.linesUnpriced ? ` · ${totals.linesUnpriced} without a chosen price yet` : " · every line priced"}
          </span>
        </div>
        <div className="card stack" style={{ gap: 4 }}>
          <span className="label">To buy, incl VAT ({Math.round(vatRate * 10000) / 100}%)</span>
          <span className="stat"><span className="value" style={{ fontSize: 28 }}>{rand(totals.toBuyInclVat)}</span></span>
          <span className="small muted">VAT {rand(totals.vat)}</span>
        </div>
      </section>

      {bySupplier.length > 0 && (
        <p className="small">
          <strong>By supplier, at the chosen prices:</strong> {bySupplier.map((s) => `${s.name} ${rand(s.exVat)} (${s.lines} line${s.lines === 1 ? "" : "s"})`).join(" · ")}
        </p>
      )}

      {/* ── Where it is in sign-off and approval, and the next step for this person ── */}
      <section className="card stack" style={{ gap: 10 }}>
        <div className="grid cols-3 small">
          <div>
            <span className="label">Quantities signed off</span>
            <div>{bom.qty_signed_off_at ? `${bom.qty_signed_off_by_name ?? bom.qty_signed_off_by_email} · ${when(bom.qty_signed_off_at)}` : "Not yet"}</div>
          </div>
          <div>
            <span className="label">Submitted for approval</span>
            <div>{bom.submitted_at && (bom.status === "Awaiting Approval" || bom.status === "Approved") ? `${bom.submitted_by_name ?? bom.submitted_by_email} · ${when(bom.submitted_at)}` : "Not yet"}</div>
          </div>
          <div>
            <span className="label">Approved</span>
            <div>{bom.approved_at ? `${bom.approved_by_name ?? bom.approved_by_email} · ${when(bom.approved_at)}` : "Not yet"}</div>
          </div>
        </div>
        {bom.status === "Quoting" && bom.rejected_at && bom.rejection_reason && (!bom.submitted_at || bom.rejected_at > bom.submitted_at) && (
          <p className="notice" style={{ margin: 0 }}>
            Rejected by {bom.rejected_by_name ?? bom.rejected_by_email} · {when(bom.rejected_at)}: {bom.rejection_reason}. Put it right and submit it again.
          </p>
        )}

        {bom.status === "Draft" &&
          (canApprove ? (
            <form action={bomStep} className="row">
              <input type="hidden" name="id" value={bom.id} />
              <input type="hidden" name="action" value="signoff" />
              <SubmitButton className="btn primary" pendingText="Signing off…">Sign off quantities and open for quotes</SubmitButton>
              <span className="small muted">Management checks what is to be bought before quotes are asked for.</span>
            </form>
          ) : (
            <p className="small muted" style={{ margin: 0 }}>Next: Management (an access level that may approve BOMs) signs off the quantities, then it goes out for quotes.</p>
          ))}

        {bom.status === "Quoting" && (
          <div className="row">
            {canEditBom && (
              <form action={bomStep}>
                <input type="hidden" name="id" value={bom.id} />
                <input type="hidden" name="action" value="submit" />
                <SubmitButton className="btn primary" pendingText="Submitting…">Submit for approval</SubmitButton>
              </form>
            )}
            {canEditLines && standingQuotes.length > 0 && (
              <form action={chooseLowest}>
                <input type="hidden" name="id" value={bom.id} />
                <SubmitButton className="btn ghost" pendingText="Choosing…">Choose the lowest price on every line</SubmitButton>
              </form>
            )}
            {canEditBom && (
              <form action={bomStep}>
                <input type="hidden" name="id" value={bom.id} />
                <input type="hidden" name="action" value="back_to_draft" />
                <SubmitButton className="btn ghost" pendingText="Saving…">Back to Draft</SubmitButton>
              </form>
            )}
            {totals.linesUnpriced > 0 && <span className="small muted">Choose a price on every line to buy ({totals.linesUnpriced} without one) before submitting.</span>}
          </div>
        )}

        {bom.status === "Awaiting Approval" &&
          (!canApprove ? (
            <p className="small muted" style={{ margin: 0 }}>Waiting for Management to approve or reject it.</p>
          ) : mine ? (
            <p className="small muted" style={{ margin: 0 }}>You submitted {bom.number}, so somebody else approves or rejects it.</p>
          ) : (
            <div className="grid cols-2">
              <form action={bomStep} className="stack" style={{ gap: 8 }}>
                <input type="hidden" name="id" value={bom.id} />
                <input type="hidden" name="action" value="approve" />
                <label className="field"><span>Note (optional)</span><input name="reason" /></label>
                <div><SubmitButton className="btn primary" pendingText="Approving…">Approve {rand(totals.toBuyInclVat)} incl VAT</SubmitButton></div>
              </form>
              <form action={bomStep} className="stack" style={{ gap: 8 }}>
                <input type="hidden" name="id" value={bom.id} />
                <input type="hidden" name="action" value="reject" />
                <label className="field"><span>Why is it rejected? (the buyer sees this)</span><input name="reason" required minLength={6} /></label>
                <div><SubmitButton className="btn ghost" pendingText="Rejecting…">Reject, back to Quoting</SubmitButton></div>
              </form>
            </div>
          ))}

        {bom.status === "Approved" && <p className="small" style={{ margin: 0 }}><strong>Approved.</strong> Its lines, prices and quotes are locked. Order from each supplier below.</p>}
      </section>

      {/* ── Purchase orders, ordering and receiving (phase 3), on an approved BOM ── */}
      {bom.status === "Approved" && (
        <section className="stack">
          <h2>Purchase orders</h2>
          <p className="small muted" style={{ margin: 0 }}>One purchase order per supplier, at the approved prices, ex VAT.</p>
          {noSupplier.length > 0 && (
            <p className="notice" style={{ margin: 0 }}>
              {noSupplier.length} line{noSupplier.length === 1 ? "" : "s"} to buy have no supplier and are on no order: {noSupplier.map((l: any) => `#${l.line_no} ${l.description}`).join(" · ")}
            </p>
          )}
          {orders.length === 0 && <p className="small muted">Nothing on this BOM is bought from a supplier.</p>}
          {orders.map((o) => {
            const open = o.lines.length - o.ordered;
            return (
              <div key={o.quote.id} className="card stack" style={{ gap: 10 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <div>
                    <strong>{o.quote.supplier_name}</strong> · <strong>{o.po}</strong>
                    <div className="small muted">
                      {[o.supplier?.contact_name, o.supplier?.email, o.supplier?.phone].filter(Boolean).join(" · ")}
                      {o.quote.quote_ref ? ` · their quote ${o.quote.quote_ref}` : ""}
                    </div>
                  </div>
                  <span className={`pill ${open === 0 ? (o.received === o.lines.length ? "done" : "dispatched") : o.ordered ? "partial" : "pending"}`}>
                    {open === 0 ? (o.received === o.lines.length ? "Ordered, all received" : "Ordered") : o.ordered ? `${o.ordered} of ${o.lines.length} ordered` : "Not ordered"}
                  </span>
                </div>
                <div className="tablewrap">
                  <table className="list">
                    <thead>
                      <tr><th>#</th><th>Item</th><th className="num">To buy</th><th className="num">Unit price</th><th className="num">Total ex VAT</th><th>Ordered</th><th>Received</th></tr>
                    </thead>
                    <tbody>
                      {o.lines.map((l: any) => {
                        const outstanding = l.ordered_at ? Math.max(0, Number(l.qty_ordered) - Number(l.qty_received)) : null;
                        return (
                          <tr key={l.id}>
                            <td>{l.line_no}</td>
                            <td style={{ minWidth: 200 }}>
                              {l.code ? <strong>{l.code} </strong> : null}{l.description}{l.unit ? <span className="muted"> · {l.unit}</span> : null}
                              {l.receiving_log && (
                                <details>
                                  <summary className="small">Receiving log</summary>
                                  <p className="small" style={{ whiteSpace: "pre-line", margin: "4px 0 0" }}>{String(l.receiving_log).replace(/ \[r:[A-Za-z0-9-]+\]/g, "")}</p>
                                </details>
                              )}
                            </td>
                            <td className="num">{qty(l.toOrder)}</td>
                            <td className="num">{l.chosen ? rand(l.chosen.ql.unit_price) : "—"}</td>
                            <td className="num">{l.lineTotal === null ? "—" : rand(l.lineTotal)}</td>
                            <td className="small">
                              {l.ordered_at ? (
                                <>
                                  {qty(l.qty_ordered)} · {when(l.ordered_at)}
                                  <div className="muted">{l.ordered_by_name}</div>
                                  {Number(l.qty_ordered) !== l.toOrder && <div>To buy is now {qty(l.toOrder)}</div>}
                                  {mayBuy && Number(l.qty_received) === 0 && (
                                    <details>
                                      <summary>Undo order</summary>
                                      <form action={unorderLine} className="stack" style={{ gap: 6, marginTop: 6 }}>
                                        <input type="hidden" name="id" value={bom.id} />
                                        <input type="hidden" name="line_id" value={l.id} />
                                        <input type="hidden" name="line_no" value={l.line_no} />
                                        <input name="reason" required minLength={6} placeholder="Why" aria-label={`Why line ${l.line_no} is no longer ordered`} />
                                        <div><SubmitButton className="btn ghost small" pendingText="Undoing…">Undo order</SubmitButton></div>
                                      </form>
                                    </details>
                                  )}
                                </>
                              ) : (
                                <span className="muted">Not yet</span>
                              )}
                            </td>
                            <td className="small" style={{ minWidth: 220 }}>
                              {l.ordered_at ? (
                                <>
                                  <div>
                                    <strong>{qty(l.qty_received)}</strong> of {qty(l.qty_ordered)}
                                    {outstanding ? <span className="muted"> · {qty(outstanding)} outstanding</span> : Number(l.qty_received) > Number(l.qty_ordered) ? " · over" : " · all received"}
                                  </div>
                                  {l.received_at && <div className="muted">Last: {l.received_by_name} · {when(l.received_at)}</div>}
                                  {mayReceive && (
                                    <details>
                                      <summary>Record a delivery</summary>
                                      <form action={receiveLine} className="stack" style={{ gap: 6, marginTop: 6 }}>
                                        <input type="hidden" name="id" value={bom.id} />
                                        <input type="hidden" name="line_id" value={l.id} />
                                        <input type="hidden" name="line_no" value={l.line_no} />
                                        <input type="hidden" name="key" value={randomUUID()} />
                                        <input name="qty" inputMode="decimal" required defaultValue={outstanding ? String(outstanding) : ""} placeholder="Qty that arrived" aria-label={`Quantity that arrived, line ${l.line_no}`} />
                                        <select name="issue" defaultValue="" aria-label={`Problem with the delivery, line ${l.line_no}`}>
                                          <option value="">No problem</option>
                                          {RECEIVE_ISSUES.map((i) => <option key={i}>{i}</option>)}
                                        </select>
                                        <input name="note" placeholder="Note (supplier delivery note no., damage…)" aria-label={`Note, line ${l.line_no}`} />
                                        <div><SubmitButton className="btn ghost small" pendingText="Recording…">Record delivery</SubmitButton></div>
                                      </form>
                                    </details>
                                  )}
                                </>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span className="small">Total ex VAT <strong>{rand(o.exVat)}</strong> · incl VAT <strong>{rand(o.inclVat)}</strong></span>
                  <div className="row">
                    {mayBuy && open > 0 && (
                      <form action={orderFromSupplier}>
                        <input type="hidden" name="id" value={bom.id} />
                        <input type="hidden" name="quote_id" value={o.quote.id} />
                        <input type="hidden" name="po" value={o.po} />
                        <SubmitButton className="btn primary small" pendingText="Marking…">{o.ordered ? `Mark the other ${open} ordered` : `Mark ordered (${open} line${open === 1 ? "" : "s"})`}</SubmitButton>
                      </form>
                    )}
                    <a className="btn ghost small" href={`/print/po/${bom.id}?quote=${o.quote.id}`}>Print order</a>
                    <a className="btn ghost small" href={`/api/bom/po?bom=${bom.id}&quote=${o.quote.id}`}>Excel</a>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <form action={saveBomLines} className="stack">
        <input type="hidden" name="id" value={bom.id} />
        <div className="tablewrap">
          <table className="list">
            <thead>
              <tr>
                <th>#</th><th>Item</th><th>Category</th><th className="num">Required</th><th className="num">Warehouse</th><th className="num">From stock</th>
                <th className="num">To buy</th><th className="num">Unit cost</th><th>Buy from (price ex VAT)</th><th className="num">Line total</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => [
                <tr key={`h-${g.category}`}><td colSpan={10} style={{ background: "var(--surface-sunk)" }}><strong>{g.category}</strong></td></tr>,
                ...g.lines.map((l) => {
                  const handAdded = !l.request_line_id;
                  return (
                    <tr key={l.id}>
                      <td>{l.line_no}</td>
                      <td style={{ minWidth: 220 }}>
                        {canEditLines && handAdded ? (
                          <div className="stack" style={{ gap: 4 }}>
                            <input name={`desc_${l.id}`} defaultValue={l.description} aria-label={`Description, line ${l.line_no}`} />
                            <input name={`unit_${l.id}`} defaultValue={l.unit ?? ""} placeholder="Unit" style={{ width: 100 }} aria-label={`Unit, line ${l.line_no}`} />
                          </div>
                        ) : (
                          <>{l.code ? <strong>{l.code} </strong> : null}{l.description}{l.unit ? <span className="muted"> · {l.unit}</span> : null}</>
                        )}
                        <div className="small muted">{l.line_type === "Service" ? "Service" : handAdded ? "Added by hand" : "From the request"}</div>
                        {canEditLines ? (
                          <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: "nowrap" }}>
                            <input name={`note_${l.id}`} defaultValue={l.note ?? ""} placeholder="Note" aria-label={`Note, line ${l.line_no}`} />
                            <input type="date" name={`needed_${l.id}`} defaultValue={l.needed_by ?? ""} title="Needed by" aria-label={`Needed by, line ${l.line_no}`} style={{ width: 150, flex: "none" }} />
                          </div>
                        ) : (
                          <>
                            {l.note ? <div className="small">{l.note}</div> : null}
                            {l.needed_by ? <div className="small muted">Needed by {l.needed_by}</div> : null}
                          </>
                        )}
                      </td>
                      <td>
                        {canEditLines ? (
                          <select name={`category_${l.id}`} defaultValue={l.categorySet ? l.category : ""} aria-label={`Category, line ${l.line_no}`} style={{ minWidth: 170 }}>
                            <option value="">{UNCATEGORISED}</option>
                            {BOM_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                          </select>
                        ) : (
                          <span className="small">{l.category}</span>
                        )}
                      </td>
                      <td className="num">
                        {canEditLines && handAdded ? (
                          <input name={`qty_${l.id}`} inputMode="decimal" defaultValue={String(l.qty_required)} style={{ width: 80 }} aria-label={`Quantity, line ${l.line_no}`} />
                        ) : (
                          qty(l.qty_required)
                        )}
                      </td>
                      <td className="num">{l.line_type === "Service" ? "—" : qty(l.qty_warehouse)}</td>
                      <td className="num">{qty(l.fromStock)}</td>
                      <td className="num"><strong>{qty(l.toOrder)}</strong></td>
                      <td className="num">{l.warehouse_unit_cost === null ? "—" : rand(Number(l.warehouse_unit_cost))}</td>
                      <td style={{ minWidth: 200 }}>
                        {l.toOrder <= 0 ? (
                          <span className="small muted">Nothing to buy</span>
                        ) : l.prices.length === 0 ? (
                          <span className="small muted">No price yet</span>
                        ) : l.chosen ? (
                          <span>
                            {l.chosen.quote.supplier_name} · {rand(l.chosen.ql.unit_price)}
                            <div className="small muted">{l.choice_manual ? "Chosen by hand" : l.prices[0]?.id === l.chosen.ql.id ? "Cheapest" : "Chosen"}</div>
                          </span>
                        ) : (
                          <span className="small muted">Not chosen</span>
                        )}
                      </td>
                      <td className="num">{l.lineTotal === null ? "—" : rand(l.lineTotal)}</td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>
        </div>
        {canEditLines && <div><SubmitButton pendingText="Saving…">Save lines</SubmitButton></div>}
      </form>

      {standingQuotes.length > 0 && toBuy.length > 0 && (
        <section className="stack">
          <h2>Price comparison</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Each item's price from each supplier, per unit ex VAT, with the line total below it. The cheapest is chosen by default;
            choose another supplier for an item and it stays chosen until you change it.
          </p>
          <form action={saveBomLines} className="stack">
            <input type="hidden" name="id" value={bom.id} />
            <div className="tablewrap">
              <table className="list">
                <thead>
                  <tr>
                    <th>#</th><th>Item</th><th className="num">To buy</th>
                    {standingQuotes.map((q) => <th key={q.id} className="num">{q.supplier_name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {toBuy.map((l) => {
                    const cheapest = l.prices.length ? Math.min(...(l.prices as QuoteLineView[]).map((p) => p.unit_price)) : null;
                    return (
                      <tr key={l.id}>
                        <td>{l.line_no}</td>
                        <td style={{ minWidth: 200 }}>
                          {l.code ? <strong>{l.code} </strong> : null}{l.description}
                          <div className="small muted">{l.category}{l.choice_manual ? " · chosen by hand" : ""}</div>
                        </td>
                        <td className="num">{qty(l.toOrder)} {l.unit ?? ""}</td>
                        {standingQuotes.map((q) => {
                          const p = (l.prices as QuoteLineView[]).find((x) => x.quote_id === q.id);
                          if (!p) return <td key={q.id} className="num muted small">No price</td>;
                          const isChosen = l.chosen?.ql.id === p.id;
                          const isCheapest = p.unit_price === cheapest;
                          return (
                            <td key={q.id} className="num" style={isChosen ? { background: "var(--surface-sunk)", boxShadow: "inset 0 0 0 2px var(--volt)" } : undefined}>
                              <label style={{ display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center", cursor: canEditLines ? "pointer" : "default" }}>
                                <span>
                                  <strong>{rand(p.unit_price)}</strong>
                                  <div className="small muted">{rand(Math.round(l.toOrder * p.unit_price * 100) / 100)}{p.lead_time_days !== null ? ` · ${p.lead_time_days}d` : ""}</div>
                                  <div className="small">{[isCheapest ? "Lowest" : "", isChosen ? "Chosen" : ""].filter(Boolean).join(" · ")}</div>
                                </span>
                                {canEditLines && (
                                  <input
                                    type="radio"
                                    name={`choice_${l.id}`}
                                    value={p.id}
                                    defaultChecked={isChosen}
                                    aria-label={`Buy line ${l.line_no} from ${q.supplier_name} at ${rand(p.unit_price)}`}
                                    style={{ width: 22, height: 22, flex: "none" }}
                                  />
                                )}
                              </label>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3}><strong>Total ex VAT</strong> <span className="small muted">for the lines each supplier priced</span></td>
                    {standingQuotes.map((q) => {
                      const mine = toBuy.map((l) => ({ l, p: (l.prices as QuoteLineView[]).find((x) => x.quote_id === q.id) })).filter((x) => x.p);
                      const total = Math.round(mine.reduce((t, x) => t + x.l.toOrder * x.p!.unit_price, 0) * 100) / 100;
                      return (
                        <td key={q.id} className="num">
                          <strong>{rand(total)}</strong>
                          <div className="small muted">{mine.length} of {toBuy.length} priced</div>
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
            {canEditLines && (
              <div className="row">
                <SubmitButton pendingText="Saving…">Save chosen suppliers</SubmitButton>
                <span className="small muted">Chosen total: {rand(totals.toBuyExVat)} ex VAT{totals.linesUnpriced ? ` · ${totals.linesUnpriced} line${totals.linesUnpriced === 1 ? "" : "s"} without a chosen price` : ""}</span>
              </div>
            )}
          </form>
        </section>
      )}

      <section className="stack">
        <h2>Supplier quotes</h2>
        {quotes.length === 0 && <p className="small muted">No quotes yet.{bom.status === "Draft" ? " Send the BOM out for quotes first." : ""}</p>}
        {quotes.map((qt) => {
          const priced = quoteLines.filter((ql) => ql.quote_id === qt.id);
          const total = Math.round(priced.reduce((t, ql) => t + (lines.find((l) => l.id === ql.bom_line_id)?.toOrder ?? 0) * ql.unit_price, 0) * 100) / 100;
          return (
            <details key={qt.id} className="card">
              <summary>
                <strong>{qt.supplier_name}</strong> · {qt.status} · {priced.length} of {toBuy.length} lines priced · {rand(total)} ex VAT for what it prices
                {qt.quote_ref ? ` · ref ${qt.quote_ref}` : ""}{qt.valid_until ? ` · valid until ${qt.valid_until}` : ""}
              </summary>
              {qt.status === "Withdrawn" ? (
                <p className="small" style={{ marginTop: 8 }}>Withdrawn: {qt.withdrawn_reason}</p>
              ) : canEditQuote ? (
                <div className="stack" style={{ marginTop: 12 }}>
                  <form action={updateQuote} className="stack">
                    <input type="hidden" name="id" value={bom.id} />
                    <input type="hidden" name="quote_id" value={qt.id} />
                    <div className="grid cols-3">
                      <label className="field"><span>Quote reference</span><input name="quote_ref" defaultValue={qt.quote_ref ?? ""} /></label>
                      <label className="field"><span>Quote date</span><input type="date" name="quote_date" defaultValue={qt.quote_date ?? ""} /></label>
                      <label className="field"><span>Valid until</span><input type="date" name="valid_until" defaultValue={qt.valid_until ?? ""} /></label>
                    </div>
                    <QuoteUpload lines={uploadLines} templateHref={`/api/bom/quote-template?bom=${bom.id}&quote=${qt.id}`} />
                    {priceTable(qt.id)}
                    <label className="field"><span>Notes</span><input name="notes" defaultValue={qt.notes ?? ""} /></label>
                    <p className="small muted" style={{ margin: 0 }}>A price left blank on a line already priced is kept.</p>
                    <div><SubmitButton pendingText="Saving…">Save quote</SubmitButton></div>
                  </form>
                  <form action={withdrawQuote} className="row">
                    <input type="hidden" name="id" value={bom.id} />
                    <input type="hidden" name="quote_id" value={qt.id} />
                    <input name="reason" required minLength={3} placeholder="Why it is withdrawn" aria-label="Reason the quote is withdrawn" style={{ maxWidth: 320 }} />
                    <SubmitButton className="btn ghost small" pendingText="Withdrawing…">Withdraw quote</SubmitButton>
                  </form>
                </div>
              ) : null}
            </details>
          );
        })}

        {canQuote && bom.status === "Quoting" && toBuy.length > 0 && (
          <details className="card" open={standingQuotes.length === 0}>
            <summary><strong>Add a supplier's quote</strong></summary>
            {suppliers.length === 0 ? (
              <p className="small" style={{ marginTop: 8 }}>
                Every active supplier already has a quote on this BOM. <Link href="/app/suppliers">Add a supplier</Link> first.
              </p>
            ) : (
              <form action={addQuote} className="stack" style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={bom.id} />
                <div className="grid cols-3">
                  <label className="field">
                    <span>Supplier</span>
                    <select name="supplier_id" required defaultValue="">
                      <option value="" disabled>Choose a supplier</option>
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                  <label className="field"><span>Quote reference</span><input name="quote_ref" /></label>
                  <label className="field"><span>Quote date</span><input type="date" name="quote_date" /></label>
                  <label className="field"><span>Valid until</span><input type="date" name="valid_until" /></label>
                </div>
                <p className="small muted" style={{ margin: 0 }}>Prices per unit, in rand, ex VAT. Leave a line blank if the supplier didn't quote it.</p>
                <QuoteUpload lines={uploadLines} templateHref={`/api/bom/quote-template?bom=${bom.id}`} />
                {priceTable(null)}
                <label className="field"><span>Notes</span><input name="notes" /></label>
                <div><SubmitButton pendingText="Saving…">Save quote</SubmitButton></div>
              </form>
            )}
          </details>
        )}
      </section>

      {canAddLine && (
        <details className="card">
          <summary><strong>Add a line</strong> (labour, travel, or stock not on the request)</summary>
          <form action={addBomLine} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={bom.id} />
            <div className="grid cols-3">
              <label className="field">
                <span>Category</span>
                <select name="category" defaultValue="">
                  <option value="">{UNCATEGORISED}</option>
                  {BOM_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="field"><span>Stock code (optional)</span><input name="code" placeholder="From the stock list" /></label>
              <label className="field"><span>Description</span><input name="description" placeholder="Taken from the stock list if blank" /></label>
              <label className="field"><span>Quantity</span><input name="qty" inputMode="decimal" required /></label>
              <label className="field"><span>Unit</span><input name="unit" placeholder="e.g. Each, Day, Hour" /></label>
              <label className="field"><span>Needed by</span><input type="date" name="needed_by" /></label>
            </div>
            <p className="small muted" style={{ margin: 0 }}>A line added here has no warehouse count, so all of it is to be bought. Labour, travel and professional services are services.</p>
            <div><SubmitButton pendingText="Adding…">Add line</SubmitButton></div>
          </form>
        </details>
      )}

      {canEditBom && (
        <details className="card">
          <summary>Details: title, notes and VAT</summary>
          <form action={saveBomHeader} className="stack" style={{ marginTop: 12 }}>
            <input type="hidden" name="id" value={bom.id} />
            <div className="grid cols-3">
              <label className="field"><span>Title</span><input name="title" defaultValue={bom.title ?? ""} /></label>
              <label className="field"><span>VAT %</span><input name="vat_pct" inputMode="decimal" defaultValue={String(Math.round(vatRate * 10000) / 100)} /></label>
            </div>
            <label className="field"><span>Notes</span><textarea name="notes" rows={2} defaultValue={bom.notes ?? ""} /></label>
            <div><SubmitButton pendingText="Saving…">Save details</SubmitButton></div>
          </form>
        </details>
      )}

      <section className="card stack" style={{ gap: 6 }}>
        <h2>BOM log</h2>
        <p className="small muted" style={{ margin: 0 }}>Built by {bom.created_by_name ?? bom.created_by_email} · {when(bom.created_at)}</p>
        {bom.log && <p className="small" style={{ whiteSpace: "pre-line", margin: 0 }}>{bom.log}</p>}
        {bom.approval_log && (
          <>
            <span className="label" style={{ marginTop: 6 }}>Sign-off and approval</span>
            <p className="small" style={{ whiteSpace: "pre-line", margin: 0 }}>{bom.approval_log}</p>
          </>
        )}
      </section>

      {canEditBom && (
        <details className="card">
          <summary>Cancel this BOM</summary>
          <form action={cancelBom} className="stack" style={{ marginTop: 12, gap: 8 }}>
            <input type="hidden" name="id" value={bom.id} />
            <label className="field"><span>Reason</span><input name="reason" required minLength={6} /></label>
            <p className="small muted" style={{ margin: 0 }}>The request can then have a new BOM built.</p>
            <div><SubmitButton className="btn ghost" pendingText="Cancelling…">Cancel BOM</SubmitButton></div>
          </form>
        </details>
      )}
    </div>
  );
}
