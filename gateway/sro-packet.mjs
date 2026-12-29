/**
 * Silkroad Online (vSRO 1.188) binary packet encoder/decoder helpers.
 * Standard packet header (6 bytes, little-endian):
 *   uint16 dataSize  (length of payload; bit 15 = encrypted flag)
 *   uint16 opcode    (e.g., 0x5000 handshake, 0x6100 patch, 0x6102 login, 0x7007 charselect, 0x7021 move)
 *   uint16 security  (CRC + count bytes when security handshake active)
 */

export const OPCODES = {
  HANDSHAKE: 0x5000,
  HANDSHAKE_ACCEPT: 0x9000,
  IDENTITY: 0x2001,
  GATEWAY_PATCH_REQ: 0x6100,
  GATEWAY_SERVERLIST_REQ: 0x6101,
  GATEWAY_LOGIN_REQ: 0x6102,
  AGENT_AUTH_REQ: 0x6103,
  AGENT_CHAR_SCREEN: 0x7007,
  AGENT_CHAR_ACTION: 0x7074,
  AGENT_MOVE_REQ: 0x7021,
  GLOBAL_PING: 0x2002,
};

export function encodePacket(opcode, payload = Buffer.alloc(0)) {
  const dataSize = payload.length & 0x7fff;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(dataSize, 0);
  header.writeUInt16LE(opcode & 0xffff, 2);
  header.writeUInt16LE(0, 4); // security bytes placeholder (filled when Blowfish active)
  return Buffer.concat([header, payload]);
}

export function decodePackets(buffer) {
  const packets = [];
  let offset = 0;
  while (offset + 6 <= buffer.length) {
    const rawSize = buffer.readUInt16LE(offset);
    const encrypted = (rawSize & 0x8000) !== 0;
    const size = rawSize & 0x7fff;
    const opcode = buffer.readUInt16LE(offset + 2);
    const security = buffer.readUInt16LE(offset + 4);
    if (offset + 6 + size > buffer.length) break;
    const payload = buffer.subarray(offset + 6, offset + 6 + size);
    packets.push({ opcode, encrypted, security, payload });
    offset += 6 + size;
  }
  return { packets, remaining: buffer.subarray(offset) };
}
