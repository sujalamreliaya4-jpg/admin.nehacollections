import { catalogHandlers } from "../../../../../lib/catalog-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return catalogHandlers.update(request, (await context.params).id);
}
