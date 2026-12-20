import { createHmac, timingSafeEqual } from "node:crypto";
import { CommerceError, object, text } from "./commerce.ts";
import type { CommerceActor } from "./commerce.ts";
import type { CommerceStore } from "./commerce-store.ts";
import type { CommerceFinance } from "./commerce-finance.ts";
import type { CommerceUploads } from "./commerce-uploads.ts";
import { uploadLimit } from "./commerce-uploads.ts";
import { CommercePayments } from "./commerce-payments.ts";
import { commerceAnalytics } from "./commerce-analytics.ts";
import { verifySignature } from "./razorpay.ts";
import { query } from "./commerce-db.ts";

const privateHeaders={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
export async function boundedBytes(request:Request,limit:number){
  if(Number(request.headers.get("content-length"))>limit)throw new CommerceError("The request is too large.",413);
  const reader=request.body?.getReader();if(!reader)throw new CommerceError("A request body is required.");const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new CommerceError("The request is too large.",413);}chunks.push(value);}}finally{reader.releaseLock();}
  const result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}return result;
}
async function jsonBody(request:Request){
  if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")throw new CommerceError("Send details as JSON.",415);
  const bytes=await boundedBytes(request,1024*1024);try{return object(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));}catch{throw new CommerceError("Send a valid JSON object.");}
}
export function createCommerceHandlers(options:{store:()=>CommerceStore;finance:()=>CommerceFinance;uploads:()=>CommerceUploads;session:(request:Request)=>Promise<(CommerceActor&{emailVerified?:boolean})|null>;origins:string[];csrfSecret:string;webhookSecret:string}){
  function token(actor:CommerceActor){return createHmac("sha256",options.csrfSecret).update(`${actor.id}:${actor.sessionId}`).digest("hex");}
  async function actor(request:Request,admin=false){
    const user=await options.session(request);if(!user)throw new CommerceError("Sign in to continue.",401);if(admin&&user.role!=="admin")throw new CommerceError("Administrator access is required.",403);
    if(request.method!=="GET"&&(!options.origins.includes(request.headers.get("origin")??"")||request.headers.get("sec-fetch-site")==="cross-site"))throw new CommerceError("This request must come from the application.",403);return user;
  }
  function csrf(request:Request,user:CommerceActor){const value=request.headers.get("x-csrf-token");if(!value||!/^[a-f0-9]{64}$/.test(value)||!timingSafeEqual(Buffer.from(value,"hex"),Buffer.from(token(user),"hex")))throw new CommerceError("Reload the workspace before managing payments.",403);}
  async function respond(operation:()=>Promise<unknown>){try{const result=await operation();return result instanceof Response?result:Response.json(result,{headers:privateHeaders});}catch(error){if(error instanceof CommerceError)return Response.json({error:error.message},{status:error.status,headers:privateHeaders});console.error("Commerce request failed",error instanceof Error?error.name:"Unknown error");return Response.json({error:"The backend is temporarily unavailable. Check its setup and try again."},{status:503,headers:privateHeaders});}}
  async function upload(request:Request,productId:string,user:CommerceActor){let name:string;try{name=decodeURIComponent(request.headers.get("x-file-name")??"");}catch{throw new CommerceError("Send a valid filename.");}return options.uploads().upload(productId,user,await boundedBytes(request,uploadLimit),name,request.headers.get("content-type")?.split(";")[0]??"");}
  async function download(id:string,user:CommerceActor,customerId?:string){const {upload,bytes}=await options.uploads().download(id,user,customerId);return new Response(new Uint8Array(bytes),{headers:{...privateHeaders,"Content-Type":"application/octet-stream","Content-Length":String(bytes.length),"Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(upload.name)}`,"Content-Security-Policy":"sandbox"}});}
  return {
    admin:(request:Request,path:string[])=>respond(async()=>{
      const user=await actor(request,true),store=options.store(),payments=new CommercePayments(store),route=path.join("/"),method=request.method;
      if(method==="GET"){
        if(route==="workspace")return {source:"database",customers:await store.customers(),licenses:await store.licenses(),csrfToken:token(user),gateway:{configured:store.gateway.configured,mode:store.gateway.mode}};
        if(route==="customers"||route==="orders")return store.customers();
        if(path[0]==="customers"&&path.length===2)return store.customerProfile(path[1]);
        if(route==="payments")return payments.snapshot();
        if(route==="licenses")return store.licenses();
        if(route==="seller-finance"||route==="sellers")return options.finance().snapshot();
        if(route==="analytics"){const params=new URL(request.url).searchParams,period=params.get("period")??"month",current=await commerceAnalytics(store,period);return params.get("comparison")==="1"?{...current,previous:await commerceAnalytics(store,period,new Date(Date.parse(current.start)-1))}:current;}
        if(path[0]==="products"&&path.length===3&&path[2]==="uploads")return {files:await options.uploads().list(path[1])};
        if(path[0]==="uploads"&&path.length===2)return download(path[1],user);
      }
      if(method==="POST"&&path[0]==="products"&&path.length===3&&path[2]==="uploads")return upload(request,path[1],user);
      const input=await jsonBody(request);
      if(method==="PATCH"&&path[0]==="customers"&&path.length===2)return store.saveProfile(path[1],input,user);
      if(method==="POST"){
        if(route==="customers"){const id=await store.createCustomer(input,user);return {id,data:await store.customers()};}
        if(route==="orders"){const order=await store.createOrder(input,user);return {order,data:await store.customers()};}
        if(path[0]==="orders"&&path.length===3&&path[2]==="checkout")return payments.checkout(path[1],user);
        if(path[0]==="orders"&&path.length===3&&path[2]==="reconcile")return payments.reconcileCheckout(path[1],text(input.providerOrderId,"provider order ID"),user);
        if(route==="payments/reconcile"){
          csrf(request,user);const pending=await store.db.run(c=>query<{order_id:string}>(c,"SELECT order_id FROM metusk_payment WHERE provider_order_id IS NOT NULL AND (status IN('pending','failed') OR operation<>'idle') ORDER BY updated_at LIMIT 100"));let reconciled=0;const errors:string[]=[];
          for(const p of pending){try{await payments.syncOrder(p.order_id);reconciled++;}catch(error){errors.push(error instanceof CommerceError?error.message:"Reconciliation failed.");}}const resumed=await payments.resumeRefunds();return {reconciled,errors:[...errors,...resumed.errors]};
        }
        if(path[0]==="payments"&&path.length===3){csrf(request,user);if(request.headers.get("idempotency-key")!==`payment-${path[2]}-${path[1]}`)throw new CommerceError("Send the payment operation's idempotency key.");if(path[2]==="capture")return payments.capture(path[1],user);if(path[2]==="refund")return payments.refund(path[1],input.reason,user);}
        if(path[0]==="licenses"&&path.length===2){if(path[1]==="verify")return store.verifyLicense(input);if(path[1]==="reveal")return store.revealLicense(text(input.id,"licence ID"),user);return store.licenseAction(path[1],input,user);}
        if(route==="seller-finance/policy")return options.finance().savePolicy(input,user);
        if(route==="seller-finance/run")return options.finance().run();
        if(path[0]==="seller-finance"&&path[1]==="payouts"&&path.length===4){if(path[3]==="cancel")return options.finance().cancel(path[2],user);if(path[3]==="reconcile")return options.finance().reconcile(path[2],text(input.providerTransferId,"provider transfer ID"),user);}
        if(path[0]==="sellers"&&path.length===3){if(path[2]==="connect")return options.finance().connectSeller(path[1],input,user);if(path[2]==="hold")return options.finance().holdSeller(path[1],input,user);}
        if(path[0]==="products"&&path.length===3&&path[2]==="seller")return options.finance().assignProduct(path[1],input,user);
        if(path[0]==="uploads"&&path.length===3&&path[2]==="rescan")return options.uploads().rescan(path[1],user);
      }
      throw new CommerceError("Endpoint not found.",404);
    }),
    buyer:(request:Request,path:string[])=>respond(async()=>{
      const user=await actor(request),store=options.store(),customerId=await store.ownCustomer(user),route=path.join("/");
      if(request.method==="GET"){
        if(route==="account"){const data=await store.customers();return {customer:data.customers.find(c=>c.id===customerId),orders:data.orders.filter(o=>o.customerId===customerId),licenses:await store.licenses(customerId),files:await options.uploads().available(customerId)};}
        if(path[0]==="uploads"&&path.length===2)return download(path[1],user,customerId);
      }
      if(request.method==="POST"){
        const input=await jsonBody(request);
        if(route==="orders")return {order:await store.createOrder(input,user,customerId)};
        if(path[0]==="orders"&&path.length===3&&path[2]==="checkout")return new CommercePayments(store).checkout(path[1],user,customerId);
        if(route==="licenses/verify")return store.verifyLicense(input,customerId);
        if(route==="licenses/reveal")return store.revealLicense(text(input.id,"licence ID"),user,customerId);
      }throw new CommerceError("Endpoint not found.",404);
    }),
    seller:(request:Request,path:string[])=>respond(async()=>{
      const user=await actor(request),route=path.join("/");if(request.method==="GET"&&route==="earnings")return options.finance().snapshot(user.id);
      if(request.method==="POST"&&route==="profile")return options.finance().register(user,await jsonBody(request));
      if(request.method==="POST"&&path[0]==="products"&&path.length===3&&path[2]==="uploads")return upload(request,path[1],user);
      throw new CommerceError("Endpoint not found.",404);
    }),
    webhook:(request:Request)=>respond(async()=>{
      const raw=await boundedBytes(request,1024*1024);if(!options.webhookSecret)throw new CommerceError("Payment webhooks are not configured.",503);
      if(!verifySignature(raw,request.headers.get("x-razorpay-signature"),options.webhookSecret))throw new CommerceError("Invalid webhook signature.",401);
      let payload:unknown;try{payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));}catch{throw new CommerceError("Invalid webhook body.");}
      return new CommercePayments(options.store()).webhook(text(request.headers.get("x-razorpay-event-id"),"webhook event ID"),payload,raw);
    }),
  };
}
