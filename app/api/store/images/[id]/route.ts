import { catalogHandlers } from "../../../../../lib/catalog-runtime";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {return catalogHandlers.image(request,(await params).id);}
