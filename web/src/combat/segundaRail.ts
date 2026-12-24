export const segundaCanalX = (z: number) => -1100 + 135 * Math.sin(z / 240) + 52 * Math.cos(z / 104);

const BEND = {
  s: 380,
  x: -300,
  z: 0,
  radius: 1000,
  entryHeading: 52 * Math.PI / 180,
  turn: 72 * Math.PI / 180,
};

export const SEGUNDA_RAIL = {
  length: 2700,
  groundY: 0,
  railY: 0.9,
  poleStations: [496, 525, 625, 735],
  poleOffset: 7.5,
} as const;

export function segundaRailPoseAt(s: number) {
  const d = Math.max(0, Math.min(SEGUNDA_RAIL.length, s)) - BEND.s;
  const arc = Math.max(0, Math.min(BEND.radius * BEND.turn, d));
  const heading = BEND.entryHeading - arc / BEND.radius;
  const straight = d - arc;
  return {
    x: BEND.x + BEND.radius * (Math.cos(heading) - Math.cos(BEND.entryHeading)) + straight * Math.sin(heading),
    y: SEGUNDA_RAIL.railY,
    z: BEND.z - BEND.radius * (Math.sin(BEND.entryHeading) - Math.sin(heading)) - straight * Math.cos(heading),
    headingRad: Math.PI - heading,
  };
}

export const SEGUNDA_POLES = SEGUNDA_RAIL.poleStations.map((s) => {
  const rail = segundaRailPoseAt(s);
  return {
    s,
    x: rail.x + SEGUNDA_RAIL.poleOffset * Math.cos(rail.headingRad),
    y: SEGUNDA_RAIL.groundY,
    z: rail.z - SEGUNDA_RAIL.poleOffset * Math.sin(rail.headingRad),
    headingRad: rail.headingRad,
  };
});

export const SEGUNDA_WEST_RAIL = {
  startS: -120,
  endS: 2180,
  bendS: 800,
  radius: 1600,
  x: -2800,
  z: -350,
} as const;

export function segundaWestRailPoseAt(s: number): ReturnType<typeof segundaRailPoseAt> {
  const rail = SEGUNDA_WEST_RAIL;
  const station = Math.max(rail.startS, Math.min(rail.endS, s));
  const heading = Math.max(0, station - rail.bendS) / rail.radius;
  return {
    x: rail.x + rail.radius * (1 - Math.cos(heading)),
    y: SEGUNDA_RAIL.railY,
    z: rail.z - Math.min(station, rail.bendS) - rail.radius * Math.sin(heading),
    headingRad: Math.PI - heading,
  };
}
