import { catalogHandlers } from "../../../../lib/catalog-runtime";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = catalogHandlers.categories;
export const POST = catalogHandlers.addCategory;
export const PATCH = catalogHandlers.updateCategorySeo;
