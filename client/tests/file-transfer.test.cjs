const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const ts = require("typescript");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const compile = (name) =>
  ts.transpileModule(fs.readFileSync(path.join(root, name), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
const cryptoModule = { exports: {} };
new Function("module", "exports", "require", compile("utils/securePayload.ts"))(
  cryptoModule,
  cryptoModule.exports,
  require,
);
const { deriveSessionKey, encryptPayload, decryptPayload } =
  cryptoModule.exports;
const secret = "3a".repeat(32);
function receiver() {
  let listener;
  const messages = [];
  const self = {
    addEventListener(type, fn) {
      listener = fn;
    },
    postMessage(message) {
      messages.push(message);
    },
  };
  vm.runInNewContext(compile("utils/worker.ts"), {
    self,
    Blob,
    Uint8Array,
    Number,
    Math,
  });
  return {
    messages,
    send(data) {
      listener({ data });
    },
  };
}
async function transfer(bytes, sourceKey, destinationKey, id, r) {
  r.send({
    status: "fileInfo",
    fileSize: bytes.length,
    fileType: "application/octet-stream",
  });
  const sourceHash = createHash("sha256"),
    destHash = createHash("sha256");
  for (
    let offset = 0, index = 0;
    offset < bytes.length;
    offset += 16384, index++
  ) {
    const chunk = bytes.slice(offset, offset + 16384);
    sourceHash.update(chunk);
    const context = `file:${id}:${index}`;
    const cipher = await encryptPayload(chunk, sourceKey, context);
    const clear = await decryptPayload(cipher, destinationKey, context);
    destHash.update(clear);
    r.send(clear);
  }
  assert.equal(sourceHash.digest("hex"), destHash.digest("hex"));
  r.send("download");
  const out = r.messages.at(-1).blob;
  assert.ok(out);
  return new Uint8Array(await out.arrayBuffer());
}
for (const length of [0, 1, 31, 16384, 16385, 40000])
  test(`authenticated file round trip ${length} bytes`, async () => {
    const a = await deriveSessionKey(secret),
      b = await deriveSessionKey(secret);
    const source = Uint8Array.from({ length }, (_, i) => i % 251);
    assert.deepEqual(
      await transfer(source, a, b, "sample", receiver()),
      source,
    );
  });
test("bidirectional multi-file transfers preserve exact bytes", async () => {
  const a = await deriveSessionKey(secret),
    b = await deriveSessionKey(secret),
    left = receiver(),
    right = receiver();
  for (const [i, bytes] of [
    Uint8Array.of(1, 2, 3),
    Uint8Array.of(222, 0),
    Uint8Array.from({ length: 32000 }, (_, n) => n % 251),
  ].entries()) {
    const [from, to, r] = i % 2 ? [b, a, left] : [a, b, right];
    assert.deepEqual(await transfer(bytes, from, to, `peer-${i}`, r), bytes);
  }
});
test("fresh nonces and wrong context / tampered ciphertext are rejected", async () => {
  const key = await deriveSessionKey(secret),
    bytes = Uint8Array.of(1, 2, 3);
  const first = await encryptPayload(bytes, key, "file:1:0"),
    second = await encryptPayload(bytes, key, "file:1:0");
  assert.notEqual(first, second);
  await assert.rejects(decryptPayload(first, key, "file:1:1"));
  const corrupted = Buffer.from(first, "base64");
  corrupted[corrupted.length - 1] ^= 1;
  await assert.rejects(
    decryptPayload(corrupted.toString("base64"), key, "file:1:0"),
  );
});
test("rejects incomplete transfer instead of exposing corrupt download", () => {
  const r = receiver();
  r.send({ status: "fileInfo", fileSize: 5 });
  r.send(Uint8Array.of(1, 2));
  r.send("download");
  assert.equal(r.messages.at(-1).error, "File transfer incomplete");
  assert.ok(!r.messages.some((x) => x.blob));
});
test("new file resets prior incomplete transfer", async () => {
  const r = receiver();
  r.send({ status: "fileInfo", fileSize: 5 });
  r.send(Uint8Array.of(1, 2));
  r.send({ status: "fileInfo", fileSize: 1 });
  r.send(Uint8Array.of(9));
  r.send("download");
  assert.deepEqual(
    new Uint8Array(await r.messages.at(-1).blob.arrayBuffer()),
    Uint8Array.of(9),
  );
});
test("chat payloads decrypt in both directions", async () => {
  const a = await deriveSessionKey(secret),
    b = await deriveSessionKey(secret),
    enc = new TextEncoder(),
    dec = new TextDecoder();
  assert.equal(
    dec.decode(
      await decryptPayload(
        await encryptPayload(enc.encode("hello"), a, "chat-v2"),
        b,
        "chat-v2",
      ),
    ),
    "hello",
  );
  assert.equal(
    dec.decode(
      await decryptPayload(
        await encryptPayload(enc.encode("reply"), b, "chat-v2"),
        a,
        "chat-v2",
      ),
    ),
    "reply",
  );
});
