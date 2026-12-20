import { createHash, randomUUID } from "node:crypto";
import { query } from "./commerce-db.ts";
import type { Connection } from "./commerce-db.ts";
import { CommerceError, identifier, object, text } from "./commerce.ts";
import type { CommerceActor } from "./commerce.ts";
import type { CommerceStore, OrderRow, PaymentRow } from "./commerce-store.ts";
import type { RetailItem } from "./retail.ts";
import type { Payment, PaymentSnapshot } from "./payments.ts";

const commission = (amount: number, bps: number) => Math.floor((amount * bps + 5000) / 10000);
type JoinedPayment = PaymentRow & { amount_paise:number; customer_id:string; customer_name:string; email:string; product_name:string; refunded_paise:number };
function paymentView(p: JoinedPayment): Payment {
  const refundPending=p.operation.startsWith("refund")&&p.status!=="refunded";
  return { id:p.id,invoiceId:`INV-${p.order_id.slice(4)}`,orderId:p.order_id,customerId:p.customer_id,customerName:p.customer_name,email:p.email,product:p.product_name,
    amountPaise:p.amount_paise,currency:"INR",status:p.status,method:p.method,reference:p.provider_payment_id??p.provider_order_id??"Awaiting checkout",createdAt:p.created_at,updatedAt:p.updated_at,paidAt:p.paid_at,refundedAt:p.refunded_at,refundReason:p.refund_reason,
    canCapture:p.status==="pending"&&!!p.provider_payment_id&&p.operation==="idle",canRefund:p.status==="paid"&&(p.operation==="idle"||p.operation==="refund_failed")&&!p.refunded_paise,
    history:[{id:`${p.id}-created`,at:p.created_at,title:"Order created",detail:"Awaiting provider-confirmed payment."},...(p.paid_at?[{id:`${p.id}-paid`,at:p.paid_at,title:"Payment captured",detail:p.provider_payment_id??"Razorpay capture confirmed"}]:[]),...(refundPending?[{id:`${p.id}-refund-requested`,at:p.updated_at,title:p.operation==="refund_failed"?"Refund failed · retry available":p.operation==="refund_review"?"Partial refund · review required":"Refund requested · awaiting confirmation",detail:p.refund_reason}]:[]),...(p.refunded_at?[{id:`${p.id}-refunded`,at:p.refunded_at,title:"Refund processed",detail:p.refund_reason}]:[])],
  };
}
export class CommercePayments {
  private store: CommerceStore;
  constructor(store: CommerceStore) { this.store=store; }
  private async pair(c: Connection, id: string, orderId=false) {
    const [p]=await query<PaymentRow>(c,`SELECT * FROM metusk_payment WHERE ${orderId?"order_id":"id"}=$1`,[identifier(id)]);
    if(!p)throw new CommerceError("Payment not found.",404);
    const [o]=await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE id=$1",[p.order_id]);return {p,o};
  }
  async snapshot():Promise<PaymentSnapshot>{
    return this.store.db.run(async c=>{
      const records=await query<JoinedPayment>(c,`SELECT p.*,o.amount_paise,o.customer_id,o.product_name,c.name AS customer_name,c.email,COALESCE((SELECT SUM(r.amount_paise) FROM metusk_refund r WHERE r.payment_id=p.id),0) AS refunded_paise FROM metusk_payment p JOIN metusk_order o ON o.id=p.order_id JOIN metusk_customer c ON c.id=o.customer_id ORDER BY p.created_at DESC,p.id`);
      const refunds=await query<{id:string;payment_id:string;amount_paise:number;created_at:string;reason:string}>(c,"SELECT * FROM metusk_refund ORDER BY created_at,id");
      const physical = await query<{id:string;customer_id:string;customer_name:string;email:string;items:string;shipping_paise:number;total_paise:number;payment_status:"Paid"|"Pending";payment_reference:string;created_at:string;updated_at:string;paid_at:string|null}>(c,"SELECT id,customer_id,customer_name,email,items,shipping_paise,total_paise,payment_status,payment_reference,created_at,updated_at,paid_at FROM neha_order WHERE status<>'Cancelled' AND total_paise>0 ORDER BY created_at DESC,id");
      const offline: Payment[] = physical.map(order => {
        const items = JSON.parse(order.items) as RetailItem[];
        return {id:`OFFLINE-${order.id}`,invoiceId:`RECEIPT-${order.id}`,orderId:order.id,customerId:order.customer_id,customerName:order.customer_name,email:order.email,product:items.map(item=>`${item.name} × ${item.quantity}`).join(", ").slice(0,500),amountPaise:order.total_paise,currency:"INR",status:order.payment_status==="Paid"?"paid":"pending",method:"Offline",reference:order.payment_reference||"Payment not received",createdAt:order.created_at,updatedAt:order.updated_at,paidAt:order.paid_at,refundedAt:null,refundReason:"",canCapture:false,canRefund:false,items:items.map(({name,sku,quantity,unitPaise})=>({name,sku,quantity,unitPaise})),shippingPaise:order.shipping_paise,history:[{id:`${order.id}-created`,at:order.created_at,title:"Customer order placed",detail:"Physical order. Payment is arranged outside this app."},...(order.paid_at?[{id:`${order.id}-paid`,at:order.paid_at,title:"Offline receipt recorded",detail:order.payment_reference}]:[])]};
      });
      const gateway = records.map(p=>({...paymentView({...p,refunded_paise:Number(p.refunded_paise)}),refunds:refunds.filter(r=>r.payment_id===p.id).map(r=>({id:r.id,amountPaise:r.amount_paise,at:r.created_at,reason:r.reason}))}));
      return {source:"live",asOf:new Date().toISOString(),records:[...offline,...gateway].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id))};
    },true);
  }
  async get(id:string){const record=(await this.snapshot()).records.find(p=>p.id===id);if(!record)throw new CommerceError("Payment not found.",404);return record;}
  private keyMatches(p:PaymentRow){if(p.gateway_key!==this.store.gateway.identity)throw new CommerceError("This payment belongs to a different Razorpay key. Restore its original environment before reconciling.",409);}
  async checkout(orderId:string,actor:CommerceActor,customerId?:string){
    this.store.gateway.require();this.store.requireKey();
    const {p,o}=await this.store.db.run(async c=>{
      await this.store.gatewayEnvironment(c);
      const {p,o}=await this.pair(c,orderId,true);
      if(customerId&&o.customer_id!==customerId)throw new CommerceError("Order not found.",404);
      if(o.status!=="Pending")throw new CommerceError("This order has already been paid or refunded.",409);
      if(p.provider_order_id){this.keyMatches(p);return {p,o};}
      if(p.operation!=="idle")throw new CommerceError("Checkout creation needs reconciliation. Attach its existing provider order rather than creating another.",409);
      await query(c,"UPDATE metusk_payment SET operation='creating',gateway_key=$1,updated_at=$2 WHERE id=$3",[this.store.gateway.identity,new Date().toISOString(),p.id]);return {p,o};
    },true);
    if(!p.provider_order_id){
      const provider=await this.store.gateway.request("/orders",{amount:o.amount_paise,currency:"INR",receipt:o.id,partial_payment:false,notes:{metusk_order_id:o.id}});
      await this.attachOrder(o.id,provider,actor);
      p.provider_order_id=String(provider.id);
    }
    return {orderId:o.id,providerOrderId:p.provider_order_id,keyId:this.store.gateway.identity,amount:o.amount_paise,currency:"INR",mode:this.store.gateway.mode};
  }
  private validateOrder(provider:Record<string,unknown>,o:OrderRow){
    if(typeof provider.id!=="string"||!/^order_[A-Za-z0-9]+$/.test(provider.id)||provider.receipt!==o.id||provider.amount!==o.amount_paise||provider.currency!=="INR")throw new CommerceError("Provider order does not match the stored order and amount.",409);
  }
  private async attachOrder(id:string,provider:Record<string,unknown>,actor:CommerceActor){
    await this.store.db.run(async c=>{await this.store.gatewayEnvironment(c);const {p,o}=await this.pair(c,id,true);this.keyMatches({...p,gateway_key:p.gateway_key??this.store.gateway.identity});this.validateOrder(provider,o);
      if(p.provider_order_id&&p.provider_order_id!==provider.id)throw new CommerceError("The order is already linked to another provider order.",409);
      await query(c,"UPDATE metusk_payment SET provider_order_id=$1,gateway_key=$2,operation='idle',updated_at=$3 WHERE id=$4",[String(provider.id),this.store.gateway.identity,new Date().toISOString(),p.id]);await this.store.audit(c,actor.id,"payment.checkout_linked",p.id);
    },true);
  }
  async reconcileCheckout(id:string,providerOrderId:string,actor:CommerceActor){
    if(!/^order_[A-Za-z0-9]+$/.test(providerOrderId))throw new CommerceError("Choose a valid Razorpay order ID.");
    await this.attachOrder(id,await this.store.gateway.request(`/orders/${providerOrderId}`),actor);await this.syncOrder(id);return {reconciled:true};
  }
  private async applyPayment(c:Connection,provider:Record<string,unknown>){
    if(typeof provider.order_id!=="string")throw new CommerceError("Provider payment has no order.",409);
    const [p]=await query<PaymentRow>(c,"SELECT * FROM metusk_payment WHERE provider_order_id=$1",[provider.order_id]);if(!p)return false;
    this.keyMatches(p);const [o]=await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE id=$1",[p.order_id]);
    if(typeof provider.id!=="string"||!/^pay_[A-Za-z0-9]+$/.test(provider.id)||provider.amount!==o.amount_paise||provider.currency!=="INR")throw new CommerceError("Provider payment amount or currency does not match.",409);
    if(p.provider_payment_id&&p.provider_payment_id!==provider.id&&p.paid_at)throw new CommerceError("A different payment already paid this order.",409);
    const now=new Date().toISOString(),status=provider.status;
    const refunded=provider.amount_refunded??0;
    if(!Number.isSafeInteger(refunded)||Number(refunded)<0||Number(refunded)>o.amount_paise)throw new CommerceError("Provider refund total is invalid.",409);
    const [knownRefunds]=await query<{total:number}>(c,"SELECT COALESCE(SUM(amount_paise),0) AS total FROM metusk_refund WHERE payment_id=$1",[p.id]);
    const refundNeedsReview=Number(refunded)>Number(knownRefunds.total);
    if(status==="captured"||status==="refunded"){
      if(provider.captured!==true)throw new CommerceError("Provider has not confirmed capture.",409);
      if(!p.paid_at){
        await query(c,"UPDATE metusk_payment SET provider_payment_id=$1,status='paid',method=$2,paid_at=$3,updated_at=$3,operation='idle' WHERE id=$4",[provider.id,typeof provider.method==="string"?provider.method.slice(0,80):"Razorpay",now,p.id]);
        await query(c,"UPDATE metusk_order SET status='Paid',paid_at=$1 WHERE id=$2",[now,o.id]);o.status="Paid";o.paid_at=now;
        if(!refundNeedsReview)await this.store.issue(c,o);
        await query(c,"INSERT INTO metusk_catalog_sales(product_id,sales) VALUES($1,1) ON CONFLICT(product_id) DO UPDATE SET sales=metusk_catalog_sales.sales+1",[o.product_id]);
        if(o.seller_id){const fee=o.commission_bps===null?null:commission(o.amount_paise,o.commission_bps);await query(c,"INSERT INTO metusk_earning(id,order_id,seller_id,kind,gross_paise,commission_paise,net_paise,policy_id,created_at) VALUES($1,$2,$3,'sale',$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",[`sale-${o.id}`,o.id,o.seller_id,o.amount_paise,fee,fee===null?null:o.amount_paise-fee,o.policy_id,now]);}
        await this.store.audit(c,"razorpay","payment.captured",p.id,provider.id);
      }
    }else if((status==="authorized"||status==="failed")&&!p.paid_at){
      await query(c,"UPDATE metusk_payment SET provider_payment_id=$1,status=$2,method=$3,updated_at=$4,operation='idle' WHERE id=$5",[provider.id,status==="failed"?"failed":"pending",typeof provider.method==="string"?provider.method.slice(0,80):"Razorpay",now,p.id]);
    }
    if(refundNeedsReview)await query(c,"UPDATE metusk_payment SET operation='refund_review',updated_at=$1 WHERE id=$2",[now,p.id]);
    return true;
  }
  private async applyRefund(c:Connection,refund:Record<string,unknown>){
    if(refund.status==="failed"){
      const attempts=await query<{payment_id:string}>(c,"UPDATE metusk_refund_attempt SET state='failed' WHERE provider_id=$1 AND state='pending' RETURNING payment_id",[typeof refund.id==="string"?refund.id:""]);
      for(const attempt of attempts){await query(c,"UPDATE metusk_payment SET operation='refund_failed',updated_at=$1 WHERE id=$2 AND status='paid' AND NOT EXISTS(SELECT 1 FROM metusk_refund_attempt WHERE payment_id=$2 AND state='pending')",[new Date().toISOString(),attempt.payment_id]);}
      return;
    }
    if(refund.status!=="processed")return;
    if(typeof refund.id!=="string"||!/^rfnd_[A-Za-z0-9]+$/.test(refund.id)||typeof refund.payment_id!=="string"||!Number.isSafeInteger(refund.amount)||Number(refund.amount)<=0||refund.currency!=="INR")throw new CommerceError("Provider refund is invalid.",409);
    const [p]=await query<PaymentRow>(c,"SELECT * FROM metusk_payment WHERE provider_payment_id=$1",[refund.payment_id]);if(!p)return;
    this.keyMatches(p);const [o]=await query<OrderRow>(c,"SELECT * FROM metusk_order WHERE id=$1",[p.order_id]);
    if(!p.paid_at)throw new CommerceError("Capture must be reconciled before refund.",409);
    await query(c,"UPDATE metusk_refund_attempt SET state='processed',provider_id=$1 WHERE payment_id=$2 AND (provider_id=$1 OR id=$3)",[refund.id,p.id,typeof refund.receipt==="string"?refund.receipt:""]);
    if((await query(c,"SELECT id FROM metusk_refund WHERE id=$1",[refund.id])).length)return;
    const [sum]=await query<{total:number}>(c,"SELECT COALESCE(SUM(amount_paise),0) AS total FROM metusk_refund WHERE payment_id=$1",[p.id]),before=Number(sum.total),amount=Number(refund.amount),total=before+amount;
    if(total>o.amount_paise)throw new CommerceError("Refund exceeds the captured amount.",409);
    const now=new Date().toISOString(),full=total===o.amount_paise,reason=p.refund_reason||"Refund confirmed by Razorpay";
    await query(c,"INSERT INTO metusk_refund(id,payment_id,amount_paise,reason,created_at) VALUES($1,$2,$3,$4,$5)",[refund.id,p.id,amount,reason,now]);
    await query(c,"UPDATE metusk_payment SET status=$1,refund_id=$2,operation=$3,refund_reason=$4,refunded_at=$5,updated_at=$6 WHERE id=$7",[full?"refunded":"paid",refund.id,full?"idle":"refund_review",full?reason:`Partial refund of ${total} paise. Review customer access and remaining amount.`,full?now:null,now,p.id]);
    if(full){await query(c,"UPDATE metusk_order SET status='Refunded' WHERE id=$1",[o.id]);await query(c,"UPDATE metusk_catalog_sales SET sales=sales-1 WHERE product_id=$1 AND sales>0",[o.product_id]);}
    const licenses=await query<{id:string;history:string}>(c,"SELECT id,history FROM metusk_license WHERE order_id=$1 AND revoked_at IS NULL",[o.id]);
    for(const l of licenses){const history=JSON.parse(l.history) as unknown[];history.push({type:"revoked",at:now,detail:full?"Payment refunded":"Partial refund · access held for review"});await query(c,"UPDATE metusk_license SET revoked_at=$1,revoke_reason=$2,history=$3 WHERE id=$4",[now,full?"Payment refunded":"Partial refund · access held for review",JSON.stringify(history),l.id]);}
    if(o.seller_id){const fee=o.commission_bps===null?null:commission(total,o.commission_bps)-commission(before,o.commission_bps);await query(c,"INSERT INTO metusk_earning(id,order_id,seller_id,kind,gross_paise,commission_paise,net_paise,policy_id,created_at) VALUES($1,$2,$3,'refund',$4,$5,$6,$7,$8)",[`refund-${refund.id}`,o.id,o.seller_id,-amount,fee===null?null:-fee,fee===null?null:-(amount-fee),o.policy_id,now]);}
    await this.store.audit(c,"razorpay","payment.refunded",p.id,`${refund.id} · ${amount} paise`);
  }
  async syncOrder(orderId:string){
    const {p}=await this.store.db.run(c=>this.pair(c,orderId,true));if(!p.provider_order_id)return;this.keyMatches(p);
    const result=await this.store.gateway.request(`/orders/${p.provider_order_id}/payments`);
    if(!Array.isArray(result.items))throw new CommerceError("Provider payment list is invalid.",502);
    const priority=(p:Record<string,unknown>)=>p.status==="captured"||p.status==="refunded"?3:p.status==="authorized"?2:p.status==="created"?1:0;
    const items=result.items.map(object).sort((a,b)=>priority(b)-priority(a));
    const captured=items.filter(p=>p.status==="captured"||p.status==="refunded");if(captured.length>1)throw new CommerceError("Multiple captures require manual reconciliation.",409);
    if(items[0])await this.store.db.run(c=>this.applyPayment(c,items[0]),true);
    if(items[0]&&(Number(items[0].amount_refunded)>0||p.operation.startsWith("refund"))){
      const refunds=await this.store.gateway.request(`/payments/${identifier(items[0].id)}/refunds?count=100`);if(!Array.isArray(refunds.items))throw new CommerceError("Provider refund list is invalid.",502);
      if(Number(refunds.count)>100)throw new CommerceError("Refund history requires paginated reconciliation.",409);
      for(const refund of refunds.items)await this.store.db.run(c=>this.applyRefund(c,object(refund)),true);
    }
  }
  async capture(id:string,actor:CommerceActor){
    const initial=await this.store.db.run(c=>this.pair(c,id));await this.syncOrder(initial.o.id);
    const {p,o}=await this.store.db.run(async c=>{const pair=await this.pair(c,id);this.keyMatches(pair.p);if(pair.p.status==="paid"||pair.p.status==="refunded")return pair;if(!pair.p.provider_payment_id)throw new CommerceError("No authorised payment is available to capture.",409);if(pair.p.operation!=="idle")throw new CommerceError("Capture outcome needs reconciliation.",409);await query(c,"UPDATE metusk_payment SET operation='capture',updated_at=$1 WHERE id=$2",[new Date().toISOString(),id]);return pair;},true);
    if(p.status!=="paid"&&p.status!=="refunded"){
      const provider=await this.store.gateway.request(`/payments/${p.provider_payment_id}/capture`,{amount:o.amount_paise,currency:"INR"});await this.store.db.run(async c=>{await this.applyPayment(c,provider);await this.store.audit(c,actor.id,"payment.capture_requested",id);},true);
    }return this.get(id);
  }
  async refund(id:string,reasonValue:unknown,actor:CommerceActor){
    const reason=text(reasonValue,"refund reason",500,3),initial=await this.store.db.run(c=>this.pair(c,id));await this.syncOrder(initial.o.id);
    const {p,o,attemptId}=await this.store.db.run(async c=>{
      const {p,o}=await this.pair(c,id);this.keyMatches(p);if(p.status==="refunded")return {p,o,attemptId:""};
      if(p.status!=="paid"||!p.provider_payment_id)throw new CommerceError("Only a captured payment can be refunded.",409);
      if(!["idle","refund_pending","refund_failed"].includes(p.operation))throw new CommerceError("This payment requires reconciliation before a refund.",409);
      let [attempt]=await query<{id:string;reason:string}>(c,"SELECT id,reason FROM metusk_refund_attempt WHERE payment_id=$1 AND state='pending'",[id]);
      if(attempt&&attempt.reason!==reason)throw new CommerceError("Retry the original refund with its original reason.",409);
      if(!attempt){attempt={id:randomUUID(),reason};await query(c,"INSERT INTO metusk_refund_attempt(id,payment_id,reason,state,created_at) VALUES($1,$2,$3,'pending',$4)",[attempt.id,id,reason,new Date().toISOString()]);}
      await query(c,"UPDATE metusk_payment SET operation='refund_pending',refund_reason=$1,updated_at=$2 WHERE id=$3",[reason,new Date().toISOString(),id]);return {p,o,attemptId:attempt.id};
    },true);
    if(p.status!=="refunded"){
      const provider=await this.store.gateway.request(`/payments/${p.provider_payment_id}/refund`,{amount:o.amount_paise,speed:"normal",receipt:attemptId,notes:{reason}},{header:"X-Refund-Idempotency",key:attemptId});
      if(provider.payment_id!==p.provider_payment_id||provider.amount!==o.amount_paise||typeof provider.id!=="string"||!/^rfnd_[A-Za-z0-9]+$/.test(provider.id))throw new CommerceError("Provider refund does not match this payment.",409);
      await this.store.db.run(async c=>{await query(c,"UPDATE metusk_refund_attempt SET provider_id=$1 WHERE id=$2",[String(provider.id),attemptId]);await this.applyRefund(c,provider);await this.store.audit(c,actor.id,"payment.refund_requested",id);},true);
    }return this.get(id);
  }
  async resumeRefunds(){
    const pending=await this.store.db.run(c=>query<{payment_id:string;reason:string}>(c,"SELECT payment_id,reason FROM metusk_refund_attempt WHERE state='pending' ORDER BY created_at LIMIT 100"));const errors:string[]=[];
    for(const attempt of pending){try{await this.refund(attempt.payment_id,attempt.reason,{id:"worker",name:"Worker",email:"",role:"admin",sessionId:"worker"});}catch(error){errors.push(error instanceof CommerceError?error.message:"Refund reconciliation failed.");}}
    return {retried:pending.length,errors};
  }
  async webhook(eventId:string,payload:unknown,raw:Uint8Array){
    identifier(eventId,"event ID");const event=object(payload),type=text(event.event,"event type"),hash=createHash("sha256").update(raw).digest("hex");
    const existing=await this.store.db.run(c=>query<{body_hash:string}>(c,"SELECT body_hash FROM metusk_webhook WHERE id=$1",[eventId]));if(existing.length){if(existing[0].body_hash!==hash)throw new CommerceError("Webhook ID was reused with a different body.",409);return {received:true,duplicate:true};}
    const data=object(event.payload);let payment:Record<string,unknown>|undefined,refund:Record<string,unknown>|undefined;
    if(type.startsWith("payment.")){const entity=object(object(data.payment).entity);payment=await this.store.gateway.request(`/payments/${identifier(entity.id)}`);if(payment.id!==entity.id)throw new CommerceError("Provider payment ID mismatch.",409);}
    else if(type.startsWith("refund.")){const entity=object(object(data.refund).entity);refund=await this.store.gateway.request(`/refunds/${identifier(entity.id)}`);if(refund.id!==entity.id)throw new CommerceError("Provider refund ID mismatch.",409);payment=await this.store.gateway.request(`/payments/${identifier(refund.payment_id)}`);}
    await this.store.db.run(async c=>{const inserted=await query(c,"INSERT INTO metusk_webhook(id,event_type,body_hash,created_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",[eventId,type,hash,new Date().toISOString()]);if(!inserted.length){const [existing]=await query<{body_hash:string}>(c,"SELECT body_hash FROM metusk_webhook WHERE id=$1",[eventId]);if(existing.body_hash!==hash)throw new CommerceError("Webhook ID was reused with a different body.",409);return;}if(payment)await this.applyPayment(c,payment);if(refund)await this.applyRefund(c,refund);},true);
    return {received:true};
  }
}
