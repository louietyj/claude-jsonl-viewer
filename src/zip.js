// A minimal zip reader and writer on CompressionStream, so the browser page and the Node script share it.
// No zip64: 65,535 entries and 4 GB at most.

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let c = ~0;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

async function pipe(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}

function record(size, fill) {
  const bytes = new Uint8Array(size);
  fill(new DataView(bytes.buffer));
  return bytes;
}

/** @param {Map<string, Uint8Array>} files */
export async function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [path, bytes] of files) {
    const name = new TextEncoder().encode(path);
    const packed = await pipe(bytes, new CompressionStream("deflate-raw"));
    const crc = crc32(bytes);
    const common = (v, at) => {
      v.setUint16(at, 20, true); // version needed
      v.setUint16(at + 2, 0x800, true); // UTF-8 names
      v.setUint16(at + 4, 8, true); // deflate
      v.setUint16(at + 8, 0x21, true); // 1980-01-01, so the same input gives the same bytes
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, packed.length, true);
      v.setUint32(at + 18, bytes.length, true);
      v.setUint16(at + 22, name.length, true);
    };
    local.push(record(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), name, packed);
    central.push(record(46, (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 20, true);
      common(v, 6);
      v.setUint32(42, offset, true);
    }), name);
    offset += 30 + name.length + packed.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = record(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.size, true);
    v.setUint16(10, files.size, true);
    v.setUint32(12, centralSize, true);
    v.setUint32(16, offset, true);
  });
  return new Uint8Array(await new Blob([...local, ...central, end]).arrayBuffer());
}

export const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

/** Unpacks only the entries whose path passes `want`. */
export async function unzip(bytes, want = () => true) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("The zip file is damaged or incomplete.");
  const files = new Map();
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const method = v.getUint16(at + 10, true);
    const size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const head = v.getUint32(at + 42, true);
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (path.endsWith("/") || !want(path)) continue;
    const start = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`${path}: unsupported zip compression.`);
    files.set(path, method === 8 ? await pipe(data, new DecompressionStream("deflate-raw")) : data);
  }
  return files;
}
