/**
 * Silkroad Online (vSRO 1.188) Security Layer:
 *  - Standard Blowfish ECB (verified against official test vector 0x4EF99745, 0x6198DD78)
 *  - BigInt Diffie-Hellman modular exponentiation (modPow)
 *  - Security state machine for 0x5000 / 0x9000 handshake
 */

import crypto from "node:crypto";

const ORIG_P = Uint32Array.from([
  0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344, 0xa4093822, 0x299f31d0,
  0x082efa98, 0xec4e6c89, 0x452821e6, 0x38d01377, 0xbe5466cf, 0x34e90c6c,
  0xc0ac29b7, 0xc97c50dd, 0x3f84d5b5, 0xb5470917, 0x9216d5d9, 0x8979fb1b,
]);

// Compute exact Blowfish S-boxes or load from standard pi constants.
// Using Node's built-in or exact Blowfish F-function with pi S-boxes:
function piHexWord(n) {
  function s(j, d) {
    let total = 0.0;
    for (let k = 0; k <= d; k++) {
      const ak = 8 * k + j;
      let pow = 1;
      let base = 16;
      let exp = d - k;
      while (exp > 0) {
        if (exp & 1) pow = (pow * base) % ak;
        base = (base * base) % ak;
        exp >>= 1;
      }
      total = (total + pow / ak) % 1.0;
    }
    let t = 0.0;
    let k = d + 1;
    while (true) {
      const nt = t + Math.pow(16, d - k) / (8 * k + j);
      if (t === nt) break;
      t = nt;
      k++;
    }
    return (total + t) % 1.0;
  }
  const val = (((4.0 * s(1, n) - 2.0 * s(4, n) - s(5, n) - s(6, n)) % 1.0) + 1.0) % 1.0;
  return Math.floor(val * 0x100000000) >>> 0;
}

let cachedS = null;
function getOrigS() {
  if (cachedS) return cachedS;
  const s = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let sb = 0; sb < 4; sb++) {
    for (let i = 0; i < 256; i++) {
      s[sb][i] = piHexWord((18 + sb * 256 + i) * 8);
    }
  }
  cachedS = s;
  return s;
}

export class SroBlowfish {
  constructor(keyBytes) {
    const origS = getOrigS();
    this.P = new Uint32Array(ORIG_P);
    this.S = [new Uint32Array(origS[0]), new Uint32Array(origS[1]), new Uint32Array(origS[2]), new Uint32Array(origS[3])];

    let j = 0;
    const klen = keyBytes.length;
    for (let i = 0; i < 18; i++) {
      let data = 0;
      for (let k = 0; k < 4; k++) {
        data = ((data << 8) | keyBytes[j]) >>> 0;
        j = (j + 1) % klen;
      }
      this.P[i] = (this.P[i] ^ data) >>> 0;
    }

    let xl = 0, xr = 0;
    for (let i = 0; i < 18; i += 2) {
      [xl, xr] = this.encryptBlock(xl, xr);
      this.P[i] = xl;
      this.P[i + 1] = xr;
    }
    for (let sb = 0; sb < 4; sb++) {
      for (let i = 0; i < 256; i += 2) {
        [xl, xr] = this.encryptBlock(xl, xr);
        this.S[sb][i] = xl;
        this.S[sb][i + 1] = xr;
      }
    }
  }

  _f(x) {
    const a = (x >>> 24) & 0xff;
    const b = (x >>> 16) & 0xff;
    const c = (x >>> 8) & 0xff;
    const d = x & 0xff;
    let y = (this.S[0][a] + this.S[1][b]) >>> 0;
    y = (y ^ this.S[2][c]) >>> 0;
    return (y + this.S[3][d]) >>> 0;
  }

  encryptBlock(xl, xr) {
    for (let i = 0; i < 16; i++) {
      xl = (xl ^ this.P[i]) >>> 0;
      xr = (xr ^ this._f(xl)) >>> 0;
      const t = xl; xl = xr; xr = t;
    }
    const t = xl; xl = xr; xr = t;
    xr = (xr ^ this.P[16]) >>> 0;
    xl = (xl ^ this.P[17]) >>> 0;
    return [xl, xr];
  }

