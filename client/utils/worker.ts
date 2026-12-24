let chunks: Uint8Array[] = [];
let expectedSize: number | null = null;
let receivedBytes = 0;
let fileType = "application/octet-stream";

function reset() {
  chunks = [];
  expectedSize = null;
  receivedBytes = 0;
  fileType = "application/octet-stream";
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data?.status === "reset") {
    reset();
  } else if (data?.status === "fileInfo") {
    reset();
    if (!Number.isSafeInteger(data.fileSize) || data.fileSize < 0) {
      self.postMessage({ error: "Invalid file size" });
      return;
    }
    expectedSize = data.fileSize;
    fileType = data.fileType || fileType;
    self.postMessage({ progress: 0 });
  } else if (data === "download") {
    if (expectedSize === null || receivedBytes !== expectedSize) {
      self.postMessage({ error: "File transfer incomplete" });
    } else {
      self.postMessage({ blob: new Blob(chunks, { type: fileType }) });
    }
    reset();
  } else if (data instanceof Uint8Array && expectedSize !== null) {
    if (receivedBytes + data.byteLength > expectedSize) {
      self.postMessage({ error: "File transfer size mismatch" });
      reset();
      return;
    }
    chunks.push(data);
    receivedBytes += data.byteLength;
    self.postMessage({
      progress:
        expectedSize === 0
          ? 100
          : Math.floor((receivedBytes * 100) / expectedSize),
    });
  }
});
