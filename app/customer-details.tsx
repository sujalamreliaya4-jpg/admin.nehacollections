"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Bold, CalendarDays, Code, CodeXml, FileText, Heading, Italic, List, ListOrdered, LogIn, Mail, Minus, Quote, RefreshCw, ShoppingBag, Strikethrough, UserRound } from "lucide-react";
import Modal from "./modal";
import { commerceRequest } from "../lib/commerce-client";
import CrmIcon from "./crm-icon";
import { money } from "../lib/data";
import type { CustomerData, CustomerRow } from "../lib/customers";
import { advanceCustomerDeal, createCustomerProfileState, customerProfileDemo, customerTabs, getCustomerActivity, getCustomerBusiness, isCustomerProfileState, noteCategories, saveCustomerNote } from "../lib/customer-profile";
import type { CustomerNote, CustomerProfileState, CustomerTab } from "../lib/customer-profile";

const date = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", year: "numeric", timeZone: "UTC" }).format(new Date(value));
const categoryColors = { "Product Feedback": "#f24195", Requirements: "#ff712c", Financial: "#7f37c3" };
const titles = { overview: "Overview", activity: "Activity", deals: "Deals", documents: "Documents" };
type Deal = typeof customerProfileDemo.deals[number];

function Tags({ tags }: { tags: string[] }) {
  return <span className="ncustomer-tags">{tags.map((tag) => <span className="ncustomer-tag" key={tag}>{tag}</span>)}</span>;
}

