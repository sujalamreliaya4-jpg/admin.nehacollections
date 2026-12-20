import "server-only";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { auth } from "./auth";
import { authDatabase, authOptions } from "./auth-config";
import { CommerceDatabase } from "./commerce-db";
import { CommerceStore } from "./commerce-store";
import { CommerceFinance } from "./commerce-finance";
import { CommerceUploads } from "./commerce-uploads";
import { RazorpayGateway } from "./razorpay";
import { createCommerceHandlers } from "./commerce-http";
import { kycStore } from "./seller-kyc-runtime";
import { CommerceError } from "./commerce";

let store:CommerceStore|undefined;
export function commerceStore(){
  if(!store){const db=authDatabase instanceof DatabaseSync?new DatabaseSync(resolve(/* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH||".data/auth.sqlite")):authDatabase;if(db instanceof DatabaseSync)db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");store=new CommerceStore(new CommerceDatabase(db),process.env.COMMERCE_ENCRYPTION_KEY,new RazorpayGateway(process.env.RAZORPAY_KEY_ID,process.env.RAZORPAY_KEY_SECRET));}return store;
}
export function commerceFinance(){return new CommerceFinance(commerceStore(),id=>kycStore().settlementVerification(id),process.env.PAYOUTS_ENABLED==="1");}
function commerceUploads(){if(process.env.NODE_ENV==="production"&&!process.env.UPLOAD_STORAGE_PATH)throw new CommerceError("Configure a private persistent UPLOAD_STORAGE_PATH for production.",503);return new CommerceUploads(commerceStore(),process.env.UPLOAD_STORAGE_PATH||".data/uploads",process.env.UPLOAD_SCANNER_PATH);}
export const commerceHandlers=createCommerceHandlers({store:commerceStore,finance:commerceFinance,uploads:commerceUploads,session:async request=>{const session=await auth.api.getSession({headers:request.headers});return session?{id:session.user.id,name:session.user.name,email:session.user.email,role:session.user.role,sessionId:session.session.id,emailVerified:session.user.emailVerified}:null;},origins:authOptions.trustedOrigins,csrfSecret:process.env.BETTER_AUTH_SECRET??"",webhookSecret:process.env.RAZORPAY_WEBHOOK_SECRET??""});