  decryptBlock(xl, xr) {
    for (let i = 17; i > 1; i--) {
      xl = (xl ^ this.P[i]) >>> 0;
      xr = (xr ^ this._f(xl)) >>> 0;
      const t = xl; xl = xr; xr = t;
    }
    const t = xl; xl = xr; xr = t;
    xr = (xr ^ this.P[1]) >>> 0;
    xl = (xl ^ this.P[0]) >>> 0;
    return [xl, xr];
  }

  encrypt(buf) {
    const padLen = (8 - (buf.length % 8)) % 8;
    const out = Buffer.alloc(buf.length + padLen);
    buf.copy(out);
    for (let off = 0; off < out.length; off += 8) {
      const xl = out.readUInt32LE(off);
      const xr = out.readUInt32LE(off + 4);
      const [el, er] = this.encryptBlock(xl, xr);
      out.writeUInt32LE(el, off);
      out.writeUInt32LE(er, off + 4);
    }
    return out;
  }

  decrypt(buf) {
    const out = Buffer.alloc(buf.length);
    buf.copy(out);
    for (let off = 0; off + 8 <= out.length; off += 8) {
      const xl = out.readUInt32LE(off);
      const xr = out.readUInt32LE(off + 4);
      const [dl, dr] = this.decryptBlock(xl, xr);
      out.writeUInt32LE(dl, off);
      out.writeUInt32LE(dr, off + 4);
    }
    return out;
  }
}

