import { AbstractMesh, PBRMaterial, ShadowGenerator, TransformNode, Vector3 } from "@babylonjs/core";

export interface WeaponAttachmentConfig {
  boneName: string;
  positionOffset: [number, number, number];
  rotationEuler: [number, number, number];
  metallic: number;
  roughness: number;
}

export const CHINESE_SPEAR_ATTACHMENT: WeaponAttachmentConfig = {
  boneName: "Bip01 R HandMid",
  positionOffset: [0.0, 0.0, 0.0],
  rotationEuler: [-Math.PI / 2, 0, -Math.PI / 2],
  metallic: 0.65,
  roughness: 0.3,
};

export const WEAPON_ATTACHMENTS: Record<string, WeaponAttachmentConfig> = {
  ch_spear: CHINESE_SPEAR_ATTACHMENT,
  ch_sword: {
    boneName: "Bip01 R HandMid",
    positionOffset: [0.0, 0.0, 0.0],
    rotationEuler: [Math.PI / 2, Math.PI, Math.PI / 2],
    metallic: 0.72,
    roughness: 0.28,
  },
  ch_tblade: {
    boneName: "Bip01 R HandMid",
    positionOffset: [0.0, 0.0, 0.0],
    rotationEuler: [Math.PI / 2, Math.PI, Math.PI / 2],
    metallic: 0.7,
    roughness: 0.3,
  },
};

/**
 * Attaches an imported weapon mesh hierarchy to a named skeleton bone TransformNode.
 * Returns true if the target bone was found and attached, false otherwise.
 */
export function attachWeaponToBone(
  weaponMeshes: AbstractMesh[],
  characterNodes: TransformNode[],
  config: WeaponAttachmentConfig,
  shadowGen?: ShadowGenerator
): boolean {
  const handNode = characterNodes.find((n) => n.name === config.boneName);
  if (!handNode) {
    console.warn(`[WeaponAttachment] Bone '${config.boneName}' not found on character skeleton.`);
    return false;
  }

  const weaponRoot = weaponMeshes[0];
  if (!weaponRoot) {
    return false;
  }

  weaponRoot.parent = handNode;
  weaponRoot.position = new Vector3(...config.positionOffset);
  weaponRoot.rotationQuaternion = null;
  weaponRoot.rotation = new Vector3(...config.rotationEuler);

  for (const m of weaponMeshes) {
    if (m.getTotalVertices() > 0) {
      shadowGen?.addShadowCaster(m, false);
      if (m.material instanceof PBRMaterial) {
        m.material.metallic = config.metallic;
        m.material.roughness = config.roughness;
      }
    }
  }
  return true;
}
