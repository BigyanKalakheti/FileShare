// Optional encrypted relay transport for networks where ICE cannot establish a direct path.
// This has the small event/write interface used by ShareCard and Chat; payloads are
// encrypted at the client before arriving here. The server never stores file data.
export class RelayPeer {
  connected = false;
  destroyed = false;
  private handlers = new Map<string, Set<(...args: any[]) => void>>();
  private socket: any;
  private sessionId: string;
  private onPacket = (packet: any) => {
    if (
      this.connected &&
      packet?.sessionId === this.sessionId &&
      typeof packet.data === "string"
    )
      this.emit("data", packet.data);
  };
  private onClosed = (packet: any) => {
    if (packet?.sessionId === this.sessionId) this.finish(false);
  };
  private onDisconnect = () => this.finish(false);
  constructor(socket: any, sessionId: string) {
    this.socket = socket;
    this.sessionId = sessionId;
    socket.on("relayData", this.onPacket);
    socket.on("relayClosed", this.onClosed);
    socket.on("disconnect", this.onDisconnect);
  }
  on(event: string, listener: (...args: any[]) => void) {
    let h = this.handlers.get(event);
    if (!h) {
      h = new Set();
      this.handlers.set(event, h);
    }
    h.add(listener);
    return this;
  }
  removeListener(event: string, listener: (...args: any[]) => void) {
    this.handlers.get(event)?.delete(listener);
    return this;
  }
  private emit(event: string, ...args: any[]) {
    this.handlers.get(event)?.forEach((listener) => listener(...args));
  }
  start() {
    if (this.destroyed) return;
    this.connected = true;
    this.emit("connect");
  }
  write(data: string, callback: (err?: Error | null) => void = () => {}) {
    if (!this.connected || this.destroyed) {
      callback(new Error("Relay closed"));
      return false;
    }
    this.socket
      .timeout(10000)
      .emit(
        "relay-data",
        { sessionId: this.sessionId, data },
        (error: Error | null, result: any) => {
          if (error || !result?.ok)
            callback(new Error("Relay could not forward packet"));
          else callback(null);
        },
      );
    return true;
  }
  send(data: string) {
    if (!this.connected || this.destroyed) throw new Error("Relay closed");
    this.write(data, (error) => {
      if (error) this.emit("error", error);
    });
  }
  destroy() {
    this.finish(true);
  }
  private finish(notify: boolean) {
    if (this.destroyed) return;
    this.connected = false;
    this.destroyed = true;
    this.socket.off("relayData", this.onPacket);
    this.socket.off("relayClosed", this.onClosed);
    this.socket.off("disconnect", this.onDisconnect);
    if (notify && this.socket.connected)
      this.socket.emit("relay-end", { sessionId: this.sessionId });
    this.emit("close");
  }
}
