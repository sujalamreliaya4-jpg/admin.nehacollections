import { kycHandlers } from "../../../../../lib/seller-kyc-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return kycHandlers.detail(request, (await params).id);
}
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return kycHandlers.review(request, (await params).id);
}
