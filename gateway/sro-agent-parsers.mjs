/**
 * vSRO 1.188 AgentServer binary packet parsers (0xA103, 0xB007, 0xB001, 0x3013, 0x3020).
 */

export function writeSroString(str) {
  const b = Buffer.from(str, "ascii");
  const out = Buffer.alloc(2 + b.length);
  out.writeUInt16LE(b.length, 0);
  b.copy(out, 2);
  return out;
}

export function readSroString(buf, off) {
  if (off + 2 > buf.length) return { str: "", next: off };
  const len = buf.readUInt16LE(off);
  const end = Math.min(buf.length, off + 2 + len);
  return { str: buf.subarray(off + 2, end).toString("ascii"), next: end };
}

export function parseAgentAuthResult(payload) {
  if (payload.length < 1) return { ok: false, errorCode: 0xff, message: "Empty 0xA103 response" };
  const res = payload[0];
  if (res === 0x01) return { ok: true, errorCode: 0, message: "Agent authenticated" };
  const errorCode = payload.length >= 2 ? payload[1] : 0;
  const msgs = {
    1: "AgentServer: Server is full or inaccessible (0xA103)",
    2: "AgentServer: Invalid credentials (0xA103)",
    3: "AgentServer: Invalid or expired session token (0xA103)",
    4: "AgentServer: Account already connected (0xA103)",
  };
  return { ok: false, errorCode, message: msgs[errorCode] || `AgentServer auth rejected (code=${errorCode})` };
}

export function parseCharacterList(payload) {
  if (payload.length < 2) return { action: 0, ok: false, errorCode: 0xff, characters: [] };
  const action = payload[0];
  const result = payload[1];
  if (action !== 0x02) {
    return { action, ok: result === 0x01, errorCode: result === 0x01 ? 0 : (payload.length >= 4 ? payload.readUInt16LE(2) : 0), characters: [] };
  }
  if (result !== 0x01) {
    const errorCode = payload.length >= 4 ? payload.readUInt16LE(2) : 0;
    return { action, ok: false, errorCode, characters: [] };
  }
  if (payload.length < 3) return { action, ok: true, errorCode: 0, characters: [] };
  const count = payload[2];
  let off = 3;
  const characters = [];

  for (let i = 0; i < count; i++) {
    if (off + 4 > payload.length) break;
    const refObjID = payload.readUInt32LE(off);
    off += 4;
    const nameRes = readSroString(payload, off);
    off = nameRes.next;
    if (off + 24 > payload.length) break;
    const scale = payload[off++];
    const curLevel = payload[off++];
    const expOffset = Number(payload.readBigUInt64LE(off));
    off += 8;
    const str = payload.readUInt16LE(off);
    off += 2;
    const int = payload.readUInt16LE(off);
    off += 2;
    const statPoints = payload.readUInt16LE(off);
    off += 2;
    const hp = payload.readUInt32LE(off);
    off += 4;
    const mp = payload.readUInt32LE(off);
    off += 4;

    const isDeleting = off < payload.length ? payload[off++] === 1 : false;
    let deleteTime = 0;
    if (isDeleting && off + 4 <= payload.length) {
      deleteTime = payload.readUInt32LE(off);
      off += 4;
    }

    // Guild member class, guild flag, academy flag
    if (off + 3 <= payload.length) off += 3;

    const items = [];
    if (off < payload.length) {
      const itemCount = payload[off++];
      for (let j = 0; j < itemCount && off + 5 <= payload.length; j++) {
        items.push({ refObjID: payload.readUInt32LE(off), plus: payload[off + 4] });
        off += 5;
      }
    }

    const avatars = [];
    if (off < payload.length) {
      const avatarCount = payload[off++];
      for (let j = 0; j < avatarCount && off + 5 <= payload.length; j++) {
        avatars.push({ refObjID: payload.readUInt32LE(off), plus: payload[off + 4] });
        off += 5;
      }
    }

    characters.push({
      refObjID,
      name: nameRes.str,
      scale,
      level: curLevel,
      expOffset,
      str,
      int,
      statPoints,
      hp,
      mp,
      isDeleting,
      deleteTime,
      items,
      avatars,
    });
  }

  return { action, ok: true, errorCode: 0, characters };
}

export function parseCharacterSelectResult(payload) {
  if (payload.length < 1) return { ok: false, errorCode: 0xff };
  const ok = payload[0] === 0x01;
  const errorCode = !ok && payload.length >= 3 ? payload.readUInt16LE(1) : 0;
  return { ok, errorCode };
}

export function parseCharDataSummary(payload) {
  // 0x3013: uint32 serverTime, uint32 refObjID, uint8 scale, uint8 curLevel, uint8 maxLevel, uint64 exp, uint32 spExp, uint64 gold, uint32 sp, uint16 stat, uint8 hwan, uint32 gatheredExp, uint32 hp, uint32 mp
  if (payload.length < 48) return {};
  return {
    refObjID: payload.readUInt32LE(4),
    scale: payload[8],
    level: payload[9],
    maxLevel: payload[10],
    gold: Number(payload.readBigUInt64LE(23)),
    sp: payload.readUInt32LE(31),
    hp: payload.readUInt32LE(42),
    mp: payload.readUInt32LE(46),
  };
}

export function parseSpawnConfirm(payload) {
  if (payload.length < 4) return { uniqueId: 0 };
  return { uniqueId: payload.readUInt32LE(0) };
}
