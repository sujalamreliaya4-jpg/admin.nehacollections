"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Banknote, Check, ChevronLeft, ChevronRight, CircleHelp, CreditCard, Eye, FileText, Printer, RefreshCw, RotateCcw, Search, WalletCards } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Modal from "./modal";
import { paymentRefunds, paymentRefundTotal } from "../lib/payments";
import useReducedMotion from "./use-reduced-motion";
import { buildPaymentInvoice, defaultPaymentFilters, filterPayments, formatPaymentMoney, getPaymentRange, getPaymentSummary, getPaymentTrend, paymentMethods } from "../lib/payments";
import type { Payment, PaymentFilters, PaymentSnapshot } from "../lib/payments";
import type { PaymentService } from "../lib/payment-service";

export type PaymentView = "payments" | "payment-transactions" | "payment-refunds" | "payment-invoices";
const names: Record<PaymentView, string> = { payments: "Payments", "payment-transactions": "Transactions", "payment-refunds": "Refunds", "payment-invoices": "Invoices" };
const statusNames = { paid: "Paid", pending: "Pending", refunded: "Refunded", failed: "Failed" };
const formatDate = (value: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value));

function PaymentBadge({ payment }: { payment: Payment }) {
  return <span className={`payment-badge ${payment.status}`}><i />{payment.status === "paid" && paymentRefundTotal(payment) > 0 ? "Partially refunded" : statusNames[payment.status]}</span>;
}

function PaymentOverview({ snapshot, days, onDaysChange, onTransactions }: { snapshot: PaymentSnapshot; days: number; onDaysChange: (days: number) => void; onTransactions: () => void }) {
  const reduced = useReducedMotion();
  const id = useId();
  const range = getPaymentRange(days, snapshot.asOf);
  const summary = getPaymentSummary(snapshot.records, range);
  const trend = getPaymentTrend(snapshot.records, range);
  const transactions = filterPayments(snapshot.records, { ...defaultPaymentFilters, ...range });
  return <>
    <div className="payment-overview-heading"><h2>Payment overview</h2><select aria-label="Payment overview period" value={days} onChange={(event) => onDaysChange(Number(event.target.value))}>{[7, 30, 90].map((value) => <option key={value} value={value}>Last {value} days</option>)}</select></div>
    <div className="payment-stats">{[
      { label: "Total collected", amount: summary.collectedPaise, detail: `${summary.collectedCount} received payments`, Icon: WalletCards, color: "blue" },
      { label: "Net revenue", amount: summary.netPaise, detail: "Collected minus refunds", Icon: Banknote, color: "green" },
      { label: "Pending payments", amount: summary.pendingPaise, detail: `${summary.pendingCount} awaiting payment`, Icon: CreditCard, color: "amber" },
      { label: "Refunded", amount: summary.refundedPaise, detail: `${summary.refundCount} full refunds`, Icon: RotateCcw, color: "purple" },
    ].map(({ label, amount, detail, Icon, color }) => <section className="card payment-stat" key={label}><div><span className={`payment-stat-icon ${color}`}><Icon size={19} /></span><span>{label}</span></div><strong>{formatPaymentMoney(amount)}</strong><small>{detail}</small></section>)}</div>
    <div className="payment-chart-grid"><section className="card payment-chart-card"><header><div><h2>Payment activity</h2><p>Received and refunded amounts · UTC</p></div><div className="payment-chart-legend"><span><i />Collected</span><span><i />Refunded</span></div></header><div className="payment-chart"><ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 900, height: 280 }}><AreaChart data={trend} margin={{ top: 16, right: 16, left: 8, bottom: 0 }} accessibilityLayer><defs><linearGradient id={`${id}-received`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#286cf0" stopOpacity={.2} /><stop offset="100%" stopColor="#286cf0" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={32} tickMargin={10} /><YAxis tickLine={false} axisLine={false} width={68} tickFormatter={(value: number) => `₹${value.toLocaleString("en-IN")}`} /><Tooltip formatter={(value) => formatPaymentMoney(Number(value) * 100)} contentStyle={{ borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }} /><Area type="natural" dataKey="collected" name="Collected" stroke="#286cf0" strokeWidth={2} fill={`url(#${id}-received)`} isAnimationActive={!reduced} animationDuration={1500} /><Area type="natural" dataKey="refunded" name="Refunded" stroke="#8c62ff" strokeWidth={2} fill="transparent" isAnimationActive={!reduced} animationDuration={1500} /></AreaChart></ResponsiveContainer></div></section><section className="card payment-method-card"><h2>Payment methods</h2><p>Transactions initiated in this period</p><div>{[...new Set([...paymentMethods,...transactions.map(payment=>payment.method)])].map((method) => { const count = transactions.filter((payment) => payment.method === method).length; return <div key={method}><span>{method}<strong>{count}</strong></span><div className="payment-method-track"><i style={{ width: `${transactions.length ? count / transactions.length * 100 : 0}%` }} /></div></div>; })}</div><div className="payment-method-total"><span>Total transactions</span><strong>{transactions.length}</strong></div><button className="button" onClick={onTransactions}>View transactions</button></section></div>
  </>;
}

