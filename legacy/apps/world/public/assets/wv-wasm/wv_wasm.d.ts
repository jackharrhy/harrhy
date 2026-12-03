/* tslint:disable */
/* eslint-disable */

export class WebViewport {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    static create(canvas: HTMLCanvasElement): Promise<WebViewport>;
    export_shell_map(): string;
    orbit(dx: number, dy: number): void;
    pick(u: number, v: number): number;
    render(): void;
    resize(width: number, height: number): void;
    zoom(delta: number): void;
}

export class WorldWasmViewport {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    connect_net(player_name: string): void;
    coopedit_face_pull(steps: number): void;
    coopedit_redo(): void;
    coopedit_undo(): void;
    static create(canvas: HTMLCanvasElement): Promise<WorldWasmViewport>;
    drain_net_frames(): Array<any>;
    exec_console(cmd: string): string;
    hud_json(): string;
    load_room(name: string): void;
    load_wmap(source: string): void;
    look(dx: number, dy: number): void;
    push_net_frame(bytes: Uint8Array | number[]): void;
    render(now_s: number): void;
    resize(width: number, height: number): void;
    respawn(): void;
    set_sauce_preset(name: string): void;
    spawn_entity(kind: string): string;
    step_tick(dt: number, fwd: number, strafe: number, jump: boolean, crouch: boolean, action_primary: boolean, action_parry: boolean): void;
    take_pending_map_request(): string | undefined;
    toggle_coopedit(): boolean;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_webviewport_free: (a: number, b: number) => void;
    readonly __wbg_worldwasmviewport_free: (a: number, b: number) => void;
    readonly webviewport_create: (a: any) => any;
    readonly webviewport_export_shell_map: (a: number) => [number, number];
    readonly webviewport_orbit: (a: number, b: number, c: number) => void;
    readonly webviewport_pick: (a: number, b: number, c: number) => number;
    readonly webviewport_render: (a: number) => [number, number];
    readonly webviewport_resize: (a: number, b: number, c: number) => void;
    readonly webviewport_zoom: (a: number, b: number) => void;
    readonly worldwasmviewport_connect_net: (a: number, b: number, c: number) => [number, number];
    readonly worldwasmviewport_coopedit_face_pull: (a: number, b: number) => [number, number];
    readonly worldwasmviewport_coopedit_redo: (a: number) => [number, number];
    readonly worldwasmviewport_coopedit_undo: (a: number) => [number, number];
    readonly worldwasmviewport_create: (a: any) => any;
    readonly worldwasmviewport_drain_net_frames: (a: number) => any;
    readonly worldwasmviewport_exec_console: (a: number, b: number, c: number) => [number, number];
    readonly worldwasmviewport_hud_json: (a: number) => [number, number];
    readonly worldwasmviewport_load_room: (a: number, b: number, c: number) => [number, number];
    readonly worldwasmviewport_load_wmap: (a: number, b: number, c: number) => [number, number];
    readonly worldwasmviewport_look: (a: number, b: number, c: number) => void;
    readonly worldwasmviewport_push_net_frame: (a: number, b: number, c: number) => void;
    readonly worldwasmviewport_render: (a: number, b: number) => [number, number];
    readonly worldwasmviewport_resize: (a: number, b: number, c: number) => void;
    readonly worldwasmviewport_respawn: (a: number) => void;
    readonly worldwasmviewport_set_sauce_preset: (a: number, b: number, c: number) => void;
    readonly worldwasmviewport_spawn_entity: (a: number, b: number, c: number) => [number, number];
    readonly worldwasmviewport_step_tick: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly worldwasmviewport_take_pending_map_request: (a: number) => [number, number];
    readonly worldwasmviewport_toggle_coopedit: (a: number) => number;
    readonly wasm_bindgen_793c3168f91a513b___convert__closures_____invoke___js_sys_9f20965c7119bedd___Function_fn_wasm_bindgen_793c3168f91a513b___JsValue_____wasm_bindgen_793c3168f91a513b___sys__Undefined___js_sys_9f20965c7119bedd___Function_fn_wasm_bindgen_793c3168f91a513b___JsValue_____wasm_bindgen_793c3168f91a513b___sys__Undefined_______true_: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_793c3168f91a513b___convert__closures_____invoke___wasm_bindgen_793c3168f91a513b___JsValue__core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_793c3168f91a513b___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_793c3168f91a513b___convert__closures_____invoke___wasm_bindgen_793c3168f91a513b___sys__JsNullable_wgpu_86f9625795b8d7d___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_793c3168f91a513b___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_793c3168f91a513b___convert__closures_____invoke___wasm_bindgen_793c3168f91a513b___sys__JsNullable_wgpu_86f9625795b8d7d___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_793c3168f91a513b___JsError___true__30: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_793c3168f91a513b___convert__closures_____invoke___wasm_bindgen_793c3168f91a513b___sys__JsNullable_wgpu_86f9625795b8d7d___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_793c3168f91a513b___JsError___true__31: (a: number, b: number, c: any) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
