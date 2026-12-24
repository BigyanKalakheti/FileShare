"use client";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  File,
  FileArchive,
  FileImage,
  FileText,
  Laptop,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  Smartphone,
  X,
} from "lucide-react";
import { useSocket } from "@/context/SocketProvider";
import toast from "react-hot-toast";
import Peer from "simple-peer";
import ShareLink from "./ShareLink";
import Chat from "./Chat";
import { useSearchParams } from "next/navigation";
import { generateKeyPair, getSharedSecret } from "../context/eccutils";
import {
  deriveSessionKey,
  encryptPayload,
  decryptPayload,
} from "@/utils/securePayload";
import CryptoJS from "crypto-js";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";
import { zip } from "fflate";
import { RelayPeer } from "@/utils/relayPeer";

type Stage =
  | "offline"
  | "idle"
  | "requesting"
  | "waiting"
  | "incoming"
  | "negotiating"
  | "connected"
  | "failed";
type TransferState =
  | "queued"
  | "preparing"
  | "sending"
  | "verifying"
  | "complete"
  | "failed"
  | "cancelled";
type Outgoing = {
  id: string;
  file: File;
  state: TransferState;
  bytes: number;
  speed: number;
  error?: string;
};
type Incoming = {
  id: string;
  name: string;
  size: number;
  bytes: number;
  type: string;
  state: "receiving" | "verifying" | "complete" | "failed";
  blob?: Blob;
  error?: string;
};
const MAX_FILE = 100 * 1024 * 1024;
const MAX_RECEIVED = 200 * 1024 * 1024;
const MAX_QUEUE = 20;
const CHUNK = 16 * 1024;
const stageLabel: Record<Stage, string> = {
  offline: "Connecting to service",
  idle: "Ready to connect",
  requesting: "Preparing request",
  waiting: "Waiting for acceptance",
  incoming: "Incoming request",
  negotiating: "Establishing WebRTC",
  connected: "Connected",
  failed: "Connection failed",
};
const transferLabel: Record<TransferState, string> = {
  queued: "Queued",
  preparing: "Preparing file",
  sending: "Sending",
  verifying: "Awaiting receiver confirmation",
  complete: "Received by peer",
  failed: "Failed",
  cancelled: "Cancelled",
};
function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${bytes} B`;
}
function formatETA(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  return seconds < 60
    ? `${Math.ceil(seconds)}s`
    : `${Math.floor(seconds / 60)}m ${Math.ceil(seconds % 60)}s`;
}
function FileGlyph({ name, type }: { name: string; type: string }) {
  const extension = name.split(".").pop()?.toLowerCase();
  const Img =
    type.startsWith("image/") ||
    ["jpg", "png", "gif", "webp", "jpeg"].includes(extension || "");
  const Archive = ["zip", "rar", "7z", "tar", "gz"].includes(extension || "");
  const Doc = ["pdf", "doc", "docx", "txt", "csv"].includes(extension || "");
  const Icon = Img ? FileImage : Archive ? FileArchive : Doc ? FileText : File;
  return (
    <span className={`fs-file-icon ${Img ? "fs-image" : Doc ? "fs-doc" : ""}`}>
      <Icon size={20} />
    </span>
  );
}
const ShareCard = () => {
  const userDetails = useSocket();
  const { socket, setpeerState, setPeerPublicKey, setDer_Key } = userDetails;
  const [stage, setStage] = useState<Stage>("offline");
  const stageRef = useRef<Stage>("offline");
  function changeStage(next: Stage) {
    stageRef.current = next;
    setStage(next);
  }
  const [partnerId, setpartnerId] = useState("");
  const [userId, setuserId] = useState("");
  const [signalingData, setsignalingData] = useState<any>();
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<"send" | "receive" | "chat">("send");
  const [queue, setQueue] = useState<Outgoing[]>([]);
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  const [sending, setSending] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [relayAvailable, setRelayAvailable] = useState(false);
  const [relayInvite, setRelayInvite] = useState(false);
  const [relayWaiting, setRelayWaiting] = useState(false);
  const [transport, setTransport] = useState<"direct" | "relay">("direct");
  const input = useRef<HTMLInputElement>(null);
  const peerRef = useRef<any>();
  const keyRef = useRef<CryptoKey | null>(null);
  const keyPairRef = useRef<ReturnType<typeof generateKeyPair> | null>(null);
  const remoteIdRef = useRef("");
  const readyOnce = useRef(false);
  const peerProtocol = useRef(false);
  const initiatorRef = useRef(false);
  const workerRef = useRef<Worker>();
  const relayDelay = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answerHandler = useRef<((data: any) => void) | null>(null);
  const receivingRef = useRef<{
    id: string;
    name: string;
    size: number;
    type: string;
    index: number;
    hash: ReturnType<typeof CryptoJS.algo.SHA256.create>;
  } | null>(null);
  const receivedStorage = useRef(0);
  const sendingRef = useRef(false);
  const cancelledRef = useRef(false);
  const activeSend = useRef<string | null>(null);
  const ackRef = useRef<{
    id: string;
    resolve: () => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const searchParams = useSearchParams();
  const ready = stage === "connected";
  const pending =
    stage === "requesting" || stage === "waiting" || stage === "negotiating";
  const completeFiles = incoming.filter(
    (f) => f.state === "complete" && f.blob,
  );
  const waitingFiles = queue.filter(
    (f) =>
      f.state === "queued" || f.state === "failed" || f.state === "cancelled",
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width:1450px)");
    const sync = () => {
      if (media.matches) setTab((prev) => (prev === "chat" ? "send" : prev));
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const totalSize = queue.reduce((sum, f) => sum + f.file.size, 0);

  function clearTimer() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (relayDelay.current) clearTimeout(relayDelay.current);
    relayDelay.current = null;
  }
  function clearAnswer() {
    if (answerHandler.current)
      socket.off("callAccepted", answerHandler.current);
    answerHandler.current = null;
  }
  function failAck(reason: string) {
    const ack = ackRef.current;
    if (ack) {
      clearTimeout(ack.timer);
      ackRef.current = null;
      ack.reject(new Error(reason));
    }
  }
  function receipt(peer: any, id: string, ok: boolean, reason?: string) {
    if (!id || !peer?.connected || peer.destroyed) return;
    try {
      peer.send(
        JSON.stringify({ receipt: true, transferId: id, ok, error: reason }),
      );
    } catch {
      /* peer has disconnected */
    }
  }
  function updateOutgoing(id: string, fields: Partial<Outgoing>) {
    setQueue((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...fields } : f)),
    );
  }
  function updateIncoming(id: string, fields: Partial<Incoming>) {
    setIncoming((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...fields } : f)),
    );
  }
  function failReceive(reason: string, peer = peerRef.current) {
    const current = receivingRef.current;
    if (current) {
      updateIncoming(current.id, { state: "failed", error: reason });
      receipt(peer, current.id, false, reason);
    }
    receivingRef.current = null;
    workerRef.current?.postMessage({ status: "reset" });
  }

  useEffect(() => {
    workerRef.current = new Worker(
      new URL("@/utils/worker.ts", import.meta.url),
      { type: "module" },
    );
    const register = () => {
      setuserId(userDetails.userId);
      socket.emit("details", {
        socketId: socket.id,
        uniqueId: userDetails.userId,
      });
      if (!peerRef.current) changeStage("idle");
    };
    const onDisconnect = () => {
      setuserId("");
      if (!peerRef.current) changeStage("offline");
    };
    const onSignaling = (data: any) => {
      if (
        (peerRef.current && !peerRef.current.destroyed) ||
        stageRef.current === "incoming"
      )
        return;
      setsignalingData(data);
      setpartnerId(data.from);
      remoteIdRef.current = data.from;
      setError("");
      changeStage("incoming");
    };
    const onDeclined = (data: any) => {
      if (
        data?.from !== remoteIdRef.current ||
        !["waiting", "requesting", "negotiating"].includes(stageRef.current)
      )
        return;
      setError("The peer declined the request.");
      changeStage("failed");
      peerRef.current?.destroy();
    };
    const onCancelled = (data: any) => {
      if (data?.from !== remoteIdRef.current) return;
      if (stageRef.current === "incoming") {
        setsignalingData(null);
        changeStage(socket.connected ? "idle" : "offline");
      }
    };
    const onRelayRequested = (data: any) => {
      if (
        data?.from !== remoteIdRef.current ||
        !keyRef.current ||
        !peerRef.current ||
        stageRef.current !== "negotiating"
      )
        return;
      setRelayInvite(true);
      setRelayWaiting(false);
      clearTimer();
      timerRef.current = setTimeout(() => {
        setRelayInvite(false);
        setError("Relay request expired. Reconnect to try again.");
        changeStage("failed");
        peerRef.current?.destroy();
      }, 35000);
    };
    const onRelayStarted = (data: any) => {
      if (
        data?.peerId !== remoteIdRef.current ||
        typeof data?.sessionId !== "string" ||
        !keyRef.current ||
        !peerRef.current
      )
        return;
      const old = peerRef.current;
      const relay = new RelayPeer(socket, data.sessionId);
      peerRef.current = relay;
      old.destroy();
      readyOnce.current = false;
      peerProtocol.current = true;
      setTransport("relay");
      setRelayInvite(false);
      setRelayWaiting(false);
      setRelayAvailable(false);
      bindPeer(relay, remoteIdRef.current);
      relay.start();
    };
    const onWorker = (event: MessageEvent) => {
      const current = receivingRef.current;
      if (!current) return;
      if (event.data?.error) {
        failReceive(event.data.error);
        toast.error("Incoming file incomplete");
      } else if (event.data?.blob instanceof Blob) {
        const blob: Blob = event.data.blob;
        if (blob.size !== current.size) {
          failReceive("File size mismatch");
          return;
        }
        receivedStorage.current += blob.size;
        updateIncoming(current.id, {
          state: "complete",
          blob,
          bytes: blob.size,
        });
        receipt(peerRef.current, current.id, true);
        receivingRef.current = null;
        toast.success("File verified and ready to download");
      } else if (typeof event.data?.progress === "number")
        updateIncoming(current.id, {
          bytes: Math.round((current.size * event.data.progress) / 100),
        });
    };
    socket.on("connect", register);
    if (socket.connected) register();
    socket.on("disconnect", onDisconnect);
    socket.on("signaling", onSignaling);
    socket.on("callDeclined", onDeclined);
    socket.on("callCancelled", onCancelled);
    socket.on("relayRequested", onRelayRequested);
    socket.on("relayStarted", onRelayStarted);
    workerRef.current.addEventListener("message", onWorker);
    const code = searchParams.get("code");
    if (code) setpartnerId(code);
    return () => {
      socket.off("connect", register);
      socket.off("disconnect", onDisconnect);
      socket.off("signaling", onSignaling);
      socket.off("callDeclined", onDeclined);
      socket.off("callCancelled", onCancelled);
      socket.off("relayRequested", onRelayRequested);
      socket.off("relayStarted", onRelayStarted);
      clearAnswer();
      clearTimer();
      failAck("Connection closed");
      const peer = peerRef.current;
      peerRef.current = undefined;
      peer?.destroy();
      workerRef.current?.terminate();
    };
    // SocketProvider keeps this socket and device ID stable for the lifetime of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  function markReady(peer: any) {
    if (
      peerRef.current !== peer ||
      !peer.connected ||
      !keyRef.current ||
      !peerProtocol.current ||
      readyOnce.current
    )
      return;
    readyOnce.current = true;
    clearTimer();
    setRelayAvailable(false);
    setRelayInvite(false);
    setRelayWaiting(false);
    setDer_Key(keyRef.current);
    setpeerState(peer);
    changeStage("connected");
    setError("");
    toast.success("Peer connected");
  }
  async function deriveKey(peer: any, remoteKey: any) {
    try {
      const pair = keyPairRef.current;
      if (!pair) throw new Error();
      const secret = await getSharedSecret(pair.privateKey, remoteKey);
      if (peerRef.current !== peer || peer.destroyed) return;
      const derived = await deriveSessionKey(secret);
      if (peerRef.current !== peer || peer.destroyed) return;
      keyRef.current = derived;
      setPeerPublicKey(remoteKey);
      markReady(peer);
      if (initiatorRef.current && stageRef.current === "negotiating") {
        if (relayDelay.current) clearTimeout(relayDelay.current);
        relayDelay.current = setTimeout(() => {
          if (peerRef.current === peer && stageRef.current === "negotiating")
            setRelayAvailable(true);
        }, 12000);
      }
    } catch {
      setError("Encryption key setup failed.");
      changeStage("failed");
      peer.destroy();
    }
  }
  function attachPeer(peer: any, remoteId: string, starting: Stage) {
    peerRef.current = peer;
    remoteIdRef.current = remoteId;
    keyPairRef.current = generateKeyPair();
    keyRef.current = null;
    readyOnce.current = false;
    peerProtocol.current = false;
    setTransport("direct");
    setRelayAvailable(false);
    setRelayInvite(false);
    setRelayWaiting(false);
    setError("");
    setpeerState(undefined);
    setDer_Key(null);
    changeStage(starting);
    clearTimer();
    timerRef.current = setTimeout(() => {
      if (peerRef.current === peer && stageRef.current !== "connected") {
        setError(
          "Connection timed out. Update FileShare on both devices and check your network.",
        );
        changeStage("failed");
        socket.emit("cancel-signal", { to: remoteId });
        peer.destroy();
      }
    }, 45000);
    bindPeer(peer, remoteId);
  }
  function bindPeer(peer: any, remoteId: string) {
    peer.on("connect", () => {
      try {
        peer.send(JSON.stringify({ protocol: 2 }));
      } catch {}
      markReady(peer);
    });
    let receiveChain = Promise.resolve();
    peer.on("data", (data: any) => {
      receiveChain = receiveChain.then(async () => {
        try {
          if (peerRef.current !== peer) return;
          const p = JSON.parse(data.toString());
          if (p.protocol === 2) {
            peerProtocol.current = true;
            markReady(peer);
            return;
          }
          if (p.receipt) {
            const ack = ackRef.current;
            if (ack && p.transferId === ack.id) {
              clearTimeout(ack.timer);
              ackRef.current = null;
              p.ok
                ? ack.resolve()
                : ack.reject(
                    new Error(p.error || "Receiver could not verify the file"),
                  );
            }
            return;
          }
          if (p.cancel) {
            if (receivingRef.current?.id === p.transferId)
              failReceive("Sender cancelled", peer);
            return;
          }
          if (p.info) {
            if (receivingRef.current) {
              receipt(
                peer,
                p.transferId,
                false,
                "Another file is already receiving",
              );
              return;
            }
            if (
              typeof p.transferId !== "string" ||
              typeof p.fileName !== "string" ||
              !Number.isSafeInteger(p.fileSize) ||
              p.fileSize < 0 ||
              p.fileSize > MAX_FILE ||
              receivedStorage.current + p.fileSize > MAX_RECEIVED
            ) {
              receipt(
                peer,
                p.transferId,
                false,
                "File or receiver memory limit exceeded",
              );
              toast.error(
                "Incoming file exceeds the transfer limit or uses an outdated client",
              );
              return;
            }
            const id = p.transferId;
            const name = p.fileName.slice(0, 250);
            const type = typeof p.fileType === "string" ? p.fileType : "";
            receivingRef.current = {
              id,
              name,
              size: p.fileSize,
              type,
              index: 0,
              hash: CryptoJS.algo.SHA256.create(),
            };
            setIncoming((prev) => [
              ...prev,
              {
                id,
                name,
                size: p.fileSize,
                bytes: 0,
                type,
                state: "receiving",
              },
            ]);
            workerRef.current?.postMessage({
              status: "fileInfo",
              fileSize: p.fileSize,
              fileType: type,
            });
            toast.success(`Receiving ${name}`);
            return;
          }
          const current = receivingRef.current;
          if (
            typeof p.chunk === "string" &&
            current &&
            p.transferId === current.id
          ) {
            if (!keyRef.current) throw new Error();
            if (p.index !== current.index)
              throw new Error("Unexpected file chunk index");
            const bytes = await decryptPayload(
              p.chunk,
              keyRef.current,
              `file:${current.id}:${current.index}`,
            );
            current.index++;
            current.hash.update(CryptoJS.lib.WordArray.create(bytes));
            workerRef.current?.postMessage(bytes);
            return;
          }
          if (p.done && current && p.transferId === current.id) {
            const digest = current.hash.finalize().toString();
            if (typeof p.sha256 !== "string" || p.sha256 !== digest) {
              failReceive("File integrity check failed", peer);
              return;
            }
            updateIncoming(current.id, { state: "verifying" });
            workerRef.current?.postMessage("download");
          }
        } catch {
          failReceive("Could not decode incoming file", peer);
          toast.error("Incoming transfer failed");
        }
      });
    });
    peer.on("close", () => {
      if (peerRef.current !== peer) return;
      clearTimer();
      clearAnswer();
      failAck("Peer disconnected");
      failReceive("Peer disconnected", peer);
      peerRef.current = undefined;
      keyRef.current = null;
      keyPairRef.current = null;
      setRelayAvailable(false);
      setRelayInvite(false);
      setRelayWaiting(false);
      setpeerState(undefined);
      setDer_Key(null);
      setPeerPublicKey(null);
      setsignalingData(null);
      if (stageRef.current !== "failed")
        changeStage(socket.connected ? "idle" : "offline");
    });
    peer.on("error", () => {
      if (peerRef.current !== peer) return;
      setError(
        "Peer connection failed. Keep both apps open and try the same Wi-Fi if necessary.",
      );
      changeStage("failed");
      peer.destroy();
    });
  }
  function connect() {
    const remoteId = partnerId.trim();
    if (peerRef.current) return;
    if (!userId || remoteId.length !== 10 || remoteId === userId) {
      toast.error("Enter a valid 10-character peer ID");
      return;
    }
    initiatorRef.current = true;
    const peer = new Peer({
      initiator: true,
      trickle: false,
      channelConfig: { ordered: true },
    });
    attachPeer(peer, remoteId, "requesting");
    peer.on("signal", (data) => {
      if (!keyPairRef.current) return;
      socket.emit("send-signal", {
        from: userId,
        signalData: data,
        to: remoteId,
        publicKey: keyPairRef.current.publicKey,
      });
      if (stageRef.current === "requesting") changeStage("waiting");
    });
    const accepted = (data: any) => {
      if (peerRef.current !== peer || peer.destroyed) return;
      clearAnswer();
      changeStage("negotiating");
      void deriveKey(peer, data.publicKey);
      try {
        peer.signal(data.signalData);
      } catch {
        peer.destroy();
      }
    };
    answerHandler.current = accepted;
    socket.on("callAccepted", accepted);
  }
  function accept() {
    if (!signalingData || peerRef.current) return;
    const remoteId = partnerId;
    initiatorRef.current = false;
    const peer = new Peer({
      initiator: false,
      trickle: false,
      channelConfig: { ordered: true },
    });
    attachPeer(peer, remoteId, "negotiating");
    void deriveKey(peer, signalingData.publicKey);
    peer.on("signal", (data) => {
      if (keyPairRef.current)
        socket.emit("accept-signal", {
          signalData: data,
          to: remoteId,
          publicKey: keyPairRef.current.publicKey,
        });
    });
    try {
      peer.signal(signalingData.signalData);
    } catch {
      peer.destroy();
    }
  }
  function decline() {
    socket.emit("decline-signal", { to: partnerId });
    setsignalingData(null);
    changeStage(socket.connected ? "idle" : "offline");
  }
  function requestRelay() {
    if (
      !keyRef.current ||
      !peerRef.current ||
      stageRef.current !== "negotiating"
    )
      return;
    setRelayWaiting(true);
    setRelayAvailable(false);
    clearTimer();
    socket.emit("relay-request", { to: remoteIdRef.current });
    timerRef.current = setTimeout(() => {
      setRelayWaiting(false);
      setError("Relay was not accepted. Reconnect to try again.");
      changeStage("failed");
      peerRef.current?.destroy();
    }, 35000);
  }
  function acceptRelay() {
    setRelayInvite(false);
    setRelayWaiting(true);
    socket.emit("relay-accept", { to: remoteIdRef.current });
  }
  function disconnect() {
    if (pending) socket.emit("cancel-signal", { to: remoteIdRef.current });
    cancelledRef.current = true;
    peerRef.current?.destroy();
  }
  function addFiles(selection: FileList | File[] | null) {
    if (!selection) return;
    const selected = Array.from(selection).filter((f) => {
      if (f.size <= MAX_FILE) return true;
      toast.error(`${f.name} exceeds the 100 MB file limit`);
      return false;
    });
    setQueue((prev) => {
      const available = Math.max(0, MAX_QUEUE - prev.length);
      return [
        ...prev,
        ...selected
          .slice(0, available)
          .map((file) => ({
            id: nanoid(),
            file,
            state: "queued" as const,
            bytes: 0,
            speed: 0,
          })),
      ];
    });
    if (input.current) input.current.value = "";
    setTab("send");
  }
  function sendPacket(peer: any, payload: object) {
    return new Promise<void>((resolve, reject) => {
      if (peerRef.current !== peer || !peer.connected || peer.destroyed) {
        reject(new Error("Peer disconnected"));
        return;
      }
      peer.write(JSON.stringify(payload), (err: Error | null | undefined) =>
        err ? reject(err) : resolve(),
      );
    });
  }
  function waitForReceipt(id: string) {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (ackRef.current?.id === id) ackRef.current = null;
        reject(new Error("Receiver confirmation timed out"));
      }, 35000);
      ackRef.current = { id, resolve, reject, timer };
    });
  }
  async function sendQueue() {
    const peer = peerRef.current,
      key = keyRef.current;
    if (
      sendingRef.current ||
      !ready ||
      !peer?.connected ||
      !key ||
      !waitingFiles.length
    )
      return;
    sendingRef.current = true;
    setSending(true);
    cancelledRef.current = false;
    try {
      for (const item of waitingFiles) {
        if (cancelledRef.current || peer.destroyed) break;
        const transferId = nanoid();
        activeSend.current = transferId;
        const started = performance.now();
        const hash = CryptoJS.algo.SHA256.create();
        let ackPromise: Promise<void> | null = null;
        try {
          updateOutgoing(item.id, {
            state: "preparing",
            bytes: 0,
            speed: 0,
            error: undefined,
          });
          ackPromise = waitForReceipt(transferId); // attach rejection handling before the remote can reject the header
          void ackPromise.catch(() => {});
          await sendPacket(peer, {
            info: true,
            transferId,
            fileName: item.file.name,
            fileSize: item.file.size,
            fileType: item.file.type,
          });
          // During transfer allow an effectively unbounded receipt wait, then start the verification timer at the end.
          if (ackRef.current?.id === transferId) {
            clearTimeout(ackRef.current.timer);
            ackRef.current.timer = setTimeout(
              () => failAck("Transfer timed out"),
              15 * 60 * 1000,
            );
          }
          updateOutgoing(item.id, { state: "sending" });
          for (let offset = 0; offset < item.file.size; offset += CHUNK) {
            if (cancelledRef.current || peer.destroyed)
              throw new Error("Cancelled");
            if (ackRef.current?.id !== transferId) {
              await ackPromise;
              throw new Error("Receiver stopped transfer");
            }
            const end = Math.min(offset + CHUNK, item.file.size);
            const buf = await item.file.slice(offset, end).arrayBuffer();
            hash.update(CryptoJS.lib.WordArray.create(new Uint8Array(buf)));
            const index = Math.floor(offset / CHUNK);
            const cipher = await encryptPayload(
              buf,
              key,
              `file:${transferId}:${index}`,
            );
            await sendPacket(peer, { transferId, index, chunk: cipher });
            updateOutgoing(item.id, {
              bytes: end,
              speed: end / Math.max(0.25, (performance.now() - started) / 1000),
            });
          }
          if (cancelledRef.current) throw new Error("Cancelled");
          updateOutgoing(item.id, {
            state: "verifying",
            bytes: item.file.size,
            speed: 0,
          });
          if (ackRef.current?.id === transferId) {
            clearTimeout(ackRef.current.timer);
            ackRef.current.timer = setTimeout(
              () => failAck("Receiver confirmation timed out"),
              35000,
            );
          }
          await sendPacket(peer, {
            done: true,
            transferId,
            sha256: hash.finalize().toString(),
          });
          await ackPromise;
          updateOutgoing(item.id, { state: "complete" });
          toast.success(`${item.file.name} received by peer`);
        } catch (e) {
          const reason = e instanceof Error ? e.message : "Transfer failed";
          if (ackRef.current?.id === transferId) failAck(reason);
          try {
            if (peer.connected)
              peer.send(JSON.stringify({ cancel: true, transferId }));
          } catch {}
          updateOutgoing(item.id, {
            state: cancelledRef.current ? "cancelled" : "failed",
            error: reason,
          });
          if (!cancelledRef.current)
            toast.error(`Could not transfer ${item.file.name}`);
          if (peer.destroyed) break;
        } finally {
          activeSend.current = null;
        }
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }
  function cancelQueue() {
    cancelledRef.current = true;
    failAck("Cancelled");
    const id = activeSend.current;
    if (id && peerRef.current?.connected)
      try {
        peerRef.current.send(JSON.stringify({ cancel: true, transferId: id }));
      } catch {}
  }
  function removeReceived(id: string) {
    const file = incoming.find((f) => f.id === id);
    if (file?.blob)
      receivedStorage.current = Math.max(
        0,
        receivedStorage.current - file.blob.size,
      );
    setIncoming((prev) => prev.filter((f) => f.id !== id));
  }
  async function downloadAll() {
    if (zipping || !completeFiles.length) return;
    const total = completeFiles.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_FILE) {
      toast.error(
        "Bulk ZIP is limited to 100 MB; download large files individually",
      );
      return;
    }
    setZipping(true);
    try {
      const parts: Record<string, Uint8Array> = Object.create(null);
      for (const file of completeFiles) {
        let name = file.name.replace(/[\\/\x00-\x1f]/g, "_") || "file";
        if (name === "." || name === "..") name = "file";
        let candidate = name,
          n = 2;
        while (Object.prototype.hasOwnProperty.call(parts, candidate))
          candidate = `${n++}-${name}`;
        parts[candidate] = new Uint8Array(await file.blob!.arrayBuffer());
      }
      const bytes = await new Promise<Uint8Array>((resolve, reject) =>
        zip(parts, { level: 0 }, (err, out) =>
          err ? reject(err) : resolve(out),
        ),
      );
      saveAs(
        new Blob([bytes], { type: "application/zip" }),
        "FileShare-downloads.zip",
      );
    } catch {
      toast.error("Could not prepare the ZIP download");
    } finally {
      setZipping(false);
    }
  }
  const statusColor = ready
    ? "online"
    : stage === "failed"
      ? "failed"
      : pending || stage === "incoming"
        ? "pending"
        : "offline";

  return (
    <main className={`fs-main ${ready ? "fs-connected" : ""}`}>
      <div className="fs-intro">
        <div>
          <p className="fs-eyebrow">TRANSFER WORKSPACE</p>
          <h1>Share at the speed of connection.</h1>
          <p>Connect a device. Send files. Keep the conversation going.</p>
        </div>
        <span className="fs-session">
          <span className="fs-dot" />{" "}
          {userId ? "Service online" : "Contacting service"}
        </span>
      </div>
      <div className="fs-workspace">
        <aside className="fs-panel fs-device-panel">
          <div className="fs-panel-title">
            <h2>Devices</h2>
            <span className={`fs-badge ${statusColor}`}>
              <span className="fs-dot" />
              {ready && transport === "relay"
                ? "Encrypted relay"
                : stageLabel[stage]}
            </span>
          </div>
          <div className={`fs-device-map ${statusColor}`} aria-hidden="true">
            <div className="fs-map-line">
              <span />
              <span />
              <span />
            </div>
            <div className="fs-device">
              <Smartphone />
            </div>
            <div className="fs-device fs-remote">
              {ready ? (
                <Check />
              ) : pending ? (
                <Loader2 className="fs-spinner" />
              ) : (
                <Laptop />
              )}
            </div>
          </div>
          <div className="fs-device-labels">
            <span>This device</span>
            <span>
              {ready
                ? "Peer device"
                : stage === "incoming"
                  ? "Incoming peer"
                  : "Remote peer"}
            </span>
          </div>
          <div className="fs-id-card">
            <label>Your device ID</label>
            <div>
              <strong>{userId || "Connecting…"}</strong>
              <button
                className="fs-icon-button"
                aria-label="Copy device ID"
                disabled={!userId}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(userId);
                    setCopied(true);
                    toast.success("Device ID copied");
                    setTimeout(() => setCopied(false), 1700);
                  } catch {
                    toast.error("Could not copy ID");
                  }
                }}
              >
                {copied ? <Check size={18} /> : <Copy size={18} />}
              </button>
              <ShareLink userCode={userId} />
            </div>
          </div>
          <label className="fs-label" htmlFor="peer-id">
            Peer ID
          </label>
          <div className="fs-input-row">
            <input
              id="peer-id"
              value={partnerId}
              onChange={(e) => setpartnerId(e.target.value)}
              placeholder="Enter peer ID"
              disabled={ready || pending || stage === "incoming"}
              autoComplete="off"
            />
            {ready || pending ? (
              <button className="fs-secondary" onClick={disconnect}>
                {ready ? "Disconnect" : "Cancel"}
              </button>
            ) : (
              <button
                className="fs-primary"
                onClick={connect}
                disabled={!userId || stage === "incoming"}
              >
                Connect
              </button>
            )}
          </div>
          {stage === "incoming" && (
            <div className="fs-incoming-request" role="status">
              <strong>Connection request</strong>
              <p>Device {partnerId} wants to connect.</p>
              <div>
                <button className="fs-secondary" onClick={decline}>
                  Decline
                </button>
                <button className="fs-primary" onClick={accept}>
                  Accept
                </button>
              </div>
            </div>
          )}
          <p
            className={`fs-helper ${stage === "failed" ? "fs-error" : ""}`}
            aria-live="polite"
          >
            {error ||
              (ready && transport === "relay"
                ? "Encrypted relay active. Payloads are forwarded, not stored, by the signaling server."
                : {
                    offline: "Connecting to the signaling service…",
                    idle: "Share your ID or link, or enter a friend's ID.",
                    requesting: "Preparing a connection request…",
                    waiting: "Your peer needs to accept the request.",
                    incoming: "Accept only requests from people you trust.",
                    negotiating:
                      "Opening the data channel and preparing encryption…",
                    connected:
                      "Data channel is open. Both devices can send and receive.",
                    failed: "Try reconnecting.",
                  }[stage])}
          </p>
          {relayInvite && (
            <div className="fs-incoming-request">
              <strong>Switch to encrypted relay?</strong>
              <p>
                The direct route is unavailable. File and chat ciphertext will
                be forwarded through the server without being stored. Relay
                sessions have a bandwidth limit.
              </p>
              <div>
                <button
                  className="fs-secondary"
                  onClick={() => {
                    setRelayInvite(false);
                    disconnect();
                  }}
                >
                  Cancel
                </button>
                <button className="fs-primary" onClick={acceptRelay}>
                  Use relay
                </button>
              </div>
            </div>
          )}
          {relayAvailable && !relayWaiting && !relayInvite && (
            <div className="fs-incoming-request">
              <strong>Direct route taking too long?</strong>
              <p>
                Request an encrypted relay connection. Both peers must accept.
              </p>
              <button className="fs-secondary" onClick={requestRelay}>
                Request relay
              </button>
            </div>
          )}
          {relayWaiting && (
            <p className="fs-helper">Waiting for relay approval…</p>
          )}
          {pending && (
            <div className="fs-step-track" aria-hidden="true">
              <i className="active" />
              <i className={stage !== "requesting" ? "active" : ""} />
              <i className={stage === "negotiating" ? "active" : ""} />
            </div>
          )}
        </aside>
        <section className="fs-panel fs-files-panel">
          <div className="fs-tabs" role="tablist" aria-label="Transfer views">
            <button
              role="tab"
              aria-selected={tab === "send"}
              className={tab === "send" ? "selected" : ""}
              onClick={() => setTab("send")}
            >
              <ArrowUpFromLine size={18} />
              Send <span>{queue.length || ""}</span>
            </button>
            <button
              role="tab"
              aria-selected={tab === "receive"}
              className={tab === "receive" ? "selected" : ""}
              onClick={() => setTab("receive")}
            >
              <ArrowDownToLine size={18} />
              Receive <span>{incoming.length || ""}</span>
            </button>
            <button
              className={`fs-chat-tab ${tab === "chat" ? "selected" : ""}`}
              role="tab"
              aria-selected={tab === "chat"}
              onClick={() => setTab("chat")}
            >
              <MessageCircle size={18} />
              Chat
            </button>
          </div>
          <div
            className={`fs-tab-body ${tab === "send" ? "visible" : ""}`}
            role="tabpanel"
            data-view="send"
          >
            <div
              className={`fs-drop ${dragging ? "dragging" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <span className="fs-drop-icon">
                <ArrowUpFromLine size={27} />
              </span>
              <h3>Drop files here or browse</h3>
              <p>
                Any file type · Up to 100 MB per file · {MAX_QUEUE} files in
                queue
              </p>
              <input
                type="file"
                multiple
                ref={input}
                onChange={(e) => addFiles(e.target.files)}
                className="sr-only"
                aria-label="Select files"
              />
              <button
                className="fs-secondary"
                onClick={() => input.current?.click()}
              >
                <Plus size={17} /> Add files
              </button>
            </div>
            <div className="fs-section-title">
              <h3>Transfer queue</h3>
              <span>
                {queue.length} files · {formatBytes(totalSize)}
              </span>
            </div>
            {!queue.length ? (
              <div className="fs-empty">
                <File size={24} />
                <strong>No files selected</strong>
                <p>Add one or several files to send when your peer is ready.</p>
              </div>
            ) : (
              <ul className="fs-file-list">
                {queue.map((item) => {
                  const percentage = item.file.size
                    ? Math.min(
                        100,
                        Math.round((item.bytes / item.file.size) * 100),
                      )
                    : item.state === "complete"
                      ? 100
                      : 0;
                  return (
                    <li key={item.id} className={`fs-file-row ${item.state}`}>
                      <FileGlyph name={item.file.name} type={item.file.type} />
                      <div className="fs-file-meta">
                        <strong title={item.file.name}>{item.file.name}</strong>
                        <small>
                          {formatBytes(item.file.size)}
                          {item.speed > 0
                            ? ` · ${formatBytes(item.speed)}/s · ${formatETA((item.file.size - item.bytes) / item.speed)} left`
                            : ""}
                        </small>
                        {[
                          "sending",
                          "preparing",
                          "verifying",
                          "complete",
                        ].includes(item.state) && (
                          <div
                            className={`fs-progress ${item.state}`}
                            role="progressbar"
                            aria-valuenow={percentage}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span style={{ width: `${percentage}%` }} />
                          </div>
                        )}
                        {item.error && (
                          <small className="fs-error">{item.error}</small>
                        )}
                      </div>
                      <span className={`fs-file-status ${item.state}`}>
                        {item.state === "complete" && <Check size={15} />}
                        {transferLabel[item.state]}
                      </span>
                      {!sending && (
                        <button
                          className="fs-icon-button"
                          aria-label={`Remove ${item.file.name}`}
                          onClick={() =>
                            setQueue((prev) =>
                              prev.filter((f) => f.id !== item.id),
                            )
                          }
                        >
                          <X size={17} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="fs-transfer-footer">
              <span>
                {ready
                  ? "Ready to send to your peer"
                  : "Connect a peer before sending"}
              </span>
              {sending ? (
                <button className="fs-secondary" onClick={cancelQueue}>
                  Cancel transfer
                </button>
              ) : (
                <button
                  className="fs-primary"
                  disabled={!ready || !waitingFiles.length}
                  onClick={sendQueue}
                >
                  <ArrowUpFromLine size={18} /> Send all files
                </button>
              )}
            </div>
          </div>
          <div
            className={`fs-tab-body ${tab === "receive" ? "visible" : ""}`}
            role="tabpanel"
            data-view="receive"
          >
            <div className="fs-section-title">
              <h3>Received files</h3>
              <span>
                {incoming.filter((f) => f.state === "complete").length} verified
              </span>
            </div>
            {!incoming.length ? (
              <div className="fs-empty">
                <ArrowDownToLine size={30} />
                <strong>Waiting for files</strong>
                <p>
                  Incoming files appear here. Only verified files can be
                  downloaded.
                </p>
              </div>
            ) : (
              <ul className="fs-file-list">
                {incoming.map((item) => {
                  const pct = item.size
                    ? Math.min(100, Math.round((item.bytes / item.size) * 100))
                    : item.state === "complete"
                      ? 100
                      : 0;
                  return (
                    <li key={item.id} className={`fs-file-row ${item.state}`}>
                      <FileGlyph name={item.name} type={item.type} />
                      <div className="fs-file-meta">
                        <strong title={item.name}>{item.name}</strong>
                        <small>
                          {formatBytes(item.size)} ·{" "}
                          {item.state === "complete"
                            ? "Verified and ready"
                            : item.state}
                        </small>
                        {item.state !== "failed" && (
                          <div
                            className={`fs-progress ${item.state}`}
                            role="progressbar"
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                          >
                            <span style={{ width: `${pct}%` }} />
                          </div>
                        )}
                        {item.error && (
                          <small className="fs-error">{item.error}</small>
                        )}
                      </div>
                      <button
                        className="fs-icon-button"
                        disabled={!item.blob}
                        aria-label={`Download ${item.name}`}
                        onClick={() =>
                          item.blob && saveAs(item.blob, item.name)
                        }
                      >
                        <ArrowDownToLine size={18} />
                      </button>
                      <button
                        className="fs-icon-button"
                        disabled={
                          item.state === "receiving" ||
                          item.state === "verifying"
                        }
                        aria-label={`Remove ${item.name}`}
                        onClick={() => removeReceived(item.id)}
                      >
                        <X size={17} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="fs-transfer-footer">
              <span>Save and remove downloaded files to free memory.</span>
              <button
                className="fs-primary"
                disabled={!completeFiles.length || zipping}
                onClick={downloadAll}
              >
                <ArrowDownToLine size={18} />
                {zipping ? "Preparing ZIP…" : "Download all"}
              </button>
            </div>
          </div>
        </section>
        <section
          className={`fs-panel fs-chat-panel ${tab === "chat" ? "mobile-active" : ""}`}
        >
          <div className="fs-panel-title">
            <h2>
              <MessageCircle size={19} /> Peer chat
            </h2>
            <span className={`fs-badge ${ready ? "online" : ""}`}>
              {ready ? "Connected" : "Offline"}
            </span>
          </div>
          <Chat />
        </section>
      </div>
      <footer className="fs-footnote">
        <span>
          Direct peer-to-peer or optional encrypted relay · Files are not stored
          on the application server.
        </span>
        <span>Keep both devices online and the app open.</span>
      </footer>
    </main>
  );
};
export default ShareCard;
