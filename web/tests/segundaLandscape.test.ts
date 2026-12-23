import { Color, Mesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { createSegundaLandscape } from '../src/world/segundaLandscape.ts';

it('keeps winter fields and banks above ground and reserves blue water for the canal', () => {
  const landscape = createSegundaLandscape();
  const fields = landscape.getObjectByName('winter_fields') as Mesh;
  const banks = landscape.getObjectByName('segunda_banks_and_rail') as Mesh;
  for (const mesh of [fields, banks]) {
    const { position, normal } = mesh.geometry.attributes;
    let minHeight = Infinity;
    let minUp = Infinity;
    for (let i = 0; i < position!.count; i++) {
      minHeight = Math.min(minHeight, position!.getY(i));
      minUp = Math.min(minUp, normal!.getY(i));
    }
    expect(minHeight).toBe(0);
    expect(minUp).toBeGreaterThan(0.5);
  }
  const { position, color } = banks.geometry.attributes;
  const tint = new Color();
  const a = new Vector3();
  const b = new Vector3();
  let canal = 0;
  let ditches = 0;
  let longest = 0;
  for (let i = 0; i < position!.count; i += 6) {
    const hex = tint.fromBufferAttribute(color!, i).getHex();
    if (hex === 0x6f86a5) canal++;
    else if (hex === 0x777960) ditches++;
    else continue;
    a.fromBufferAttribute(position!, i);
    b.fromBufferAttribute(position!, i + 1);
    longest = Math.max(longest, a.distanceTo(b));
  }
  expect(canal).toBeGreaterThan(0);
  expect(ditches).toBeGreaterThan(0);
  expect(longest).toBeLessThan(400);
  const uv = fields.geometry.getAttribute('uv');
  const directions = new Set<number>();
  for (let i = 1; i < uv.count; i += 6) directions.add(uv.getX(i));
  expect(directions.size).toBe(2);
});
