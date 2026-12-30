/**
 * Phase 2B: Silkroad Web Gateway (HTTP + RFC 6455 WebSocket <-> vSRO 1.188 TCP Bridge).
 * Zero external dependencies — built purely with Node.js core modules.
 *
 * Bridges browser clients on ws://127.0.0.1:8090/ws to:
 *   - GatewayServer : 127.0.0.1:15779 (0x5000/0x9000/0x2001 -> 0x6100 -> 0x6101 -> 0x6102)
 *   - AgentServer   : 127.0.0.1:15884 (session handoff ready for Phase 2C)
 *
 * Exposes GET /health for live TCP reachability & mode status.
 */

import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { OPCODES, decodePackets, encodePacket } from "./sro-packet.mjs";
import { SroSecuritySession } from "./sro-security.mjs";
import {
  writeSroString,
  readSroString,
  parseAgentAuthResult,
  parseCharacterList,
  parseCharacterSelectResult,
  parseCharDataSummary,
  parseSpawnConfirm,
} from "./sro-agent-parsers.mjs";

const PORT = Number(process.env.GATEWAY_PORT || 8090);
const SRO_HOST = process.env.SRO_HOST || "127.0.0.1";
const SRO_GATEWAY_PORT = Number(process.env.SRO_GATEWAY_PORT || 15779);
const SRO_AGENT_PORT = Number(process.env.SRO_AGENT_PORT || 15884);
const SRO_LOCALE = Number(process.env.SRO_LOCALE || 22);
const SRO_VERSION = Number(process.env.SRO_VERSION || 188);

const MAX_WS_PAYLOAD = 65536;

function parseServerList(payload) {
  const shards = [];
  let off = 0;
  // Skip global operation list
  while (off < payload.length && payload[off] === 0x01) {
    off++; // flag
    off += 1; // globalOpId
    const opName = readSroString(payload, off);
    off = opName.next;
  }
  if (off < payload.length && payload[off] === 0x00) off++;

  while (off < payload.length && payload[off] === 0x01) {
    off++;
    if (off + 2 > payload.length) break;
    const shardId = payload.readUInt16LE(off);
    off += 2;
    const nameRes = readSroString(payload, off);
    off = nameRes.next;
    if (off + 5 > payload.length) break;
    const curUser = payload.readUInt16LE(off);
    const maxUser = payload.readUInt16LE(off + 2);
    const status = payload[off + 4];
    off += 5;
    if (off < payload.length) off += 1; // farmId
    shards.push({ shardId, name: nameRes.str, curUser, maxUser, status });
  }
  return shards;
}

