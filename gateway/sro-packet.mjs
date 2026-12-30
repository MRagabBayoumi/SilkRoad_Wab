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
  AGENT_AUTH_RES: 0xa103,
  AGENT_CHAR_SCREEN: 0x7007,
  AGENT_CHAR_SCREEN_RES: 0xb007,
  AGENT_CHAR_SELECT_REQ: 0x7001,
  AGENT_CHAR_SELECT_RES: 0xb001,
  AGENT_LOADING_START: 0x34a5,
  AGENT_CHAR_DATA: 0x3013,
  AGENT_LOADING_END: 0x34a6,
  AGENT_SPAWN_CONFIRM: 0x3020,
  AGENT_CLIENT_READY: 0x3012,
  AGENT_CHAR_ACTION: 0x7074,
  AGENT_MOVE_REQ: 0x7021,
  GLOBAL_PING: 0x2002,
  MASSIVE: 0x600d,
};

export function encodePacket(opcode, payload = Buffer.alloc(0), sec = null, encrypted = false) {
  const dataSize = payload.length & 0x7fff;
  const useEnc = Boolean(encrypted && sec && sec.blowfish);
  const rawSize = useEnc ? (dataSize | 0x8000) : dataSize;
  const pkt = Buffer.alloc(6 + dataSize);
  pkt.writeUInt16LE(rawSize, 0);
  pkt.writeUInt16LE(opcode & 0xffff, 2);
  pkt.writeUInt16LE(0, 4);
  if (dataSize > 0) payload.copy(pkt, 6);

  if (sec && sec.securityBytes) {
    pkt[4] = sec.generateCountByte();
    pkt[5] = 0;
    pkt[5] = sec.generateCheckByte(pkt);
  }

  if (useEnc) {
    const encBody = sec.blowfish.encrypt(pkt.subarray(2));
    const sizeHdr = Buffer.alloc(2);
    sizeHdr.writeUInt16LE(rawSize, 0);
    return Buffer.concat([sizeHdr, encBody]);
  }
  return pkt;
}

export function decodePackets(buffer, sec = null) {
  const packets = [];
  let offset = 0;
  while (offset + 6 <= buffer.length) {
    const rawSize = buffer.readUInt16LE(offset);
    const encrypted = (rawSize & 0x8000) !== 0;
    const size = rawSize & 0x7fff;
    const bodyLen = encrypted ? Math.ceil((4 + size) / 8) * 8 : 4 + size;
    if (offset + 2 + bodyLen > buffer.length) break;

    let body = buffer.subarray(offset + 2, offset + 2 + bodyLen);
    if (encrypted && sec && sec.blowfish) {
      body = sec.blowfish.decrypt(body);
    }
    const opcode = body.readUInt16LE(0);
    const security = body.readUInt16LE(2);
    const payload = body.subarray(4, 4 + size);
    if (opcode === 0x600d && sec && payload.length >= 1) {
      if (!sec._massive) sec._massive = { count: 0, opcode: 0, chunks: [] };
      if (payload[0] === 1 && payload.length >= 5) {
        sec._massive.count = payload.readUInt16LE(1);
        sec._massive.opcode = payload.readUInt16LE(3);
        sec._massive.chunks = [];
      } else if (payload[0] === 0 && sec._massive.count > 0) {
        sec._massive.chunks.push(Buffer.from(payload.subarray(1)));
        if (sec._massive.chunks.length >= sec._massive.count) {
          packets.push({
            opcode: sec._massive.opcode,
            encrypted,
            security,
            payload: Buffer.concat(sec._massive.chunks),
          });
          sec._massive.count = 0;
          sec._massive.chunks = [];
        }
      }
    } else {
      packets.push({ opcode, encrypted, security, payload });
    }
    offset += 2 + bodyLen;
  }
  return { packets, remaining: buffer.subarray(offset) };
}
