// A zip file with nothing compressed (the "store" method): enough to hand over several files as one download. No DOM, so test.ts can check it.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (d: Uint8Array) => { let c = ~0; for (const b of d) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };

export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const text = new TextEncoder(), parts: Uint8Array[] = [], index: Uint8Array[] = [];
  let at = 0;
  for (const f of files) {
    const name = text.encode(f.name), sum = crc32(f.data);
    const head = (central: boolean) => {                                // the local header and the index entry share everything but their ends
      const h = new DataView(new ArrayBuffer(central ? 46 : 30)), o = central ? 2 : 0;
      h.setUint32(0, central ? 0x02014b50 : 0x04034b50, true); h.setUint16(4, 20, true); if (central) h.setUint16(6, 20, true);
      h.setUint32(14 + o, sum, true); h.setUint32(18 + o, f.data.length, true); h.setUint32(22 + o, f.data.length, true); h.setUint16(26 + o, name.length, true);
      if (central) h.setUint32(42, at, true);
      return new Uint8Array(h.buffer);
    };
    index.push(head(true), name);
    parts.push(head(false), name, f.data);
    at += 30 + name.length + f.data.length;
  }
  const size = index.reduce((s, p) => s + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let w = 0;
  for (const p of [...parts, ...index, new Uint8Array(end.buffer)]) { out.set(p, w); w += p.length; }
  return out;
}