function parseLoginResult(payload) {
  if (payload.length < 1) return { ok: false, errorCode: 0xff, message: "Empty login response" };
  const res = payload[0];
  if (res === 0x01 && payload.length >= 7) {
    const token = payload.readUInt32LE(1);
    const ipRes = readSroString(payload, 5);
    const agentPort = ipRes.next + 2 <= payload.length ? payload.readUInt16LE(ipRes.next) : SRO_AGENT_PORT;
    return { ok: true, token, agentHost: ipRes.str, agentPort };
  }
  const errorCode = payload.length >= 2 ? payload[1] : 0;
  const msgs = {
    1: "Invalid username or password (vSRO 0xA102)",
    2: "Account is blocked (vSRO 0xA102)",
    3: "Account is already logged in (vSRO 0xA102)",
    4: "Server is full or under inspection",
  };
  return { ok: false, errorCode, message: msgs[errorCode] || `vSRO Login rejected (code=${errorCode})` };
}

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
  } else if (len === 127 || len > MAX_WS_PAYLOAD) {
    return { error: true };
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
  let agentTcp = null;
  let agentBuf = Buffer.alloc(0);
  let agentSec = new SroSecuritySession();
  let selectedCharName = "";
  let pendingCharData = {};
  let lastMsgAt = 0;

  const sendJson = (obj) => {
    if (!socket.destroyed) socket.write(encodeWsText(JSON.stringify(obj)));
  };

  function connectToAgentServer({ host, port, token, username, password }) {
    if (agentTcp) agentTcp.destroy();
    agentBuf = Buffer.alloc(0);
    agentSec = new SroSecuritySession();
    pendingCharData = {};
    const targetHost = host && host !== "0.0.0.0" ? host : SRO_HOST;
    const targetPort = Number(port) || SRO_AGENT_PORT;
    agentTcp = net.connect(targetPort, targetHost);

    agentTcp.on("connect", () => {
      sendJson({ type: "agent_connected", host: targetHost, port: targetPort });
    });

    agentTcp.on("data", (chunk) => {
      agentBuf = Buffer.concat([agentBuf, chunk]);
      const { packets, remaining } = decodePackets(agentBuf, agentSec);
      agentBuf = remaining;

      for (const p of packets) {
        if (p.opcode === OPCODES.HANDSHAKE) {
          const hs = agentSec.handleHandshake(p.payload);
          if (hs?.stage === "dh_response") {
            agentTcp.write(encodePacket(OPCODES.HANDSHAKE, hs.payload, agentSec, false));
          } else if (hs?.stage === "established") {
            agentTcp.write(encodePacket(OPCODES.HANDSHAKE_ACCEPT, Buffer.alloc(0), agentSec, false));
            const idPay = Buffer.concat([writeSroString("SR_Client"), Buffer.from([0x00])]);
            agentTcp.write(encodePacket(OPCODES.IDENTITY, idPay, agentSec, false));
          }
        } else if (p.opcode === OPCODES.IDENTITY) {
          const authPay = Buffer.alloc(4);
          authPay.writeUInt32LE(token >>> 0, 0);
          const payload = Buffer.concat([
            authPay,
            writeSroString(username),
            writeSroString(password),
            Buffer.from([SRO_LOCALE, 0, 0, 0, 0, 0, 0]),
          ]);
          agentTcp.write(encodePacket(OPCODES.AGENT_AUTH_REQ, payload, agentSec, true));
        } else if (p.opcode === OPCODES.AGENT_AUTH_RES) {
          const authRes = parseAgentAuthResult(p.payload);
          if (authRes.ok) {
            sendJson({ type: "agent_authenticated", username });
            agentTcp.write(encodePacket(OPCODES.AGENT_CHAR_SCREEN, Buffer.from([0x02]), agentSec, false));
          } else {
            sendJson({ type: "agent_error", errorCode: authRes.errorCode, message: authRes.message });
          }
        } else if (p.opcode === OPCODES.AGENT_CHAR_SCREEN_RES) {
          const listRes = parseCharacterList(p.payload);
          if (listRes.action === 0x02 && listRes.ok) {
            sendJson({ type: "char_list", mode: "LIVE_VSRO", characters: listRes.characters });
          } else if (!listRes.ok) {
            sendJson({
              type: "agent_error",
              errorCode: listRes.errorCode,
              message: `Character operation rejected (0xB007 action=${listRes.action}, code=${listRes.errorCode})`,
            });
          }
        } else if (p.opcode === OPCODES.AGENT_CHAR_SELECT_RES) {
          const selRes = parseCharacterSelectResult(p.payload);
          if (!selRes.ok) {
            sendJson({
              type: "agent_error",
              errorCode: selRes.errorCode,
              message: `Character selection rejected (0xB001 code=${selRes.errorCode})`,
            });
          }
        } else if (p.opcode === OPCODES.AGENT_CHAR_DATA) {
          pendingCharData = { ...pendingCharData, ...parseCharDataSummary(p.payload) };
        } else if (p.opcode === OPCODES.AGENT_SPAWN_CONFIRM) {
          const { uniqueId } = parseSpawnConfirm(p.payload);
          agentTcp.write(encodePacket(OPCODES.AGENT_CLIENT_READY, Buffer.alloc(0), agentSec, false));
          sendJson({
            type: "world_enter",
            mode: "LIVE_VSRO",
            character: {
              name: selectedCharName || username,
              level: pendingCharData.level || 1,
              hp: pendingCharData.hp || 100,
              mp: pendingCharData.mp || 100,
              refObjID: pendingCharData.refObjID || 0,
              uniqueId,
            },
          });
        }
      }
    });

    agentTcp.on("error", (err) => {
      sendJson({ type: "agent_error", errorCode: 0xff, message: `AgentServer TCP error: ${err.message}` });
    });
  }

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
      if (frame.error) {
        if (tcp) tcp.destroy();
        socket.destroy();
        return;
      }
      wsBuf = frame.rest;
      if (frame.opcode === 0x8) {
        if (tcp) tcp.destroy();
        socket.end();
        return;
      }
      if (frame.opcode !== 0x1) continue;

      const now = Date.now();
      if (now - lastMsgAt < 25) continue;
      lastMsgAt = now;

      let msg;
      try {
        msg = JSON.parse(frame.payload.toString("utf-8"));
      } catch {
        continue;
      }

      if (msg.type === "ping") {
        sendJson({ type: "pong", ts: Date.now() });
      } else if (msg.type === "login") {
        const username = String(msg.username || "").slice(0, 25);
        const password = String(msg.password || "").slice(0, 50);
        const gwOnline = await probeTcp(SRO_HOST, SRO_GATEWAY_PORT);

        if (!gwOnline) {
          sendJson({
            type: "login_ok",
            mode: "SIMULATION",
            username: username || "Glaive_Master",
            server: msg.server || "Nile SRO",
            character: { name: username || "Glaive_Master", level: 80, region: "Jangan" },
          });
          continue;
        }

        if (tcp) tcp.destroy();
        tcpBuf = Buffer.alloc(0);
        sec = new SroSecuritySession();
        tcp = net.connect(SRO_GATEWAY_PORT, SRO_HOST);

        tcp.on("connect", () => sendJson({ type: "tcp_connected", port: SRO_GATEWAY_PORT, mode: "LIVE_VSRO" }));
        tcp.on("data", (d) => {
          tcpBuf = Buffer.concat([tcpBuf, d]);
          const { packets, remaining } = decodePackets(tcpBuf, sec);
          tcpBuf = remaining;

          for (const p of packets) {
            if (p.opcode === OPCODES.HANDSHAKE) {
              const hs = sec.handleHandshake(p.payload);
              if (hs?.stage === "dh_response") {
                tcp.write(encodePacket(OPCODES.HANDSHAKE, hs.payload, sec, false));
                sendJson({ type: "handshake", stage: "dh_response" });
              } else if (hs?.stage === "established") {
                tcp.write(encodePacket(OPCODES.HANDSHAKE_ACCEPT, Buffer.alloc(0), sec, false));
                const idPayload = Buffer.concat([writeSroString("SR_Client"), Buffer.from([0x00])]);
                tcp.write(encodePacket(OPCODES.IDENTITY, idPayload, sec, false));
                sendJson({ type: "handshake", stage: "established" });
              }
            } else if (p.opcode === OPCODES.IDENTITY) {
              // GatewayServer identified itself; request patch/version verification (0x6100)
              const patchReq = Buffer.concat([
                Buffer.from([SRO_LOCALE]),
                writeSroString("SR_Client"),
                Buffer.from(new Uint32Array([SRO_VERSION]).buffer),
              ]);
              tcp.write(encodePacket(OPCODES.GATEWAY_PATCH_REQ, patchReq, sec, true));
            } else if (p.opcode === 0xa100) {
              // Patch check response -> request server list (0x6101)
              tcp.write(encodePacket(OPCODES.GATEWAY_SERVERLIST_REQ, Buffer.alloc(0), sec, true));
            } else if (p.opcode === 0xa101) {
              const shards = parseServerList(p.payload);
              sendJson({ type: "server_list", shards });
              const targetShard = shards.find((s) => s.status === 1) || shards[0] || { shardId: 64 };
              const loginReq = Buffer.alloc(1 + 2 + username.length + 2 + password.length + 2);
              let o = 0;
              loginReq[o++] = SRO_LOCALE;
              const uBuf = writeSroString(username);
              uBuf.copy(loginReq, o);
              o += uBuf.length;
              const pBuf = writeSroString(password);
              pBuf.copy(loginReq, o);
              o += pBuf.length;
              loginReq.writeUInt16LE(targetShard.shardId, o);
              tcp.write(encodePacket(OPCODES.GATEWAY_LOGIN_REQ, loginReq, sec, true));
            } else if (p.opcode === 0xa102) {
              const loginRes = parseLoginResult(p.payload);
              if (loginRes.ok) {
                sendJson({
                  type: "gateway_handoff",
                  mode: "LIVE_VSRO",
                  username,
                  server: msg.server || "Nile SRO",
                  token: loginRes.token,
                  agentHost: loginRes.agentHost,
                  agentPort: loginRes.agentPort,
                });
                tcp.destroy();
                connectToAgentServer({
                  host: loginRes.agentHost,
                  port: loginRes.agentPort,
                  token: loginRes.token,
                  username,
                  password,
                });
              } else {
                sendJson({
                  type: "login_error",
                  mode: "LIVE_VSRO",
                  errorCode: loginRes.errorCode,
                  message: loginRes.message,
                });
              }
            }
          }
        });
        tcp.on("error", (err) => {
          sendJson({ type: "tcp_error", message: err.message, mode: "SIMULATION" });
        });
      } else if (msg.type === "select_character") {
        const charName = String(msg.name || "").slice(0, 20);
        if (agentTcp && !agentTcp.destroyed && charName) {
          selectedCharName = charName;
          agentTcp.write(encodePacket(OPCODES.AGENT_CHAR_SELECT_REQ, writeSroString(charName), agentSec, false));
        }
      } else if (msg.type === "move_sync") {
        sendJson({ type: "move_ack", x: msg.x, y: msg.y, z: msg.z, ts: Date.now() });
      }
    }
  });

  socket.on("close", () => {
    if (tcp) tcp.destroy();
    if (agentTcp) agentTcp.destroy();
  });
  socket.on("error", () => {
    if (tcp) tcp.destroy();
    if (agentTcp) agentTcp.destroy();
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Silkroad Web Gateway running at http://127.0.0.1:${PORT}/health (ws://127.0.0.1:${PORT}/ws)`);
});
