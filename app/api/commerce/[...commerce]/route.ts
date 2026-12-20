import { retailHandlers } from "../../../../lib/retail-runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
async function handle(request:Request,context:{params:Promise<{commerce:string[]}>}){return retailHandlers.customer(request,(await context.params).commerce);}
export {handle as GET,handle as POST};
