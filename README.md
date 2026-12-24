# FileShare

A responsive file-sharing and chat PWA using Next.js, WebRTC and a Socket.IO signaling backend. One codebase serves phones, tablets, desktop browsers and installed PWAs.

## What works in v2

- Connection states reflect request, acceptance, data-channel negotiation and readiness. Both peers can send and receive.
- Transfers use an ordered, reliable channel, a multi-file queue, per-file progress, cancellation/retry and receiver confirmation after SHA-256 and byte-length verification. Received files remain browser-local and can be downloaded individually or as a ZIP.
- Both peers must use the v2 client: refresh the page or installed PWA after an upgrade.
- Payload encryption uses ephemeral ECDH, HKDF-SHA-256 and AES-GCM with fresh 96-bit nonces and authenticated context. The signaling server still participates in exchanging public keys; this does not independently verify a peer's real-world identity. Do not claim identity-authenticated end-to-end encryption without an additional verification protocol and security review.
- Direct WebRTC is preferred. If the networks cannot establish a direct path, the initiator can request an optional relay; the recipient must accept. The server forwards ciphertext but does not retain the file. The relay is bandwidth-limited (160 MiB of encoded traffic per session); files are capped at 100 MiB and received files at 200 MiB per browser session until removed. A properly provisioned TURN service is still an option for improving direct-connect reliability across restrictive networks.
- Browser-based transfers require both devices to stay online and the app open. Background transfer and native app behavior are not promised.

## Run locally

1. In `server/`, run `npm ci` and `node index.js` (default port 8000).
2. In `client/`, run `npm ci` and start Next.js with `NEXT_PUBLIC_SOCKET_SERVER_URL=http://localhost:8000 npm run dev`.
3. Open two browser tabs at the `/transfer` route; connect using one tab's device ID and accept on the other.
4. For production, deploy `client` (Next.js) and `server` (Node/Socket.IO) separately, configure the client with the actual signaling URL, then deploy both v2 versions. Existing production uses Vercel for `client` and Render for `server`.

## Tests

- `cd client && node --test tests/file-transfer.test.cjs`: binary round trips in both directions, multiple files, authenticated payload tamper rejection, incomplete transfer and chat encryption.
- `cd server && node --test tests/relay.test.cjs`: local Socket.IO consent, relay forwarding in both directions, unauthorized client rejection and closure. Requires both client and server dependencies installed.
- `cd client && npm run build`: Next.js build and type checking.

Before production rollout, run real two-device browser tests on same Wi-Fi and different networks (Android Chrome and iPhone Safari), confirm sender/receiver byte hashes, test cancel/retry, and test the relay after deploying the server. The PWA install path should be tested on physical devices.
