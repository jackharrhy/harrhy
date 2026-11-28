declare module "*.bsp" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}

declare module "*.bin" {
  const bytes: Uint8Array<ArrayBuffer>;
  export default bytes;
}
