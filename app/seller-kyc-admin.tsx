"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ArrowUpRight, Building2, Check, ChevronLeft, ChevronRight, Clock3, FileCheck2, FilePenLine, FolderCheck, IdCard, RefreshCw, ShieldCheck, ShieldX, UsersRound } from "lucide-react";
import Modal from "./modal";
import { kycDocumentLabels, kycStatusLabels, kycStatuses } from "../lib/seller-kyc";
import type { KycList, KycRecord, KycStatus } from "../lib/seller-kyc";

const date = (value: string) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const historyLabels: Record<string, string> = { submitted: "KYC submitted", resubmitted: "Updated KYC submitted", approve: "Admin approved", request_changes: "Changes requested", reject: "KYC rejected", document_accessed: "Proof downloaded" };

function Review({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const [record, setRecord] = useState<KycRecord | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState("approve");
  const [note, setNote] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setRecord(null); setError(""); setNote("");
    fetch(`/api/admin/seller-kyc/${id}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load KYC details.");
      setRecord(data); setAction(data.status === "submitted" ? "approve" : data.status === "changes_requested" ? "reject" : "request_changes");
    }).catch((error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load KYC details."); });
    return () => controller.abort();
  }, [id, reload]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/seller-kyc/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: record.version, action, note }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Review could not be saved.");
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "Review could not be saved."); }
    finally { setBusy(false); }
  }
  const details = record?.details;
  return <Modal title="Review seller KYC" drawer className="payment-drawer kyc-review-drawer" onClose={onClose} preventClose={busy}>
    <div className="payment-drawer-body">
      {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" type="button" disabled={busy} onClick={() => setReload((value) => value + 1)}>Reload</button></div>}
      {!record ? <p role="status">{error ? "KYC details are unavailable." : "Loading submission…"}</p> : <>
        <div className="kyc-review-title"><span className={`kyc-badge ${record.status}`}>{kycStatusLabels[record.status]}</span><h2>{details?.storeName}</h2><p>{details?.email}</p><small>Submitted {date(record.submittedAt)} · Version {record.version}</small></div>
        <section><h3>Seller information</h3><dl className="kyc-detail-list">{[
          ["Legal name", details?.legalName], ["Seller type", details?.businessType === "individual" ? "Individual" : "Sole proprietor"], ["Phone", details?.phone], ["PAN", details?.maskedPan],
          ["Address", `${details?.address}, ${details?.city}, ${details?.state} ${details?.postalCode}`],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
        <section><h3>Bank account</h3><dl className="kyc-detail-list">{[["Account holder", details?.accountHolder], ["Bank", details?.bankName], ["Account number", details?.maskedAccountNumber], ["IFSC", details?.ifsc], ["Razorpay verification", "Not connected"]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>
        <section><h3>Supporting proofs</h3><p className="muted caption">Private downloads are recorded in the review history.</p><div className="kyc-proof-links">{record.documents.map((document) => <a className="button" key={document.id} href={`/api/admin/seller-kyc/${id}/documents/${document.id}`}><FileCheck2 size={16} />{kycDocumentLabels[document.kind]}<small>{Math.ceil(document.size / 1024)} KB</small></a>)}</div></section>
        <section><h3>Private seller folder</h3><p className="muted caption" role="status">{record.folderStatus === "synced" ? "Seller information, proofs and review history are saved together in this seller’s private folder." : "Folder synchronization is pending. The submission remains safely stored in the database. Reload after server storage is available to retry."}</p><p className="muted caption">Folder reference: <code>{record.id}</code></p></section>
        <section><h3>Consent</h3><p className="muted caption">Seller confirmed accurate details and authorized storage/review on {details ? date(details.consentAt) : "—"}. Consent version: {details?.consentVersion}.</p></section>
        {record.reviewNote && <section><h3>Last review note</h3><p className="kyc-review-note">{record.reviewNote}</p></section>}
        <section><h3>Review history</h3><ol className="payment-history">{record.history.map((event, index) => <li key={index}><i /><div><strong>{historyLabels[event.action] ?? event.action}</strong><p>{event.note}</p><small>{event.actorName} · {date(event.at)}</small></div></li>)}</ol></section>
        <div className="kyc-provider-note"><ShieldCheck size={18} /><p>Admin approval records this review. Razorpay KYC, bank verification and seller payouts are not connected yet.</p></div>
        <form className="kyc-review-form" onSubmit={submit} aria-busy={busy}>
          <label>Review decision<select value={action} onChange={(event) => setAction(event.target.value)} disabled={busy}>
            {record.status === "submitted" && <option value="approve">Approve admin review</option>}
            {record.status !== "changes_requested" && <option value="request_changes">Request changes</option>}{record.status !== "rejected" && <option value="reject">Reject submission</option>}
          </select></label>
          <label>{action === "approve" ? "Review note (optional)" : "Reason for the seller"}<textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} required={action !== "approve"} minLength={action === "approve" ? undefined : 10} maxLength={1000} disabled={busy} placeholder={action === "approve" ? "Add a review note…" : "Explain what the seller needs to correct…"} /></label>
          <div className="kyc-form-actions"><button className="button" type="button" data-close-dialog disabled={busy}>Cancel</button><button className="button primary" disabled={busy} type="submit">{busy ? <RefreshCw size={16} className="payment-spin" /> : <Check size={16} />}{busy ? "Saving…" : "Save review"}</button></div>
        </form>
      </>}
    </div>
  </Modal>;
}

export default function SellerKycAdmin({ onToast, directory = false }: { onToast: (message: string) => void; directory?: boolean }) {
  const [list, setList] = useState<KycList | null>(null);
  const [status, setStatus] = useState<KycStatus | "all">(directory ? "all" : "submitted");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetch(`/api/admin/seller-kyc?status=${status}&page=${page}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load seller submissions.");
      setList(data);
    }).catch((error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load seller submissions."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [status, page, reload]);

  const counts = list?.counts;
  const total = counts ? Object.values(counts).reduce((sum, value) => sum + value, 0) : null;
  return <div className="kyc-workspace" aria-busy={loading}>
    <div className="page-heading"><div><div className="breadcrumb">Sellers <ChevronRight size={13} />{directory ? "All Sellers" : "Seller KYC"}</div><h1>{directory ? "All Sellers" : "Seller KYC"}</h1><p>{directory ? "Your marketplace sellers with saved KYC submissions." : "Review seller identities, check documents and manage KYC decisions."}</p></div><button className="button" disabled={loading} onClick={() => setReload((value) => value + 1)}><RefreshCw size={16} className={loading ? "payment-spin" : ""} />Refresh</button></div>
    {directory ? <div className="payment-stats">{[
      { label: "Total sellers", count: total ?? "—", Icon: UsersRound, color: "blue" },
      { label: "Pending review", count: counts?.submitted ?? "—", Icon: Clock3, color: "amber" },
      { label: "Admin approved", count: counts?.approved ?? "—", Icon: ShieldCheck, color: "green" },
      { label: "Needs attention", count: counts ? counts.changes_requested + counts.rejected : "—", Icon: FileCheck2, color: "purple" },
    ].map(({ label, count, Icon, color }) => <section className="card payment-stat" key={label}><div><span className={`payment-stat-icon ${color}`}><Icon size={19} /></span><span>{label}</span></div><strong>{count}</strong></section>)}</div> :
      <div className="customer-summary-row kyc-review-summary" aria-label="KYC review overview">{([
        { value: "submitted", Icon: Clock3, color: "amber", description: "Ready for your decision" },
        { value: "changes_requested", Icon: FilePenLine, color: "blue", description: "Waiting for seller updates" },
        { value: "approved", Icon: ShieldCheck, color: "green", description: "Admin review completed" },
        { value: "rejected", Icon: ShieldX, color: "red", description: "Submissions declined" },
      ] as const).map(({ value, Icon, color, description }) => <div className="customer-summary-item" key={value}>
        <span className="customer-summary-label"><span className={`payment-stat-icon ${color}`}><Icon size={18} aria-hidden="true" /></span>{kycStatusLabels[value]}</span>
        <strong className="kyc-summary-count">{counts?.[value] ?? "—"}</strong><small>{description}</small>
      </div>)}</div>}
    {directory && <div className="kyc-provider-note"><ShieldCheck size={20} /><div><strong>Only sellers with saved KYC</strong><p>A seller appears here after submitting KYC. Accounts without a KYC submission are not included.</p></div></div>}
    {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" onClick={() => setReload((value) => value + 1)}>Try again</button></div>}
    <div className={directory ? undefined : "kyc-review-layout"}>
    <section className={`card list-card${directory ? "" : " kyc-inbox"}`}>
      {!directory && <header className="kyc-inbox-heading"><div><h2>Verification queue <span>{loading || error ? "—" : list?.total ?? "—"}</span></h2><p>{status === "submitted" ? "Seller submissions waiting for an admin review." : status === "all" ? "All seller KYC submissions and review decisions." : `${kycStatusLabels[status]} submissions.`}</p></div><span className="kyc-secure-label"><ShieldCheck size={15} aria-hidden="true" />Private documents</span></header>}
      <div className="tabs kyc-status-tabs" aria-label={directory ? "Filter sellers by KYC status" : "Filter seller KYC"}>{(["all", ...kycStatuses] as const).map((value) => <button className={status === value ? "selected" : ""} aria-pressed={status === value} key={value} onClick={() => { setStatus(value); setPage(1); }}>{value === "all" ? directory ? "All sellers" : "All submissions" : kycStatusLabels[value]}{value !== "all" && counts && <span>{counts[value]}</span>}</button>)}</div>
      {loading ? <div className="kyc-empty" role="status"><RefreshCw size={24} className="payment-spin" />{directory ? "Loading sellers…" : "Loading verification queue…"}</div> : !list || error ? <div className="kyc-empty">Seller submissions are unavailable. Refresh to try again.</div> : !list.records.length ? <div className={`kyc-empty${directory ? "" : " kyc-queue-empty"}`}>
        {directory ? <UsersRound size={32} /> : <span className="kyc-empty-icon"><FileCheck2 size={28} aria-hidden="true" /><i><Check size={12} /></i></span>}
        <h2>{directory ? status === "all" ? "No sellers with KYC yet" : "No submissions in this status" : total === 0 ? "Your review queue starts here" : status === "submitted" ? "No submissions waiting for review" : "No submissions in this status"}</h2>
        <p>{directory ? status === "all" ? "Sellers will appear here when they submit KYC. No seller records have been added yet." : "Choose another status to see more submissions." : total === 0 ? "Once a seller submits their KYC, their identity details and bank proofs will appear here for your review." : "Choose another status to view seller submissions and previous decisions."}</p>
        {!directory && <span className="kyc-empty-caption">Identity details <span>·</span> Bank proofs <span>·</span> Admin review</span>}
      </div> : <>
        {directory ? <div className="table-scroll"><table className="data-table seller-directory-table"><thead><tr>
          <th>Seller</th><th>Email</th><th>KYC submitted</th><th>Admin review</th><th>Details</th>
        </tr></thead><tbody>{list.records.map((record) => <tr key={record.id}>
          <td><span className="customer-cell"><strong>{record.storeName}</strong><small>{record.legalName}</small></span></td>
          <td>{record.email}</td><td>{date(record.submittedAt)}</td><td><span className={`kyc-badge ${record.status}`}>{kycStatusLabels[record.status]}</span></td>
          <td><button className="button" onClick={() => setSelected(record.id)} aria-label={`View KYC for ${record.storeName}`}><FileCheck2 size={15} />View KYC</button></td>
        </tr>)}</tbody></table></div> : <div className="kyc-submission-list">{list.records.map((record) => <article className="kyc-submission-card" key={record.id}>
          <header><div className="kyc-submission-seller"><span className="kyc-seller-avatar" aria-hidden="true"><Building2 size={21} /></span><div><h3>{record.storeName}</h3><p>{record.legalName} <span>·</span> {record.email}</p></div></div><span className={`kyc-badge ${record.status}`}>{kycStatusLabels[record.status]}</span></header>
          <dl className="kyc-submission-details"><div><dt><IdCard size={15} aria-hidden="true" />PAN identity</dt><dd>{record.maskedPan}</dd></div><div><dt><Building2 size={15} aria-hidden="true" />Bank account</dt><dd>{record.bankName} <span>{record.maskedAccountNumber}</span></dd></div></dl>
          <footer><div><span><Clock3 size={14} aria-hidden="true" />Submitted {date(record.submittedAt)}</span><span><FolderCheck size={14} aria-hidden="true" />{record.folderStatus === "synced" ? "Proofs saved" : "Folder sync pending"}</span></div><button className="button primary" onClick={() => setSelected(record.id)} aria-label={`Review KYC for ${record.storeName}`}>Review submission<ChevronRight size={15} /></button></footer>
        </article>)}</div>}
        <div className="pagination"><span>{(list.page - 1) * 20 + 1}–{Math.min(list.page * 20, list.total)} of {list.total} {directory ? "sellers" : "submissions"}</span><div><button className="icon-button" aria-label={directory ? "Previous seller page" : "Previous KYC page"} disabled={list.page <= 1} onClick={() => setPage(list.page - 1)}><ChevronLeft size={17} /></button><span>Page {list.page} of {list.pages}</span><button className="icon-button" aria-label={directory ? "Next seller page" : "Next KYC page"} disabled={list.page >= list.pages} onClick={() => setPage(list.page + 1)}><ChevronRight size={17} /></button></div></div>
      </>}
    </section>
    {!directory && <aside className="kyc-review-sidebar">
      <section className="card kyc-checklist"><header><span className="kyc-checklist-icon"><ShieldCheck size={20} aria-hidden="true" /></span><h2>Review checklist</h2><p>Three checks before you make a decision.</p></header><ol>
        <li><span>01</span><div><h3>Confirm seller identity</h3><p>Compare the legal name and PAN details with the uploaded PAN proof.</p></div></li>
        <li><span>02</span><div><h3>Check bank details</h3><p>Match the account holder, account number and IFSC with the bank proof.</p></div></li>
        <li><span>03</span><div><h3>Record your decision</h3><p>Approve the review, request corrections or reject with a clear reason.</p></div></li>
      </ol><div className="kyc-checklist-note"><ShieldCheck size={16} aria-hidden="true" /><p>Admin approval does not verify a bank account or enable payouts.</p></div></section>
      <section className="card kyc-connection-note"><h3>Seller submissions</h3><p>Website submission integration is pending. Razorpay verification and payouts are not connected.</p><a href="#all-sellers">Open seller directory<ArrowUpRight size={15} aria-hidden="true" /></a></section>
    </aside>}
    </div>
    {selected && <Review id={selected} onClose={() => setSelected(null)} onSaved={() => { setSelected(null); setReload((value) => value + 1); onToast("Seller KYC review saved. Razorpay verification is unchanged."); }} />}
  </div>;
}
