# التحليل الكامل والهندسة العكسية لملفات لعبة Silkroad Online (`vSRO 1.188`)

- **تاريخ التحليل:** `2026-12-28`
- **مسار المشروع:** `E:\SilkroadServer\SilkroadServer`
- **إجمالي ملفات الأرشيفات (`PK2`):** **`86,657` ملف** (`3,713.4 MB` غير مضغوط)

---

## 1. خريطة أرشيفات اللعبة الخمسة (`PK2 Inventory`)

جميع الأرشيفات تستخدم توقيع `JoyMax File Manager!` وتشفير **`Joymax Blowfish`**.

| الأرشيف | عدد الملفات | الحجم غير المضغوط | الدور الرئيسي | أبرز المجلدات العليا |
| :--- | ---: | ---: | :--- | :--- |
| **`Data.pk2`** | `49,467` | `2,027.6 MB` | المجسمات، الخامات، الهياكل، الأنيميشن، الـ NavMesh، الأصوات | `prim` (`38,610`)، `res` (`5,554`)، `navmesh` (`5,063`)، `shader` (`73`)، `compound` (`68`)، `water` (`30`)، `dungeon` (`22`) |
| **`Media.pk2`** | `19,499` | `669.1 MB` | الواجهات، الأيقونات، جداول البيانات النصية، إعدادات الاتصال | `interface` (`7,785`)، `minimap` (`4,482`)، `icon` (`4,067`)، `minimap_d` (`2,120`)، `icon64` (`425`)، `resinfo` (`247`)، `server_dep` (`161`)، `res_ui` (`42`) |
| **`Map.pk2`** | `14,354` | `883.0 MB` | التضاريس، توزيع المجسمات، الـ Terrain Tiles، الـ Skybox | `tile2d` (`639`) + مجلدات المناطق حسب `Z` (`0`..`107`+) |
| **`Particles.pk2`** | `3,292` | `76.4 MB` | تأثيرات المهارات والوحوش والقتال والـ Hit Effects | `textures` (`867`)، `skill` (`706`)، `monster` (`630`)، `system` (`275`)، `meshes` (`233`)، `dun` (`168`)، `map` (`139`)، `animations` (`104`) |
| **`Music.pk2`** | `45` | `57.3 MB` | الموسيقى الخلفية للمدن والخرائط | ملفات `Ogg Vorbis (.ogg)` مباشرة في الجذر |

---

## 2. قاموس صيغ الملفات الثنائية (`Binary Formats & Magic Headers`)

تم استخراج التوقيع الثنائي (`Magic Header`) لكل صيغة مباشرة من الملفات الفعلية:

### أ. النماذج والشخصيات والأنيميشن (`Data.pk2` & `Particles.pk2`)
| الامتداد | العدد (Data / Particles) | Magic Header | الوصف ودوره في الهندسة العكسية | حالة المحلّل في `asset-pipeline/` |
| :--- | ---: | :--- | :--- | :--- |
| **`.bsr`** | `5,563` / `0` | `JMXVRES 0109` | ملف تعريف المورد (Resource): يربط الـ `.bms` والـ `.bmt` والـ `.bsk` والـ `.ban` والصوت والتأثيرات | محلَّل (`parse_bsr`) ✅ |
| **`.bms`** | `16,853` / `233` | `JMXVBMS 0110` | الشبكة ثلاثية الأبعاد (Vertices, Normals, UVs, Triangles, Bone weights) | محلَّل جزئياً (`parse_bms` — باقي أوزان العظام للـ Skinning) |
| **`.bmt`** | `3,133` / `0` | `JMXVBMT 0102` | تعريف المواد (Materials) ومسارات صور `.ddj` وخصائص الإضاءة | محلَّل (`parse_bmt`) ✅ |
| **`.bsk`** | `810` / `1` | `JMXVBSK 0101` | الهيكل العظمي (Skeleton hierarchy, Bind matrices, Parent indices) | **مطلوب في Phase 3** |
| **`.ban`** | `3,564` / `102` | `JMXVBAN 0102` | حركات الأنيميشن (Keyframes: Position + Quaternion Rotation لكل عظمة) | **مطلوب في Phase 3** |
| **`.cpd`** | `70` / `0` | `JMXVCPD 0101` | كائنات مركّبة (Compound objects مثل مجمعات الأبراج والـ Dungeons) | **مطلوب لاحقاً** |
| **`.dof`** | `21` / `0` | `JMXVDOF 0101` | خرائط الـ Dungeon الداخلية (مثل `jinsi_floor01.dof`) | **مطلوب لاحقاً** |
| **`.efp`** | `0` / `2,086` | `JMXVEFF 0011` | أنظمة الجسيمات والمؤثرات البصرية للمهارات والضربات | **مطلوب لمرحلة القتال** |
| **`.ddj`** | `12,163` / `868` + `18,908` (Media) + `724` (Map) | `JMXVDDJ 1000` | غلاف `Joymax` حول صور **`DDS`** (`20` بايت ترويسة + بيانات `DDS`) | محلَّل (`ddj_to_png_bytes`) ✅ |

