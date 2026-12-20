"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Building2, Check, Clock3, FileCheck2, LockKeyhole, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { kycDocumentKinds, kycDocumentLabels, kycStatusLabels } from "../../../lib/seller-kyc";
import type { KycRecord } from "../../../lib/seller-kyc";

export default function SellerKycForm({ name, email }: { name: string; email: string }) {
  const [record, setRecord] = useState<KycRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    fetch("/api/seller/kyc", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load your KYC.");
        setRecord(data); setEditing(!data);
      }).catch((error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load your KYC."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    form.set("version", String(record?.version ?? 0));
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/seller/kyc", { method: "PUT", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Your KYC could not be submitted.");
      setRecord(data); setEditing(false); setNotice("KYC submitted. We’ll review your details and proofs.");
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to submit KYC. Please try again."); }
    finally { setBusy(false); }
  }
  const details = record?.details;
  return <div className="seller-portal">
    <header className="seller-portal-header"><a href="https://metusk.com" className="seller-portal-brand"><img src="/neha-logo.png" width="32" height="32" alt="Neha Collection" /><strong>All in One Admin <span>Sellers</span></strong></a><a className="button" href="https://metusk.com"><ArrowLeft size={15} />Back to website</a></header>
    <main className="seller-portal-main">
      <div className="page-heading"><div><div className="breadcrumb">Seller onboarding</div><h1>Complete your KYC</h1><p>Tell us about yourself and where you’d like to receive your earnings.</p></div><span className="kyc-secure-label"><LockKeyhole size={15} />Protected submission</span></div>
      <div className="kyc-steps" aria-label="Onboarding steps"><span className={!record ? "current" : "complete"}><i>{record ? <Check size={14} /> : "1"}</i>Your details</span><span className={record?.status === "approved" ? "complete" : record ? "current" : ""}><i>{record?.status === "approved" ? <Check size={14} /> : "2"}</i>Admin review</span><span><i>3</i>Razorpay verification</span></div>
      {notice && <div className="kyc-success" role="status"><Check size={17} />{notice}</div>}
      {error && <div className="payment-error" role="alert"><span>{error}</span><button className="button" onClick={() => setReload((value) => value + 1)}>Reload</button></div>}
      {loading ? <div className="card kyc-empty" role="status"><RefreshCw size={24} />Loading your submission…</div> : !error || editing || record ? <>
        {record && <section className="card kyc-submission-status"><div><span className={`kyc-badge ${record.status}`}>{kycStatusLabels[record.status]}</span><h2>{record.status === "submitted" ? "Your details are ready for review" : record.status === "approved" ? "Your admin review is complete" : record.status === "changes_requested" ? "Please update your submission" : "Your submission was not approved"}</h2><p>{record.reviewNote || (record.status === "submitted" ? "Check back here for the review outcome." : "You can update your details and submit again for review.")}</p><small>Submitted {new Date(record.submittedAt).toLocaleString("en-IN")} · Version {record.version}</small></div>{!editing && <button className="button" onClick={() => { setEditing(true); setError(""); setNotice(""); }}>Update &amp; resubmit</button>}</section>}
        {!editing && details ? <section className="card kyc-seller-summary"><h2><FileCheck2 size={19} />Your submitted details</h2><dl className="kyc-details-grid">{[
          ["Store", details.storeName], ["Legal name", details.legalName], ["Seller type", details.businessType === "individual" ? "Individual" : "Sole proprietor"], ["Email", email], ["Phone", details.phone], ["PAN", details.maskedPan],
          ["Address", `${details.address}, ${details.city}, ${details.state} ${details.postalCode}`], ["Account holder", details.accountHolder], ["Bank", details.bankName], ["Account number", details.maskedAccountNumber], ["IFSC", details.ifsc],
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><div className="kyc-proof-links">{record?.documents.map((document) => <a className="button" key={document.id} href={`/api/seller/kyc/documents/${document.id}`}><FileCheck2 size={16} />{kycDocumentLabels[document.kind]}</a>)}</div></section> : <form className="kyc-form" onSubmit={submit} aria-busy={busy} key={record?.version ?? "new"}>
          <fieldset disabled={busy}>
            <section className="card kyc-form-section"><h2><Building2 size={19} />Seller information</h2><p>For individual designers and sole proprietors based in India.</p><div className="kyc-form-grid">
              <label>Store / display name<input name="storeName" required minLength={2} maxLength={100} defaultValue={details?.storeName} autoComplete="organization" /></label>
              <label>Legal name as on PAN<input name="legalName" required minLength={2} maxLength={100} defaultValue={details?.legalName ?? name} autoComplete="name" /></label>
              <label>Seller type<select name="businessType" defaultValue={details?.businessType ?? "individual"}><option value="individual">Individual</option><option value="proprietorship">Sole proprietor</option></select></label>
              <label>Email<input value={email} readOnly autoComplete="email" /><small>Linked to your signed-in account.</small></label>
              <label>Phone number<input name="phone" type="tel" required minLength={8} maxLength={16} pattern="\+?[1-9][0-9]{7,14}" placeholder="+919876543210" defaultValue={details?.phone} autoComplete="tel" /></label>
              <label>PAN<input name="pan" required={!record} minLength={10} maxLength={10} pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]" placeholder={details ? "Leave blank to keep saved PAN" : "ABCDE1234F"} autoComplete="off" /><small>{details ? `Saved: ${details.maskedPan}` : "Format check only; verification follows review."}</small></label>
              <label className="kyc-full-width">Address<textarea name="address" required minLength={10} maxLength={300} defaultValue={details?.address} autoComplete="street-address" rows={2} /></label>
              <label>City<input name="city" required minLength={2} maxLength={80} defaultValue={details?.city} autoComplete="address-level2" /></label>
              <label>State<input name="state" required minLength={2} maxLength={80} defaultValue={details?.state} autoComplete="address-level1" /></label>
              <label>PIN code<input name="postalCode" required pattern="[1-9][0-9]{5}" inputMode="numeric" maxLength={6} defaultValue={details?.postalCode} autoComplete="postal-code" /></label>
            </div></section>
            <section className="card kyc-form-section"><h2><LockKeyhole size={19} />Bank account</h2><p>Use the account that belongs to you or your business.</p><div className="kyc-form-grid">
              <label>Account holder name<input name="accountHolder" required minLength={2} maxLength={100} defaultValue={details?.accountHolder} autoComplete="off" /></label>
              <label>Bank name<input name="bankName" required minLength={2} maxLength={100} defaultValue={details?.bankName} autoComplete="off" /></label>
              <label>Account number<input name="accountNumber" type="text" inputMode="numeric" required={!record} minLength={6} maxLength={20} pattern="[0-9]{6,20}" placeholder={details ? "Leave blank to keep saved account" : "Enter account number"} autoComplete="off" /><small>{details ? `Saved: ${details.maskedAccountNumber}` : "Full account details are stored encrypted."}</small></label>
              <label>Confirm account number<input name="confirmAccountNumber" type="text" inputMode="numeric" required={!record} minLength={6} maxLength={20} pattern="[0-9]{6,20}" autoComplete="off" /></label>
              <label>IFSC<input name="ifsc" required minLength={11} maxLength={11} pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}" placeholder="SBIN0001234" defaultValue={details?.ifsc} autoComplete="off" /></label>
            </div></section>
            <section className="card kyc-form-section"><h2><Upload size={19} />Supporting proofs</h2><p>Upload clear JPG or PNG photos, up to 2 MB each. Hide unrelated transactions and balances on bank proof.</p><div className="kyc-form-grid">{kycDocumentKinds.map((kind) => <label key={kind}>{kycDocumentLabels[kind]}<input name={kind} type="file" accept="image/jpeg,image/png" required={!record} /><small>{kind === "panProof" ? "A clear photo of your PAN card." : "A cancelled cheque or bank proof showing account holder, account number and IFSC."}{record ? " Existing proof is kept unless replaced; changed PAN/bank details require new proof." : ""}</small></label>)}</div></section>
            <section className="card kyc-form-section"><label className="kyc-consent"><input type="checkbox" name="consent" value="accepted" required /><span>I confirm these details are accurate and authorize All in One Admin to store and review them for seller onboarding.</span></label><div className="kyc-form-actions">{record && <button className="button" type="button" onClick={() => { setEditing(false); setError(""); }}>Cancel</button>}<button className="button primary" type="submit">{busy && <RefreshCw size={16} className="payment-spin" />}{busy ? "Submitting…" : record ? "Submit updated KYC" : "Submit KYC for review"}</button></div></section>
          </fieldset>
        </form>}
        <div className="kyc-provider-note"><ShieldCheck size={19} /><div><strong>Razorpay verification is pending integration</strong><p>Admin approval records our review. Bank verification and payouts become available after Razorpay is connected.</p></div><Clock3 size={18} /></div>
      </> : null}
    </main>
  </div>;
}
