declare module "*.bsp" {
  const bytes: ArrayBuffer | Uint8Array<ArrayBuffer>;
  export default bytes;
}

declare module "*.bin" {
  const bytes: ArrayBuffer | Uint8Array<ArrayBuffer>;
  export default bytes;
}

declare module "*.wasm" {
  const wasmModule: WebAssembly.Module | Uint8Array<ArrayBuffer>;
  export default wasmModule;
}

declare module "*/box3d-workerd.mjs" {
  const createBox3D: typeof import("box3d.js").default;
  export default createBox3D;
}
