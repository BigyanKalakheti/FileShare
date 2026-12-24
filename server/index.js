const dotenv = require("dotenv");
dotenv.config({ silent: process.env.NODE_ENV === "production" });
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const { randomUUID } = require("crypto");

const app = express();

// const allowedOrigins = ["https://file-share-next-three.vercel.app", process.env.URL];
app.use(
  cors({
    origin: "*",
    credentials: true,
  }),
);

const httpServer = http.createServer(app);

app.get("/", (req, res) => {
  res.send("Hi from Server");
});

const io = new Server(httpServer, {
  cors: {
    origin: "*",
  },
});

var records = new Map();
const usersToUniquedID = new Map();
const uniqueIdTousers = new Map();
const acceptedPairs = new Map();
const relayRequests = new Map();
const relays = new Map();
const pairKey = (a, b) => [a, b].sort().join(":");
const closeRelay = (id) => {
  const session = relays.get(id);
  if (!session) return;
  relays.delete(id);
  for (const member of session.members)
    io.to(member).emit("relayClosed", { sessionId: id });
};

io.on("connection", (socket) => {
  socket.on("joinRoom", (temp) => {
    socket.join(Number(temp));
    records.set(socket.id, Number(temp));
    socket.emit("ack", `You have joined room ${temp}`);
  });

  socket.on("message", (temp) => {
    const roomNum = records.get(socket.id);
    io.to(roomNum).emit("roomMsg", temp);
  });

  socket.on("details", (data = {}) => {
    const user = socket.id;
    const uniqueId = data.uniqueId;
    if (typeof uniqueId !== "string" || !/^[A-Za-z0-9_-]{10}$/.test(uniqueId))
      return;
    const oldId = usersToUniquedID.get(user);
    if (oldId && oldId !== uniqueId && uniqueIdTousers.get(oldId) === user)
      uniqueIdTousers.delete(oldId);
    usersToUniquedID.set(user, uniqueId);
    uniqueIdTousers.set(uniqueId, user);
  });

  socket.on("send-signal", (temp) => {
    const to = temp?.to;
    const from = usersToUniquedID.get(socket.id);
    const socketOfPartner = uniqueIdTousers.get(to);
    if (!from || !socketOfPartner || !temp.signalData || !temp.publicKey)
      return;
    io.to(socketOfPartner).emit("signaling", {
      from,
      signalData: temp.signalData,
      to: temp.to,
      publicKey: temp.publicKey,
    });
    // io.emit("receive-signal",temp)
  });

  socket.on("accept-signal", (temp) => {
    const to = temp?.to;
    const from = usersToUniquedID.get(socket.id);
    const socketOfPartner = uniqueIdTousers.get(to);
    if (!from || !socketOfPartner || !temp.signalData || !temp.publicKey)
      return;
    acceptedPairs.set(pairKey(socket.id, socketOfPartner), Date.now() + 120000);
    io.to(socketOfPartner).emit("callAccepted", {
      from,
      signalData: temp.signalData,
      to: temp.to,
      publicKey: temp.publicKey,
    });
  });

  socket.on("decline-signal", ({ to } = {}) => {
    const from = usersToUniquedID.get(socket.id);
    const target = uniqueIdTousers.get(to);
    if (target && from) io.to(target).emit("callDeclined", { from });
  });

  socket.on("cancel-signal", ({ to } = {}) => {
    const from = usersToUniquedID.get(socket.id);
    const target = uniqueIdTousers.get(to);
    if (target && from) io.to(target).emit("callCancelled", { from });
  });

  socket.on("relay-request", ({ to } = {}) => {
    const from = usersToUniquedID.get(socket.id),
      target = uniqueIdTousers.get(to);
    if (
      !from ||
      !target ||
      target === socket.id ||
      !(acceptedPairs.get(pairKey(socket.id, target)) > Date.now())
    )
      return;
    relayRequests.set(pairKey(socket.id, target), {
      requester: socket.id,
      expires: Date.now() + 35000,
    });
    io.to(target).emit("relayRequested", { from });
  });
  socket.on("relay-accept", ({ to } = {}) => {
    const from = usersToUniquedID.get(socket.id),
      target = uniqueIdTousers.get(to);
    if (!from || !target) return;
    const key = pairKey(socket.id, target),
      request = relayRequests.get(key);
    if (
      !request ||
      request.requester !== target ||
      request.expires < Date.now() ||
      !(acceptedPairs.get(key) > Date.now())
    )
      return;
    relayRequests.delete(key);
    acceptedPairs.delete(key);
    const sessionId = randomUUID();
    relays.set(sessionId, { members: [socket.id, target], bytes: 0 });
    socket.emit("relayStarted", { sessionId, peerId: to });
    io.to(target).emit("relayStarted", { sessionId, peerId: from });
  });
  socket.on("relay-data", ({ sessionId, data } = {}, ack = () => {}) => {
    const session = relays.get(sessionId);
    if (
      !session ||
      !session.members.includes(socket.id) ||
      typeof data !== "string" ||
      Buffer.byteLength(data) > 65536
    ) {
      if (typeof ack === "function") ack({ ok: false });
      return;
    }
    if (session.bytes + Buffer.byteLength(data) > 160 * 1024 * 1024) {
      if (typeof ack === "function") ack({ ok: false });
      closeRelay(sessionId);
      return;
    }
    session.bytes += Buffer.byteLength(data);
    const other = session.members.find((id) => id !== socket.id);
    if (!io.sockets.sockets.has(other)) {
      if (typeof ack === "function") ack({ ok: false });
      return;
    }
    io.to(other).emit("relayData", { sessionId, data });
    if (typeof ack === "function") ack({ ok: true });
  });
  socket.on("relay-end", ({ sessionId } = {}) => {
    const session = relays.get(sessionId);
    if (session?.members.includes(socket.id)) closeRelay(sessionId);
  });

  socket.on("disconnect", () => {
    for (const [id, session] of relays)
      if (session.members.includes(socket.id)) closeRelay(id);
    for (const key of acceptedPairs.keys())
      if (key.split(":").includes(socket.id)) acceptedPairs.delete(key);
    for (const key of relayRequests.keys())
      if (key.split(":").includes(socket.id)) relayRequests.delete(key);
    // Remove the disconnected socket ID from maps
    const user = socket.id;
    const uniqueId = usersToUniquedID.get(user);

    usersToUniquedID.delete(user);
    if (uniqueIdTousers.get(uniqueId) === user)
      uniqueIdTousers.delete(uniqueId);
    records.delete(user);
  });
});

httpServer.listen(process.env.PORT || 8000, () => {
  console.log(`Listining on ${process.env.PORT ? process.env.PORT : "8000"}`);
});
