"""
Bake real Silkroad terrain textures for the 6 Jangan regions (X=167..169, Z=97..98)
by reading:
  - Map.pk2 / tile2d.ifo  (JMXV2DTI1001 -> tileId to tile2d/*.ddj)
  - Map.pk2 / {rz}/{rx}.m (JMXVMAPM1000 -> 97x97 grid of (u16 tex, f32 h, u8 brightness))
Outputs:
  - web/client/public/assets/terrain/terrain_{rx}_{rz}.png (1024x1024 RGB PNG per region)
"""

from __future__ import annotations

import io
import os
import re
import struct
from typing import Dict, List

from PIL import Image, ImageFilter

from pk2_reader import Pk2Archive
from sro_formats import ddj_to_png_bytes

PIPELINE_DIR = os.path.dirname(os.path.abspath(__file__))
WORKSPACE_ROOT = os.path.abspath(os.path.join(PIPELINE_DIR, "..", ".."))
MAP_PK2_PATH = os.path.join(WORKSPACE_ROOT, "03_Client", "VSRO_Client", "Map.pk2")
OUT_DIR = os.path.join(WORKSPACE_ROOT, "web", "client", "public", "assets", "terrain")

JANGAN_REGIONS = [(x, z) for z in (97, 98) for x in (167, 168, 169)]
CELL_PX = 24       # 96 * 24 = 2304 -> crisp 2048x2048
TILE_SIZE = 96     # higher-res tile2d texture sampling (4x4 cells per seamless repeat)
OUT_SIZE = 2048
BLOCK_BYTES = 2575


def parse_tile2d_ifo(data: bytes) -> Dict[int, str]:
    lines = data.decode("ascii", "ignore").splitlines()
    if not lines or not lines[0].startswith("JMXV2DTI"):
        raise ValueError("Invalid tile2d.ifo header")
    mapping: Dict[int, str] = {}
    for line in lines[2:]:
        m = re.match(r'\s*(\d+)\s+0x[0-9a-fA-F]+\s+"[^"]*"\s+"([^"]+)"', line)
        if m:
            mapping[int(m.group(1))] = m.group(2).replace("\\", "/").lower()
    return mapping


def read_m_tiles(data: bytes):
    tex_grid = [[0] * 97 for _ in range(97)]
    bri_grid = [[128] * 97 for _ in range(97)]
    off = 12
    for bz in range(6):
        for bx in range(6):
            # Verified JMXVMAPM1000 block header: 6 bytes (4B flags + 2B unk)
            # Each vertex: 7 bytes = <f height (0..3), <H texId (4..5), B scale/brightness (6)
            v_off = off + (bz * 6 + bx) * BLOCK_BYTES + 6
            for lz in range(17):
                for lx in range(17):
                    tex_raw = struct.unpack_from("<H", data, v_off + 4)[0]
                    bri = data[v_off + 6]
                    v_off += 7
                    gx = bx * 16 + lx
                    gz = bz * 16 + lz
                    tex_grid[gz][gx] = tex_raw & 0x03FF
                    bri_grid[gz][gx] = bri
    return tex_grid, bri_grid


def load_tile_img(pk2: Pk2Archive, filename: str, cache: Dict[str, Image.Image]) -> Image.Image:
    if filename in cache:
        return cache[filename]
    raw = pk2.read_file(f"tile2d/{filename}")
    if not raw:
        # Fallback sandy grass
        img = Image.new("RGB", (TILE_SIZE, TILE_SIZE), (150, 140, 110))
        cache[filename] = img
        return img
    try:
        png = ddj_to_png_bytes(raw)
        img = Image.open(io.BytesIO(png)).convert("RGB").resize((TILE_SIZE, TILE_SIZE), Image.Resampling.BILINEAR)
    except Exception:
        img = Image.new("RGB", (TILE_SIZE, TILE_SIZE), (150, 140, 110))
    cache[filename] = img
    return img


def decode_t_lightmap(t_bytes: bytes) -> Image.Image:
    """Decode JMXVMAPT1001 (.t) trailing 131,072-byte 512x512 DXT1 baked lightmap."""
    if not t_bytes or len(t_bytes) < 131072:
        return Image.new("RGB", (512, 512), (255, 255, 255))
    dxt = t_bytes[-131072:]
    hdr = bytearray(128)
    hdr[0:4] = b"DDS "
    struct.pack_into("<IIIIIII", hdr, 4, 124, 0x00081007, 512, 512, len(dxt), 0, 0)
    struct.pack_into("<II4s", hdr, 76, 32, 0x4, b"DXT1")
    struct.pack_into("<I", hdr, 108, 0x1000)
    return Image.open(io.BytesIO(bytes(hdr) + dxt)).convert("RGB")


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    with Pk2Archive(MAP_PK2_PATH) as pk2:
        tile_map = parse_tile2d_ifo(pk2.read_file("tile2d.ifo") or b"")
        print(f"Loaded {len(tile_map)} tile definitions from tile2d.ifo")
        img_cache: Dict[str, Image.Image] = {}

        for rx, rz in JANGAN_REGIONS:
            m_bytes = pk2.read_file(f"{rz}/{rx}.m")
            if not m_bytes:
                print(f"  [WARN] Missing {rz}/{rx}.m")
                continue
            tex_grid, bri_grid = read_m_tiles(m_bytes)
            used_ids = sorted({tex_grid[gz][gx] for gz in range(96) for gx in range(96)})
            print(f"Region ({rx},{rz}): {len(used_ids)} unique tile IDs (sample: {used_ids[:10]})")

            canvas = Image.new("RGB", (96 * CELL_PX, 96 * CELL_PX))
            for gz in range(96):
                for gx in range(96):
                    tid = tex_grid[gz][gx]
                    fname = tile_map.get(tid, "")
                    tile = load_tile_img(pk2, fname, img_cache) if fname else Image.new("RGB", (TILE_SIZE, TILE_SIZE), (150, 140, 110))
                    # Sample repeating patch from seamless tile texture
                    sx = (gx % 4) * CELL_PX
                    sy = (gz % 4) * CELL_PX
                    patch = tile.crop((sx, sy, sx + CELL_PX, sy + CELL_PX))
                    canvas.paste(patch, (gx * CELL_PX, gz * CELL_PX))

            # Crisp tile detail with subtle edge softening (4x sharper than 1024x1024)
            soft = canvas.filter(ImageFilter.GaussianBlur(radius=3))
            blended = Image.blend(canvas, soft, 0.22)
            blended = blended.point(lambda c: max(0, min(255, int(c * 1.16 + 8))))
            out_img = blended.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)

            # Multiply real Joymax baked DXT1 lightmap/shadow map from {rz}/{rx}.t!
            t_bytes = pk2.read_file(f"{rz}/{rx}.t")
            if t_bytes and len(t_bytes) >= 131072:
                lm = decode_t_lightmap(t_bytes).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
                lm = lm.filter(ImageFilter.GaussianBlur(radius=1.0)).resize((OUT_SIZE, OUT_SIZE), Image.Resampling.BILINEAR)
                from PIL import ImageChops
                out_img = ImageChops.multiply(out_img, lm)
                print(f"  + Applied real Joymax .t DXT1 lightmap for ({rx},{rz})")

            out_path = os.path.join(OUT_DIR, f"terrain_{rx}_{rz}.png")
            out_img.save(out_path, optimize=True)
            print(f"  -> Saved {out_path} ({os.path.getsize(out_path):,} bytes)")

    print(f"\nDone! Baked {len(JANGAN_REGIONS)} terrain textures using {len(img_cache)} unique tile2d textures.")


if __name__ == "__main__":
    main()