function ProfileSidebar({ customer }: { customer: CustomerRow }) {
  const business = getCustomerBusiness(customer.id);
  const rows = (items: [string, ReactNode][]) => <dl>{items.map(([label, value]) => <div key={label}><dt>{label}:</dt><dd>{value}</dd></div>)}</dl>;
  return <aside className="card ncustomer-sidebar" aria-label="Customer information">
    <div className="ncustomer-person">{business ? <img src={`/team/${business.id}.jpg`} width="60" height="60" alt="" /> : <span className="avatar">{customer.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>}<h1>{customer.name}</h1></div>
    <div className="ncustomer-customer-tags"><Tags tags={business?.tags ?? ["New Customer"]} /></div>
    <div className="ncustomer-information">
      <section><h2><CrmIcon name="contact" size={16} />Contact Information</h2>{rows([["Phone", business?.phoneNumber ?? "—"], ["Email", customer.email]])}</section>
      <section><h2><CrmIcon name="business" size={16} />Business Information</h2>{rows([
        ["Company", business?.company ?? "—"],
        ["Size", business ? `${({ Small: "1-10", Medium: "11-50", Large: "51-200", Enterprise: "201+" } as Record<string, string>)[business.companySize]} employees` : "—"],
        ["Industry", business?.industry ?? "—"],
        ["Website", business ? <a href={business.website} target="_blank" rel="noreferrer">{business.website}<CrmIcon name="external" size={14} /></a> : "—"],
        ["Location", customer.country],
      ])}</section>
      <section><h2><CrmIcon name="owner" size={16} />Sales owner</h2><div className="ncustomer-owner"><span>{business ? "MS" : "—"}</span><strong>{business ? "Michael Scott" : "Unassigned"}</strong></div></section>
      <section><h2><CrmIcon name="timeline" size={16} />Timeline</h2>{rows([["Added", date(customer.createdAt)], ["Last Contacted", "—"], ["Last Activity", date([customer.createdAt, customer.lastSeenAt, customer.lastLoginAt, ...customer.orders.map((order) => order.date)].filter((value): value is string => !!value).sort().at(-1)!) ]])}</section>
    </div>
  </aside>;
}

function ProfileTabs({ tab, onChange }: { tab: CustomerTab; onChange: (tab: CustomerTab) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  useEffect(() => {
    const update = () => {
      const button = ref.current?.querySelector<HTMLButtonElement>(`[data-value="${tab}"]`);
      if (button) setIndicator({ left: button.offsetLeft, width: button.offsetWidth });
    };
    update();
    const observer = new ResizeObserver(update);
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [tab]);
  return <div ref={ref} className="ncustomer-tabs" role="tablist" aria-label="Customer details">{customerTabs.map((value, index) => <button key={value} id={`customer-tab-${value}`} type="button" role="tab" data-value={value} aria-selected={tab === value} aria-controls="customer-tab-panel" tabIndex={tab === value ? 0 : -1} onClick={() => onChange(value)} onKeyDown={(event) => {
    const next = event.key === "ArrowRight" ? (index + 1) % 4 : event.key === "ArrowLeft" ? (index + 3) % 4 : event.key === "Home" ? 0 : event.key === "End" ? 3 : -1;
    if (next >= 0) { event.preventDefault(); onChange(customerTabs[next]); ref.current?.querySelector<HTMLButtonElement>(`[data-value="${customerTabs[next]}"]`)?.focus(); }
  }}>{titles[value]}</button>)}<i className="ncustomer-tab-indicator" style={{ width: indicator.width, transform: `translateX(${indicator.left}px)` }} /></div>;
}

function NoteEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const initial = useRef(value);
  const tools = [
    { label: "Bold", Icon: Bold, command: "bold" }, { label: "Italic", Icon: Italic, command: "italic" },
    { label: "Strikethrough", Icon: Strikethrough, command: "strikeThrough" }, { label: "Code", Icon: Code, command: "formatBlock", argument: "pre" },
    { label: "Blockquote", Icon: Quote, command: "formatBlock", argument: "blockquote" }, { label: "Heading", Icon: Heading, command: "formatBlock", argument: "h3" },
    { label: "Bullet list", Icon: List, command: "insertUnorderedList" }, { label: "Ordered list", Icon: ListOrdered, command: "insertOrderedList" },
    { label: "Code block", Icon: CodeXml, command: "formatBlock", argument: "pre" }, { label: "Horizontal rule", Icon: Minus, command: "insertHorizontalRule" },
  ];
  return <div className="ncustomer-editor"><div role="toolbar" aria-label="Note formatting">{tools.map(({ label, Icon, command, argument }) => <button type="button" key={label} title={label} aria-label={label} onMouseDown={(event) => event.preventDefault()} onClick={() => { ref.current?.focus(); document.execCommand(command, false, argument); onChange(ref.current?.innerText ?? ""); }}><Icon size={17} /></button>)}</div><div ref={ref} role="textbox" aria-label="Note content" aria-multiline="true" contentEditable suppressContentEditableWarning onInput={(event) => onChange(event.currentTarget.innerText)} onPaste={(event) => { event.preventDefault(); document.execCommand("insertText", false, event.clipboardData.getData("text/plain")); }}>{initial.current}</div></div>;
}

function NoteDialog({ note, onSave, onClose }: { note: CustomerNote | null; onSave: (input: Pick<CustomerNote, "title" | "category" | "content" | "tags">, id?: string) => Promise<void>; onClose: () => void }) {
  const [content, setContent] = useState(note?.content ?? "");
  const [tags, setTags] = useState(note?.tags ?? []);
  const [tag, setTag] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <Modal title={note ? "Edit Note" : "Add Note"} onClose={onClose} className="ncustomer-dialog">
    <form className="ncustomer-note-form" onSubmit={async (event) => {
      event.preventDefault();
      if (saving) return;
      if (!content.trim()) { setError("Content is required"); return; }
      const form = new FormData(event.currentTarget);
      const input = { title: note?.title ?? String(form.get("title")), category: (note?.category ?? form.get("category")) as CustomerNote["category"], content, tags: [...tags, ...(tag.trim() ? [tag.trim()] : [])] };
      setSaving(true);
      try { await onSave(input, note?.id); } catch (error) { setError(error instanceof Error ? error.message : "Note could not be saved"); } finally { setSaving(false); }
    }}>
      {!note && <><label>Title<input name="title" placeholder="Enter note title" required maxLength={100} autoFocus /></label><label>Category<select name="category" required defaultValue=""><option value="" disabled>Select category</option>{noteCategories.map((category) => <option key={category}>{category}</option>)}</select></label><label>Content</label></>}
      <NoteEditor value={content} onChange={setContent} />
      {!note && <label>Tags<div className="ncustomer-tag-input">{tags.map((value) => <span className="ncustomer-tag" key={value}>{value}<button type="button" aria-label={`Remove ${value} tag`} onClick={() => setTags(tags.filter((item) => item !== value))}>×</button></span>)}<input aria-label="Add note tags" placeholder="Type and press Enter to add tags" value={tag} maxLength={50} onChange={(event) => setTag(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (tag.trim() && !tags.includes(tag.trim()) && tags.length < 20) { setTags([...tags, tag.trim()]); setTag(""); } } }} /></div></label>}
      {error && <p className="ncustomer-error" role="alert">{error}</p>}
      <div className="modal-actions"><button className="button" type="button" data-close-dialog disabled={saving}>Cancel</button><button className="button primary" type="submit" disabled={saving}>{saving && <RefreshCw size={16} className="ncustomer-spin" />}{note ? "Save" : "Add Note"}</button></div>
    </form>
  </Modal>;
}

function Overview({ customer, notes, onEdit, onAdd, onOrder }: { customer: CustomerRow; notes: CustomerNote[]; onEdit: (note: CustomerNote) => void; onAdd: () => void; onOrder: (id: string) => void }) {
  const score = getCustomerBusiness(customer.id)?.engagementScore ?? 0;
  return <div className="ncustomer-overview">
    <div className="ncustomer-stats">{[
      { title: "Total Spending", icon: "spending" as const, value: money(customer.totalSpent) },
      { title: "Purchases", icon: "purchases" as const, value: customer.orders.length },
      { title: "Engagement Score", icon: "engagement" as const, value: getCustomerBusiness(customer.id) ? `${score}%` : "—" },
    ].map((stat) => <section className="card ncustomer-stat" key={stat.title}><div><span className="ncustomer-icon-frame"><CrmIcon name={stat.icon} size={18} /></span><span>{stat.title}</span></div><div className="ncustomer-stat-value"><strong>{stat.value}</strong>{stat.title === "Engagement Score" && <span className="ncustomer-engagement" role={getCustomerBusiness(customer.id) ? "meter" : "img"} aria-label={getCustomerBusiness(customer.id) ? "Engagement score" : "Engagement data unavailable"} aria-valuenow={getCustomerBusiness(customer.id) ? score : undefined} aria-valuemin={getCustomerBusiness(customer.id) ? 0 : undefined} aria-valuemax={getCustomerBusiness(customer.id) ? 100 : undefined}>{Array.from({ length: 30 }, (_, index) => <i key={index} style={{ background: index < Math.round(score / 100 * 30) ? score >= 80 ? "#00a85b" : score >= 50 ? "#f59e0b" : "#eb4137" : undefined }} />)}</span>}</div></section>)}</div>
    <section className="card ncustomer-purchases"><h2>Purchase History</h2><div className="table-scroll"><table><thead><tr>{["Order ID", "Date", "Product", "Qty", "Amount", "Payment"].map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{customer.orders.map((order) => <tr key={order.id}><td><button onClick={() => onOrder(order.id)}>{order.id}</button></td><td>{date(order.date)}</td><td>{order.product}</td><td>—</td><td>{money(order.amount)}</td><td>{order.status}</td></tr>)}</tbody></table>{!customer.orders.length && <p className="ncustomer-empty">No purchases yet.</p>}</div></section>
    <section className="ncustomer-notes"><header><h2>Notes</h2><button className="button ncustomer-subtle" onClick={onAdd}><CrmIcon name="plus" />Add Note</button></header><div className="card">{notes.map((note) => <article key={note.id}><h3><i style={{ background: categoryColors[note.category] }} />{note.title}</h3><small>{date(note.createdAt)} by {note.author}</small><p>{note.content}</p><footer><Tags tags={note.tags} /><button className="button ncustomer-ghost" onClick={() => onEdit(note)}><CrmIcon name="edit" />Edit</button></footer></article>)}{!notes.length && <p className="ncustomer-empty">No notes yet. Add the first note for this customer.</p>}</div></section>
  </div>;
}

function Activity({ customer, data, notes, onOrder }: { customer: CustomerRow; data: CustomerData; notes: CustomerNote[]; onOrder: (id: string) => void }) {
  const events = getCustomerActivity(customer, data, notes);
  const days = [...new Set(events.map((event) => event.at.slice(0, 10)))];
  return <div className="ncustomer-activity">{days.map((day) => <section key={day}><h2><span>{new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "2-digit", month: "long", timeZone: "UTC" }).format(new Date(day))}</span></h2><ol>{events.filter((event) => event.at.startsWith(day)).map((event) => <li key={event.id}><span className={`ncustomer-event-icon ${event.type}`}>{event.type === "login" ? <LogIn size={16} /> : event.type === "order" ? <ShoppingBag size={16} /> : event.type === "note" ? <FileText size={16} /> : <UserRound size={16} />}</span><div><header>{event.type === "order" ? <button onClick={() => onOrder(event.id)}>{event.title}</button> : <strong>{event.title}</strong>}<time dateTime={event.at}>{new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(event.at))}</time></header><p>{event.detail}</p></div></li>)}</ol></section>)}</div>;
}

