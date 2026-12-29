// Canonical mono PCM16. The server can verify duration from the byte count
// without trusting the browser's clock or decoding arbitrary media containers.
export const rate = 16000;
export const seconds = 30;
const headerBytes = 44;
export const maxBytes = headerBytes + seconds * rate * 2;

function header(size: number) {
  const bytes = new Uint8Array(headerBytes);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"), 0);
  view.setUint32(4, size - 8, true);
  bytes.set(encoder.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(encoder.encode("data"), 36);
  view.setUint32(40, size - headerBytes, true);
  return bytes;
}

export function encode(samples: Float32Array) {
  const size = headerBytes + samples.length * 2;
  if (size > maxBytes || samples.length < rate / 4) throw new Error("Invalid duration");
  const bytes = new Uint8Array(size);
  bytes.set(header(size));
  const view = new DataView(bytes.buffer);
  samples.forEach((v, i) =>
    view.setInt16(headerBytes + 2 * i, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true),
  );
  return bytes;
}

export async function readBounded(request: Request, limit: number) {
  const length = Number(request.headers.get("content-length"));
  if (!request.body || length > limit) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > limit) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
  return bytes.subarray(0, size);
}

export async function readAudio(request: Request) {
  const bytes = await readBounded(request, maxBytes);
  if (
    !bytes ||
    bytes.length < headerBytes + rate / 2 ||
    bytes.length % 2 ||
    !header(bytes.length).every((v, i) => bytes[i] === v)
  )
    return null;
  return bytes;
}
