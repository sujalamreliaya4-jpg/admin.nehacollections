export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function unavailable() { return Response.json({error: "This is a single-store shop. Customer accounts cannot sell products."}, {status: 403, headers: {"Cache-Control": "no-store"}}); }
export const GET = unavailable;
export const POST = unavailable;
