declare module "adm-zip" {
  class Archive {
    addFile(entryName: string, content: Buffer): void;
    toBuffer(): Buffer;
  }
  export = Archive;
}
