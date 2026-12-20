import sharp from "sharp";
import { CatalogError } from "./catalog.ts";
export const productImageLimit=5*1024*1024;
export async function normalizeProductImage(bytes: Uint8Array, type: string) {
  if(!["image/jpeg","image/png","image/webp"].includes(type)) throw new CatalogError("Choose a JPG, PNG or WebP photo.",415);
  if(!bytes.length || bytes.length>productImageLimit) throw new CatalogError("Each photo must be at most 5 MB.",413);
  try {
    const source=sharp(bytes,{limitInputPixels:20000000,animated:false}), metadata=await source.metadata();
    if(!["jpeg","png","webp"].includes(metadata.format??"") || (metadata.pages??1)>1) throw new Error();
    const result=await source.rotate().resize(1600,1600,{fit:"inside",withoutEnlargement:true}).webp({quality:85}).toBuffer();
    if(result.length>productImageLimit) throw new Error();
    return result.toString("base64");
  } catch {throw new CatalogError("This photo could not be decoded. Choose a valid JPG, PNG or WebP up to 20 megapixels.");}
}
