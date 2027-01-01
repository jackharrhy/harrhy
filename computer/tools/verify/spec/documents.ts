// Independent, single-document test provider for the packaged guests. Grant
// ancestry is object identity and open numbers only increase. No Odin host,
// session memory, or production allocator participates in these calls.
type Lease = { rights: number; parent?: Lease; live: boolean };
type File = { scope: number; grant: Lease; rights: number; seen: bigint };

export function documents() {
  const grants = new Map<number, Lease>();
  const opens = new Map<number, File>();
  const pending = new Map<
    number,
    { file: File; at: number; expected: bigint; bytes: Buffer }
  >();
  let next = 100;
  let revision = 1n;
  let bytes = Buffer.alloc(0);
  function valid(lease?: Lease): boolean {
    return !!lease?.live && (!lease.parent || valid(lease.parent));
  }
  function mount(source: number, scope: number, rights: number) {
    if (!rights) {
      grants.get(scope)!.live = false;
      return;
    }
    const parent = grants.get(source);
    if (
      source &&
      (!parent ||
        !valid(parent) ||
        !(parent.rights & 32) ||
        rights & ~parent.rights)
    )
      throw Error("Invalid fixture grant");
    grants.set(scope, { rights, parent, live: true });
  }
  function call(scope: number, request: Uint8Array, output: Uint8Array) {
    const input = Buffer.from(request);
    const out = Buffer.from(output.buffer, output.byteOffset, output.length);
    if (input.length < 20 || input.length > 1024 || !out.length) return -33;
    const op = input.readUInt32LE(),
      key = input.readUInt32LE(4);
    const arg = input.readBigUInt64LE(12);
    let data = input.subarray(20);
    if (op === 1 || op === 7) {
      const grant = grants.get(scope);
      const name = data.toString().replace(/^\//, "");
      if (!grant || !valid(grant)) return -34;
      if (op === 7) {
        const listing =
          name === "project" ? "notes\n" : name === "" ? "project\n" : "";
        if (!listing) return -34;
        return out.length < listing.length ? -39 : out.write(listing);
      }
      if (name !== "project/notes") return -34;
      if (!arg || arg & ~BigInt(grant.rights)) return -35;
      if (out.length < 8) return -33;
      opens.set(++next, { scope, grant, rights: Number(arg), seen: revision });
      out.writeUInt32LE(next);
      out.writeUInt32LE(1, 4);
      return 8;
    }
    const file = opens.get(key);
    if (!file || file.scope !== scope || input.readUInt32LE(8) !== 1)
      return -36;
    if (op === 6) {
      opens.delete(key);
      return 0;
    }
    if (!valid(file.grant)) return -36;
    switch (op) {
      case 2:
        if (out.length < 24) return -33;
        out.writeBigUInt64LE(BigInt(bytes.length));
        out.writeBigUInt64LE(revision, 8);
        out.writeUInt16LE(file.rights, 16);
        out.fill(0, 18, 24);
        return 24;
      case 3:
      case 9: {
        if (!(file.rights & 1)) return -35;
        if (arg > bytes.length) return -33;
        const header = op === 9 ? 16 : 0;
        if (out.length < header) return -39;
        if (out.length === header && arg < bytes.length) return -39;
        if (header) {
          out.writeBigUInt64LE(revision);
          out.writeBigUInt64LE(BigInt(bytes.length), 8);
        }
        return header + bytes.copy(out, header, Number(arg));
      }
      case 4:
      case 10: {
        if (!(file.rights & 2)) return -35;
        if (arg && arg !== revision) return -37;
        if (op === 10) {
          if (data.length <= 8) return -33;
          const at = data.readUInt32LE(),
            total = data.readUInt32LE(4);
          if (total > 4194304) return -39;
          if (total <= 1004 || data.length !== 8 + Math.min(996, total - at))
            return -33;
          if (!at)
            pending.set(scope, {
              file,
              at,
              expected: arg,
              bytes: Buffer.alloc(total),
            });
          const stage = pending.get(scope);
          if (
            !stage ||
            stage.file !== file ||
            stage.expected !== arg ||
            stage.at !== at ||
            stage.bytes.length !== total
          )
            return -33;
          stage.at += data.copy(stage.bytes, at, 8);
          if (stage.at < total) return 0;
          pending.delete(scope);
          data = stage.bytes;
        }
        if (!data.equals(bytes)) {
          bytes = Buffer.from(data);
          revision++;
        }
        return 0;
      }
      case 5: {
        if (!(file.rights & 4)) return -35;
        if (file.seen === revision) return 0;
        file.seen = revision;
        out[0] = 1;
        return 1;
      }
      default:
        throw Error("Unsupported independent document operation " + op);
    }
  }
  return {
    mount,
    call,
    finish(scope: number) {
      pending.delete(scope);
    },
  };
}
