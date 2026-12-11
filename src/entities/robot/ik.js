import * as THREE from 'three';

// Analytic two-bone IK (thigh–shin, upper arm–forearm).
//
// Convention used by every limb of the robot rig: a bone's local -Y axis points along
// the bone (from its joint toward the child joint), and its local +Z axis points to the
// side the middle joint bends toward (knee forward, elbow backward).

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();

/**
 * Where the middle joint goes.
 * @param {THREE.Vector3} root   world position of the first joint (hip / shoulder)
 * @param {THREE.Vector3} target world position the chain end should reach (ankle / wrist)
 * @param {number} l1 first bone length
 * @param {number} l2 second bone length
 * @param {THREE.Vector3} poleDir world direction the middle joint should bend toward
 * @param {THREE.Vector3} outMid  receives the middle joint position
 * @param {THREE.Vector3} outEnd  receives the reachable end position (target clamped to the chain's reach)
 */
export function solveTwoBone(root, target, l1, l2, poleDir, outMid, outEnd) {
  _dir.subVectors(target, root);
  let d = _dir.length();
  const minD = Math.abs(l1 - l2) + 1e-4;
  const maxD = l1 + l2 - 1e-4;
  if (d < 1e-6) _dir.set(0, -1, 0);
  else _dir.divideScalar(d);
  d = Math.min(Math.max(d, minD), maxD);

  // pole direction made perpendicular to the chain direction
  _pole.copy(poleDir).addScaledVector(_dir, -poleDir.dot(_dir));
  if (_pole.lengthSq() < 1e-8) _pole.set(0, 0, 1).addScaledVector(_dir, -_dir.z);
  _pole.normalize();

  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  outMid.copy(root).addScaledVector(_dir, a).addScaledVector(_pole, h);
  outEnd.copy(root).addScaledVector(_dir, d);
  return d;
}

/**
 * World rotation that points a bone's -Y along `along`, with +Z toward `bendDir`.
 */
export function boneQuaternion(along, bendDir, out) {
  _y.copy(along).normalize().negate();
  _z.copy(bendDir).addScaledVector(_y, -bendDir.dot(_y));
  if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1);
  _z.normalize();
  _x.crossVectors(_y, _z).normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}

/** Sets `obj`'s local rotation so that its world rotation equals `worldQ`. */
export function setWorldQuaternion(obj, worldQ) {
  obj.parent.getWorldQuaternion(_pq);
  obj.quaternion.copy(_pq.invert().multiply(worldQ));
}

/**
 * Poses a 2-bone chain (upper → lower, lower is a child of upper) so that its end
 * reaches `target`, bending toward `poleDir`. Updates world matrices of the chain.
 */
export function poseTwoBone(upper, lower, l1, l2, target, poleDir) {
  upper.parent.updateWorldMatrix(true, false);
  upper.getWorldPosition(_v1);
  solveTwoBone(_v1, target, l1, l2, poleDir, _mid, _v2);

  boneQuaternion(_dir.subVectors(_mid, _v1), poleDir, _q);
  setWorldQuaternion(upper, _q);
  upper.updateWorldMatrix(false, false);

  boneQuaternion(_dir.subVectors(_v2, _mid), poleDir, _q);
  setWorldQuaternion(lower, _q);
  lower.updateWorldMatrix(false, true);
}
