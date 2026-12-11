import * as THREE from 'three';
import { numberMaterial } from './numberAtlas.js';

// Humanoid mech built from code: a joint hierarchy (hips → spine → chest → neck → head,
// shoulders → upper arm → forearm → hand, hips → thigh → shin → foot) with armor meshes
// attached to the joints. About 6.5 heads tall, 2.25 m.
//
// Limb bones follow the IK convention in ik.js: local -Y runs along the bone,
// local +Z points to where the middle joint bends.

export const DIM = Object.freeze({
  thigh: 0.52,
  shin: 0.5,
  ankleHeight: 0.09,
  hipWidth: 0.14,
  pelvisHeight: 1.1, // standing height of the hips joint (knees slightly bent)
  upperArm: 0.34,
  forearm: 0.32,
  shoulderX: 0.31,
  shoulderY: 0.27,
  spine: 0.13,
  chest: 0.3,
  neck: 0.34,
  footSpacing: 0.15,
});

// ---------------------------------------------------------------------------
// Shared geometry & materials (never disposed)
// ---------------------------------------------------------------------------
const hexagon = (r, depth) => new THREE.CylinderGeometry(r, r, depth, 6).rotateX(Math.PI / 2).rotateZ(Math.PI / 6);
const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 4, 10);

const GEO = {
  pelvis: new THREE.BoxGeometry(0.36, 0.2, 0.24),
  abdomen: capsule(0.12, 0.1),
  chest: new THREE.CylinderGeometry(0.29, 0.2, 0.44, 8).scale(1, 1, 0.62),
  chestPlate: new THREE.BoxGeometry(0.3, 0.2, 0.04),
  accentStrip: new THREE.BoxGeometry(0.2, 0.025, 0.02),
  neck: new THREE.CylinderGeometry(0.055, 0.065, 0.12, 8),
  helmet: new THREE.SphereGeometry(0.15, 18, 14).scale(1, 1.12, 1.06),
  visor: new THREE.BoxGeometry(0.22, 0.055, 0.06),
  antenna: new THREE.CylinderGeometry(0.012, 0.012, 0.16, 6),
  pauldron: new THREE.SphereGeometry(0.13, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
  upperArm: capsule(0.065, 0.22),
  forearm: capsule(0.058, 0.2),
  forearmGuard: new THREE.BoxGeometry(0.13, 0.22, 0.13),
  hand: new THREE.BoxGeometry(0.08, 0.11, 0.06),
  thigh: capsule(0.09, 0.34),
  shin: capsule(0.072, 0.34),
  shinGuard: new THREE.BoxGeometry(0.13, 0.3, 0.06),
  kneePad: new THREE.SphereGeometry(0.075, 10, 8),
  foot: new THREE.BoxGeometry(0.13, 0.08, 0.27),
  shield: hexagon(0.36, 0.05),
  shieldFace: new THREE.CircleGeometry(0.27, 6).rotateZ(Math.PI / 6),
  shieldRim: new THREE.RingGeometry(0.29, 0.33, 6).rotateZ(Math.PI / 6),
  badge: hexagon(0.2, 0.04),
  badgeFace: new THREE.CircleGeometry(0.16, 6).rotateZ(Math.PI / 6),
  badgeRim: new THREE.RingGeometry(0.165, 0.2, 6).rotateZ(Math.PI / 6),
  hitShield: new THREE.BoxGeometry(0.86, 0.86, 0.3),
  hitBadge: new THREE.BoxGeometry(0.48, 0.48, 0.3),
};

const armor = (color, emissive) =>
  new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0.5, roughness: 0.32, metalness: 0.7 });