### ب. الخرائط والتضاريس والملاحة (`Map.pk2` & `Data.pk2`)
| الامتداد | العدد | Magic Header | الوصف | الحالة |
| :--- | ---: | :--- | :--- | :--- |
| **`.m`** | `3,442` | `JMXVMAPM1000` | ارتفاعات التضاريس (`97×97` لكل منطقة، `7` بايت لكل رأس) | محلَّل (`parse_map_m`) ✅ |
| **`.t`** | `3,432` | `JMXVMAPT1001` | خرائط توزيع الـ Terrain Textures (`tile2d/*.ddj`) | **مطلوب لتلوين الأرض الحقيقي** |
| **`.o` / `.o2`** | `3,442` / `3,300` | `JMXVMAPO1000` / `1001` | قائمة المجسمات الثابتة في كل منطقة (Object ID + `x, y, z` + زاوية الدوران + Region ID) | **الأولوية التالية (مباني وأسوار Jangan)** |
| **`.nvm`** | `5,040` | `JMXVNVM 1000` | شبكة الملاحة والتصادم (`NavMesh`: الأسطح القابلة للمشي والجدران) | **مطلوب لمنع اختراق الجدران** |
| **`object.ifo`** | `1` (داخل `Data.pk2/navmesh/`) | `JMXVOBJI1000` | فهرس نصي يربط **`2,767` ID** بمسار ملف `.bsr` للمباني والأشجار والأسوار | جاهز للقراءة النصية ✅ |
| **`.mfo`** | `2` / `1` | `JMXVMFO 1000` | خريطة المناطق المفعلة في العالم (`mapinfo.mfo`) | **مطلوب لاحقاً** |
| **`.ifo`** (Map) | `7` | `JMXVCAMR1002` | إعدادات الكاميرا/المؤثرات للخرائط (`config.ifo`) | اختياري |
| **`.dat`** (navmesh) | `18` | `01 09 9f 37...` | بيانات ملاحة الـ AI (`ainavdata_*.dat` مثل `ainavdata_32769.dat`) | للخادم/الملاحة المتقدمة |

### ج. الصوت والشادرز والواجهات
- **الموسيقى (`Music.pk2`):** `45` ملف `Ogg Vorbis (.ogg)` جاهزة للتشغيل المباشر في المتصفح بدون تحويل.
- **المؤثرات الصوتية (`Data.pk2`):** `2,159` ملف `RIFF WAVE (.wav)`.
- **الشادرز (`Data.pk2/shader/` + `Particles.pk2/shader/`):** شادرز DirectX 9 قديمة (`vs.1.1` / `.psh` / `.vsh` / `.c`). في الويب نعيد بناءها كـ **GLSL / WGSL** عبر `Babylon.js PBR`.
- **الواجهات (`Media.pk2/res_ui/`):** `42` ملف **`.2dt`** ثنائي يحتوي أسماء كلاسات الواجهة (`CNIF...`) مع `7,785` خامة `.ddj` في `interface/` و `4,067` أيقونة في `icon/`.

---

## 3. طبقة البيانات والإعدادات (`Media.pk2`)

### ملفات الجذر الحرجة
- **`DIVISIONINFO.TXT`** (`27 B`):
  - `ContentID`: `0x16` (`22`)
  - Division: `DIV01`
  - Host: `127.0.0.1`
- **`GATEPORT.TXT`** (`8 B`): المنفذ `15779` (`GatewayServer`).
- **`Type.txt`** (`73 B`): `Language = "English"`, `Country = "Vietnam"`, `GameType = "Silkroad_TestIn"`.
- **`SV.T`** (`1,024 B`): نسخة العميل المشفّرة (`8` بايت ترويسة + بصمة الإصدار).

