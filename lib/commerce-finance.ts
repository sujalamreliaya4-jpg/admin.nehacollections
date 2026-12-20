import { randomUUID } from "node:crypto";
import { query } from "./commerce-db.ts";
import type { Connection } from "./commerce-db.ts";
import { CommerceError, cycleInstant, identifier, object, policyInput, text } from "./commerce.ts";
import type { CommerceActor } from "./commerce.ts";
import type { CommerceStore } from "./commerce-store.ts";
import { KycError } from "./seller-kyc.ts";

export type SellerVerification = { version:number;status:string;email:string;accountNumber:string;ifsc:string;accountHolder:string };
type Seller = { id:string;name:string;email:string;store_name:string;account_id:string|null;product_config_id:string|null;verified_kyc_version:number|null;provider_status:string;gateway_key:string|null;hold_reason:string;kyc_status:string|null;kyc_version:number|null;updated_at:string;financial_hold:number|boolean };
type Payout = { id:string;policy_id:string;cycle_at:string;seller_id:string;amount_paise:number;account_id:string;product_config_id:string;kyc_version:number;gateway_key:string;state:string;provider_id:string|null;settlement_id:string|null;reason:string;created_at:string;updated_at:string };
export class CommerceFinance {
  private store:CommerceStore;
  private verification:(sellerId:string)=>Promise<SellerVerification>;
  private enabled:boolean;
  constructor(store:CommerceStore,verification:(sellerId:string)=>Promise<SellerVerification>,enabled=false){this.store=store;this.verification=verification;this.enabled=enabled;}
  private async syncSellers(c:Connection){
    await query(c,`INSERT INTO metusk_seller(id,name,email,store_name,updated_at) SELECT u.id,u.name,u.email,u.name,$1 FROM seller_kyc k JOIN metusk_admin_user u ON u.id=k.owner_id WHERE 1=1 ON CONFLICT(id) DO NOTHING`,[new Date().toISOString()]);
  }
  private async sellers(c:Connection){return query<Seller>(c,`SELECT s.*,k.status AS kyc_status,k.version AS kyc_version,EXISTS(SELECT 1 FROM metusk_order o JOIN metusk_payment p ON p.order_id=o.id WHERE o.seller_id=s.id AND p.operation LIKE 'refund%') AS financial_hold FROM metusk_seller s LEFT JOIN seller_kyc k ON k.owner_id=s.id ORDER BY s.name,s.id`);}
  async register(actor:CommerceActor,value:unknown){
    const name=text(object(value).storeName,"store name",100),now=new Date().toISOString();
    await this.store.db.run(async c=>{await query(c,"INSERT INTO metusk_seller(id,name,email,store_name,updated_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET store_name=$4,updated_at=$5",[actor.id,actor.name,actor.email,name,now]);await this.store.audit(c,actor.id,"seller.profile_saved",actor.id);},true);
    return this.snapshot(actor.id);
  }
  async snapshot(sellerId?:string){
    return this.store.db.run(async c=>{
      await this.syncSellers(c);const all=await this.sellers(c),sellers=sellerId?all.filter(s=>s.id===sellerId):all;
      const ledger=await query<{id:string;order_id:string;seller_id:string;kind:string;gross_paise:number;commission_paise:number|null;net_paise:number|null;created_at:string;payout_id:string|null}>(c,`SELECT e.*,a.payout_id FROM metusk_earning e LEFT JOIN metusk_payout_allocation a ON a.earning_id=e.id${sellerId?" WHERE e.seller_id=$1":""} ORDER BY e.created_at DESC,e.id`,sellerId?[sellerId]:[]);
      const payouts=await query<Payout>(c,`SELECT * FROM metusk_payout${sellerId?" WHERE seller_id=$1":""} ORDER BY cycle_at DESC,id`,sellerId?[sellerId]:[]);
      const assignments=await query<{product_id:string;seller_id:string}>(c,`SELECT * FROM metusk_product_seller${sellerId?" WHERE seller_id=$1":""}`,sellerId?[sellerId]:[]);
      const policy=await this.store.currentPolicy(c);let nextCycle:string|null=null;
      if(policy)for(let cycle=0;cycle<1000;cycle++){const at=cycleInstant(policy.anchorLocal,policy.timezone,cycle);if(Date.parse(at)>Date.now()){nextCycle=at;break;}}
      return {source:"database" as const,asOf:new Date().toISOString(),policy,nextCycle,operational:this.enabled&&this.store.gateway.configured,gatewayMode:this.store.gateway.mode,sellers:sellers.map(s=>({...s,ready:s.kyc_status==="approved"&&s.verified_kyc_version===s.kyc_version&&s.provider_status==="activated"&&!s.hold_reason&&!s.financial_hold&&s.gateway_key===(this.store.gateway.configured?this.store.gateway.identity:null),products:assignments.filter(a=>a.seller_id===s.id).map(a=>a.product_id),grossPaise:ledger.filter(e=>e.seller_id===s.id).reduce((n,e)=>n+e.gross_paise,0),availablePaise:ledger.filter(e=>e.seller_id===s.id&&!e.payout_id).reduce((n,e)=>n+(e.net_paise??0),0),unconfiguredSales:ledger.filter(e=>e.seller_id===s.id&&e.net_paise===null).length})),ledger,payouts};
    },true);
  }
  async savePolicy(value:unknown,actor:CommerceActor){
    const input=policyInput(value);
    await this.store.db.run(async c=>{
      const previous=await this.store.currentPolicy(c);
      if(previous&&(previous.anchorLocal!==input.anchorLocal||previous.timezone!==input.timezone)&&(await query(c,"SELECT id FROM metusk_payout LIMIT 1")).length)throw new CommerceError("The cycle anchor cannot change after allocations exist. Disable scheduling and reconcile the existing cycles first.",409);
      const createdAt=new Date(Math.max(Date.now(),previous?Date.parse(previous.createdAt)+1:0)).toISOString();
      await query(c,"INSERT INTO metusk_payout_policy(id,commission_bps,anchor_local,timezone,enabled,created_at) VALUES($1,$2,$3,$4,$5,$6)",[randomUUID(),input.commissionBps,input.anchorLocal,input.timezone,input.enabled?1:0,createdAt]);await this.store.audit(c,actor.id,"payout.policy_saved","policy",`${input.commissionBps} bps · ${input.anchorLocal} ${input.timezone} · ${input.enabled?"scheduled":"paused"}`);
    },true);return this.snapshot();
  }
  async assignProduct(productId:string,value:unknown,actor:CommerceActor){
    const sellerId=object(value).sellerId;
    await this.store.db.run(async c=>{await this.syncSellers(c);if(!(await query(c,"SELECT id FROM metusk_catalog_product WHERE id=$1",[identifier(productId)])).length)throw new CommerceError("Product not found.",404);
      if(sellerId===null)await query(c,"DELETE FROM metusk_product_seller WHERE product_id=$1",[productId]);
      else{const seller=identifier(sellerId,"seller");if(!(await query(c,"SELECT id FROM metusk_seller WHERE id=$1",[seller])).length)throw new CommerceError("Seller not found.",404);await query(c,"INSERT INTO metusk_product_seller(product_id,seller_id) VALUES($1,$2) ON CONFLICT(product_id) DO UPDATE SET seller_id=$2",[productId,seller]);}
      await this.store.audit(c,actor.id,"product.seller_assigned",productId,String(sellerId??"platform"));
    },true);return this.snapshot();
  }
  async holdSeller(id:string,value:unknown,actor:CommerceActor){
    const input=object(value),reason=text(input.reason,"hold reason",300,0);
    await this.store.db.run(async c=>{const rows=await query(c,"UPDATE metusk_seller SET hold_reason=$1,updated_at=$2 WHERE id=$3 RETURNING id",[reason,new Date().toISOString(),identifier(id)]);if(!rows.length)throw new CommerceError("Seller not found.",404);await this.store.audit(c,actor.id,reason?"seller.held":"seller.hold_removed",id,reason);},true);return this.snapshot();
  }
  private async providerVerification(sellerId:string,accountId:string,configId:string){
    if(!/^acc_[A-Za-z0-9]+$/.test(accountId)||!/^acc_prd_[A-Za-z0-9]+$/.test(configId))throw new CommerceError("Enter valid Route account and product configuration IDs.");
    let kyc:SellerVerification;try{kyc=await this.verification(sellerId);}catch(error){if(error instanceof KycError)throw new CommerceError(error.message,error.status);throw error;}if(kyc.status!=="approved")throw new CommerceError("Admin-approved KYC is required before connecting a payout destination.",409);
    const account=await this.store.gateway.request(`/accounts/${accountId}`),product=await this.store.gateway.request(`/accounts/${accountId}/products/${configId}`);
    if(account.id!==accountId||account.type!=="route"||account.status==="suspended"||typeof account.email!=="string"||account.email.toLowerCase()!==kyc.email.toLowerCase()||product.account_id!==accountId||product.id!==configId||product.product_name!=="route"||product.activation_status!=="activated")throw new CommerceError("Route account identity or activation is not verified by Razorpay.",409);
    const bank=object(object(product.active_configuration).settlements);
    if(bank.account_number!==kyc.accountNumber||bank.ifsc_code!==kyc.ifsc||typeof bank.beneficiary_name!=="string"||bank.beneficiary_name.trim().toLowerCase()!==kyc.accountHolder.trim().toLowerCase())throw new CommerceError("The provider bank destination does not match the current approved KYC. Payouts remain on hold.",409);
    return kyc;
  }
  async connectSeller(id:string,value:unknown,actor:CommerceActor){
    const input=object(value),accountId=identifier(input.accountId),configId=identifier(input.productConfigId),kyc=await this.providerVerification(id,accountId,configId);
    await this.store.db.run(async c=>{await this.store.gatewayEnvironment(c);await this.syncSellers(c);const [current]=await query<{version:number;status:string}>(c,"SELECT version,status FROM seller_kyc WHERE owner_id=$1",[id]);if(!current||current.version!==kyc.version||current.status!=="approved")throw new CommerceError("KYC changed during verification. Reconnect the current destination.",409);
      await query(c,"UPDATE metusk_seller SET account_id=$1,product_config_id=$2,verified_kyc_version=$3,provider_status='activated',gateway_key=$4,updated_at=$5 WHERE id=$6",[accountId,configId,kyc.version,this.store.gateway.identity,new Date().toISOString(),id]);await this.store.audit(c,actor.id,"seller.provider_verified",id,`${accountId} · KYC v${kyc.version}`);
    },true);return this.snapshot();
  }
  async reserve(now=new Date()){
    if(!this.enabled)return {paused:true,reserved:0};this.store.gateway.require();
    return this.store.db.run(async c=>{
      const policy=await this.store.currentPolicy(c);if(!policy?.enabled)return {paused:true,reserved:0};
      await this.store.gatewayEnvironment(c);
      await this.syncSellers(c);const sellers=await this.sellers(c);let reserved=0;
      for(let cycle=0;cycle<1000;cycle++){
        const cutoff=cycleInstant(policy.anchorLocal,policy.timezone,cycle);if(Date.parse(cutoff)>+now)break;
        for(const seller of sellers){
          if(seller.kyc_status!=="approved"||seller.verified_kyc_version!==seller.kyc_version||seller.provider_status!=="activated"||seller.hold_reason||seller.financial_hold||seller.gateway_key!==this.store.gateway.identity||!seller.account_id||!seller.product_config_id)continue;
          if((await query(c,"SELECT id FROM metusk_payout WHERE cycle_at=$1 AND seller_id=$2",[cutoff,seller.id])).length)continue;
          const earnings=await query<{id:string;net_paise:number|null}>(c,`SELECT e.id,e.net_paise FROM metusk_earning e LEFT JOIN metusk_payout_allocation a ON a.earning_id=e.id WHERE e.seller_id=$1 AND e.created_at<$2 AND a.earning_id IS NULL`,[seller.id,cutoff]);
          if(earnings.some(e=>e.net_paise===null))continue;
          const total=earnings.reduce((n,e)=>n+Number(e.net_paise),0);if(!Number.isSafeInteger(total)||total<=0)continue;
          const id=randomUUID(),timestamp=new Date().toISOString();
          await query(c,"INSERT INTO metusk_payout(id,policy_id,cycle_at,seller_id,amount_paise,account_id,product_config_id,kyc_version,gateway_key,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',$10,$10)",[id,policy.id,cutoff,seller.id,total,seller.account_id,seller.product_config_id,seller.verified_kyc_version,this.store.gateway.identity,timestamp]);
          for(const earning of earnings)await query(c,"INSERT INTO metusk_payout_allocation(earning_id,payout_id) VALUES($1,$2)",[earning.id,id]);
          await this.store.audit(c,"worker","payout.reserved",id,`${total} paise`);reserved++;
        }
      }return {paused:false,reserved};
    },true);
  }
  private async applyTransfer(p:Payout,provider:Record<string,unknown>){
    if(typeof provider.id!=="string"||!/^trf_[A-Za-z0-9]+$/.test(provider.id)||provider.recipient!==p.account_id||provider.amount!==p.amount_paise||provider.currency!=="INR"||p.provider_id&&p.provider_id!==provider.id)throw new CommerceError("Provider transfer does not match the reserved amount and destination.",409);
    const status=provider.status??provider.transfer_status,reversed=Number(provider.amount_reversed??0);let state="processing";
    const providerId=provider.id;
    if(status==="failed")state="failed";else if(status==="reversed"&&reversed===p.amount_paise)state="reversed";else if(reversed>0)state="on_hold";else if(provider.settlement_status==="settled")state="settled";
    await this.store.db.run(async c=>{
      const [current]=await query<Payout>(c,"SELECT * FROM metusk_payout WHERE id=$1",[p.id]);if(!current)throw new CommerceError("Payout not found.",404);
      if(current.state==="failed"||current.state==="reversed"||current.state==="cancelled")return;
      if(current.state==="settled"&&state==="processing")return;
      if(current.state==="settled"&&state==="failed")throw new CommerceError("A settled transfer cannot be downgraded to failed.",409);
      if(current.state==="on_hold"&&current.reason.startsWith("Provider reversal")&&!reversed)return;
      const settlement=typeof provider.recipient_settlement_id==="string"?provider.recipient_settlement_id:null;
      const reason=reversed>0?"Provider reversal · review before release":"";
      if(current.state===state&&current.provider_id===providerId&&current.settlement_id===settlement&&current.reason===reason){await query(c,"UPDATE metusk_payout SET updated_at=$1 WHERE id=$2",[new Date().toISOString(),p.id]);return;}
      await query(c,"UPDATE metusk_payout SET provider_id=$1,state=$2,settlement_id=$3,reason=$4,updated_at=$5 WHERE id=$6",[providerId,state,typeof provider.recipient_settlement_id==="string"?provider.recipient_settlement_id:null,reversed>0?"Provider reversal · review before release":"",new Date().toISOString(),p.id]);
      if(state==="failed"||state==="reversed")await query(c,"DELETE FROM metusk_payout_allocation WHERE payout_id=$1",[p.id]);
      await this.store.audit(c,"razorpay",`payout.${state}`,p.id,providerId);
    },true);
  }
  async run(){
    const result=await this.reserve();
    const payouts=await this.store.db.run(c=>query<Payout>(c,"SELECT * FROM metusk_payout WHERE state IN('queued','processing','on_hold','settled') ORDER BY updated_at,id LIMIT 100"));
    let reconciled=0;const errors:{id:string;error:string}[]=[];
    for(const p of payouts){try{
      if(p.gateway_key!==this.store.gateway.identity)throw new CommerceError("Restore the payout's original gateway key.",409);
      if(p.provider_id){await this.applyTransfer(p,await this.store.gateway.request(`/transfers/${p.provider_id}`));reconciled++;continue;}
      if(result.paused)continue;
      const kyc=await this.providerVerification(p.seller_id,p.account_id,p.product_config_id);if(kyc.version!==p.kyc_version)throw new CommerceError("KYC version changed; reserved payout is held.",409);
      const release=await this.store.db.run(async c=>{
        const [policy]=[await this.store.currentPolicy(c)],seller=(await this.sellers(c)).find(s=>s.id===p.seller_id);
        if(!policy?.enabled||!seller||seller.hold_reason||seller.financial_hold||seller.kyc_status!=="approved"||seller.kyc_version!==p.kyc_version||seller.account_id!==p.account_id)throw new CommerceError("Seller or payout policy is on hold.",409);
        const [balance]=await query<{total:number;unknown:number}>(c,"SELECT COALESCE(SUM(net_paise),0) AS total,COUNT(*)-COUNT(net_paise) AS unknown FROM metusk_earning WHERE seller_id=$1",[p.seller_id]);
        const [other]=await query<{total:number}>(c,"SELECT COALESCE(SUM(amount_paise),0) AS total FROM metusk_payout WHERE seller_id=$1 AND id<>$2 AND state NOT IN('failed','reversed','cancelled')",[p.seller_id,p.id]);
        if(!Number.isSafeInteger(Number(balance.total))||!Number.isSafeInteger(Number(other.total))||Number(balance.unknown)||Number(balance.total)-Number(other.total)<p.amount_paise)throw new CommerceError("Refunds or unconfigured earnings reduced the available balance. Payout is held.",409);
        const rows=await query(c,"UPDATE metusk_payout SET state='processing',reason='',updated_at=$1 WHERE id=$2 AND state IN('queued','processing','on_hold') AND provider_id IS NULL RETURNING id",[new Date().toISOString(),p.id]);return !!rows.length;
      },true);
      if(release){const provider=await this.store.gateway.request("/transfers",{account:p.account_id,amount:p.amount_paise,currency:"INR",notes:{metusk_payout_id:p.id}},{header:"X-Transfer-Idempotency",key:p.id});await this.applyTransfer(p,provider);reconciled++;}
    }catch(error){const message=error instanceof CommerceError?error.message:"Payout reconciliation failed.";errors.push({id:p.id,error:message});await this.store.db.run(c=>query(c,"UPDATE metusk_payout SET reason=$1,updated_at=$2 WHERE id=$3",[message,new Date().toISOString(),p.id]),true);}}
    return {...result,reconciled,errors};
  }
  async cancel(id:string,actor:CommerceActor){
    await this.store.db.run(async c=>{const rows=await query(c,"UPDATE metusk_payout SET state='cancelled',reason='Unsent reservation cancelled by administrator',updated_at=$1 WHERE id=$2 AND state='queued' AND provider_id IS NULL RETURNING id",[new Date().toISOString(),identifier(id)]);if(!rows.length)throw new CommerceError("Only an unsent queued reservation can be cancelled. Reconcile processing transfers with the provider.",409);await query(c,"DELETE FROM metusk_payout_allocation WHERE payout_id=$1",[id]);await this.store.audit(c,actor.id,"payout.reservation_cancelled",id);},true);return this.snapshot();
  }
  async reconcile(id:string,providerId:string,actor:CommerceActor){
    if(!/^trf_[A-Za-z0-9]+$/.test(providerId))throw new CommerceError("Choose a valid transfer ID.");
    const [p]=await this.store.db.run(c=>query<Payout>(c,"SELECT * FROM metusk_payout WHERE id=$1",[identifier(id)]));if(!p)throw new CommerceError("Payout not found.",404);if(p.gateway_key!==this.store.gateway.identity)throw new CommerceError("Restore the payout's original gateway key.",409);
    const provider=await this.store.gateway.request(`/transfers/${providerId}`);if(object(provider.notes).metusk_payout_id!==id)throw new CommerceError("Provider transfer is not tagged with this payout ID.",409);
    await this.applyTransfer(p,provider);await this.store.db.run(c=>this.store.audit(c,actor.id,"payout.reconciled",id,providerId),true);return this.snapshot();
  }
}