function PaymentInvoice({ payment, merchant, source, onClose, onDownload, onPrint }: { payment: Payment; merchant: string; source: PaymentSnapshot["source"]; onClose: () => void; onDownload: () => void; onPrint: () => void }) {
  return <Modal title="Invoice" wide className="payment-invoice-modal" onClose={onClose}><div className="payment-invoice"><header><div><h3>{merchant}</h3><p>{source === "demo" || payment.orderId.startsWith("NC-DEMO-") ? "Demo invoice · Not a tax invoice" : payment.status === "pending" ? "Payment pending · Not a receipt" : "Payment receipt"}</p></div><div><strong>{payment.invoiceId}</strong><PaymentBadge payment={payment} /></div></header><section><small>BILL TO</small><strong>{payment.customerName}</strong><span>{payment.email}</span><span>Customer ID: {payment.customerId}</span></section><dl><div><dt>Issued (UTC)</dt><dd>{formatDate(payment.createdAt)}</dd></div><div><dt>Order</dt><dd>{payment.orderId}</dd></div></dl>{payment.items ? <>{payment.items.map((item,index)=><div className="payment-invoice-line" key={index}><span>{item.name}<small>{item.sku} · Quantity {item.quantity} × {formatPaymentMoney(item.unitPaise)}</small></span><strong>{formatPaymentMoney(item.quantity*item.unitPaise)}</strong></div>)}<div className="payment-invoice-line"><span>Delivery charge</span><strong>{formatPaymentMoney(payment.shippingPaise ?? 0)}</strong></div></> : <div className="payment-invoice-line"><span>{payment.product}<small>Digital design · Quantity 1</small></span><strong>{formatPaymentMoney(payment.amountPaise)}</strong></div>}<div className="payment-invoice-total"><span>Total</span><strong>{formatPaymentMoney(payment.amountPaise)}</strong></div><dl><div><dt>Method</dt><dd>{payment.method}</dd></div><div><dt>Reference</dt><dd>{payment.reference}</dd></div>{paymentRefunds(payment).length > 0 && <div><dt>Refunded</dt><dd>{formatPaymentMoney(paymentRefundTotal(payment))}</dd></div>}</dl></div><div className="modal-actions"><button className="button" onClick={onDownload}><ArrowDownToLine size={16} />Download</button><button className="button primary" onClick={onPrint}><Printer size={16} />Print / Save PDF</button></div></Modal>;
}

