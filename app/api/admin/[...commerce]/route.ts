import { commerceHandlers } from "../../../../lib/commerce-runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
async function handle(request:Request,context:{params:Promise<{commerce:string[]}>}){return commerceHandlers.admin(request,(await context.params).commerce);}
export {handle as GET,handle as POST,handle as PATCH};
