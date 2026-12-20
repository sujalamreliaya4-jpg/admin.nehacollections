import { DatabaseSync } from "node:sqlite";
import nextEnv from "@next/env";
import { CommerceDatabase, query } from "../lib/commerce-db.ts";
import { CommerceStore } from "../lib/commerce-store.ts";
import { CommercePayments } from "../lib/commerce-payments.ts";
import { CommerceFinance } from "../lib/commerce-finance.ts";
import { RazorpayGateway } from "../lib/razorpay.ts";
import { SellerKycStore } from "../lib/seller-kyc-store.ts";
import { sellerStoragePath } from "../lib/seller-folders.ts";

nextEnv.loadEnvConfig(process.cwd());
const { authDatabase }=await import("../lib/auth-config.ts");
try{
  const store=new CommerceStore(new CommerceDatabase(authDatabase),process.env.COMMERCE_ENCRYPTION_KEY,new RazorpayGateway(process.env.RAZORPAY_KEY_ID,process.env.RAZORPAY_KEY_SECRET));
  const payments=new CommercePayments(store),errors:{id:string;error:string}[]=[];
  if(store.gateway.configured){
    const resumed=await payments.resumeRefunds();for(const error of resumed.errors)errors.push({id:"refund-retry",error});
    const pending=await store.db.run(c=>query<{order_id:string}>(c,"SELECT order_id FROM metusk_payment WHERE provider_order_id IS NOT NULL AND (status IN('pending','failed') OR operation<>'idle') ORDER BY updated_at LIMIT 100"));
    for(const p of pending){try{await payments.syncOrder(p.order_id);}catch(e){errors.push({id:p.order_id,error:e instanceof Error?e.message:"Reconciliation failed"});}}
  }
  const finance=new CommerceFinance(store,id=>new SellerKycStore(authDatabase,process.env.KYC_ENCRYPTION_KEY??"",sellerStoragePath()).settlementVerification(id),process.env.PAYOUTS_ENABLED==="1");
  const result=await finance.run();console.log(JSON.stringify({gateway:store.gateway.mode,...result,paymentErrors:errors}));
  if(errors.length||result.errors.length)process.exitCode=1;
}finally{if(authDatabase instanceof DatabaseSync)authDatabase.close();else await authDatabase.end();}
