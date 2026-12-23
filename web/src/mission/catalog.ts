export const PILOTS: ReadonlyArray<string> = [
  'Ten. Rui Moreira Lima',
  'Cap. Joel Miranda',
  'Ten. Alberto Torres',
  'Ten. Danilo Moura',
  'Cap. Newton Lagares',
  'Ten. Josino Maia',
];

export type ChapterId = 'prologue' | 'suffolk' | 'piave' | 'segunda';

export const MISSION_ID_PROLOGUE = 'prologue';
export const MISSION_ID_SUFFOLK = 'suffolk';
export const MISSION_ID_PIAVE = 'piave';
export const MISSION_ID_SEGUNDA = 'segunda';
export const SEGUNDA_EXIT_OBJECTIVE = 'segunda_safe_exit';

export const CAMPAIGN_ORDER: ReadonlyArray<ChapterId> = [
  MISSION_ID_PROLOGUE,
  MISSION_ID_SUFFOLK,
  MISSION_ID_PIAVE,
  MISSION_ID_SEGUNDA,
];

/** Legacy v1 campaign.mission_index meaning for Piave saves: 0 active, 1 Piave completed. */
export const PIAVE_COMPLETED_MISSION_INDEX = 1;

export interface MissionObjectiveDef {
  id: string;
  label: string;
  type: string;
  target: number;
}

export interface MissionDef {
  id: ChapterId;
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

export function isChapterId(value: unknown): value is ChapterId {
  return CAMPAIGN_ORDER.some((id) => id === value);
}

export function nextChapterId(id: ChapterId): ChapterId | null {
  const idx = CAMPAIGN_ORDER.indexOf(id);
  if (idx < 0 || idx >= CAMPAIGN_ORDER.length - 1) return null;
  return CAMPAIGN_ORDER[idx + 1] ?? null;
}

export const MISSIONS: ReadonlyArray<MissionDef> = [
  {
    id: MISSION_ID_PROLOGUE,
    title: 'Prólogo: O Depósito de Suzzara',
    subtitle: 'Março de 1945 — Frente ao norte de Pádua',
    briefing:
      'Esquadrilha Amarela sobre a frente ao norte de Pádua. Depósitos camuflados de munição em Suzzara.\n\nSilencie a antiaérea do perímetro, desative os caminhões de apoio no pátio e bombardeie o hangar fortificado no centro do complexo. Saída rasa pelo vale a oeste.\n\nSenta a Pua!',
    objectives: [
      {
        id: 'prologue_approach',
        label: 'Aproximação ao vale de Suzzara',
        type: 'prologue_approach',
        target: 1,
      },
      {
        id: 'prologue_flak',
        label: 'Silenciar Flak do perímetro',
        type: 'prologue_flak',
        target: 2,
      },
      {
        id: 'prologue_trucks',
        label: 'Desativar caminhões de apoio',
        type: 'prologue_trucks',
        target: 2,
      },
      {
        id: 'prologue_hangar',
        label: 'Bombardear o depósito de munições',
        type: 'prologue_hangar',
        target: 1,
      },
    ],
    designObjectives: {
      primary: [
        'Aproximar-se do vale',
        'Silenciar a Flak do perímetro',
        'Desativar os caminhões de apoio',
        'Bombardear o depósito de munições',
      ],
      secondary: ['Destruir o terceiro caminhão', 'Concluir rapidamente'],
      optional: ['Sofrer poucos danos'],
    },
    enemyFighters: 0,
    enemyTowers: 2,
    checkpointDeaths: 3,
  },
  {
    id: MISSION_ID_SUFFOLK,
    title: 'Treinamento: Suffolk Field',
    subtitle: 'Agosto de 1944 — Long Island, Nova York',
    briefing:
      'Suffolk County Army Air Field, Westhampton Beach, Long Island. Nova inspeção médica, vacinas e apresentação ao 1º Grupo de Caça.\n\nPoucos P-47 disponíveis: uma hora no Thunderbolt para reconhecer potência, atitude e recuperação. Depois, portões costeiros, faixa de tiro e círculo de bombardeio.\n\nPrepare-se para seguir com o Grupo.',
    objectives: [
      { id: 'suffolk_takeoff', label: 'Decolar da pista', type: 'suffolk_takeoff', target: 1 },
      { id: 'suffolk_rings', label: 'Passar pelos quatro portões costeiros', type: 'suffolk_rings', target: 4 },
      { id: 'suffolk_gunnery', label: 'Destruir alvos na faixa de tiro', type: 'suffolk_gunnery', target: 3 },
      { id: 'suffolk_bomb', label: 'Bombardear o círculo quadriculado', type: 'suffolk_bomb', target: 1 },
      { id: 'suffolk_clearance', label: 'Atravessar o portão de liberação', type: 'suffolk_clearance', target: 1 },
    ],
    designObjectives: {
      primary: ['Decolar', 'Atravessar os quatro portões', 'Rajadas curtas na faixa de tiro', 'Bomba no alvo de bombardeio', 'Portão de liberação', 'Pousar e parar na pista'],
      secondary: ['Manter formação com o ala', 'Poupar munição'],
      optional: ['Voo estável no retorno'],
    },
    enemyFighters: 0,
    enemyTowers: 0,
    checkpointDeaths: 3,
  },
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
  {
    id: MISSION_ID_SEGUNDA,
    title: 'Missão 2: A Segunda Passagem',
    subtitle: '10 de dezembro de 1944 · Pisa, Itália',
    briefing: 'Reconheça a ferrovia entre Ostiglia e Verona. Interrompa o transporte militar inimigo e volte a Pisa.',
    objectives: [
      { id: SEGUNDA_EXIT_OBJECTIVE, label: 'Reconhecer o setor e voltar a Pisa', type: SEGUNDA_EXIT_OBJECTIVE, target: 1 },
    ],
    designObjectives: {
      primary: ['Reconhecer a ferrovia', 'Voltar a Pisa'],
      secondary: [],
      optional: [],
    },
    enemyFighters: 0,
    enemyTowers: 0,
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

export function getMissionDefById(id: string): MissionDef | null {
  for (const def of MISSIONS) {
    if (def.id === id) return def;
  }
  return null;
}
