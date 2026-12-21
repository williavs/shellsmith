/** The STEP file in a zip (Arduino ships its board models zipped): found in the zip's directory, inflated by the browser itself.
 *  ponytail: the first STEP in it, and no zip64: the indexer (tools/shelf.py) takes only zips holding exactly one, all far under 4 GB */
export async function unzip(zip: ArrayBuffer): Promise<Blob | undefined> {
  const v = new DataView(zip), bytes = new Uint8Array(zip);
  let end = zip.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;          // the directory's end record: the last thing in the file, bar a comment
  if (end < 0) return;
  for (let at = v.getUint32(end + 16, true), n = v.getUint16(end + 10, true); n--;) {
    const named = v.getUint16(at + 28, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + named));
    if (/\.(step|stp)$/i.test(name) && !/(^|\/)(__MACOSX\/|\._)/.test(name)) {   // not the Finder's shadow of it
      const local = v.getUint32(at + 42, true), from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = new Blob([bytes.subarray(from, from + v.getUint32(at + 20, true))]);
      return v.getUint16(at + 10, true) ? new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : data;
    }
    at += 46 + named + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
}