export default function PaymentWorkspace({ view, service, gatewayMode = "unconfigured", merchant, onNavigate, onViewOrder, onViewCustomer, onExport, onToast }: {
  view: PaymentView; service: PaymentService | null; gatewayMode?: string; merchant: string; onNavigate: (view: PaymentView) => void;
  onViewOrder: (orderId: string) => void; onViewCustomer: (customerId: string) => void;
  onExport: (name: string, rows: (string | number)[][]) => void; onToast: (message: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<PaymentSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<PaymentFilters>(defaultPaymentFilters);
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [action, setAction] = useState<{ type: "capture" | "refund"; paymentId: string } | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = useRef(0);

  async function refresh() {
    if (!service) return;
    const request = ++requestId.current;
    setLoading(true); setError("");
    try { const next = await service.load(); if (request === requestId.current) setSnapshot(next); }
    catch (error) { if (request === requestId.current) setError(error instanceof Error ? error.message : "Payments could not be loaded."); }
    finally { if (request === requestId.current) setLoading(false); }
  }
  useEffect(() => { void refresh(); return () => { requestId.current++; }; }, [service]);
  const records = snapshot?.records ?? [];
  const rows = useMemo(() => filterPayments(snapshot?.records ?? [], filters, view === "payment-refunds"), [snapshot, filters, view]);
  const pageSize = view === "payments" ? 6 : 8;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const activePage = Math.min(page, pages);
  const visible = rows.slice((activePage - 1) * pageSize, activePage * pageSize);
  const selected = records.find((payment) => payment.id === selectedId);
  const invoice = records.find((payment) => payment.id === invoiceId);
  const actionPayment = records.find((payment) => payment.id === action?.paymentId);
  const eligibleRefunds = records.filter((payment) => payment.canRefund);
  const invalidRange = !!filters.from && !!filters.to && filters.from > filters.to;
  const setFilter = (patch: Partial<PaymentFilters>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };
  const startAction = (type: "capture" | "refund", paymentId: string) => { setSelectedId(null); setActionError(""); setAction({ type, paymentId }); };
  function exportRows() {
    onExport(`all-in-one-admin-${snapshot?.source ?? "demo"}-${view}`, [
      ["Payment ID", "Invoice ID", "Order ID", "Customer ID", "Customer", "Email", "Amount (INR)", "Status", "Method", "Created (UTC)", "Paid (UTC)", "Refunded (UTC)", "Refund reason", "Data source"],
      ...rows.map((payment) => [payment.id, payment.invoiceId, payment.orderId, payment.customerId, payment.customerName, payment.email, payment.amountPaise / 100, statusNames[payment.status], payment.method, payment.createdAt, payment.paidAt ?? "", payment.refundedAt ?? "", payment.refundReason, paymentRefundTotal(payment) / 100, snapshot?.source ?? "demo"]),
    ]);
  }
  function downloadInvoice(payment: Payment) {
    const url = URL.createObjectURL(new Blob([buildPaymentInvoice(payment, merchant, snapshot?.source ?? "demo")], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${payment.invoiceId}.html`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast("Invoice downloaded. Open it to print or save as PDF.");
  }
  function printInvoice(payment: Payment) {
    const popup = window.open("", "_blank", "width=900,height=800");
    if (!popup) { onToast("Allow pop-ups for this site to print the invoice."); return; }
    popup.opener = null;
    popup.document.write(buildPaymentInvoice(payment, merchant, snapshot?.source ?? "demo"));
    popup.document.close(); popup.focus(); popup.print();
  }
  async function submitAction(reason: string) {
    if (!action || !service) return;
    requestId.current++;
    setLoading(false);
    setBusy(true); setActionError("");
    try {
      const updated = action.type === "capture" ? await service.capture(action.paymentId) : await service.refund(action.paymentId, reason);
      setSnapshot((current) => current ? { ...current, asOf: updated.updatedAt, records: current.records.map((payment) => payment.id === updated.id ? updated : payment) } : current);
      onToast(service.source === "demo" ? action.type === "capture" ? "Demo payment marked paid. Order and customer totals updated." : "Demo refund recorded. Order and customer totals updated." : action.type === "capture" ? updated.status === "paid" ? "Payment captured." : "Payment updated. Refresh for the latest status." : updated.status === "refunded" ? "Refund completed." : "Refund requested. Refresh for the latest status.");
      setAction(null);
    } catch (error) { setActionError(error instanceof Error ? error.message : "The payment could not be updated. Please refresh and try again."); }
    finally { setBusy(false); }
  }
  return <div className="payment-workspace" aria-busy={loading}>
    <div className="page-heading"><div><h1>{names[view]}</h1><p>{view === "payments" ? "Track payments, revenue and refunds in one place" : view === "payment-refunds" ? "Review refunds and request payment reversals" : view === "payment-invoices" ? "View, download and print customer invoices" : "Search and manage customer payments"}</p></div><div className="heading-actions"><button className="button" onClick={() => void refresh()} disabled={loading || !service}><RefreshCw size={16} className={loading ? "payment-spin" : ""} />Refresh</button><button className="button" onClick={exportRows} disabled={!rows.length || invalidRange}><ArrowDownToLine size={16} />Export data</button>{view === "payment-refunds" && <button className="button primary" disabled={!eligibleRefunds.length} onClick={() => startAction("refund", eligibleRefunds[0].id)}><RotateCcw size={16} />Refund payment</button>}</div></div>
    {service?.source === "live" && snapshot?.records.some(payment=>payment.method==="Offline") && <div className="payment-demo-notice"><CircleHelp size={17}/><span>Physical orders show offline receipts recorded by the store. Gateway capture/refund actions do not apply to these records.</span></div>}
    {service?.source === "live" && gatewayMode !== "live" && <div className="payment-demo-notice"><CircleHelp size={17} /><span>{gatewayMode === "test" ? "Razorpay test mode" : "Online payments are unavailable until Razorpay is connected. Offline receipts are recorded separately."}</span></div>}
    {(snapshot?.source ?? service?.source) === "demo" && <div className="payment-demo-notice"><CircleHelp size={17} /><span><strong>Demo mode</strong> · Payments are linked to demo orders. No money will be collected or refunded.</span></div>}
    {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" onClick={() => void refresh()}>Try again</button></div>}
    {!snapshot ? <div className="card payment-loading" role="status">{error ? "Payment data is unavailable." : "Loading payments…"}</div> : <>
      {view === "payments" && <PaymentOverview snapshot={snapshot} days={days} onDaysChange={setDays} onTransactions={() => onNavigate("payment-transactions")} />}
      <section className="card list-card payment-table-card">
        {view === "payments" ? <header className="payment-table-heading"><h2>Recent transactions</h2><button className="button" onClick={() => onNavigate("payment-transactions")}>View all transactions</button></header> : <>
          {view !== "payment-refunds" && <div className="payment-status-tabs" aria-label="Payment status filters">{["all", "paid", "pending", "refunded", "failed"].map((status) => <button key={status} aria-pressed={filters.status === status} className={filters.status === status ? "selected" : ""} onClick={() => setFilter({ status })}>{status === "all" ? "All payments" : statusNames[status as Payment["status"]]}<span>{records.filter((payment) => status === "all" || payment.status === status).length}</span></button>)}</div>}
          <div className="payment-filter-toolbar"><label className="search-field"><Search size={18} /><input aria-label="Search payments" placeholder="Search payment, customer or order…" value={filters.query} onChange={(event) => setFilter({ query: event.target.value })} /></label><label><span>Method</span><select aria-label="Payment method" value={filters.method} onChange={(event) => setFilter({ method: event.target.value })}><option value="all">All methods</option>{[...new Set([...paymentMethods,...records.map(payment=>payment.method)])].map((method) => <option key={method}>{method}</option>)}</select></label><label><span>From (UTC)</span><input type="date" aria-label="Payments from date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilter({ from: event.target.value })} /></label><label><span>To (UTC)</span><input type="date" aria-label="Payments to date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilter({ to: event.target.value })} /></label><label><span>Sort by</span><select aria-label="Sort payments" value={filters.sort} onChange={(event) => setFilter({ sort: event.target.value })}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="highest">Highest amount</option></select></label><button className="button" onClick={() => { setFilters(defaultPaymentFilters); setPage(1); }}>Reset</button></div>
          {invalidRange && <p className="payment-range-error" role="alert">From date must be on or before To date.</p>}
        </>}
        <div className="table-scroll"><table className="data-table payment-table"><thead><tr><th>{view === "payment-invoices" ? "Invoice ID" : view === "payment-refunds" ? "Refund / Payment" : "Payment ID"}</th><th>Customer</th><th>{view === "payment-refunds" ? "Refunded (UTC)" : "Date (UTC)"}</th><th>{view === "payment-refunds" ? "Reason" : "Method"}</th><th>Amount</th><th>Status</th><th>Details</th></tr></thead><tbody>{visible.map((payment) => <tr key={payment.id}><td><button className="text-button semibold" onClick={() => view === "payment-invoices" ? setInvoiceId(payment.id) : setSelectedId(payment.id)}>{view === "payment-invoices" ? payment.invoiceId : payment.id}</button><small className="payment-order-id">{payment.orderId}</small></td><td><button className="text-button payment-customer" onClick={() => onViewCustomer(payment.customerId)}><strong>{payment.customerName}</strong><small>{payment.email}</small></button></td><td>{formatDate(view === "payment-refunds" ? payment.refundedAt! : payment.createdAt)}</td><td>{view === "payment-refunds" ? <span className="payment-refund-reason">{payment.refundReason}</span> : <span className="payment-method-name"><CreditCard size={15} />{payment.method}</span>}</td><td className="payment-amount">{formatPaymentMoney(payment.amountPaise)}</td><td><PaymentBadge payment={payment} /></td><td><div className="payment-row-actions"><button className="subtle-button customer-details-button" aria-label={`View ${view === "payment-invoices" ? "invoice" : "payment"} ${payment.id}`} onClick={() => view === "payment-invoices" ? setInvoiceId(payment.id) : setSelectedId(payment.id)}><Eye size={17} /><span>{view === "payment-invoices" ? "View invoice" : "View details"}</span></button><button className="subtle-button" aria-label={`Download invoice ${payment.invoiceId}`} title="Download invoice" onClick={() => downloadInvoice(payment)}><ArrowDownToLine size={17} /></button></div></td></tr>)}</tbody></table></div>
        {!visible.length && <div className="empty-state"><WalletCards size={30} /><h3>No {view === "payment-refunds" ? "refunds" : "payments"} found</h3><p>Try another search or clear the filters.</p><button className="button" onClick={() => { setFilters(defaultPaymentFilters); setPage(1); }}>Clear filters</button></div>}
        {view !== "payments" && <div className="pagination"><span>{rows.length ? `${(activePage - 1) * pageSize + 1}–${Math.min(activePage * pageSize, rows.length)} of ${rows.length}` : "0 results"}</span><div><button className="icon-button" disabled={activePage === 1} aria-label="Previous payments page" onClick={() => setPage(activePage - 1)}><ChevronLeft size={17} /></button>{Array.from({ length: pages }, (_, index) => <button key={index} className={`page-number ${activePage === index + 1 ? "selected" : ""}`} aria-label={`Payments page ${index + 1}`} aria-current={activePage === index + 1 ? "page" : undefined} onClick={() => setPage(index + 1)}>{index + 1}</button>)}<button className="icon-button" disabled={activePage === pages} aria-label="Next payments page" onClick={() => setPage(activePage + 1)}><ChevronRight size={17} /></button></div></div>}
      </section>
    </>}
    {selected && <Modal title="Payment details" drawer className="payment-drawer" onClose={() => setSelectedId(null)}><div className="payment-drawer-body"><div className="payment-detail-amount"><PaymentBadge payment={selected} /><strong>{formatPaymentMoney(selected.amountPaise)}</strong><span>{selected.id}</span></div><section><h3>Customer</h3><button className="payment-customer text-button" onClick={() => onViewCustomer(selected.customerId)}><strong>{selected.customerName}</strong><small>{selected.email}</small></button><button className="button" onClick={() => onViewCustomer(selected.customerId)}>View customer</button></section><section><h3>Transaction information</h3><dl>{[["Payment ID", selected.id], ["Order", selected.orderId], ["Invoice", selected.invoiceId], ["Method", selected.method], ["Reference", selected.reference], ["Created (UTC)", formatDate(selected.createdAt)], ["Paid (UTC)", selected.paidAt ? formatDate(selected.paidAt) : "Awaiting payment"], ...(selected.refundedAt ? [["Refunded (UTC)", formatDate(selected.refundedAt)], ["Refund reason", selected.refundReason]] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="payment-product">{selected.product}</p><div className="payment-detail-links"><button className="button" onClick={() => { setSelectedId(null); onViewOrder(selected.orderId); }}>View order</button><button className="button" onClick={() => { setSelectedId(null); setInvoiceId(selected.id); }}><FileText size={16} />View invoice</button></div></section><section><h3>Activity</h3><ol className="payment-history">{selected.history.map((event) => <li key={event.id}><i /><div><strong>{event.title}</strong><p>{event.detail}</p><time dateTime={event.at}>{formatDate(event.at)} UTC</time></div></li>)}</ol></section></div><div className="modal-actions"><button className="button" data-close-dialog>Close</button>{selected.canCapture && <button className="button primary" onClick={() => startAction("capture", selected.id)}><Check size={16} />{snapshot?.source === "demo" ? "Mark as paid" : "Capture payment"}</button>}{selected.canRefund && <button className="button" onClick={() => startAction("refund", selected.id)}><RotateCcw size={16} />Refund payment</button>}</div></Modal>}
    {invoice && <PaymentInvoice payment={invoice} merchant={merchant} source={snapshot?.source ?? "demo"} onClose={() => setInvoiceId(null)} onDownload={() => downloadInvoice(invoice)} onPrint={() => printInvoice(invoice)} />}
    {action && <Modal title={action.type === "capture" ? "Confirm payment" : "Refund payment"} preventClose={busy} onClose={() => setAction(null)}><form className="payment-action-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void submitAction(String(form.get("reason") ?? "")); }}>
      {action.type === "refund" && <label>Paid payment<select aria-label="Payment to refund" value={action.paymentId} disabled={busy} onChange={(event) => { setActionError(""); setAction({ ...action, paymentId: event.target.value }); }}>{eligibleRefunds.map((payment) => <option key={payment.id} value={payment.id}>{payment.id} · {payment.customerName} · {formatPaymentMoney(payment.amountPaise)}</option>)}</select></label>}
      <div className="payment-confirm-amount"><span>{action.type === "refund" ? "Full refund amount" : "Payment amount"}</span><strong>{actionPayment ? formatPaymentMoney(actionPayment.amountPaise) : "—"}</strong><small>{actionPayment?.customerName}</small></div>
      {action.type === "refund" && <label>Refund reason<textarea name="reason" required minLength={3} maxLength={500} placeholder="Explain why this payment is being refunded" disabled={busy} /></label>}
      <p className="payment-action-note">{service?.source === "demo" ? "Demo action: updates the linked order and customer records on this device. No real money is moved." : "Confirm this action for the selected payment."}</p>
      {actionError && <p className="payment-range-error" role="alert">{actionError}</p>}
      <div className="modal-actions"><button type="button" className="button" data-close-dialog disabled={busy}>Cancel</button><button className="button primary" type="submit" disabled={busy || !actionPayment}>{busy && <RefreshCw size={16} className="payment-spin" />}{action.type === "capture" ? "Confirm payment" : "Confirm full refund"}</button></div>
    </form></Modal>}
  </div>;
}
