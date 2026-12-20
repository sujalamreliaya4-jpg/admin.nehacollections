import { retailHandlers } from "../../../../../lib/retail-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = {params: Promise<{path: string[]}>};
export async function GET(request: Request, context: Context) { return retailHandlers.admin(request, (await context.params).path); }
export const POST = GET;
export const PATCH = GET;
