import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../render/palette.ts';

function normalize(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo.clone();
  out.deleteAttribute('uv');
  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  return out;
}

function mergeParts(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = geos.map(normalize);
  const merged = mergeGeometries(norm, false);
  for (const g of norm) g.dispose();
  for (const g of geos) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge P-47 proxy geometry');
  }
  return merged;
}

function createColoredPart(
  geo: THREE.BufferGeometry,
  hex: number,
): THREE.BufferGeometry {
  const out = normalize(geo);
  geo.dispose();
  const count = out.attributes.position!.count;
  const col = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

export function createP47Proxy(): THREE.Group {
  // Aircraft local forward = -Z, up = +Y, starboard = +X (matches Godot & J8 invariant).
  const root = new THREE.Group();
  root.name = 'p47_proxy';

  const oliveParts: THREE.BufferGeometry[] = [];
  const darkParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];

  // Fuselage main body (chunky P-47 "Jug" profile)
  const frontBody = new THREE.CylinderGeometry(0.84, 0.92, 4.2, 8);
  frontBody.rotateX(Math.PI / 2);
  frontBody.scale(0.92, 1.12, 1);
  frontBody.translate(0, 0.15, -1.65);
  oliveParts.push(frontBody);

  const rearBody = new THREE.CylinderGeometry(0.92, 0.34, 4.8, 8);
  rearBody.rotateX(Math.PI / 2);
  rearBody.scale(0.9, 1.08, 1);
  rearBody.translate(0, 0.1, 2.85);
  oliveParts.push(rearBody);

  // Dorsal spine behind bubble canopy
  const spine = new THREE.BoxGeometry(0.56, 0.5, 3.3);
  spine.translate(0, 0.72, 2.1);
  oliveParts.push(spine);

  // Elliptical tapered wings (left & right with slight dihedral)
  for (const side of [-1, 1]) {
    const innerWing = new THREE.BoxGeometry(2.8, 0.24, 2.25);
    innerWing.rotateZ(side * 0.06);
    innerWing.translate(side * 2.0, -0.22, -1.25);
    oliveParts.push(innerWing);

    const outerWing = new THREE.BoxGeometry(3.1, 0.17, 1.55);
    outerWing.rotateY(side * -0.1);
    outerWing.rotateZ(side * 0.07);
    outerWing.translate(side * 4.65, -0.02, -0.95);
    oliveParts.push(outerWing);

    const wingTip = new THREE.BoxGeometry(0.7, 0.13, 1.0);
    wingTip.rotateZ(side * 0.07);
    wingTip.translate(side * 6.3, 0.1, -0.75);
    oliveParts.push(wingTip);

    // 4x .50-cal machine gun barrels per wing
    for (let g = 0; g < 4; g += 1) {
      const barrel = new THREE.CylinderGeometry(0.035, 0.035, 0.85, 5);
      barrel.rotateX(Math.PI / 2);
      barrel.translate(side * (2.6 + g * 0.34), -0.14 + g * 0.02, -2.55 + g * 0.06);
      darkParts.push(barrel);
    }

    // Main landing gear struts and wheels (resting at y = -1.5 matching wheelHeight = 1.5)
    const strut = new THREE.CylinderGeometry(0.06, 0.06, 1.35, 5);
    strut.translate(side * 2.1, -0.82, -1.65);
    darkParts.push(strut);

    const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 8);
    wheel.rotateZ(Math.PI / 2);
    wheel.translate(side * 2.15, -1.16, -1.65);
    darkParts.push(wheel);

    // Simplified wing roundel bar + disc on upper wing
    const bar = new THREE.BoxGeometry(1.5, 0.02, 0.32);
    bar.rotateZ(side * 0.07);
    bar.translate(side * 4.5, 0.1, -0.95);
    accentParts.push(createColoredPart(bar, PALETTE.roundelWhite));

    const roundelDisc = new THREE.CylinderGeometry(0.46, 0.46, 0.03, 10);
    roundelDisc.rotateZ(side * 0.07);
    roundelDisc.translate(side * 4.5, 0.11, -0.95);
    accentParts.push(createColoredPart(roundelDisc, PALETTE.roundelBlue));
  }

  // Horizontal tailplane
  const hTail = new THREE.BoxGeometry(4.3, 0.13, 1.15);
  hTail.translate(0, 0.34, 4.75);
  oliveParts.push(hTail);

  // Tailwheel
  const tailWheel = new THREE.CylinderGeometry(0.18, 0.18, 0.14, 6);
  tailWheel.rotateZ(Math.PI / 2);
  tailWheel.translate(0, -0.62, 4.7);
  darkParts.push(tailWheel);

  // Vertical tail fin with Brazilian green/yellow/blue rudder accent
  const finBase = new THREE.BoxGeometry(0.16, 1.75, 1.15);
  finBase.translate(0, 1.15, 4.35);
  oliveParts.push(finBase);

  const rudderGreen = new THREE.BoxGeometry(0.17, 1.65, 0.24);
  rudderGreen.translate(0, 1.15, 5.02);
  accentParts.push(createColoredPart(rudderGreen, PALETTE.rudderGreen));

  const rudderYellow = new THREE.BoxGeometry(0.17, 1.6, 0.24);
  rudderYellow.translate(0, 1.13, 5.26);
  accentParts.push(createColoredPart(rudderYellow, PALETTE.rudderYellow));

  const rudderBlue = new THREE.BoxGeometry(0.17, 1.48, 0.2);
  rudderBlue.translate(0, 1.08, 5.48);
  accentParts.push(createColoredPart(rudderBlue, PALETTE.rudderBlue));

  // Engine front recess
  const engineFace = new THREE.CylinderGeometry(0.72, 0.72, 0.25, 10);
  engineFace.rotateX(Math.PI / 2);
  engineFace.translate(0, 0.15, -4.18);
  darkParts.push(engineFace);

  const oliveMat = new THREE.MeshStandardMaterial({
    color: PALETTE.p47Fuselage,
    roughness: 0.84,
    metalness: 0.08,
    flatShading: true,
  });
  const oliveMesh = new THREE.Mesh(mergeParts(oliveParts), oliveMat);
  oliveMesh.castShadow = true;
  oliveMesh.receiveShadow = true;

  // High-visibility yellow engine cowl ring
  const cowlGeo = new THREE.CylinderGeometry(0.84, 0.88, 0.82, 10);
  cowlGeo.rotateX(Math.PI / 2);
  cowlGeo.scale(0.94, 1.1, 1);
  cowlGeo.translate(0, 0.15, -3.98);
  const cowlMat = new THREE.MeshStandardMaterial({
    color: PALETTE.p47Cowl,
    roughness: 0.8,
    metalness: 0.05,
    flatShading: true,
  });
  const cowlMesh = new THREE.Mesh(cowlGeo, cowlMat);
  cowlMesh.castShadow = true;
  cowlMesh.receiveShadow = true;

  const darkMat = new THREE.MeshStandardMaterial({
    color: PALETTE.p47DarkMetal,
    roughness: 0.72,
    metalness: 0.3,
    flatShading: true,
  });
  const darkMesh = new THREE.Mesh(mergeParts(darkParts), darkMat);
  darkMesh.castShadow = true;

  const accentMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.05,
    flatShading: true,
  });
  const accentMesh = new THREE.Mesh(mergeParts(accentParts), accentMat);
  accentMesh.castShadow = true;

  // Bubble canopy
  const canopyGeo = new THREE.SphereGeometry(0.56, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
  canopyGeo.scale(0.88, 1.0, 2.25);
  canopyGeo.translate(0, 0.94, 0.15);
  const canopyMat = new THREE.MeshStandardMaterial({
    color: PALETTE.p47Canopy,
    roughness: 0.25,
    metalness: 0.35,
    flatShading: true,
  });
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.castShadow = true;

  // Spinning propeller hub + 4 blades + translucent motion-blur disc
  const propGroup = new THREE.Group();
  propGroup.name = 'propeller';
  propGroup.position.set(0, 0.15, -4.46);

  const bladeParts: THREE.BufferGeometry[] = [];
  const spinner = new THREE.ConeGeometry(0.24, 0.55, 7);
  spinner.rotateX(-Math.PI / 2);
  spinner.translate(0, 0, -0.18);
  bladeParts.push(spinner);

  for (let b = 0; b < 4; b += 1) {
    const blade = new THREE.BoxGeometry(0.18, 1.65, 0.05);
    blade.translate(0, 0.88, 0);
    blade.rotateZ((b * Math.PI) / 2);
    bladeParts.push(blade);
  }
  const bladesMesh = new THREE.Mesh(mergeParts(bladeParts), darkMat);
  propGroup.add(bladesMesh);

  const blurDiscGeo = new THREE.CircleGeometry(1.75, 20);
  const blurDiscMat = new THREE.MeshBasicMaterial({
    color: 0x262420,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const blurDisc = new THREE.Mesh(blurDiscGeo, blurDiscMat);
  blurDisc.position.set(0, 0, -0.04);
  propGroup.add(blurDisc);

  root.add(oliveMesh, cowlMesh, darkMesh, accentMesh, canopyMesh, propGroup);
  return root;
}