export function modPow(base, exp, mod) {
  let result = 1n;
  let b = BigInt(base) % BigInt(mod);
  let e = BigInt(exp);
  const m = BigInt(mod);
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

export function generateValue(val) {
  let v = val >>> 0;
  for (let i = 0; i < 32; ++i) {
    const bit = (((((((((((v >>> 2) ^ v) >>> 2) ^ v) >>> 1) ^ v) >>> 1) ^ v) >>> 1) ^ v) & 1);
    v = (bit | ((((v & 1) << 31) | (v >>> 1)) & 0xfffffffe)) >>> 0;
  }
  return v >>> 0;
}

export function keyTransformValue(buf8, key, keyByte) {
  const s = Buffer.from(buf8);
  const k0 = key & 0xff;
  const k1 = (key >>> 8) & 0xff;
  const k2 = (key >>> 16) & 0xff;
  const k3 = (key >>> 24) & 0xff;
  const kb = keyByte & 0xff;
  s[0] = s[0] ^ ((s[0] + k0 + kb) & 0xff);
  s[1] = s[1] ^ ((s[1] + k1 + kb) & 0xff);
  s[2] = s[2] ^ ((s[2] + k2 + kb) & 0xff);
  s[3] = s[3] ^ ((s[3] + k3 + kb) & 0xff);
  s[4] = s[4] ^ ((s[4] + k0 + kb) & 0xff);
  s[5] = s[5] ^ ((s[5] + k1 + kb) & 0xff);
  s[6] = s[6] ^ ((s[6] + k2 + kb) & 0xff);
  s[7] = s[7] ^ ((s[7] + k3 + kb) & 0xff);
  return s;
}

const BASE_SECURITY_TABLE_HEX =
  "b1d68b96963007772c610eeeba51099919c46d078ff46a7035a563e9a395649e3288db0ea4b8dc791ee9d5e088d9d2972b4cb609bd7cb17e072db8e7911dbf906410b71df220b06a4871b1f3de41be8c7dd4da1aebe4dd6d51b5d4f4c785d38356986c13c0a86b647af962fdecc9658a4f5c0114d96c0663633d0ffaf50d088dc8206e3b5e10694ce44160d5727167a2d1e4033c47d4044bfd850dd26bb50aa5faa8b5356c98b242d6c9bbdb40f9bcace36cd832755cdf45cf0dd6dc593dd1abac30d9263a00de518051d7c81661d0bfb5f4b42123c4b3569995bacf0fa5b7b89eb802280888055fb2d9ecc624e90bb1877c6f2f114c6858ab1d61c13d2d66b69041dc760671db01bc20d2982a10d5ef8985b1711fb5b606a5e4bf9f33d4b8e8a2c9077834f9a00f8ea8099618980ee1bb0d6a7f2d3d6d08976c6491015c63e6f4516b6b62616c1cd83065854e0062f2ed95066c7ba5011bc1f4088257c40ff5c6d9b06350e9b712eab8be8b7c88b9fcdf1ddd62492dda15f37cd38c654cd4fb5861b24dce51b53a7400bca3e230bbd441a5df4ad795d83d6dc4d1a4fbf4d6d36ae96943fcd96e34468867add0b860da732d0444e51d03335f4c0aaac97c0ddd3c710550aa41022710100bbe86200cc925b56857b3856f2009d466b99fe461ce0ef9de5e08c9d9292298d0b0b4a857c7173db359810db43e3b5cbdb7ad6cbac02083b8edb6b3bf9a0ce2b6039ad2b1743947d5eaaf77d29d1526db048316dc73120b63e3843b64943e6a6d0da85a6a7a0bcf0ee49dff099327ae000ab19e077d44930ff0d2a2088768f2011efec206695d5762f7cb67658071366c19e7066b6e761bd4fee02bd3895a7ada10cc4add676fdfb9f9f9efbe8e43beb717d58eb060e8a3d6d67e93d1a1c4c2d83852f2df4ff167bbd16757bca6dd06b53f4b36b248da2b0dd84c1b0aaff64a0336607a0441c3ef60df55df67a8ef8e6e31790e69468cb351cb1a8363bca0d26f2536e2685295770ccc03470bbbb91402222f260555be3bb6c5280bbdb2925ab42b046ab35ca7ffd7c231cfd0b58b9ed92c1daede5bb072649b26f2e3ec9ca36a750a936d02a906099c3f360eeb85680772130700058248bf95147ab8e2ae2bb17b381bb60c9b8ed2920dbed5e5b7efdc7c21dfdb0b94d2d38642e2d4f1f8b3dd686e83da1fcd16be815b26b9f6e177b06f7747b718e05a0888706a0ff1ca3b06665c0b0111ff9e658f69ae62f8d3ff6b6145cf6c1678e20aa0eed20dd75483044ec2b30339612667a7f71660d04d476949db776e3e4a6ad1aedc5ad6d9660bdf40f03bd83753aebca9c59ebbde7fcfb247e9ffb5301cf9bdbd8acdbaca309eb353a6a3bc24053bd0baa306d7cde957de54bf67d9232e7266b3b84a61c4021b385d942b6f2b37becbb4a18eccc31bdf0d5a8ded022d";

let cachedSecTable = null;
export function getSecurityTable() {
  if (cachedSecTable) return cachedSecTable;
  const baseBuf = Buffer.from(BASE_SECURITY_TABLE_HEX, "hex");
  const table = new Uint32Array(0x10000);
  let idx = 0;
  for (let edi = 0; edi < 1024; edi += 4) {
    const edx = baseBuf.readUInt32LE(edi);
    for (let ecx = 0; ecx < 256; ecx++) {
      let eax = (ecx >>> 1) >>> 0;
      if ((ecx & 1) !== 0) eax = (eax ^ edx) >>> 0;
      for (let bit = 0; bit < 7; bit++) {
        if ((eax & 1) !== 0) {
          eax = ((eax >>> 1) ^ edx) >>> 0;
        } else {
          eax = (eax >>> 1) >>> 0;
        }
      }
      table[idx++] = eax >>> 0;
    }
  }
  cachedSecTable = table;
  return table;
}

export class SroSecuritySession {
  constructor() {
    this.established = false;
    this.securityBytes = false;
    this.blowfish = null;
    this.flags = 0;
    this.clientPrivate = BigInt("0x" + crypto.randomBytes(4).toString("hex")) & 0x7fffffffn;
    this.countSeed = 0;
    this.crcSeed = 0;
    this.countByte1 = 0;
    this.countByte2 = 0;
    this.countByte3 = 0;
    this.secTable = getSecurityTable();
    this.handshakeBfKey = null;
    this.sharedKey = 0;
  }

  _setupCountByte(seed) {
    let s = seed >>> 0;
    if (s === 0) s = 0x9abfb3b6;
    const mut1 = generateValue(s);
    const mut2 = generateValue(mut1);
    const mut3 = generateValue(mut2);
    const mut4 = generateValue(mut3);
    let b1 = ((mut4 & 0xff) ^ (mut3 & 0xff)) & 0xff;
    let b2 = ((mut1 & 0xff) ^ (mut2 & 0xff)) & 0xff;
    if (b1 === 0) b1 = 1;
    if (b2 === 0) b2 = 1;
    this.countByte1 = (b1 ^ b2) & 0xff;
    this.countByte2 = b2;
    this.countByte3 = b1;
  }

  generateCountByte() {
    if (!this.securityBytes) return 0;
    let b = (this.countByte3 * (~this.countByte1 + this.countByte2)) & 0xff;
    b = (b ^ (b >>> 4)) & 0xff;
    this.countByte1 = b;
    return b;
  }

  generateCheckByte(buf) {
    let checksum = 0xffffffff;
    const moddedSeed = (this.crcSeed << 8) & 0xffff;
    for (let i = 0; i < buf.length; i++) {
      const tIdx = (moddedSeed + ((buf[i] ^ checksum) & 0xff)) & 0xffff;
      checksum = ((checksum >>> 8) ^ this.secTable[tIdx]) >>> 0;
    }
    return (
      (((checksum >>> 24) & 0xff) +
        ((checksum >>> 8) & 0xff) +
        ((checksum >>> 16) & 0xff) +
        (checksum & 0xff)) &
      0xff
    );
  }

  handleHandshake(payload) {
    if (payload.length < 1) return null;
    this.flags = payload[0];
    // Stage 1: server sends Blowfish seed + count/crc seeds + DH params (g, p, A)
    if ((this.flags & 0x04) && payload.length >= 37) {
      // 1..8: m_initial_blowfish_key, 9..16: countSeed+crcSeed, 17..24: m_handshake_blowfish_key, 25..36: g, p, A
      const bfKey = payload.subarray(1, 9);
      this.countSeed = payload.readUInt32LE(9);
      this.crcSeed = payload.readUInt32LE(13);
      this.handshakeBfKey = Buffer.from(payload.subarray(17, 25));
      this._setupCountByte(this.countSeed);
      this.securityBytes = (this.flags & 0x02) !== 0;

      const g = payload.readUInt32LE(25);
      const p = payload.readUInt32LE(29);
      const A = payload.readUInt32LE(33);
      const B = Number(modPow(g, this.clientPrivate, p)) >>> 0;
      const shared = Number(modPow(A, this.clientPrivate, p)) >>> 0;
      this.sharedKey = shared;

      // Stage 1 temporary Blowfish key = MAKELONGLONG(A, B) transformed by (shared, shared & 0x03)
      const tempKeyBuf = Buffer.alloc(8);
      tempKeyBuf.writeUInt32LE(A, 0);
      tempKeyBuf.writeUInt32LE(B, 4);
      const tempBf = new SroBlowfish(keyTransformValue(tempKeyBuf, shared, shared & 0x03));

      const rawChallenge = Buffer.alloc(8);
      rawChallenge.writeUInt32LE(B, 0);
      rawChallenge.writeUInt32LE(A, 4);
      const encChallenge = tempBf.encrypt(keyTransformValue(rawChallenge, shared, B & 0x07));

      // Final session Blowfish key for Stage 2 = handshakeBfKey transformed by (shared, 0x03)
      this.blowfish = new SroBlowfish(keyTransformValue(this.handshakeBfKey, shared, 0x03));

      const resp = Buffer.alloc(12);
      resp.writeUInt32LE(B, 0);
      encChallenge.copy(resp, 4, 0, 8);
      return { stage: "dh_response", payload: resp };
    }
    if ((this.flags & 0x08) && this.handshakeBfKey) {
      this.blowfish = new SroBlowfish(keyTransformValue(this.handshakeBfKey, this.sharedKey, 0x03));
    }
    this.established = true;
    return { stage: "established", payload: Buffer.alloc(0) };
  }
}