### جداول النصوص والبيانات (`server_dep/silkroad/textdata/` — `155` ملف)
جميعها بترميز **`UTF-16 LE` مع `BOM` (`FF FE`)** مفصولة بـ `Tab` (`\t`)، وتُطابق جداول `SRO_VT_SHARD`:
- **العناصر:** `itemdata_5000.txt` (`2,822` سطر)، `itemdata_10000.txt`، `itemdata_15000.txt`، `itemdata_30000.txt`
- **المهارات والمؤثرات:** `skilldata_5000..35000.txt` ونسخ `*enc.txt` المشفّرة + `skilleffect.txt` (`3.5 MB`)
- **الشخصيات والوحوش والـ NPCs:** `characterdata_10000.txt`، `characterdata_20000.txt`، `characterdata_25000.txt`
- **النصوص والترجمة:** `textdata_object.txt` (`12.1 MB`)، `textdata_equip&skill.txt` (`9.2 MB`)، `textuisystem.txt` (`5.6 MB`)، `textzonename.txt`، `texthelp.txt`
- **المهام (Quests):** `textquest_otherstring.txt` (`34.8 MB`)، `textquest_queststring.txt` (`33.3 MB`)، `textquest_speech&name.txt` (`5.7 MB`)

---

## 4. طبقة السيرفر والسكربتات والملفات التنفيذية (`PE`)

### السكربتات (`01_ServerFiles/VSRO_TestIn/Script/VIETNAM/*.sct`)
جميع ملفات `.sct` الخمسة (`define.sct`, `Event.sct`, `EventList.sct`, `Quest.sct`, `QuestList.sct`) هي **Lua 5.1 Compiled Bytecode**:
- التوقيع: **`1B 4C 75 61 51 00 01 04 04 04 08 00`** (`\x1bLuaQ`)
- المواصفات: Little-Endian، `int = 4 bytes`، `size_t = 4 bytes`، `Instruction = 4 bytes`، `lua_Number = 8 bytes (double)`.
- يمكن فك ترجمتها (Decompile) مباشرة بأي أداة Lua 5.1 قياسية لاستخراج منطق المهام والأحداث.

### الملفات التنفيذية (`PE32 x86`)
| الملف | المعمارية | تاريخ البناء | الحجم | ملاحظة |
| :--- | :--- | :--- | ---: | :--- |
| `silkroad.exe` | x86 | `2007-11-16` | `0.74 MB` | سليم |
| `SilkroadLauncher.exe` | x86 | `2043-03-27` (timestamp معدّل) | `1.88 MB` | سليم |
| `GlobalManager.exe` | x86 | `2011-01-24` | `1.35 MB` | سليم |
| `SR_ShardManager.exe` | x86 | `2011-08-08` | `4.35 MB` | سليم |
| `SR_GameServer.exe` | x86 | `2011-08-08` | `8.51 MB` | سليم |
| `DownloadServer.exe` | x86 | `2008-11-06` | `0.82 MB` | سليم |
| `FarmManager.exe` | x86 | `2007-06-07` | `0.82 MB` | سليم |
| `MachineManager.exe` | x86 | `2008-11-06` | `0.82 MB` | سليم |
| `SMC.exe` | x86 | `2008-11-06` | `0.68 MB` | سليم |
| `sro_client.exe` | — | — | `10.95 MB` | **⚠️ تم حظر القراءة (`Errno 22`) — غالباً Windows Defender** |
| `GatewayServer.exe` | — | — | `0.98 MB` | **⚠️ تم حظر القراءة (`Errno 22`) — غالباً Windows Defender** |
| `AgentServer.exe` | — | — | `0.89 MB` | **⚠️ تم حظر القراءة (`Errno 22`) — غالباً Windows Defender** |

---

## 5. خطة الهندسة العكسية العملية بالترتيب (لتشغيل اللعبة كاملة في الويب)

بدل محاولة تحليل كل `86,657` ملف دفعة واحدة، دي الأولوية التقنية الدقيقة حسب الأثر المباشر:

