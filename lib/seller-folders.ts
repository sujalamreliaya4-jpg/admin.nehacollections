import { constants, chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, parse, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { KycError } from "./seller-kyc.ts";
import type { KycDocumentKind } from "./seller-kyc.ts";

const identifier = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const within = (path: string, parent: string) => path === parent || path.startsWith(parent + sep);

export function sellerStoragePath() {
  if (process.env.NODE_ENV === "production" && !process.env.SELLER_STORAGE_PATH) throw new KycError("Configure a persistent private seller storage folder before using KYC.", 503);
  return resolve(/* turbopackIgnore: true */ process.env.SELLER_STORAGE_PATH || ".data/sellers");
}

export class SellerFolders {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
    this.validateRoot(this.root);
  }

  private validateRoot(root: string) {
    const project = resolve(/* turbopackIgnore: true */ process.cwd());
    if ([parse(root).root, project, resolve(homedir()), resolve(tmpdir())].includes(root) || within(root, project) && !within(root, join(project, ".data"))) {
      throw new KycError("Seller folders must use .data or a dedicated private directory outside the application.", 503);
    }
  }

  private directory(path: string) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Seller storage must not follow symbolic links");
    chmodSync(path, 0o700);
  }

  prepare() {
    this.directory(this.root);
    this.validateRoot(realpathSync(this.root));
  }

  private id(value: string) {
    if (!identifier.test(value)) throw new Error("Invalid seller storage identifier");
    return value;
  }

  hasSnapshot(sellerId: string) {
    const directory = join(this.root, this.id(sellerId));
    if (!existsSync(directory)) return false;
    if (lstatSync(directory).isSymbolicLink()) return false;
    const path = join(directory, "seller-info.enc");
    return existsSync(path) && lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink();
  }

  private atomicWrite(path: string, contents: string) {
    const parent = resolve(path, "..");
    const temporary = join(parent, `.${basename(path)}-${randomUUID()}.tmp`);
    let file: number | undefined;
    try {
      file = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeFileSync(file, contents, "utf8");
      fsyncSync(file);
      closeSync(file); file = undefined;
      renameSync(temporary, path);
      const directory = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY);
      try { fsyncSync(directory); } finally { closeSync(directory); }
    } finally {
      if (file !== undefined) closeSync(file);
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }

  write(sellerId: string, revision: string, information: string, documents: { id: string; kind: KycDocumentKind; payload: string }[]) {
    this.id(sellerId); this.id(revision);
    for (const document of documents) {
      this.id(document.id);
      if (document.kind !== "panProof" && document.kind !== "bankProof") throw new Error("Invalid seller document kind");
    }
    this.prepare();
    const seller = join(this.root, sellerId);
    this.directory(seller);
    this.directory(join(seller, "documents"));
    this.directory(join(seller, "versions"));
    for (const document of documents) {
      const filename = `${document.kind === "panProof" ? "pan-proof" : "bank-proof"}-${document.id}.enc`;
      this.atomicWrite(join(seller, "documents", filename), document.payload);
    }
    this.atomicWrite(join(seller, "versions", `${revision}.enc`), information);
    // Publish the current information only after every referenced proof was written.
    this.atomicWrite(join(seller, "seller-info.enc"), information);
  }
}
