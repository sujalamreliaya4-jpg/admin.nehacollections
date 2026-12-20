import { CatalogError } from "./catalog.ts";

export type ProductImage = { url: string; alt: string };
export type ProductDetails = {
  description: string; fabric: string; fit: string; pattern: string; care: string;
  images: ProductImage[]; mrp: number | null; lowStockThreshold: number;
  weightGrams: number; lengthCm: number; widthCm: number; heightCm: number;
  sizeChart: { unit: "cm" | "in"; columns: string[]; rows: string[][] };
};
export type ProductVariant = { id: string; size: string; color: string; sku: string; price: number; mrp: number | null; stock: number };
export const emptyProductDetails: ProductDetails = { description:"",fabric:"",fit:"",pattern:"",care:"",images:[],mrp:null,lowStockThreshold:5,weightGrams:0,lengthCm:0,widthCm:0,heightCm:0,sizeChart:{unit:"cm",columns:[],rows:[]} };
const object = (value: unknown): Record<string,unknown> => { if (!value || typeof value!=="object" || Array.isArray(value)) throw new CatalogError("Enter valid product details."); return value as Record<string,unknown>; };
function text(value: unknown, label: string, max: number) { if(typeof value!=="string" || value.length>max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new CatalogError(`${label} must be at most ${max} characters.`); return value.trim(); }
export function productMoney(value: unknown, label: string): number {
  if(!["string","number"].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value)) || Number(value)>1000000) throw new CatalogError(`${label} must be 0–1000000 INR with up to two decimals.`);
  return Number(value);
}
function whole(value: unknown, label: string, max=1000000) { if(!/^(0|[1-9][0-9]*)$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value)>max) throw new CatalogError(`${label} must be a whole number from 0 to ${max}.`); return Number(value); }
export function productDetailsInput(value: unknown): ProductDetails {
  const input: Record<string,unknown>={...emptyProductDetails,...object(value)}, chart=object(input.sizeChart);
  if(!Array.isArray(input.images) || input.images.length>10) throw new CatalogError("Add up to 10 product images.");
  const images=input.images.map(value=>{ const image=object(value); if(typeof image.url!=="string" || !/^\/api\/store\/images\/[a-f0-9-]{36}$/.test(image.url)) throw new CatalogError("Upload a valid product image."); return {url:image.url,alt:text(image.alt,"Image description",200)}; });
  if(new Set(images.map(image=>image.url)).size!==images.length) throw new CatalogError("Remove duplicate images.");
  if(!["cm","in"].includes(String(chart.unit)) || !Array.isArray(chart.columns) || chart.columns.length>8 || !Array.isArray(chart.rows) || chart.rows.length>20 || chart.rows.length>0 && chart.columns.length<2) throw new CatalogError("Size chart needs 2–8 columns and up to 20 rows.");
  const columns=chart.columns.map(value=>text(value,"Size chart heading",80));
  if(columns.some(value=>!value) || new Set(columns).size!==columns.length) throw new CatalogError("Use different, nonempty size chart headings.");
  const rows=chart.rows.map(row=>{if(!Array.isArray(row) || row.length!==columns.length) throw new CatalogError("Each size chart row must match its headings."); return row.map(value=>text(value,"Size chart value",80));});
  return {description:text(input.description,"Description",10000),fabric:text(input.fabric,"Fabric",200),fit:text(input.fit,"Fit",200),pattern:text(input.pattern,"Pattern",200),care:text(input.care,"Care instructions",2000),images,mrp:input.mrp===null || input.mrp==="" ? null : productMoney(input.mrp,"MRP"),lowStockThreshold:whole(input.lowStockThreshold,"Low-stock threshold"),weightGrams:whole(input.weightGrams,"Weight",100000),lengthCm:whole(input.lengthCm,"Length",300),widthCm:whole(input.widthCm,"Width",300),heightCm:whole(input.heightCm,"Height",300),sizeChart:{unit:chart.unit as "cm"|"in",columns,rows}};
}
export function productVariantsInput(value: unknown): ProductVariant[] {
  if(!Array.isArray(value) || value.length>100) throw new CatalogError("Add up to 100 size/color variants.");
  const variants=value.map(value=>{ const row=object(value), id=text(row.id,"Variant ID",100), size=text(row.size,"Size",40), color=text(row.color,"Color",40), sku=text(row.sku,"Variant SKU",80), price=productMoney(row.price,"Variant price"), mrp=row.mrp===null || row.mrp==="" ? null : productMoney(row.mrp,"Variant MRP");
    if(!/^[\w-]{1,100}$/.test(id) || !size && !color || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(sku)) throw new CatalogError("Each variant needs a valid ID, size or color, and SKU.");
    if(mrp!==null && mrp<price) throw new CatalogError("Variant MRP cannot be below its selling price.");
    return {id,size,color,sku,price,mrp,stock:whole(row.stock,"Variant stock")};
  });
  for(const values of [variants.map(row=>row.id),variants.map(row=>row.sku.toLowerCase()),variants.map(row=>`${row.size.toLowerCase()}\u0000${row.color.toLowerCase()}`)]) if(new Set(values).size!==values.length) throw new CatalogError("Variant IDs, SKUs and size/color combinations must be different.");
  if(variants.reduce((sum,row)=>sum+row.stock,0)>1000000) throw new CatalogError("Combined variant stock must be at most 1000000.");
  return variants;
}
export function lowStock(product: {stock?:number;details?:ProductDetails;variants?:ProductVariant[];archived?:boolean}) {
  return !product.archived && (product.variants?.length ? product.variants.some(variant=>variant.stock<=(product.details?.lowStockThreshold??5)) : (product.stock??0)<=(product.details?.lowStockThreshold??5));
}

export function validProductExtensions(value: {details?:ProductDetails;variants?:ProductVariant[];archived?:boolean}) {
  try {
    if(value.details!==undefined) productDetailsInput(value.details);
    if(value.variants!==undefined) productVariantsInput(value.variants);
    return value.archived===undefined || typeof value.archived==="boolean";
  } catch {return false;}
}
