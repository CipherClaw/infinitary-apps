import { createSocket } from "node:dgram";
import { createServer, type Socket } from "node:net";

/**
 * A STUN and TURN server on this computer's loopback address that records
 * every request a WebRTC connection sends it, over UDP and over TCP (RFC
 * 8489, RFC 8656). A real TURN server answers an Allocate with no user name
 * by asking for one, and the next Allocate carries the user name the caller
 * chose, so words leave with it; the stand-in asks the same way, then refuses
 * that Allocate, and refuses every Binding, so the caller's gathering ends at
 * once instead of waiting out its timeouts.
 */

export type StunRequest = {
  transport: "udp" | "tcp";
  method: "binding" | "allocate" | "other";
  /** The USERNAME attribute, the words a caller chose, when it sent one. */
  username: string | null;
};

export type StunStandIn = {
  udpPort: number;
  tcpPort: number;
  requests: () => StunRequest[];
  close: () => Promise<void>;
};

const MAGIC_COOKIE = 0x2112a442;
const BINDING = 0x0001;
const ALLOCATE = 0x0003;
const USERNAME = 0x0006;
const ERROR_CODE = 0x0009;
const REALM = 0x0014;
const NONCE = 0x0015;
/** An error response is its request's method with class bits 0b11 (RFC 8489 section 5). */
const ERROR_RESPONSE = 0x0110;

type Message = { method: number; transaction: Buffer; username: string | null; length: number };

function read(bytes: Buffer): Message | null {
  if (bytes.length < 20) return null;
  const length = 20 + bytes.readUInt16BE(2);
  if (bytes.length < length) return null;
  let username: string | null = null;
  for (let at = 20; at + 4 <= length; ) {
    const type = bytes.readUInt16BE(at);
    const size = bytes.readUInt16BE(at + 2);
    if (type === USERNAME) username = bytes.subarray(at + 4, at + 4 + size).toString("utf8");
    // Attributes are padded to four bytes.
    at += 4 + Math.ceil(size / 4) * 4;
  }
  return {
    method: bytes.readUInt16BE(0) & 0x3eef,
    transaction: bytes.subarray(8, 20),
    username,
    length,
  };
}

function attribute(type: number, value: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(value.length, 2);
  return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)]);
}

/** An error response to `request` with `code` (401 asks for a user name), carrying a realm and nonce when it asks. */
function refusal(request: Message, code: 400 | 401 | 403): Buffer {
  const error = Buffer.from([0, 0, Math.floor(code / 100), code % 100]);
  const parts = [attribute(ERROR_CODE, error)];
  if (code === 401)
    parts.push(
      attribute(REALM, Buffer.from("stand-in")),
      attribute(NONCE, Buffer.from("stand-in-nonce")),
    );
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(request.method | ERROR_RESPONSE, 0);
  head.writeUInt16BE(body.length, 2);
  head.writeUInt32BE(MAGIC_COOKIE, 4);
  request.transaction.copy(head, 8);
  return Buffer.concat([head, body]);
}

function answer(request: Message): Buffer {
  if (request.method !== ALLOCATE) return refusal(request, 400);
  return refusal(request, request.username === null ? 401 : 403);
}

function method(request: Message): StunRequest["method"] {
  if (request.method === BINDING) return "binding";
  return request.method === ALLOCATE ? "allocate" : "other";
}

export async function startStunStandIn(): Promise<StunStandIn> {
  const requests: StunRequest[] = [];
  const udp = createSocket("udp4");
  udp.on("message", (bytes, from) => {
    const request = read(bytes);
    if (!request) return;
    requests.push({ transport: "udp", method: method(request), username: request.username });
    udp.send(answer(request), from.port, from.address);
  });
  const sockets = new Set<Socket>();
  const tcp = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    let pending = Buffer.alloc(0);
    socket.on("data", (bytes) => {
      pending = Buffer.concat([pending, bytes]);
      // Over TCP, messages follow one another with no framing but their own length.
      for (let request = read(pending); request; request = read(pending)) {
        requests.push({ transport: "tcp", method: method(request), username: request.username });
        socket.write(answer(request));
        pending = pending.subarray(request.length);
      }
    });
  });
  await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => tcp.listen(0, "127.0.0.1", resolve));
  return {
    udpPort: udp.address().port,
    tcpPort: (tcp.address() as { port: number }).port,
    requests: () => [...requests],
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await Promise.all([
        new Promise<void>((resolve) => udp.close(() => resolve())),
        new Promise<void>((resolve) => tcp.close(() => resolve())),
      ]);
    },
  };
}