1. **مباني وأسوار `Jangan` (`.o2` + `object.ifo`):** فك تنسيق `JMXVMAPO1001` لاستخراج مواقع وتدوير كل مبنى/سور/شجرة في مناطق `Jangan` وتحويل الـ `.bsr` المقابلة لـ `.glb`.
2. **تلوين الأرض الحقيقي (`.t` + `tile2d/*.ddj`):** قراءة `JMXVMAPT1001` لتطبيق خامات العشب والطرق والحجر الحقيقية بدل اللون الموحد.
3. **الهيكل العظمي والأنيميشن (`.bsk` + `.ban` + Bone weights في `.bms`):** تصدير الشخصيات والوحوش كـ Skinned glTF مع حركات (`stand`, `walk`, `run`, `attack`, `die`).
4. **شبكة الملاحة والتصادم (`.nvm`):** قراءة `JMXVNVM 1000` لتقييد حركة اللاعب داخل المسارات القابلة للمشي.
5. **بروتوكول الشبكة (`Web Gateway`):** استخدام مواصفات/مكتبة `vSRO 1.188` قياسية (Security Blowfish + Handshake `0x5000`/`0x9000` + Login `0x6102` + Char Select `0x7007` + Movement `0x7021`).
6. **قراءة جداول `Media.pk2`:** تحويل `itemdata_*`, `skilldata_*`, `characterdata_*`, `textdata_*` إلى JSON منظم للواجهة والـ Backend.

---

## 6. تحديثات التحقق الفعلي (منجز)

- **`.o2` (`JMXVMAPO1001`) + `object.ifo` (`JMXVOBJI1000`):** محلَّل بدقة `100%` (EOF متطابق بايت-ببايت) عبر [extract_jangan_objects.py](file:///E:/SilkroadServer/SilkroadServer/web/asset-pipeline/extract_jangan_objects.py): `12B magic + 144 buckets × (uint16 count + count × 30B)`. تم استخراج `176` موديل / `1,429` مجسم في `Jangan`.
- **`.bms` (`JMXVBMS 0110`):** تم تصحيح `name`/`material_name` offset إلى **`72`** و `vertex stride` لمباني الـ `Lightmap` إلى **`52` بايت** (محاذاة 4-byte) داخل [sro_formats.py](file:///E:/SilkroadServer/SilkroadServer/web/asset-pipeline/sro_formats.py).
- **`.m` (`JMXVMAPM1000`) + `tile2d.ifo` (`JMXV2DTI1001`):** تم التحقق من `block header = 6 bytes` + `7 bytes/vertex` (`<f height`, `<H texId`, `B scale`) عبر [bake_jangan_terrain.py](file:///E:/SilkroadServer/SilkroadServer/web/asset-pipeline/bake_jangan_terrain.py).
- **`.bsk` (`JMXVBSK 0101`):** مثال `stoneghost.bsk` (`4,957 B`): `offset 12 = uint32 bone_count (36)` → لكل عظمة: `uint8 type`, `uint32 name_len`, `name` (`"Bip01"`...) + Bind Transform.
- **`.ban` (`JMXVBAN 0102`):** مثال `stoneghost_stand01.ban` (`27,343 B`): `offset 20 = name_len (18)`, `"stoneghost_stand01"`, `duration_ms = 2666`, `fps = 30`, `bone_count = 27` + مصفوفة أزمنة Keyframes (`0, 133, 266, 333, 400... ms`).
- **`.t` (`JMXVMAPT1001`):** آخر **`131,072` بايت** هي **`512×512 DXT1 Lightmap/ShadowMap`** أصلية من Joymax (تم دمجها مباشرة مع خامات `2048×2048` في `bake_jangan_terrain.py`).
- **`.nvm` (`JMXVNVM 1000`):** `12B magic + uint16 entryCount × (30B + extra) + cells + globalEdges (27B) + internalEdges (23B)`. تم استخراج `771` حد تصادم عبر [extract_jangan_nvm.py](file:///E:/SilkroadServer/SilkroadServer/web/asset-pipeline/extract_jangan_nvm.py).
- **`.efp` (`JMXVEFF 0011`):** مثال `skill/china/spear_pierce_shoot_a.efp` (`3,738 B`): `12B magic + uint32 flags + nameLen + name ("hit_1_pierce") + emitter components ("NormalTimeLife", "StaticEmit")`.
- **مسارات الهيكل والأنيميشن المستخرجة:**
  - `chinaman_warrior.bsr`: `prim/skel/char/europe/europeman_skel.bsk` (`spear_stand.ban`, `spear_walk_fighter.ban`, `spear_run_fighter.ban`, `skill_ch_spear_pierce_a.ban`)
  - `stoneghost.bsr`: `prim/skel/mob/china/stoneghost.bsk` (`stoneghost_stand01.ban`, `stoneghost_walk.ban`, `stoneghost_run.ban`, `stoneghost_attack01.ban`)
