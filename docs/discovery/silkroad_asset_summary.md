# Silkroad Online vSRO 1.188 — Master Asset Discovery Summary (Phase 1E)

Generated: `2026-12-29 21:22:53`

## 1. Source PK2 Archives
| Archive | File Count | Notes |
|---|---|---|
| `Data.pk2` | 49,467 | Verified in `03_Client/VSRO_Client` |
| `Map.pk2` | 14,354 | Verified in `03_Client/VSRO_Client` |
| `Media.pk2` | 19,499 | Verified in `03_Client/VSRO_Client` |
| `Music.pk2` | 45 | Verified in `03_Client/VSRO_Client` |
| `Particles.pk2` | 3,292 | Verified in `03_Client/VSRO_Client` |
| `Sound.pk2` | 0 (Not separate) | Sound.pk2 is not present in VSRO_Client; SFX are stored in Data.pk2/prim/snd/ and BGM in Music.pk2 |

## 2. Discovery & Gap Counts
- **Total Discovered Manifest Entries**: `44,243`
- **World Regions (`_RefRegion`)**: `2455` (`2445` complete `.m+.o2+.nvm`, `10` incomplete/water/unused)
- **Dungeons & Special Areas**: `29` entries (regions `>= 32768` + `Data.pk2/res/dungeon/`)
- **Terrain `.m` Files**: `2462`
- **Building / Environment `.bsr` Models**: `1164` (`178` converted to GLB for Jangan)
- **Monsters / Uniques / NPCs**: `12627` monsters, `713` uniques, `321` NPCs (`7908` DB entries without matching PK2 `.bsr`)
- **Characters / Weapons / Equipment**: `56` char `.bsr`, `178` weapon `.bsr`, `1716` armor/equip `.bsr`
- **Skills & Particles**: `596` skill icons (`Media.pk2`), `3292` particle files (`Particles.pk2`), `31400` active skills in `_RefSkill`
- **Textures (`.ddj` in `Data.pk2`)**: `12,163`
- **Audio (`Music.pk2` + `Data.pk2/prim/snd/`)**: `2,204` (`4` extracted in web client)
- **Spawn Nest Groups (`Tab_RefNest`)**: `4,267`
- **Teleports (`_RefTeleport`)**: `199`