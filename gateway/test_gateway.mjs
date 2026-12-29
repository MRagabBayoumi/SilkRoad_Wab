import assert from "node:assert/strict";
import { SroBlowfish, SroSecuritySession, modPow } from "./sro-security.mjs";
import { OPCODES, decodePackets, encodePacket } from "./sro-packet.mjs";

// 1. Official Blowfish test vector: key=0x00*8, plain=(0,0) -> (0x4EF99745, 0x6198DD78)
const bf = new SroBlowfish(Buffer.alloc(8, 0));
const [el, er] = bf.encryptBlock(0, 0);
assert.equal(el >>> 0, 0x4ef99745, "Blowfish encrypt vector mismatch (left)");
assert.equal(er >>> 0, 0x6198dd78, "Blowfish encrypt vector mismatch (right)");
const [dl, dr] = bf.decryptBlock(el, er);
assert.equal(dl >>> 0, 0, "Blowfish decrypt roundtrip mismatch (left)");
assert.equal(dr >>> 0, 0, "Blowfish decrypt roundtrip mismatch (right)");

// 2. Diffie-Hellman modPow check
assert.equal(modPow(5n, 6n, 23n), 8n);

// 3. Handshake 0x5000 stage 1
const sec = new SroSecuritySession();
const hsPayload = Buffer.alloc(37);
hsPayload[0] = 0x0e; // Blowfish + Security + DH
Buffer.from("12345678").copy(hsPayload, 1);
hsPayload.writeUInt32LE(5, 17);   // g
hsPayload.writeUInt32LE(23, 21);  // p
hsPayload.writeUInt32LE(8, 25);   // A
const hs = sec.handleHandshake(hsPayload);
assert.equal(hs.stage, "dh_response");
assert.equal(hs.payload.length, 12);
assert.ok(sec.blowfish !== null);

// 4. Packet encode / decode roundtrip
const pkt = encodePacket(OPCODES.GATEWAY_LOGIN_REQ, Buffer.from("test"));
const { packets, remaining } = decodePackets(pkt);
assert.equal(remaining.length, 0);
assert.equal(packets.length, 1);
assert.equal(packets[0].opcode, OPCODES.GATEWAY_LOGIN_REQ);
assert.equal(packets[0].payload.toString("utf-8"), "test");

console.log("All Gateway Security & Packet tests PASSED!");
