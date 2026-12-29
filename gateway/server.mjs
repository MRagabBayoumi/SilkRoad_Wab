/**
 * Phase 6: Silkroad Web Gateway (HTTP + RFC 6455 WebSocket <-> vSRO 1.188 TCP Bridge).
 * Zero external dependencies — built purely with Node.js core modules.
 *
 * Bridges browser clients on ws://127.0.0.1:8090 to:
 *   - GatewayServer : 127.0.0.1:15779
 *   - AgentServer   : 127.0.0.1:15884
 *
 * Exposes GET /health for live TCP reachability & mode status.
 */

import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { OPCODES, decodePackets, encodePacket } from "./sro-packet.mjs";
import { SroSecuritySession } from "./sro-security.mjs";

const PORT = Number(process.env.GATEWAY_PORT || 8090);
const SRO_HOST = process.env.SRO_HOST || "127.0.0.1";
const SRO_GATEWAY_PORT = Number(process.env.SRO_GATEWAY_PORT || 15779);
const SRO_AGENT_PORT = Number(process.env.SRO_AGENT_PORT || 15884);

function probeTcp(host, port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

function encodeWsText(text) {
  const payload = Buffer.from(text, "utf-8");
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const hdr = Buffer.alloc(4);
  hdr[0] = 0x81;
  hdr[1] = 126;
  hdr.writeUInt16BE(payload.length, 2);
  return Buffer.concat([hdr, payload]);
}

function decodeWsFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    off = 4;
  } else if (len === 127) {
    return null;
  }
  const maskLen = masked ? 4 : 0;
  if (buf.length < off + maskLen + len) return null;
  let payload = buf.subarray(off + maskLen, off + maskLen + len);
  if (masked) {
    const mask = buf.subarray(off, off + 4);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
    payload = out;
  }
  return { opcode, payload, rest: buf.subarray(off + maskLen + len) };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/health") {
    const [gwOnline, agOnline] = await Promise.all([
      probeTcp(SRO_HOST, SRO_GATEWAY_PORT),
      probeTcp(SRO_HOST, SRO_AGENT_PORT),
    ]);
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(
      JSON.stringify({
        service: "silkroad-web-gateway",
        version: "vSRO 1.188",
        wsUrl: `ws://127.0.0.1:${PORT}/ws`,
        mode: gwOnline ? "LIVE_VSRO" : "SIMULATION",
        targets: {
          gatewayServer: { host: SRO_HOST, port: SRO_GATEWAY_PORT, online: gwOnline },
          agentServer: { host: SRO_HOST, port: SRO_AGENT_PORT, online: agOnline },
        },
        opcodes: OPCODES,
      })
    );
    return;
  }
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Silkroad Web Gateway (vSRO 1.188) — connect via WebSocket /ws or GET /health\n");
});

// RFC 6455 WebSocket upgrade handler
server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n",
    ].join("\r\n")
  );

  let tcp = null;
  let tcpBuf = Buffer.alloc(0);
  let wsBuf = Buffer.alloc(0);
  let sec = new SroSecuritySession();

  const sendJson = (obj) => {
    if (!socket.destroyed) socket.write(encodeWsText(JSON.stringify(obj)));
  };

  // Probe GatewayServer on connect
  probeTcp(SRO_HOST, SRO_GATEWAY_PORT).then((online) => {
    sendJson({
      type: "welcome",
      version: "vSRO 1.188",
      mode: online ? "LIVE_VSRO" : "SIMULATION",
      gatewayOnline: online,
    });
  });

  socket.on("data", async (chunk) => {
    wsBuf = Buffer.concat([wsBuf, chunk]);
    let frame;
    while ((frame = decodeWsFrame(wsBuf)) !== null) {
      wsBuf = frame.rest;
      if (frame.opcode === 0x8) {
        if (tcp) tcp.destroy();
        socket.end();
        return;
      }
      if (frame.opcode !== 0x1) continue;
      let msg;
      try {
        msg = JSON.parse(frame.payload.toString("utf-8"));
      } catch {
        continue;
      }

      if (msg.type === "ping") {
        sendJson({ type: "pong", ts: Date.now() });
      } else if (msg.type === "login") {
        const gwOnline = await probeTcp(SRO_HOST, SRO_GATEWAY_PORT);
        if (!gwOnline) {
          sendJson({
            type: "login_ok",
            mode: "SIMULATION",
            username: msg.username || "Glaive_Master",
            server: msg.server || "Nile SRO",
            character: { name: msg.username || "Glaive_Master", level: 80, region: "Jangan" },
          });
        } else {
          if (tcp) tcp.destroy();
          sec = new SroSecuritySession();
          tcp = net.connect(SRO_GATEWAY_PORT, SRO_HOST);
          tcp.on("connect", () => sendJson({ type: "tcp_connected", port: SRO_GATEWAY_PORT, mode: "LIVE_VSRO" }));
          tcp.on("data", (d) => {
            tcpBuf = Buffer.concat([tcpBuf, d]);
            const { packets, remaining } = decodePackets(tcpBuf);
            tcpBuf = remaining;
            for (const p of packets) {
              if (p.opcode === OPCODES.HANDSHAKE) {
                const hs = sec.handleHandshake(p.payload);
                if (hs && hs.payload.length > 0) tcp.write(encodePacket(OPCODES.HANDSHAKE, hs.payload));
                sendJson({ type: "handshake", stage: hs?.stage || "done" });
              } else {
                sendJson({ type: "sro_packet", opcode: `0x${p.opcode.toString(16)}`, size: p.payload.length });
              }
            }
          });
          tcp.on("error", (err) => {
            sendJson({ type: "tcp_error", message: err.message, mode: "SIMULATION" });
          });
        }
      } else if (msg.type === "connect_vsro") {
        const port = msg.target === "agent" ? SRO_AGENT_PORT : SRO_GATEWAY_PORT;
        if (tcp) tcp.destroy();
        tcp = net.connect(port, SRO_HOST);
        tcp.on("connect", () => sendJson({ type: "tcp_connected", port }));
        tcp.on("data", (d) => {
          tcpBuf = Buffer.concat([tcpBuf, d]);
          const { packets, remaining } = decodePackets(tcpBuf);
          tcpBuf = remaining;
          for (const p of packets) {
            sendJson({
              type: "sro_packet",
              opcode: `0x${p.opcode.toString(16)}`,
              size: p.payload.length,
              dataB64: p.payload.toString("base64"),
            });
          }
        });
        tcp.on("error", (err) => {
          sendJson({ type: "tcp_error", message: err.message, mode: "SIMULATION" });
        });
      } else if (msg.type === "send_packet" && tcp && !tcp.destroyed) {
        const opcode = Number(msg.opcode);
        const payload = msg.dataB64 ? Buffer.from(msg.dataB64, "base64") : Buffer.alloc(0);
        tcp.write(encodePacket(opcode, payload));
      } else if (msg.type === "move_sync") {
        // Echo / broadcast movement sync frame for local simulation
        sendJson({ type: "move_ack", x: msg.x, y: msg.y, z: msg.z, ts: Date.now() });
      }
    }
  });

  socket.on("close", () => {
    if (tcp) tcp.destroy();
  });
  socket.on("error", () => {
    if (tcp) tcp.destroy();
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Silkroad Web Gateway running at http://127.0.0.1:${PORT}/health (ws://127.0.0.1:${PORT}/ws)`);
});
