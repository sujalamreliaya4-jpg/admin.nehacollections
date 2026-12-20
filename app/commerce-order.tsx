"use client";
import { useState } from "react";
import Modal from "./modal";
import type { CustomerData } from "../lib/customers";
import type { CatalogProduct } from "../lib/catalog";
import { commerceRequest } from "../lib/commerce-client";
import { money } from "../lib/data";

export default function CommerceOrder({data,products,onClose,onCreated}:{data:CustomerData;products:CatalogProduct[];onClose:()=>void;onCreated:()=>void}){
  const [requestId]=useState(()=>crypto.randomUUID()),[error,setError]=useState(""),[busy,setBusy]=useState(false);const published=products.filter(p=>p.status==="Published"&&p.price>=1);
  return <Modal title="Create order" onClose={onClose} preventClose={busy}><form className="payment-action-form" onSubmit={async e=>{e.preventDefault();if(busy)return;const form=new FormData(e.currentTarget);setBusy(true);setError("");try{await commerceRequest("/api/admin/orders",{customerId:form.get("customer"),productId:form.get("product"),requestId});onCreated();}catch(e){setError(e instanceof Error?e.message:"Could not create order.");}finally{setBusy(false);}}}><p className="payment-action-note">The price and licence package are taken from the server. The order stays pending until Razorpay confirms payment.</p><label>Customer<select name="customer" required disabled={busy}><option value="">Select customer</option>{data.customers.map(c=><option key={c.id} value={c.id}>{c.name} · {c.email}</option>)}</select></label><label>Published design<select name="product" required disabled={busy}><option value="">Select design</option>{published.map(p=><option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select></label>{(!data.customers.length||!published.length)&&<p role="status">Add a customer and a published design priced at least INR 1 first.</p>}{error&&<p role="alert" className="payment-range-error">{error}</p>}<div className="modal-actions"><button className="button" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button primary" disabled={busy||!data.customers.length||!published.length}>{busy?"Creating…":"Create pending order"}</button></div></form></Modal>;
}