function Documents({ removed, onDelete, hasDemo }: { removed: string[]; onDelete: (id: string) => void; hasDemo: boolean }) {
  const [deleting, setDeleting] = useState<string | null>(null);
  return <div className="ncustomer-documents">{Object.entries(customerProfileDemo.documents).map(([group, documents]) => <section key={group}><h2>{group}</h2><div className="card">{(hasDemo ? documents : []).filter((doc) => !removed.includes(doc.id)).map((doc) => <div className="ncustomer-document" key={doc.id}><span className={`ncustomer-file-icon ${doc.type}`}><FileText size={26} /><small>{doc.type}</small></span><div><a href="/customer-sample.pdf" target="_blank" rel="noreferrer">{doc.name}</a><p>{doc.relativeTime}<span>•</span>{doc.size}</p></div><a className="ncustomer-icon-button" href="/customer-sample.pdf" download={doc.name.replace(/\.[^.]+$/, ".pdf")} title="Download demo document" aria-label={`Download ${doc.name}`}><CrmIcon name="download" size={18} /></a><button className="ncustomer-icon-button ncustomer-delete" title="Delete" aria-label={`Delete ${doc.name}`} onClick={() => setDeleting(doc.id)}><CrmIcon name="trash" size={18} /></button></div>)}{(!hasDemo || documents.every((doc) => removed.includes(doc.id))) && <p className="ncustomer-empty">No {group}.</p>}</div></section>)}{deleting && <Modal title="Delete document?" onClose={() => setDeleting(null)} className="ncustomer-dialog"><p>This removes the document from this demo customer.</p><div className="modal-actions"><button className="button" data-close-dialog>Cancel</button><button className="button ncustomer-danger" onClick={() => { onDelete(deleting); setDeleting(null); }}>Delete</button></div></Modal>}</div>;
}

