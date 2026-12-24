const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const path = require("node:path");
const fromClient = createRequire(
  path.resolve(__dirname, "../../client/package.json"),
);
const { io } = fromClient("socket.io-client");
const { randomBytes } = require("node:crypto");
const waitEvent = (s, event, timeout = 5000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.off(event, listener);
      reject(new Error(`Timeout: ${event}`));
    }, timeout);
    function listener(data) {
      clearTimeout(timer);
      resolve(data);
    }
    s.once(event, listener);
  });
const ack = (s, event, data) =>
  new Promise((resolve, reject) =>
    s
      .timeout(5000)
      .emit(event, data, (err, value) => (err ? reject(err) : resolve(value))),
  );
test("relay requires two-party acceptance, forwards opaque bytes and denies outsiders", async () => {
  const port = 18878;
  const child = spawn(
    process.execPath,
    [path.resolve(__dirname, "../index.js")],
    {
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const clients = [];
  try {
    await new Promise((res, rej) => {
      const timer = setTimeout(
        () => rej(new Error("Server startup timeout")),
        5000,
      );
      child.stdout.on("data", (b) => {
        if (String(b).includes("Listining")) {
          clearTimeout(timer);
          res();
        }
      });
      child.once("error", rej);
    });
    for (const id of ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"]) {
      const s = io(`http://127.0.0.1:${port}`, {
        autoConnect: false,
        transports: ["websocket"],
        reconnection: false,
      });
      clients.push(s);
      const ready = waitEvent(s, "connect");
      s.connect();
      await ready;
      s.emit("details", { uniqueId: id, socketId: s.id });
    }
    const [a, b, c] = clients;
    const invitation = waitEvent(b, "signaling");
    a.emit("send-signal", {
      to: "bbbbbbbbbb",
      from: "aaaaaaaaaa",
      signalData: { type: "test" },
      publicKey: [1],
    });
    assert.equal((await invitation).from, "aaaaaaaaaa");
    const answer = waitEvent(a, "callAccepted");
    b.emit("accept-signal", {
      to: "aaaaaaaaaa",
      signalData: { type: "test" },
      publicKey: [2],
    });
    await answer;
    const relayRequest = waitEvent(b, "relayRequested");
    a.emit("relay-request", { to: "bbbbbbbbbb" });
    assert.equal((await relayRequest).from, "aaaaaaaaaa");
    const startedA = waitEvent(a, "relayStarted"),
      startedB = waitEvent(b, "relayStarted");
    b.emit("relay-accept", { to: "aaaaaaaaaa" });
    const [ra, rb] = await Promise.all([startedA, startedB]);
    assert.equal(ra.sessionId, rb.sessionId);
    assert.equal(ra.peerId, "bbbbbbbbbb");
    assert.equal(rb.peerId, "aaaaaaaaaa");
    for (const [sender, receiver] of [
      [a, b],
      [b, a],
    ]) {
      const ciphertext = randomBytes(200).toString("base64");
      const received = waitEvent(receiver, "relayData");
      assert.equal(
        (
          await ack(sender, "relay-data", {
            sessionId: ra.sessionId,
            data: ciphertext,
          })
        ).ok,
        true,
      );
      assert.equal((await received).data, ciphertext);
    }
    assert.equal(
      (
        await ack(c, "relay-data", {
          sessionId: ra.sessionId,
          data: "not a member",
        })
      ).ok,
      false,
    );
    const ended = waitEvent(b, "relayClosed");
    a.emit("relay-end", { sessionId: ra.sessionId });
    assert.equal((await ended).sessionId, ra.sessionId);
    assert.equal(
      (await ack(a, "relay-data", { sessionId: ra.sessionId, data: "closed" }))
        .ok,
      false,
    );
  } finally {
    for (const client of clients) client.disconnect();
    child.kill();
  }
});
