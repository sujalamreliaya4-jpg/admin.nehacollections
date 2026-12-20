import { kycHandlers } from "../../../../../../../lib/seller-kyc-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  const { id, documentId } = await params;
  return kycHandlers.document(request, id, documentId);
}
