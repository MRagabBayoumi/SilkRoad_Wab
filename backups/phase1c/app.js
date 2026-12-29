// Phase 3: Classic Silkroad WebGL2 Renderer + Character Controller + Terrain Splatting

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;

uniform mat4 uProj;
uniform mat4 uView;
uniform mat4 uModel;

out vec3 vNorm;
out vec2 vUv;
out vec3 vWorldPos;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNorm = mat3(uModel) * aNorm;
  vUv = aUv;
  gl_Position = uProj * uView * wp;
}`;

const FS_SRC = `#version 300 es
precision highp float;
in vec3 vNorm;
in vec2 vUv;
in vec3 vWorldPos;

uniform sampler2D uTex;
uniform int uMode; // 0=textured model, 1=terrain splat, 2=aura ring
uniform vec3 uBaseColor;
uniform vec3 uCamPos;
uniform float uTime;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  if (uMode == 2) {
    float r = length(vUv - 0.5) * 2.0;
    float ring = smoothstep(0.98, 0.82, r) * smoothstep(0.45, 0.78, r);
    float pulse = 0.75 + 0.25 * sin(uTime * 4.0);
    fragColor = vec4(1.0, 0.85, 0.25, ring * 0.75 * pulse);
    return;
  }

  vec3 n = normalize(vNorm);
  vec3 lightDir = normalize(vec3(0.45, 0.85, 0.35));
  float diff = max(dot(n, lightDir), 0.0);
  float hemi = 0.5 + 0.25 * n.y;

  vec3 albedo = uBaseColor;
  if (uMode == 0) {
    albedo = texture(uTex, vUv).rgb;
  } else if (uMode == 1) {
    // Classic Jangan golden dirt + green grass splatting
    float n1 = noise(vWorldPos.xz * 0.008);
    float n2 = noise(vWorldPos.xz * 0.045);
    float grain = noise(vWorldPos.xz * 0.35) * 0.14 - 0.07;
    vec3 sand = vec3(0.68, 0.50, 0.22) + grain;
    vec3 grass = vec3(0.24, 0.44, 0.17) + grain * 0.8;
    float grassMask = smoothstep(0.44, 0.66, n1 * 0.75 + n2 * 0.25);
    // Flatten slopes slightly toward rocky/sand
    grassMask *= smoothstep(0.75, 0.95, n.y);
    albedo = mix(sand, grass, grassMask);
  }

  vec3 lit = albedo * (hemi + diff * 0.7);
  float dist = length(uCamPos - vWorldPos);
  float fog = clamp((dist - 500.0) / 3200.0, 0.0, 0.85);
  vec3 horizonCol = vec3(0.62, 0.77, 0.87);
  fragColor = vec4(mix(lit, horizonCol, fog), 1.0);
}`;

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  let yx = zy * xz - zz * xy;
  let yy = zz * xx - zx * xz;
  let yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mat4Model(tx, ty, tz, yaw, s) {
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  return new Float32Array([
    c * s, 0, -sn * s, 0,
    0, s, 0, 0,
    sn * s, 0, c * s, 0,
    tx, ty, tz, 1,
  ]);
}

function projectToScreen(wx, wy, wz, proj, view, w, h) {
  const vx = view[0]*wx + view[4]*wy + view[8]*wz + view[12];
  const vy = view[1]*wx + view[5]*wy + view[9]*wz + view[13];
  const vz = view[2]*wx + view[6]*wy + view[10]*wz + view[14];
  const vw = view[3]*wx + view[7]*wy + view[11]*wz + view[15];
  const cx = proj[0]*vx + proj[4]*vy + proj[8]*vz + proj[12]*vw;
  const cy = proj[1]*vx + proj[5]*vy + proj[9]*vz + proj[13]*vw;
  const cw = proj[3]*vx + proj[7]*vy + proj[11]*vz + proj[15]*vw;
  if (cw <= 0.01) return null;
  return [(cx / cw * 0.5 + 0.5) * w, (1.0 - (cy / cw * 0.5 + 0.5)) * h];
}

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

async function loadGlb(gl, url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${url}`);
  const buf = await resp.arrayBuffer();
  const dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binView = new Uint8Array(buf, 20 + jsonLen + 8);

  const glTextures = [];
  if (gltf.images) {
    for (const imgDef of gltf.images) {
      const bv = gltf.bufferViews[imgDef.bufferView];
      const blob = new Blob([binView.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: imgDef.mimeType || "image/png" });
      const bmp = await createImageBitmap(blob);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      glTextures.push(tex);
    }
  }

  const drawables = [];
  for (const mesh of gltf.meshes || []) {
    for (const prim of mesh.primitives) {
      const accPos = gltf.accessors[prim.attributes.POSITION];
      const accNorm = gltf.accessors[prim.attributes.NORMAL];
      const accUv = gltf.accessors[prim.attributes.TEXCOORD_0];
      const accIdx = gltf.accessors[prim.indices];
      const getSlice = (acc) => {
        const bv = gltf.bufferViews[acc.bufferView];
        const s = (bv.byteOffset || 0) + (acc.byteOffset || 0);
        return binView.subarray(s, s + bv.byteLength);
      };
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const bindAttr = (loc, acc, size) => {
        const vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, getSlice(acc), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      bindAttr(0, accPos, 3);
      bindAttr(1, accNorm, 3);
      bindAttr(2, accUv, 2);
      const ebo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, getSlice(accIdx), gl.STATIC_DRAW);

      let tex = null;
      if (prim.material !== undefined && gltf.materials[prim.material]?.pbrMetallicRoughness?.baseColorTexture) {
        const texIdx = gltf.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index;
        const srcIdx = gltf.textures[texIdx]?.source;
        if (srcIdx !== undefined) tex = glTextures[srcIdx];
      }
      drawables.push({ vao, count: accIdx.count, idxType: accIdx.componentType, tex });
    }
  }
  return drawables;
}

