"use client";
import React, { useEffect, useRef, useState } from "react";
import { SendHorizonal } from "lucide-react";
import { useSocket } from "@/context/SocketProvider";
import { encryptPayload, decryptPayload } from "@/utils/securePayload";
import toast from "react-hot-toast";
type Message = { text: string; sender: "me" | "other" };
export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState("");
  const { peerState: peer, der_Key } = useSocket();
  const list = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const ready = Boolean(peer?.connected && der_Key);
  async function send() {
    const text = newMessage.trim();
    if (!text || busy) return;
    if (!ready || !der_Key) {
      toast.error("Connect a peer first");
      return;
    }
    setBusy(true);
    try {
      const encrypted = await encryptPayload(
        new TextEncoder().encode(text),
        der_Key,
        "chat-v2",
      );
      if (!peer.connected) throw new Error();
      peer.send(JSON.stringify({ type: "messages", text: encrypted, v: 2 }));
      setMessages((prev) => [...prev, { text, sender: "me" }]);
      setNewMessage("");
    } catch {
      toast.error("Message could not be sent");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setMessages([]);
  }, [peer]);
  useEffect(() => {
    if (!peer || !der_Key) return;
    let active = true;
    let chain = Promise.resolve();
    const onData = (data: any) => {
      chain = chain.then(async () => {
        try {
          const p = JSON.parse(data.toString());
          if (p.type !== "messages" || p.v !== 2) return;
          const text = new TextDecoder().decode(
            await decryptPayload(p.text, der_Key, "chat-v2"),
          );
          if (active && text)
            setMessages((prev) => [...prev, { text, sender: "other" }]);
        } catch {
          if (active) toast.error("Could not read the incoming message");
        }
      });
    };
    peer.on("data", onData);
    return () => {
      active = false;
      peer.removeListener("data", onData);
    };
  }, [peer, der_Key]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);
  return (
    <div className="fs-chat-shell">
      <div className="fs-chat-messages" ref={list} aria-live="polite">
        {!messages.length && (
          <div className="fs-empty">
            <strong>
              {ready ? "Start a conversation" : "Connect to chat"}
            </strong>
            <p>
              {ready
                ? "Messages appear here as you exchange them."
                : "Chat becomes available once your peer is connected."}
            </p>
          </div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`fs-chat-bubble ${m.sender === "me" ? "me" : ""}`}
          >
            {m.text}
          </div>
        ))}
      </div>
      <form
        className="fs-chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          aria-label="Chat message"
          value={newMessage}
          onChange={(e) => setNewMessage(e.target.value)}
          placeholder="Write a message…"
          disabled={!ready}
          maxLength={5000}
        />
        <button
          type="submit"
          className="fs-primary"
          aria-label="Send message"
          disabled={!ready || busy || !newMessage.trim()}
        >
          <SendHorizonal size={18} />
        </button>
      </form>
    </div>
  );
}