function Deals({ state, onChange, hasDemo, now }: { state: CustomerProfileState; onChange: (state: CustomerProfileState) => void; hasDemo: boolean; now: string }) {
  const [selected, setSelected] = useState<Deal | "subscription" | null>(null);
  const [working, setWorking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const subscription = customerProfileDemo.subscriptions[0];
  const deal = selected && selected !== "subscription" ? selected : null;
  const stage = deal ? state.dealStages[deal.id] ?? deal.stage : 0;
  return <div className="ncustomer-deals"><section><h2>Active Deals</h2><div className="ncustomer-deal-list">{(hasDemo ? customerProfileDemo.deals : []).map((item) => <article className="card ncustomer-deal" key={item.id}><header><span className={`ncustomer-deal-icon ${item.type === "Renewal" ? "renewal" : item.type === "Upsell" ? "upsell" : "business"}`}><ShoppingBag size={20} /></span><div><h3>{item.name}</h3><p>{item.description}</p></div><button className="button" onClick={() => setSelected(item)}>View Deal</button></header><footer><Tags tags={item.products} /><div><span><strong>{state.dealStages[item.id] ?? item.stage}/{item.totalStages}</strong><small>Current stage</small></span><span><strong>{item.probability}%</strong><small>Probability</small></span><span><strong>{item.value}</strong><small><CalendarDays size={12} />Close: {item.closeDate}</small></span></div></footer></article>)}{!hasDemo && <p className="ncustomer-empty">No active deals.</p>}</div></section><section><h2>Active Subscriptions</h2>{hasDemo ? <article className="card ncustomer-deal"><header><span className="ncustomer-deal-icon subscription"><RefreshCw size={20} /></span><div><h3>{subscription.name}</h3><p>{subscription.description}</p></div><button className="button" onClick={() => setSelected("subscription")}>Manage Subscription</button></header><footer><Tags tags={subscription.products} /><div><span><strong>{subscription.value}</strong><small><CalendarDays size={12} />Renews: {state.renewalDate ? date(state.renewalDate) : subscription.renewalDate}</small></span></div></footer></article> : <p className="ncustomer-empty">No subscriptions.</p>}</section>
    {selected && <Modal title={deal ? "Deal Details" : "Subscription Details"} drawer onClose={() => { if (timer.current) clearTimeout(timer.current); setWorking(false); setSelected(null); }}><div className="ncustomer-deal-details"><dl>{(deal ? [["Deal Name", deal.name], ["Deal Value", deal.value], ["Stage", `${stage} of ${deal.totalStages}`], ["Probability", `${deal.probability}%`], ["Close Date", deal.closeDate]] : [["Deal Name", subscription.name], ["Deal Value", subscription.value], ["Renewal Date", state.renewalDate ? date(state.renewalDate) : subscription.renewalDate], ["Stage", "6 of 6"]]).map(([label, value]) => <div key={label}><dt>{label}:</dt><dd>{value}</dd></div>)}</dl><div><h3>Products</h3><Tags tags={(deal ?? subscription).products} /></div><section><h3>Description</h3><p>{(deal ?? subscription).description}</p></section><section><h3>Contacts</h3>{(deal ?? subscription).contacts.map((contact) => <div className="ncustomer-contact" key={contact.name}><div><strong>{contact.name}</strong><small>{contact.role}</small></div><a href={`mailto:${contact.email}`} aria-label={`Email ${contact.name}`}><Mail size={18} /></a></div>)}</section><section><h3>Documents</h3>{(deal ?? subscription).documents.map((doc) => <a className="ncustomer-contact" key={doc.name} href="/customer-sample.pdf" download={doc.name.replace(/\.[^.]+$/, ".pdf")}><span><FileText size={18} />{doc.name}</span><CrmIcon name="download" size={18} /></a>)}</section><section><h3>History</h3>{(deal ?? subscription).history.map((item, index) => <p className="ncustomer-deal-history" key={index}><strong>{item.action}</strong><span>{item.date}</span></p>)}</section></div><div className="modal-actions"><button className="button ncustomer-ghost" data-close-dialog disabled={working}>Close</button><button className="button primary" disabled={working || !!deal && stage >= deal.totalStages} onClick={() => { setWorking(true); timer.current = setTimeout(() => { if (deal) onChange(advanceCustomerDeal(state, deal.id)); else { const renewal = new Date(Math.max(Date.parse(state.renewalDate ?? "") || 0, Date.parse(now))); renewal.setUTCFullYear(renewal.getUTCFullYear() + 1); onChange({ ...state, renewalDate: renewal.toISOString() }); } setWorking(false); setSelected(null); }, 1000); }}>{working && <RefreshCw size={16} className="ncustomer-spin" />}{deal ? stage >= deal.totalStages ? "Deal Complete" : "Update Stage" : "Renew Subscription"}</button></div></Modal>}
  </div>;
}

export default function CustomerDetails({ customer, data, tab, onTabChange, onOrder, author }: { customer: CustomerRow; data: CustomerData; tab: CustomerTab; onTabChange: (tab: CustomerTab) => void; onOrder: (id: string) => void; author: string }) {
  const [state, setState] = useState(() => createCustomerProfileState(customer.id, new Date(data.asOf)));
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const [noteDialog, setNoteDialog] = useState<CustomerNote | "new" | null>(null);
  useEffect(() => {
    if (data.source === "demo") {
      try {
        const saved = localStorage.getItem(`metusk-customer-profile-v1:${customer.id}`);
        if (saved) { const profile = JSON.parse(saved); if (!isCustomerProfileState(profile)) throw new Error("Saved demo customer notes are invalid."); setState(profile); }
      } catch { setNotice("Saved demo notes could not be loaded. Existing browser data has been preserved."); }
      setLoaded(true); return;
    }
    let active = true;
    commerceRequest<{state:CustomerProfileState;version:number}>(`/api/admin/customers/${customer.id}`).then(result => {
      if (!isCustomerProfileState(result.state) || !Number.isInteger(result.version)) throw new Error("Invalid customer profile response.");
      if (active) { setState(result.state); setVersion(result.version); setLoaded(true); }
    }).catch(error => { if (active) { setNotice(error instanceof Error ? error.message : "Could not load customer notes."); setLoaded(true); } });
    return () => { active = false; };
  }, [customer.id, data.source]);
  const update = async (next: CustomerProfileState) => {
    if (data.source === "demo") {
      if (!isCustomerProfileState(next)) throw new Error("Invalid demo customer changes.");
      localStorage.setItem(`metusk-customer-profile-v1:${customer.id}`, JSON.stringify(next));
      setState(next); setNotice("Customer changes saved in your preview."); return;
    }
    if (!version) throw new Error("Reload the customer profile before saving notes.");
    const result = await commerceRequest<{state:CustomerProfileState;version:number}>(`/api/admin/customers/${customer.id}`, { state: next, version }, "PATCH");
    if (!isCustomerProfileState(result.state)) throw new Error("Invalid saved customer profile.");
    setState(result.state); setVersion(result.version); setNotice("Customer changes saved to the database.");
  };
  if (!loaded) return <div className="ncustomer-layout ncustomer-loading" role="status" aria-label="Loading customer details"><div className="card"><div className="ncrm-skeleton ncrm-skeleton-circle" /><div className="ncrm-skeleton" />{Array.from({ length: 8 }, (_, index) => <div className="ncrm-skeleton" key={index} />)}</div><div><div className="ncrm-skeleton" /><div className="ncustomer-stats">{[0, 1, 2].map((item) => <div key={item} className="card ncrm-skeleton" />)}</div><div className="card ncrm-skeleton" /></div></div>;
  return <div className="ncustomer-layout"><ProfileSidebar customer={customer} /><div className="ncustomer-main"><ProfileTabs tab={tab} onChange={onTabChange} />{notice && <p className="ncustomer-notice" role="status">{notice}</p>}<div id="customer-tab-panel" role="tabpanel" aria-labelledby={`customer-tab-${tab}`} className="ncustomer-tab-panel" key={tab}>
    {tab === "overview" && <Overview customer={customer} notes={state.notes} onEdit={setNoteDialog} onAdd={() => setNoteDialog("new")} onOrder={onOrder} />}
    {tab === "activity" && <Activity customer={customer} data={data} notes={state.notes} onOrder={onOrder} />}
    {tab === "deals" && <Deals state={state} onChange={update} hasDemo={!!getCustomerBusiness(customer.id)} now={data.asOf} />}
    {tab === "documents" && <Documents removed={state.deletedDocumentIds} onDelete={(id) => update({ ...state, deletedDocumentIds: [...state.deletedDocumentIds, id] })} hasDemo={!!getCustomerBusiness(customer.id)} />}
  </div></div>{noteDialog && <NoteDialog note={noteDialog === "new" ? null : noteDialog} onClose={() => setNoteDialog(null)} onSave={async (input, id) => { await update(saveCustomerNote(state, input, author, new Date(), id)); setNoteDialog(null); }} />}</div>;
}
