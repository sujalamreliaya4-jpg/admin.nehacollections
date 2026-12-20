import { catalogHandlers } from "../../../../lib/catalog-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = catalogHandlers.list;
export const POST = catalogHandlers.create;
