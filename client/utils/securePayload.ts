// FileShare v2 uses ephemeral ECDH shared secrets, HKDF-SHA-256 and AES-GCM.
// This authenticates message contents, not the peer's real-world identity.
const encoder = new TextEncoder();
export async function deriveSessionKey(
  sharedSecretHex: string,
): Promise<CryptoKey> {
  if (!/^[\da-f]+$/i.test(sharedSecretHex) || sharedSecretHex.length % 2 !== 0)
    throw new Error("Invalid shared secret");
  const secret = Uint8Array.from(sharedSecretHex.match(/.{2}/g)!, (byte) =>
    parseInt(byte, 16),
  );
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("FileShare protocol v2"),
      info: encoder.encode("chat-and-file-payloads"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
function toBase64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromBase64(text: string) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
export async function encryptPayload(
  data: ArrayBuffer | Uint8Array,
  key: CryptoKey,
  context: string,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
      key,
      data,
    ),
  );
  const payload = new Uint8Array(12 + cipher.length);
  payload.set(iv);
  payload.set(cipher, 12);
  return toBase64(payload);
}
export async function decryptPayload(
  payload: string,
  key: CryptoKey,
  context: string,
): Promise<Uint8Array> {
  const bytes = fromBase64(payload);
  if (bytes.length < 28) throw new Error("Invalid encrypted payload");
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.slice(0, 12),
        additionalData: encoder.encode(context),
      },
      key,
      bytes.slice(12),
    ),
  );
}
