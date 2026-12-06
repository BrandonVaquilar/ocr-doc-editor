/** SHA-256 of a file's bytes as lowercase hex. Uses Web Crypto (browser, worker and Node 20+). */
export async function sha256Hex(data: ArrayBuffer | ArrayBufferView): Promise<string> {
  const bytes =
    data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
