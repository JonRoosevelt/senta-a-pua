// Campaign catalog ported verbatim from scripts/game_manager.gd (pilots, Mission 1 copy).

export const PILOTS: ReadonlyArray<string> = [
  'Ten. Rui Moreira Lima',
  'Cap. Joel Miranda',
  'Ten. Alberto Torres',
  'Ten. Danilo Moura',
  'Cap. Newton Lagares',
  'Ten. Josino Maia',
];

export interface MissionObjectiveDef {
  id: string;
  label: string;
  type: string;
  target: number;
}

export interface MissionDef {
  id: string;
  title: string;
  subtitle: string;
  briefing: string;
  objectives: ReadonlyArray<MissionObjectiveDef>;
  designObjectives: {
    primary: ReadonlyArray<string>;
    secondary: ReadonlyArray<string>;
    optional: ReadonlyArray<string>;
  };
  enemyFighters: number;
  enemyTowers: number;
  checkpointDeaths: number;
}

export const MISSION_ID_PIAVE = 'piave';

export const MISSIONS: ReadonlyArray<MissionDef> = [
  {
    id: MISSION_ID_PIAVE,
    title: 'Missão 1: Batismo de Fogo',
    subtitle: 'Novembro de 1944 — Rio Piave, Vêneto',
    briefing:
      'Recém-chegados à Itália, o 1º GAvCa recebe sua primeira missão de combate real. Uma ponte ferroviária vital sobre o Rio Piave está sendo usada pelos alemães para mover suprimentos à Linha Gótica. O comando aliado ordena sua destruição imediata.\n\nA ponte é defendida por artilharia antiaérea e caças inimigos patrulham a área. A neblina matinal do outono italiano pode dificultar a visibilidade — use-a a seu favor.\n\nLembre-se: esta é a primeira impressão do Brasil na guerra aérea. Senta a Pua!',
    objectives: [
      {
        id: 'pillar_1',
        label: 'Destruir pilar norte da ponte',
        type: 'bridge_pillar',
        target: 1,
      },
    ],
    designObjectives: {
      primary: [
        'Decolar',
        'Localizar a ponte',
        'Tornar a ponte inoperante',
        'Retornar em segurança',
      ],
      secondary: [
        'Neutralizar posições Flak',
        'Destruir a locomotiva',
        'Destruir vagões',
        'Destruir caminhões de suprimentos',
      ],
      optional: ['Abater aeronaves inimigas', 'Sofrer poucos danos', 'Concluir rapidamente'],
    },
    enemyFighters: 2,
    enemyTowers: 3,
    checkpointDeaths: 3,
  },
];

export const DEBRIEF_RESULT_TEXT =
  'A ferrovia foi inutilizada. O avanço logístico alemão foi atrasado.';

export function findMissionIndex(missionId: string): number {
  for (let i = 0; i < MISSIONS.length; i += 1) {
    if (MISSIONS[i]!.id === missionId) return i;
  }
  return -1;
}

export function getMissionDef(index: number): MissionDef | null {
  return MISSIONS[index] ?? null;
}