const MAT = {
  joint: new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.55, metalness: 0.75 }),
  plate: new THREE.MeshStandardMaterial({ color: 0x232c3d, roughness: 0.35, metalness: 0.85 }),
  hitbox: new THREE.MeshBasicMaterial({ visible: false }),
  variants: {
    cyan: {
      armor: armor(0x1ee6c8, 0x0a6e60),
      accent: new THREE.MeshBasicMaterial({ color: 0x00ffdd }),
      rim: new THREE.MeshBasicMaterial({ color: 0x00ffdd, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
      visor: 0x66fff0,
      accentHex: 0x00ffdd,
    },
    crimson: {
      armor: armor(0x8a1424, 0x3b050b),
      accent: new THREE.MeshBasicMaterial({ color: 0xff2a55 }),
      rim: new THREE.MeshBasicMaterial({ color: 0xff4d6d, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
      visor: 0xffd0d8,
      accentHex: 0xff2a55,
    },
  },
};

function joint(name, parent, x = 0, y = 0, z = 0) {
  const j = new THREE.Object3D();
  j.name = name;
  j.position.set(x, y, z);
  parent.add(j);
  return j;
}

function mesh(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/**
 * Builds one robot.
 * @param {{equationTexture: THREE.Texture, options: number[], variant: 'cyan'|'crimson'}} spec
 *        options[0] → shield, options[1] → left shoulder, options[2] → right shoulder
 */
export function createRobotModel({ equationTexture, options, variant }) {
  const V = MAT.variants[variant];
  const root = new THREE.Group(); // stands on the floor, faces +Z
  const owned = []; // per-robot resources to dispose

  // --- Skeleton ---
  const hips = joint('hips', root, 0, DIM.pelvisHeight, 0);
  const spine = joint('spine', hips, 0, DIM.spine, 0);
  const chest = joint('chest', spine, 0, DIM.chest, 0);
  const neck = joint('neck', chest, 0, DIM.neck, 0);
  const head = joint('head', neck, 0, 0.1, 0);

  const limb = (side) => {
    const s = side === 'L' ? -1 : 1;
    const shoulder = joint(`shoulder${side}`, chest, s * DIM.shoulderX, DIM.shoulderY, 0);
    const upperArm = joint(`upperArm${side}`, shoulder);
    const forearm = joint(`forearm${side}`, upperArm, 0, -DIM.upperArm, 0);
    const hand = joint(`hand${side}`, forearm, 0, -DIM.forearm, 0);
    const thigh = joint(`thigh${side}`, hips, s * DIM.hipWidth, -0.05, 0);
    const shin = joint(`shin${side}`, thigh, 0, -DIM.thigh, 0);
    const foot = joint(`foot${side}`, shin, 0, -DIM.shin, 0);
    return { shoulder, upperArm, forearm, hand, thigh, shin, foot, s };
  };
  const L = limb('L');
  const R = limb('R');

  // --- Meshes ---
  mesh(GEO.pelvis, MAT.joint, hips, 0, -0.02, 0);
  mesh(GEO.abdomen, MAT.joint, spine, 0, 0.1, 0);
  mesh(GEO.chest, V.armor, chest, 0, 0.12, 0);
  mesh(GEO.chestPlate, MAT.plate, chest, 0, 0.12, 0.13);
  mesh(GEO.accentStrip, V.accent, chest, 0, 0.07, 0.155);
  mesh(GEO.neck, MAT.joint, neck, 0, -0.06, 0);
  mesh(GEO.helmet, V.armor, head, 0, 0.13, 0);
  const visorMat = new THREE.MeshBasicMaterial({ color: V.visor, transparent: true });
  owned.push(visorMat);
  mesh(GEO.visor, visorMat, head, 0, 0.14, 0.135);
  for (const s of [-1, 1]) {
    const a = mesh(GEO.antenna, MAT.joint, head, s * 0.15, 0.2, -0.02);
    a.rotation.z = s * -0.35;
  }

  for (const P of [L, R]) {
    const pd = mesh(GEO.pauldron, V.armor, P.shoulder, P.s * 0.03, 0.02, 0);
    pd.rotation.z = P.s * -0.35;
    mesh(GEO.upperArm, MAT.joint, P.upperArm, 0, -DIM.upperArm / 2, 0);
    mesh(GEO.forearm, MAT.joint, P.forearm, 0, -DIM.forearm / 2, 0);
    mesh(GEO.forearmGuard, V.armor, P.forearm, 0, -DIM.forearm * 0.45, -0.01);
    mesh(GEO.hand, MAT.joint, P.hand, 0, -0.04, 0);
    mesh(GEO.thigh, V.armor, P.thigh, 0, -DIM.thigh / 2, 0);
    mesh(GEO.shin, MAT.joint, P.shin, 0, -DIM.shin / 2, 0);
    mesh(GEO.shinGuard, V.armor, P.shin, 0, -DIM.shin * 0.45, 0.07);
    mesh(GEO.kneePad, MAT.plate, P.shin, 0, -0.01, 0.06);
    // foot: ankle joint is ankleHeight above the sole; toes point +Z
    mesh(GEO.foot, MAT.plate, P.foot, 0, -DIM.ankleHeight + 0.04, 0.05);
  }

  // --- Equation board (always faces the camera) ---
  const eqMat = new THREE.SpriteMaterial({ map: equationTexture, depthWrite: false });
  owned.push(eqMat);
  const equation = new THREE.Sprite(eqMat);
  equation.scale.set(1.9, 0.48, 1);
  equation.position.set(0, 2.78, 0);
  root.add(equation);

  // --- Answer carriers: shield (largest) + two shoulder badges ---
  // They are children of the root and placed every frame by the animator, so they
  // follow the shield arm / shoulders but always face where the chest faces.
  const carrier = (kind, value) => {
    const g = new THREE.Group();
    const big = kind === 'shield';
    mesh(big ? GEO.shield : GEO.badge, MAT.plate, g);
    const face = mesh(big ? GEO.shieldFace : GEO.badgeFace, numberMaterial(value), g, 0, 0, big ? 0.03 : 0.025);
    face.renderOrder = 2;
    const back = mesh(big ? GEO.shieldFace : GEO.badgeFace, numberMaterial(value), g, 0, 0, big ? -0.03 : -0.025);
    back.rotation.y = Math.PI; // readable from behind as well
    back.renderOrder = 2;
    mesh(big ? GEO.shieldRim : GEO.badgeRim, V.rim, g, 0, 0, big ? 0.031 : 0.026);
    const hit = mesh(big ? GEO.hitShield : GEO.hitBadge, MAT.hitbox, g);
    hit.userData = { value, kind };
    root.add(g);
    return { group: g, hitbox: hit, value, kind, pulse: 0 };
  };
  const carriers = [carrier('shield', options[0]), carrier('badgeL', options[1]), carrier('badgeR', options[2])];

  return {
    root,
    joints: { hips, spine, chest, neck, head, L, R },
    carriers,
    equation,
    visorMat,
    accentHex: V.accentHex,
    owned,
    dispose() {
      for (const o of owned) {
        o.map?.dispose();
        o.dispose();
      }
      owned.length = 0;
    },
  };
}