function createQuadVao(gl, size) {
  const s = size * 0.5;
  const pos = new Float32Array([-s, 0.15, -s, s, 0.15, -s, -s, 0.15, s, s, 0.15, s]);
  const norm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const idx = new Uint16Array([0, 2, 1, 1, 2, 3]);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  for (const [loc, arr, sz] of [[0, pos, 3], [1, norm, 3], [2, uv, 2]]) {
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
  }
  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  return { vao, count: 6, idxType: gl.UNSIGNED_SHORT };
}

async function main() {
  const canvas = document.getElementById("renderCanvas");
  const loadingOverlay = document.getElementById("loadingOverlay");
  const loadingStatus = document.getElementById("loadingStatus");
  const nameplate = document.getElementById("playerNameplate");
  const coordsLabel = document.getElementById("coordsLabel");
  const minimapArrow = document.getElementById("minimapArrow");
  const fpsVal = document.getElementById("fpsVal");
  const dcVal = document.getElementById("dcVal");
  const invWin = document.getElementById("inventoryWin");

  // Populate inventory grid cells
  const invGrid = document.getElementById("invGrid");
  const sampleItems = ["Swd", "Pot", "HP", "MP", "Scr", "Gem", "Elx", "Ring"];
  for (let i = 0; i < 24; i++) {
    const cell = document.createElement("div");
    cell.className = "inv-cell";
    if (i < sampleItems.length) cell.textContent = sampleItems[i];
    invGrid.appendChild(cell);
  }
  document.getElementById("toggleInvBtn").onclick = () => invWin.classList.toggle("hidden");
  document.getElementById("closeInvBtn").onclick = () => invWin.classList.add("hidden");

  const gl = canvas.getContext("webgl2", { antialias: true });
  if (!gl) { loadingStatus.textContent = "WebGL2 unsupported"; return; }

  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VS_SRC));
  gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const uProj = gl.getUniformLocation(prog, "uProj");
  const uView = gl.getUniformLocation(prog, "uView");
  const uModel = gl.getUniformLocation(prog, "uModel");
  const uTex = gl.getUniformLocation(prog, "uTex");
  const uMode = gl.getUniformLocation(prog, "uMode");
  const uBaseColor = gl.getUniformLocation(prog, "uBaseColor");
  const uCamPos = gl.getUniformLocation(prog, "uCamPos");
  const uTime = gl.getUniformLocation(prog, "uTime");

  let heightmap = null;
  function getTerrainHeight(wx, wz) {
    if (!heightmap) return 0;
    const fx = (wx - heightmap.originX) / heightmap.cellSize;
    const fz = (wz - heightmap.originZ) / heightmap.cellSize;
    const ix = Math.max(0, Math.min(heightmap.nx - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(heightmap.nz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const h00 = heightmap.heights[iz * heightmap.nx + ix];
    const h10 = heightmap.heights[iz * heightmap.nx + ix + 1];
    const h01 = heightmap.heights[(iz + 1) * heightmap.nx + ix];
    const h11 = heightmap.heights[(iz + 1) * heightmap.nx + ix + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  let terrainDraw = [], warriorDraw = [], ghostDraw = [];
  const auraQuad = createQuadVao(gl, 24);

  const player = { x: 960, z: 960, y: 0, yaw: 0, targetX: null, targetZ: null, speed: 75 };
  const ghost = { x: 1030, z: 960, y: 0, yaw: 2.3 };

  try {
    loadingStatus.textContent = "Loading Jangan Heightmap & Terrain...";
    const hmResp = await fetch("/assets/jangan_heightmap.json");
    heightmap = await hmResp.json();
    player.y = getTerrainHeight(player.x, player.z);
    ghost.y = getTerrainHeight(ghost.x, ghost.z);

    terrainDraw = await loadGlb(gl, "/assets/jangan_terrain.glb");
    loadingStatus.textContent = "Loading Character & Stone Ghost...";
    warriorDraw = await loadGlb(gl, "/assets/chinaman_warrior.glb");
    ghostDraw = await loadGlb(gl, "/assets/stoneghost.glb");
    loadingOverlay.classList.add("hidden");
  } catch (e) {
    loadingStatus.textContent = `Error: ${e.message}`;
    console.error(e);
  }

  // Camera & Input (Phase 3 Controller)
  let camMode = "follow";
  let camYaw = 0.0, camPitch = 0.36, camRadius = 62;
  let dragging = false, downX = 0, downY = 0, moved = false;
  const keys = new Set();

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (k === "i") invWin.classList.toggle("hidden");
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));

  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("mousedown", (e) => {
    dragging = true; moved = false; downX = e.clientX; downY = e.clientY;
  });
  window.addEventListener("mouseup", (e) => {
    if (dragging && !moved && e.button === 0 && camMode === "follow") {
      // Click-to-move: raycast onto ground plane at player's approximate height
      const rect = canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
      const aspect = rect.width / Math.max(1, rect.height);
      const tanFov = Math.tan(Math.PI / 8);
      const eye = [
        player.x + camRadius * Math.cos(camPitch) * Math.sin(camYaw),
        player.y + 12 + camRadius * Math.sin(camPitch),
        player.z + camRadius * Math.cos(camPitch) * Math.cos(camYaw),
      ];
      const tgt = [player.x, player.y + 12, player.z];
      const fwd = [tgt[0] - eye[0], tgt[1] - eye[1], tgt[2] - eye[2]];
      const fl = Math.hypot(...fwd) || 1;
      fwd[0] /= fl; fwd[1] /= fl; fwd[2] /= fl;
      const right = [fwd[2], 0, -fwd[0]];
      const rl = Math.hypot(...right) || 1;
      right[0] /= rl; right[2] /= rl;
      const up = [
        right[1]*fwd[2] - right[2]*fwd[1],
        right[2]*fwd[0] - right[0]*fwd[2],
        right[0]*fwd[1] - right[1]*fwd[0],
      ];
      const dir = [
        fwd[0] + right[0] * ndcX * tanFov * aspect + up[0] * ndcY * tanFov,
        fwd[1] + right[1] * ndcX * tanFov * aspect + up[1] * ndcY * tanFov,
        fwd[2] + right[2] * ndcX * tanFov * aspect + up[2] * ndcY * tanFov,
      ];
      if (dir[1] < -0.02) {
        const t = (player.y - eye[1]) / dir[1];
        if (t > 0 && t < 1500) {
          player.targetX = Math.max(-1880, Math.min(3800, eye[0] + dir[0] * t));
          player.targetZ = Math.max(40, Math.min(3800, eye[2] + dir[2] * t));
        }
      }
    }
    dragging = false;
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (Math.hypot(dx, dy) > 4) moved = true;
    downX = e.clientX; downY = e.clientY;
    camYaw -= dx * 0.007;
    camPitch = Math.max(0.08, Math.min(1.4, camPitch + dy * 0.007));
  });
  canvas.addEventListener("wheel", (e) => {
    camRadius = Math.max(18, Math.min(2500, camRadius * (1 + Math.sign(e.deltaY) * 0.1)));
  }, { passive: true });

  document.querySelectorAll("[data-cam]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-cam]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      camMode = btn.dataset.cam;
      if (camMode === "follow") { camRadius = 62; camPitch = 0.36; }
      if (camMode === "aerial") { camRadius = 900; camPitch = 0.75; }
      if (camMode === "ghost") { camRadius = 55; camPitch = 0.35; }
    });
  });

  let lastTime = performance.now(), frames = 0, lastFpsTime = performance.now();
  function render(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // Movement update
    let mx = 0, mz = 0;
    const sinY = Math.sin(camYaw), cosY = Math.cos(camYaw);
    if (keys.has("w") || keys.has("arrowup")) { mx -= sinY; mz -= cosY; }
    if (keys.has("s") || keys.has("arrowdown")) { mx += sinY; mz += cosY; }
    if (keys.has("a") || keys.has("arrowleft")) { mx -= cosY; mz += sinY; }
    if (keys.has("d") || keys.has("arrowright")) { mx += cosY; mz -= sinY; }

    if (mx !== 0 || mz !== 0) {
      player.targetX = null; player.targetZ = null;
      const len = Math.hypot(mx, mz);
      player.x = Math.max(-1880, Math.min(3800, player.x + (mx / len) * player.speed * dt));
      player.z = Math.max(40, Math.min(3800, player.z + (mz / len) * player.speed * dt));
      player.yaw = Math.atan2(mx, mz);
    } else if (player.targetX !== null) {
      const dx = player.targetX - player.x, dz = player.targetZ - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 2.0) {
        player.targetX = null; player.targetZ = null;
      } else {
        player.x += (dx / dist) * player.speed * dt;
        player.z += (dz / dist) * player.speed * dt;
        player.yaw = Math.atan2(dx, dz);
      }
    }
    player.y = getTerrainHeight(player.x, player.z);
    ghost.y = getTerrainHeight(ghost.x, ghost.z);

    // Update coordinates & minimap
    const sroX = Math.round(5480 + player.x);
    const sroY = Math.round(-62 + player.z);
    coordsLabel.textContent = `X:${sroX} Y:${sroY}`;
    minimapArrow.style.transform = `translate(-50%, -50%) rotate(${(player.yaw * 180) / Math.PI}deg)`;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.42, 0.62, 0.78, 1.0); // Silkroad sky blue
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const tgt = camMode === "ghost"
      ? [ghost.x, ghost.y + 12, ghost.z]
      : [player.x, player.y + 12, player.z];
    const eye = [
      tgt[0] + camRadius * Math.cos(camPitch) * Math.sin(camYaw),
      tgt[1] + camRadius * Math.sin(camPitch),
      tgt[2] + camRadius * Math.cos(camPitch) * Math.cos(camYaw),
    ];

    const proj = mat4Perspective(Math.PI / 4, w / Math.max(1, h), 1, 12000);
    const view = mat4LookAt(eye, tgt, [0, 1, 0]);
    gl.uniformMatrix4fv(uProj, false, proj);
    gl.uniformMatrix4fv(uView, false, view);
    gl.uniform3fv(uCamPos, eye);
    gl.uniform1f(uTime, now * 0.001);

    let dc = 0;
    const drawList = (list, modelMat, mode) => {
      gl.uniformMatrix4fv(uModel, false, modelMat);
      gl.uniform1i(uMode, mode);
      for (const d of list) {
        gl.bindVertexArray(d.vao);
        if (d.tex && mode === 0) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, d.tex);
          gl.uniform1i(uTex, 0);
        }
        gl.drawElements(gl.TRIANGLES, d.count, d.idxType, 0);
        dc++;
      }
    };

    // 1. Terrain
    drawList(terrainDraw, mat4Model(0, 0, 0, 0, 1), 1);
    // 2. Warrior
    drawList(warriorDraw, mat4Model(player.x, player.y, player.z, player.yaw, 1), 0);
    // 3. Stone Ghost
    drawList(ghostDraw, mat4Model(ghost.x, ghost.y, ghost.z, ghost.yaw, 1), 0);

    // 4. Golden Aura Ring under player
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.uniformMatrix4fv(uModel, false, mat4Model(player.x, player.y + 0.3, player.z, 0, 1));
    gl.uniform1i(uMode, 2);
    gl.bindVertexArray(auraQuad.vao);
    gl.drawElements(gl.TRIANGLES, auraQuad.count, auraQuad.idxType, 0);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    dc++;

    // Update floating nameplate position
    const np = projectToScreen(player.x, player.y + 21, player.z, proj, view, canvas.clientWidth, canvas.clientHeight);
    if (np) {
      nameplate.style.display = "block";
      nameplate.style.left = `${np[0]}px`;
      nameplate.style.top = `${np[1]}px`;
    } else {
      nameplate.style.display = "none";
    }

    frames++;
    if (now - lastFpsTime >= 400) {
      fpsVal.textContent = String(Math.round((frames * 1000) / (now - lastFpsTime)));
      dcVal.textContent = String(dc);
      frames = 0;
      lastFpsTime = now;
    }
    requestAnimationFrame(render);
  }
  requestAnimationFrame(render);
}

main();
