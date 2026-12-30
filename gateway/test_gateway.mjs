import assert from "node:assert/strict";
import { SroBlowfish, SroSecuritySession, modPow } from "./sro-security.mjs";
import { OPCODES, decodePackets, encodePacket } from "./sro-packet.mjs";
import {
  writeSroString,
  parseAgentAuthResult,
  parseCharacterList,
  parseCharacterSelectResult,
  parseSpawnConfirm,
} from "./sro-agent-parsers.mjs";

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
Buffer.from("12345678").copy(hsPayload, 1);   // initial_bf_key (1..8)
hsPayload.writeUInt32LE(0xf3, 9);    // countSeed
hsPayload.writeUInt32LE(0x76, 13);   // crcSeed
Buffer.from("abcdefgh").copy(hsPayload, 17);  // handshake_bf_key (17..24)
hsPayload.writeUInt32LE(5, 25);      // g
hsPayload.writeUInt32LE(23, 29);     // p
hsPayload.writeUInt32LE(8, 33);      // A
const hs = sec.handleHandshake(hsPayload);
assert.equal(hs.stage, "dh_response");
assert.equal(hs.payload.length, 12);
assert.ok(sec.blowfish !== null);

// 4. Packet encode / decode roundtrip (plain & Blowfish 0x8000 encrypted + Count/CRC8)
const pkt = encodePacket(OPCODES.GATEWAY_LOGIN_REQ, Buffer.from("test"));
const { packets, remaining } = decodePackets(pkt);
assert.equal(remaining.length, 0);
assert.equal(packets.length, 1);
assert.equal(packets[0].opcode, OPCODES.GATEWAY_LOGIN_REQ);
assert.equal(packets[0].payload.toString("utf-8"), "test");

sec.established = true;
const encPkt = encodePacket(OPCODES.GATEWAY_LOGIN_REQ, Buffer.from("sro_test"), sec, true);
assert.ok((encPkt.readUInt16LE(0) & 0x8000) !== 0, "Encrypted flag 0x8000 must be set");
const decRes = decodePackets(encPkt, sec);
assert.equal(decRes.packets.length, 1);
assert.equal(decRes.packets[0].opcode, OPCODES.GATEWAY_LOGIN_REQ);
assert.equal(decRes.packets[0].payload.toString("utf-8"), "sro_test");

// 5. AgentServer parsers: 0xA103, 0xB007 (character list), 0xB001, 0x3020
const authErr = parseAgentAuthResult(Buffer.from([0x02, 0x03]));
assert.equal(authErr.ok, false);
assert.equal(authErr.errorCode, 0x03);

const charNameBuf = writeSroString("[GM] Admin");
const charStats = Buffer.alloc(24);
charStats[0] = 34; // scale
charStats[1] = 101; // level
charStats.writeBigUInt64LE(0n, 2); // expOffset
charStats.writeUInt16LE(120, 10); // str
charStats.writeUInt16LE(120, 12); // int
charStats.writeUInt16LE(0, 14); // statPoints
charStats.writeUInt32LE(50000, 16); // hp
charStats.writeUInt32LE(40000, 20); // mp
const refObjBuf = Buffer.alloc(4);
refObjBuf.writeUInt32LE(1924, 0);
const b007Payload = Buffer.concat([
  Buffer.from([0x02, 0x01, 0x01]), // action=2, ok=1, count=1
  refObjBuf,
  charNameBuf,
  charStats,
  Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), // isDeleting=0, guild/academy, 0 items, 0 avatars
]);
const listRes = parseCharacterList(b007Payload);
assert.equal(listRes.ok, true);
assert.equal(listRes.characters.length, 1);
assert.equal(listRes.characters[0].name, "[GM] Admin");
assert.equal(listRes.characters[0].level, 101);
assert.equal(listRes.characters[0].refObjID, 1924);

assert.equal(parseCharacterSelectResult(Buffer.from([0x01])).ok, true);
const spawnBuf = Buffer.alloc(4);
spawnBuf.writeUInt32LE(0x12345678, 0);
assert.equal(parseSpawnConfirm(spawnBuf).uniqueId, 0x12345678);

console.log("All Gateway Security & Packet tests PASSED!");
