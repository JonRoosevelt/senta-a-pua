# 🚀 Plano de Desenvolvimento - Senta a Pua!

Este documento estabelece as fases de desenvolvimento para evoluir o protótipo básico da Godot Engine em um game loop completo e imersivo, alinhado com a direção de arte low-poly de alto contraste e a campanha histórica do 1º GAvCa na Itália (1944-1945).

```mermaid
graph TD
    A["✅ Fase 0: Protótipo Básico"] --> B["✅ Fase 1: Combate & Efeitos"]
    A --> C["✅ Fase 2: HUD & Imersão"]
    A --> D["✅ Fase 3: Física & Pilotagem"]
    B --> E["✅ Protótipo Jogável Alfa"]
    C --> E
    D --> E
    E --> F["✅ Fase 4: Estrutura de Campanha"]
    F --> G["✅ Fase 5: Modelagem P-47"]
    G --> H["✅ Fase 6: Dogfights"]
    H --> I["✅ Fase 7: Arte Low-Poly - Vale do Pó"]
    I --> J["✅ Fase 8: Estrutura de Missões"]
    J --> K["✅ Fase 9: Assets Meshy AI"]
    K --> L["✅ Fase 10: Missão 1 — Ponte de Piave"]
    L --> M["✅ Fase 11: IA Boom & Zoom + Aim Assist"]
    M --> N["✅ Fase 12: Sistema de Objetivos & Checkpoints"]
    N --> O["✅ Fase 13: Horizonte & Cenário do Pó"]
    O --> P["🔄 Fase 14: Integração Final da Missão 1"]
    P -.-> P2["✅ Checkpoints & Save (Fase 14)"]
    P --> Q["⏳ Fase 15: Áudio & Polimento"]
    Q --> R["⏳ Fase 16: Build & Distribuição"]
```

---

## ✅ Fase 0: Protótipo Básico (Concluída)
*Criar o esqueleto jogável do projeto na Godot 4.*

- [x] Projeto Godot 4 configurado (Forward+ renderer)
- [x] Cena principal com chão, iluminação direcional e céu procedural (pôr do sol)
- [x] Voo arcade básico: pitch (cima/baixo), roll (esquerda/direita), velocidade constante
- [x] Controles de aviação: pitch invertido (puxar = sobe), roll direto (esquerda = inclina esquerda)
- [x] Sistema de tiro: 8 metralhadoras calibre .50 com convergência a 150m
- [x] Disparo contínuo ao segurar barra de espaço
- [x] Projéteis com colisão e auto-destruição após 3s

**Commit:** `e0c1dcc`

---

## ✅ Fase 1: Combate & Efeitos Visuais (Concluída)
*Tornar o mundo hostil e dar feedback visual para a destruição.*

- [x] **Torres Flak ativas:** disparam projéteis vermelhos contra o jogador dentro de 180m de alcance
- [x] **Explosões low-poly:** CPUParticles3D com cubos laranja/amarelo emissivos que se dispersam e caem com gravidade
- [x] **Sistema de vida:** P-47 com 100 HP, perde 20 por tiro inimigo
- [x] **Colisão com torres:** bater de raspão ou direto explode tanto a torre quanto o avião
- [x] **Reinício automático:** 1.5s de delay após explosão antes de recarregar a cena

**Commit:** `754630b`

---

## ✅ Fase 2: HUD & Interface (Concluída)
*Dar ao jogador informações de combate direto na tela.*

- [x] **Mira reticular (crosshair):** cruz verde neon desenhada via `_draw()` com ponto central
- [x] **Painel de status (HUD 2D):**
  - Integridade do P-47 (%)
  - Velocidade em MPH (escala ×7.5, ~150-480 MPH)
  - Altitude em pés (FT)
  - Nome do piloto ativo + contador de alvos destruídos
- [x] **Camera shake:** tremor leve ao atirar (recoil das .50), tremor forte ao levar dano

**Commit:** `15d0e08`

---

## ✅ Fase 3: Física & Pilotagem (Concluída)
*O P-47 Thunderbolt era um "tanque voador" de 7 toneladas. A pilotagem precisa transmitir esse peso.*

- [x] **Controle de aceleração (Throttle):** teclas W (acelerar) e S (desacelerar)
- [x] **Velocidade variável:** range de 20 a 65 m/s, afetando sustentação e agilidade
- [x] **Gravidade + Sustentação (Lift):** física simplificada — lift no eixo Y local, proporcional à velocidade
- [x] **Stall implícito:** desacelerar demais ou voar invertido → perda de altitude
- [x] **Rastros de vapor nas asas:** partículas brancas ativadas em curvas fechadas (roll/pitch > 70%)
- [x] **Hélice animada:** velocidade de rotação proporcional ao throttle

**Commit:** `d155908` (junto com Fases 4 e 5)

---

## ✅ Fase 4: Estrutura de Campanha (Concluída)
*Criar o fluxo completo do jogo com começo, meio e fim.*

- [x] **GameManager (AutoLoad):** singleton global gerenciando pilotos, pontuação e estado
- [x] **Permadeath de pilotos:** 6 pilotos históricos reais do 1º GAvCa:
  - Ten. Rui Moreira Lima
  - Cap. Joel Miranda
  - Ten. Alberto Torres
  - Ten. Danilo Moura
  - Cap. Newton Lagares
  - Ten. Josino Maia
- [x] **Progressão de pilotos:** cada crash → próximo piloto assume. Todos mortos → Game Over
- [x] **Menu principal:** tela com título, subtítulo histórico, botões "Decolar" e "Sair"
- [x] **Tela de Vitória:** Missão Cumprida com texto histórico sobre a campanha no Vale do Pó
- [x] **Tela de Game Over:** Fim da Campanha com opção de reorganizar esquadrão
- [x] **Condição de vitória:** todos os inimigos (torres + caças) destruídos

**Commit:** `d155908`

---

## ✅ Fase 5: Modelagem do P-47 Thunderbolt (Concluída)
*Substituir os blocos genéricos por um modelo low-poly detalhado do caça.*

- [x] **Fuselagem:** corpo principal verde-oliva (cor histórica da FAB)
- [x] **Cowl do motor:** amarelo vibrante (marca registrada das cores da FAB na Itália)
- [x] **Canopy:** vidro azul translúcido com transparência
- [x] **8 metralhadoras calibre .50:** montadas fisicamente na borda de ataque das asas
- [x] **Hélice:** mesh metálica que gira em tempo real proporcional ao throttle
- [x] **Empenagem:** leme vertical e profundor horizontal na cauda
- [x] **Câmera em terceira pessoa:** posicionada atrás e acima do avião

**Commit:** `d155908` (junto com Fases 3 e 4)

---

## ✅ Fase 6: Dogfights - Caças Inimigos (Concluída)
*Adicionar combate aéreo contra aeronaves inimigas com IA de perseguição.*

- [x] **Modelo de caça inimigo:** low-poly vermelho escuro com canopy avermelhado e hélice funcional
- [x] **IA de perseguição:** slerp-based smooth tracking, voa em direção ao jogador
- [x] **Lógica de disparo:** atira rajadas vermelhas quando alinhado (< 15°) e dentro de 140m
- [x] **Balanceamento:** turn_speed 1.4 vs 2.5 do jogador — possível despistar com manobras
- [x] **Dois caças inimigos** posicionados no ar em main.tscn
- [x] **Integração com GameManager:** contam como alvos para condição de vitória

**Commit:** `97a6b77`

---

## ✅ Fase 7: Arte Low-Poly - Vale do Pó (Concluída)
*Substituir os blocos genéricos do cenário por assets low-poly estilizados com iluminação adequada.*

- [x] **Scene Builder:** gerador procedural de geometria low-poly (`scene_builder.gd`)
- [x] **Terreno:** grid de placas facetadas simulando colinas do Vale do Pó
- [x] **Montanhas:** Alpes italianos em camadas geométricas com topo nevado
- [x] **Ciprestes:** árvores cônicas italianas (tronco + folhagem em camadas)
- [x] **Vilarejo italiano:** prédios com telhados terracota, igreja com torre sineira e cruz
- [x] **Ponte ferroviária + trem:** locomotiva a vapor alemã com 3 vagões de suprimentos
- [x] **Depósito de munição:** caixas empilhadas
- [x] **Torre Flak refinada:** base de concreto, cano angulado, escudo blindado
- [x] **Materiais corrigidos:** `SHADING_MODE_PER_PIXEL` substituiu `UNSHADED` (fim do visual Minecraft)
- [x] **Paleta de cores:** verde-oliva, terracota, concreto, tons de montanha com neve
- [x] **Explosões melhoradas:** sistema dual fogo + fumaça escura
- [x] **Fumaça persistente:** coluna de fumaça que permanece após destruição (`smoke_pillar.tscn`)
- [x] **Iluminação:** fog atmosférico, névoa aérea, sol alaranjado de pôr do sol

**Commit:** `ba1f215`, `af34b33`

---

## ✅ Fase 8: Estrutura de Missões (Concluída)
*Transformar o mapa único em uma campanha com missões baseadas em eventos históricos reais.*

- [x] **Sistema de fases/missões:** 5 cenas independentes com progressão sequencial
- [x] **Missão 1 - Patrulha:** voar sobre o Vale do Pó, eliminar 2 caças + 2 torres Flak
- [x] **Missão 2 - Interdição:** destruir ponte ferroviária + trem de suprimentos + 3 torres + 2 caças
- [x] **Missão 3 - Caça-bombardeio:** atacar depósito de munição + ninho de artilharia + 4 torres + 3 caças
- [x] **Missão 4 - Escolta:** proteger 3 bombardeiros B-25 de 4 caças inimigos
- [x] **Missão 5 - 22 de Abril de 1945:** ofensiva final — 5 torres + 4 caças + ponte + depósito
- [x] **Briefing pré-missão:** tela com título, subtítulo histórico, briefing narrativo e lista de objetivos
- [x] **Debriefing pós-missão:** tela de missão cumprida com pilotos perdidos e próximo destino
- [x] **Sistema de progressão:** Menu → Briefing → Missão → Missão Cumprida → Briefing (próx.) → ... → Vitória Final
- [x] **Assets específicos:** ninho de artilharia com sandbags, bombardeiro B-25 low-poly
- [x] **HUD expandido:** mostra nome da missão atual

**Commit:** `537db1a`

---

## ✅ Fase 9: Assets Meshy AI (Concluída)
*Substituir toda a geometria procedural por modelos 3D gerados por IA (Meshy), com texturas reais e silhuetas detalhadas.*

- [x] **P-47 Thunderbolt:** modelo GLB detalhado com texturas (`p47.glb`, `p47_player.tscn`)
- [x] **Bf 109 inimigo:** caça alemão com canopy e texturas (`bf109.glb`, `bf109_enemy.tscn`)
- [x] **Flak 88:** canhão antiaéreo alemão detalhado (`flak88.glb`, `flak88_enemy.tscn`)
- [x] **B-25 Mitchell:** bombardeiro aliado para missões de escolta (`b25.glb`)
- [x] **Cipreste italiano:** árvore cônica com folhagem texturizada (`cypress.glb`)
- [x] **Igreja italiana:** torre sineira com cruz e telhado terracota (`church.glb`)
- [x] **Prédio de vilarejo:** arquitetura rural italiana (`village_building.glb`)
- [x] **Casa de fazenda:** farmhouse rústica (`farmhouse.glb`, `farmhouse_scene.tscn`)
- [x] **Ponte ferroviária:** estrutura metálica detalhada (`railway_bridge.glb`, `bridge_segment.tscn`)
- [x] **Locomotiva a vapor:** trem alemão com texturas (`steam_train.glb`)
- [x] **Vagão de carga:** boxcar WWII (`boxcar.glb`)
- [x] **Trilhos ferroviários:** straight + curved track tiles (`rail_straight.glb`, `rail_curve.glb`)
- [x] **Depósito de munição:** ammo depot (`ammo_depot.glb`)
- [x] **Bunker:** fortificação defensiva (`bunker.glb`)
- [x] **Scripts adaptados:** `player_meshy.gd` e `enemy_meshy.gd` para usar modelos GLB

**Commit:** `b5c2733` (Piave terrain), assets em `assets/meshy/`

---

## ✅ Fase 10: Missão 1 — Batismo de Fogo: Ponte de Piave (Concluída)
*Primeira missão histórica real: destruir ponte ferroviária sobre o Rio Piave, cortando suprimentos alemães à Linha Gótica (Novembro de 1944).*

- [x] **Discovery document:** pesquisa histórica e direção visual (`docs/DISCOVERY_MISSAO1.md`)
- [x] **Paleta outonal:** céu azul pálido, campos dourados, neblina matinal, montanhas Dolomitas
- [x] **Rio Piave:** rio largo verde-acizentado com segmentos curvos
- [x] **Ponte ferroviária no centro:** alvo principal da missão com segmentos destruíveis
- [x] **Iterações de design:** 5 versões da cena (`mission_piave.tscn` a `mission_piave_v4.tscn` + `final`)
- [x] **Ambiente procedural por missão:** cada cena de missão gera seu próprio WorldEnvironment + terreno
- [x] **Shader customizado:** `mission_piave_final.gdshader` para efeitos visuais específicos
- [x] **Montanhas no chão:** correção de floating mountains (agora Y=0)

**Commits:** `c65aeaf`, `a85c923`, docs em `docs/DISCOVERY_MISSAO1.md`

---

## ✅ Fase 11: IA Boom & Zoom + Aim Assist (Concluída)
*IA de caças inimigos com táticas realistas de combate aéreo e assistência de mira para o jogador.*

- [x] **Boom & Zoom state machine:** CHASE → EXTEND → RETURN (`enemy_fighter.gd`)
  - CHASE: persegue e atira quando alinhado (< 15°)
  - EXTEND: ao chegar muito perto, foge em linha reta em alta velocidade (55 m/s) por 3.2s
  - RETURN: volta com curva ampla cinematográfica (turn_speed × 0.55) até re-adquirir o alvo
- [x] **Parâmetros exportados:** close_range, extend_duration, extend_speed, return_turn_factor, reacquire_dot
- [x] **Soft-lock aim assist:** cone de 14° / 220m que ajusta convergência dos projéteis para o alvo travado
- [x] **Bullet convergence dinâmica:** projéteis convergem no locked_target quando ativo, senão no ponto fixo a 150m
- [x] **Merge protection:** só ativa EXTEND após > 1.5s de CHASE (evita fugir prematuramente)

**Commits:** `ee3aa10`

---

## ✅ Fase 12: Sistema de Objetivos & Checkpoints (Concluída)
*GameManager refatorado com tracking granular de objetivos por missão e checkpoint system.*

- [x] **Objetivos por missão:** cada missão define `objectives[]` com id, label, type, target
- [x] **Tipos de objetivo:** `bridge_pillar`, `flak_tower`, `fighter`
- [x] **Progress tracking:** `objective_progress` (contagem atual) e `objectives_completed` (concluídos)
- [x] **Vitória condicional:** missão completa só quando TODOS os objetivos atingem seus targets
- [x] **bridge_segment.gd:** segmentos de ponte com HP, explosão, fumaça e report ao GameManager
- [x] **Checkpoint system:** 3 mortes permitidas por checkpoint antes de perder o piloto
- [x] `checkpoint_death()` / `reset_checkpoint_deaths()` / `save_checkpoint()`
- [x] **HUD de objetivos:** `objective_hud.gd` com progresso visual
- [x] **Mission 1 config:** 2 bridge pillars + 3 flak towers + 2 fighters, checkpoint_deaths=3

**Commit:** `ee3aa10` (junto com Fase 11)

---

## ✅ Fase 13: Horizonte & Cenário do Vale do Pó (Concluída)
*Sistema de horizonte em camadas, Terrain3D, natureza procedural e limite de missão.*

- [x] **Sistema de céu em camadas:** experimentos com panorama sphere, cylinder, flat plane — assentou em céu procedural + strips de horizonte
- [x] **Parallax layered horizon:** sistema de background com parallax (`hills.gd`, `skybox_cylinder.gd`)
- [x] **Terrain3D integration:** plugin habilitado, heightmap-based terrain (`piave-terrain.tscn`)
- [x] **Ground texture procedural:** `ground_texture.gd` gera textura tática do terreno
- [x] **Po Valley builder:** `po_valley_builder.gd` para construção procedural do cenário
- [x] **Alps background:** `alps.gd` para cadeia de montanhas ao fundo
- [x] **Scene builder assets:** `scene_builder_assets.gd` — factory de florestas, rochas, etc.
- [x] **Ultimate Nature Pack:** assets Quaternius completos importados (árvores, arbustos, rochas, grama — normal, autumn, dead, snow)
- [x] **Boundary guard:** `boundary_guard.gd` — mantém jogador dentro da área de missão (warning + crash após 5s)
- [x] **Ambiente refatorado:** `main_environment.gd` com fog, luz, sky procedural
- [x] **Componentes de ambiente:** `ground.tscn`, `mountain.tscn`, `river_segment.tscn`, `skysphere.tscn`
- [x] **Iluminação outonal quente:** warmer Po Valley lighting (`e50f087`)

**Commits:** `714b1fa` até `53215dc` (sky saga), `9f90a18`, `b5c2733`, `e50f087`, `553d945`

---

---

## 🔄 Fase 14: Missão 1 — Batismo de Fogo: Ponte do Piave (Em Andamento)
*Implementar a missão completa seguindo o design document em [`docs/MISSAO1_DESIGN.md`](./docs/MISSAO1_DESIGN.md).*

### Estado 1 — Decolagem 🔄
- [x] State machine da missão (`MissionState` enum)
- [x] Rádio HUD com fade in/out e fila de mensagens
- [x] Pista de decolagem procedural (800m, asfalto + marcações)
- [x] Física de solo: aceleração, atrito, constrain ao chão
- [x] Rotação de decolagem liberada a 35 m/s
- [x] Transição automática para voo a 42 m/s + nariz acima
- [x] Lift adaptativo (proporcional ao ângulo do nariz)
- [x] Crash grace timer (1s imunidade pós-decolagem)
- [x] Look sideways Q/E (±60°)
- [x] Cena limpa (6KB) — só Ground + Player + Luz + Céu
- [ ] **Tutorial HUD:** dicas de controle durante decolagem
- [ ] **Ambientação:** hangares, torre, vegetação ao redor da pista
- [ ] **Ajuste fino:** velocidades, física, sensação de peso

### Sistema de Estados, Checkpoints & Save ✅ (v1)
*Retomada de missão por checkpoint e salto de debug, sem duplicar lógica de transição, spawn ou objetivos.*

Documentação: [`docs/PLANO_CHECKPOINTS.md`](./docs/PLANO_CHECKPOINTS.md) (arquitetura e escopo) e [`docs/TASKS_CHECKPOINTS.md`](./docs/TASKS_CHECKPOINTS.md) (tasks CP-0.1 a CP-7.4).

- [x] **Fase 0 — Estabilização:** caminho da cena, início da missão/objetivos, remoção do WIP de `State`, prints e correção de `clear_generated`.
- [x] **Fase 1 — Registro de checkpoints:** `CheckpointDef` + `CheckpointRegistry` com ids estáveis, nomes pt-BR e ordem.
- [x] **Fase 2 — MissionFlow e spawn:** fluxo único de estados, injeção de dependências e `reset_for_spawn` no player.
- [x] **Fase 3 — Restore em memória/debug:** restauração de checkpoint e salto de debug sem persistir.
- [x] **Fases 4–7 — Persistência, autosave, UI e testes:** `SaveManager`, morte com 3 tentativas, seletor e roteiro manual.

> A v1 expõe 4 checkpoints habilitados (`takeoff`, `form_up`, `navigate`, `target_run`); `target_identified`, `attack_target`, `egress` e `return_to_base` ficam no backlog.

### Estados 2–8
- [ ] Ver design completo em `docs/MISSAO1_DESIGN.md`

**Design doc:** `docs/MISSAO1_DESIGN.md`

---

## ⏳ Fase 15: Áudio & Polimento (Futura)
*Adicionar camada sonora e refinar a experiência.*

- [ ] **Motor do P-47:** som radial do Pratt & Whitney R-2800 Double Wasp
- [ ] **Metralhadoras calibre .50:** som de disparo com cadência realista
- [ ] **Explosões e impactos:** sons de detonação e fragmentação
- [ ] **Artilharia antiaérea (Flak):** estouros no ar e zumbido de estilhaços
- [ ] **Música:** trilha sonora orquestral com tema brasileiro da época
- [ ] **Vozes dos pilotos:** chatter de rádio em português durante o combate
- [ ] **Menu com áudio:** som ambiente na tela de menu e transições
- [ ] **Opções de áudio:** controle de volume (master, SFX, música, vozes)

---

## ⏳ Fase 16: Build & Distribuição (Futura)
*Preparar o jogo para ser jogado por outras pessoas.*

- [ ] **Exportar para desktop:** Windows, macOS, Linux via Godot export templates
- [ ] **Ícone e splash screen:** branding do jogo com o avestruz "Senta a Pua!"
- [ ] **Configurações:** resolução, fullscreen, qualidade gráfica
- [ ] **Controles configuráveis:** teclado e suporte a gamepad/joystick
  - [x] Suporte USB ao GameSir G7 SE no Chrome em Pausa → Controles. Detecção automática pelo Gamepad API e reconexão USB após autorização. Referência: `87d7107`.
  - [x] Navegação com controle e alternância automática de entrada, diagrama de comandos em Configurações e esquemas de voo Clássico (padrão) e Arcade. Referência: `9d00174`.
- [ ] **Página no itch.io:** distribuição gratuita para a comunidade
- [ ] **README do projeto:** instruções de build, créditos, referências históricas
- [ ] **Testes de performance:** framerate estável em hardware modesto

---

## Versão para navegador (Three.js)

- [x] Prévia de 21/12/2026 aprovada para publicação. A campanha inclui o prólogo em Suzzara, o treinamento em Suffolk e a missão da Ponte do Piave. A prévia inclui os ajustes de horizonte em Suffolk, a indicação de bombardeio no celular e as três narrações revisadas.
- [x] Publicar e verificar a primeira versão para navegador. A PR #1 foi integrada em `44d1c67`.
- [x] Refinar as mecânicas compartilhadas entre Suzzara, Suffolk e Piave. Os três capítulos agora mostram uma tarefa por vez no HUD, exibem o progresso na pausa e ajustam as indicações ao controle em uso. O rádio preserva a fala em curso, e o aviso de som mudo fica oculto durante o voo por toque.
- [x] Polir a Ponte do Piave na versão para navegador. A prévia privada aprovada em 21/12/2026 inclui ajustes nas margens e na vegetação, no desenho do cenário e na orientação de bombardeio. O marcador da ponte permanece visível na aproximação.
- [x] Verificar a versão candidata do Piave (`de8f30b71b8bc25c7cb590f6e7e6a2b4cd846c03`). A rodada de QA passou 439 testes em 50 arquivos e gerou os builds de produção e QA. No Chromium, os testes por toque em 640 × 320 e 844 × 390 confirmaram a pausa, as legendas e a volta da tarefa após a fala. A campanha por toque chegou ao debriefing com impactos nos dois pilares. O commit corresponde aos 278 arquivos do manifesto congelado.
- [x] Publicar o polimento do Piave. A PR #2 foi integrada em `02bc4c6`. Os 15 arquivos verificados em produção coincidiram com a versão aprovada.
- [x] Adicionar A Segunda Passagem à campanha (`4f56e63`). A prévia protegida libera as quatro missões. Em produção, o jogador começa em Suzzara e desbloqueia as demais conforme avança.
- [x] Retomar o último checkpoint viável com a munição e as bombas daquele momento quando já não for possível cumprir os objetivos. A equipe verificou 20 cenários, incluindo 11 novas tentativas e duas retomadas pelo botão Continuar.
- [x] Usar os controles normais de voo no Brasil. A câmera fica para trás enquanto Ramos e Peixoto se afastam. A equipe verificou oito voos e ouviu as seis novas falas de Joel em dois retornos à Itália.
- [x] Reduzir a cintilação das faixas de Pisa, Suffolk e Piave. A equipe comparou 24 aproximações com pousos e arremetidas no Chromium, em telas de computador e celular emulado. As bordas ainda oscilam um pouco em Pisa e as faixas distantes ficam mais suaves na névoa do Piave.
- [x] Verificar a versão candidata com 730 testes, análise de tipos sem erros e builds de produção e QA.
- [x] Conferir os 161 arquivos públicos da campanha após a integração da PR #3 em `699b13e`.
- [x] Integrar a abertura ilustrada e a trilha sonora (`47f0f72`). O título e o menu compartilham seis pinturas. Com movimento reduzido, Pisa fica em tela. O choro começa ao abrir o menu. A música muda conforme a etapa da campanha.
- [x] Verificar os 378 arquivos da versão candidata. A análise de tipos e os 746 testes passaram. Os builds de produção, QA e prévia terminaram com avisos de tamanho dos pacotes. Os 18 cenários no Chromium incluíram toque simulado em 640 × 320 com margens de segurança. No conteúdo baixado da prévia protegida, os quatro capítulos e a opção Continuar com um save simulado do Piave chegaram ao voo.
- [x] Publicar a abertura e a trilha da PR #4 (`4584299`) e a revisão de Verona–Ostiglia. Em 24/12/2026, a equipe conferiu os 199 arquivos publicados e verificou que só Suzzara estava disponível no início de uma campanha.
- [x] Revisar a formação, a busca por Joel, as lembranças de Ramos e a volta a Pisa em A Segunda Passagem. Integrar o cenário de inverno e os ajustes de voo e iluminação da campanha.
- [x] Adicionar exercícios de voo e combate ao Gym de desenvolvimento e da prévia protegida. A versão de produção exclui os controles de treino.
- [x] Refazer o prólogo de Suzzara com luz da tarde, diário ilustrado e ordens narradas. O mapa destaca os alvos conforme o comandante fala. Os quatro capítulos usam o mesmo elenco, com a mesma voz de Ramos.
- [x] Verificar a versão local com análise de tipos, 875 testes em 81 arquivos e builds de produção e QA. Em 640 × 320 com margens de segurança, a instrução sobre o telhado ficou 20 px acima da dica de pausa.
- [x] Publicar Suzzara e as vozes da campanha (`9a52815`, `20125e6`). A equipe conferiu 187 arquivos em produção e 81 caminhos que retornaram 404.
- [x] Revisar Suffolk (`43e3932`). Os bosques acompanham as elevações e o capim varia entre as clareiras. O mapa mostra a aproximação em detalhe. Depois dos quatro portões de navegação, o piloto pratica tiro e bombardeio, recupera o avião do mergulho e cruza o portão de saída. Só então começa a aproximação direta. O piloto assume o avião alinhado a 300 m da pista, faz o arredondamento e reduz a potência após o toque. Quem arremete voa o circuito.
- [x] Conferir os pousos no Chromium com toque emulado em 640 × 320 e 844 × 390. Do último portão até a parada, os pousos de primeira levaram 22,45 s e 22,68 s. A equipe também completou uma arremetida e retomou a campanha no Piave. O filme aprovado de três minutos mostra os quatro portões, o tiro, o bombardeio e o pouso.
- [x] Verificar tipos, 919 testes em 82 arquivos e builds de produção e QA. O build normal de produção exclui 62 arquivos antigos pelo caminho completo. A conferência independente confirmou os 189 arquivos locais e as 11 referências de voz. As ferramentas de treino ficam fora da versão pública.
- [x] Conferir Suffolk em produção (`37b4fd0`). A equipe confirmou os hashes SHA-256 de 183 arquivos, verificou os cabeçalhos de seis faixas de áudio com requisições HEAD e confirmou que 96 caminhos excluídos retornaram 404. Na campanha nova, só Suzzara estava disponível. Na campanha com Suffolk liberado, a equipe iniciou o treino na pista e os dois capítulos seguintes continuaram bloqueados.
- [x] Revisar a Ponte do Piave (`36ddcff`). O horizonte usa panorama pintado das Dolomitas com o relevo do vale, margens e corredores laterais ajustados. A ponte abre vão visível ao cair com continuidade de frenagem e destroços do trem, e qualquer par de pilares concede o ponto da missão. O briefing combina o diário ilustrado, o mapa de rota e as quatro ordens narradas, e o pouso traz a memória final antes do debriefing. As falas novas de rádio e de fechamento seguem o elenco da campanha.
- [x] Conferir o Piave no Chromium com toque emulado em 640 × 320 e 844 × 390. Os testes cobriram reconhecimento, orientações de ataque e recuperação, falhas isoladas, menus compactos e o Gym privado fora da produção. Nas decolagens com sombras ativas, o pico ficou em 1.440.912 triângulos nas duas larguras, sem quadros acima de 1,5 milhão. O filme contínuo aprovado de 4 min 10 s parte do save de Suffolk, destrói dois pilares com bombas, pousa de primeira com 33% de casco e chega a dezembro com seis pilotos e dez pontos.
- [x] Verificar tipos, 1.009 testes em 88 arquivos e builds de produção e QA. O build de produção manteve os 62 arquivos antigos excluídos, conferiu os 198 arquivos exatos contra o manifesto congelado (`09a1260d968a`), confirmou as 11 referências de voz e manteve as ferramentas de treino fora da versão pública.
- [x] Publicar a Ponte do Piave (`36ddcff`, `3547539`). Em 28/12/2026, a leitura pública confirmou os hashes SHA-256 de 25 arquivos, as rotas administrativas e de leitura da API, seis cabeçalhos de música e 14 caminhos excluídos em 404, sem conferência independente no navegador hospedado.
- [x] Exibir o identificador da versão no menu principal (`0abe362`). O rótulo mostra o hash do pacote carregado apenas no menu principal, sem alterar a posição dos botões e sem aparecer na abertura, na seleção de missões ou no briefing.
- [x] Verificar tipos, 1.009 testes em 88 arquivos, builds de produção (`Dijcx7Gd`) e QA (`D6y9EUrg`), ausência de vazamentos privados e 12 cenários locais de menu no Chromium em 1280 × 720, 844 × 390 e 640 × 320 com margens de segurança.
- [x] Conferir a versão exibida no menu principal em produção (`Dijcx7Gd`).
- [x] Refinar cenário, culling de fazendas e alvos em Suzzara e na Segunda Passagem (`cdb39b8`). Em Suzzara, o pátio intacto com sombras caiu de 1.523.925 para 1.145.999 triângulos no desktop e 1.154.498 no compacto (pico de 1.203.994 em curva contínua), com caminhos de fazenda conectados, vala estendida até as bordas, caminhões de seis rodas e canhões alinhados com fallback montado; na Segunda Passagem, a fileira norte e o pátio da igreja ganharam variedade sem quebrar a visibilidade de carga.
- [x] Verificar a versão combinada com o suporte USB do GameSir G7 SE (`87d7107`, `cdb39b8`): análise de tipos sem erros, 1.018 testes em 89 arquivos, builds de produção (`B95wYeAD`, 198 arquivos) e QA (`BvQOPiTX`, 271 arquivos), 62 caminhos antigos excluídos e zero vazamentos privados.
- [ ] Conferir a versão exibida no menu principal em produção (`B95wYeAD`) em navegador independente.
- [ ] Repetir o pareamento físico do controle GameSir G7 SE no Chrome.
- [ ] Ouvir a mixagem nos alto-falantes.
- [ ] Repetir os pousos em celular físico.

---

## 📋 Backlog de Bugs Conhecidos

| # | Descrição | Prioridade |
|---|---|---|
| 1 | `enemy.gd` faz `look_at` + `rotate_y(PI)` — pode causar orientação errada da torre | Média |
| 2 | `enemy_bullet.gd` verifica `body.name.begins_with("Enemy")` — inconsistente com nomes como "EnemyFighter" | Média |
| 3 | `GameManager.enemy_destroyed()` usa `await` — frágil se chamado durante `queue_free()` | Alta |
| 4 | Torretas não têm limite de rotação vertical — podem atirar para qualquer ângulo | Baixa |
| 5 | Sem feedback visual de dano no P-47 (fumaça, faíscas) antes da explosão final | Média |
| 6 | Caças inimigos atravessam o chão e montanhas (sem detecção de terreno) | Alta |

---

## 🎨 Referências Visuais

A direção de arte do projeto segue o estilo **low-poly de alto contraste**:

- **Low-poly:** modelagem geométrica facetada, cores sólidas, sem texturas realistas
- **Alto contraste:** iluminação dramática (pôr do sol alaranjado/roxo), sombras duras, glow em elementos emissivos
- **Paleta de cores:** verde-oliva (P-47), amarelo (cowl do motor), laranja/amarelo (explosões e traçantes aliados), vermelho (inimigos e Flak)
- **Referências visuais:** ver artes conceituais geradas — "Retorno ao Pôr do Sol", "Fogo no Vale do Pó", "Cockpit e Tensão"

---

> [!NOTE]
> **Progresso atual:** Fase 14 em andamento — Estado 1 (Decolagem) implementado. Missão 1 tem design document dedicado em `docs/MISSAO1_DESIGN.md` com 8 estados sequenciais. Checkpoints & Save v1 concluído e auditado — 4 checkpoints, save em disco, Continuar, **576 checks em 8 suítes** e correções pós-auditoria (persistência de morte/campanha, campanha encerrada, validação estrita/read-back, F6 em todos os caminhos, `restore_flags` testado), evidências em `docs/EVIDENCIA_CHECKPOINTS.md`. A segunda auditoria fechou N1–N4. Docs de arquitetura/tasks em `docs/PLANO_CHECKPOINTS.md` e `docs/TASKS_CHECKPOINTS.md`.
>
> **Próximo passo no Godot:** implementar os Estados 2–8 da missão.
>
> **Referências do Godot:** `e9fea17` (checkpoint do Piave), `74b039b` (reorganização) e `bba624b` (checkpoints para debug).
>
> **Navegador:** Verona–Ostiglia, abertura, trilha, Suzzara, vozes dos quatro capítulos, Suffolk (`37b4fd0`), Piave (`36ddcff`), identificador de versão no menu (`0abe362`, `Dijcx7Gd`) e suporte USB ao GameSir G7 SE (`87d7107`) em produção. O passe visual de Suzzara e Segunda Passagem (`cdb39b8`) integrado sobre `ca0b458` passou na análise de tipos, nos 1.018 testes em 89 arquivos, nos builds filtrados (`B95wYeAD` / `BvQOPiTX`) e na varredura de vazamentos. Faltam a conferência independente da versão no menu em produção, o pareamento físico do GameSir G7 SE no Chrome, a escuta nos alto-falantes e os pousos em celular físico.

> **Produção web em 29/12/2026**
>
> - [x] Recuperar os controles, o HUD, a iluminação e os modelos dos quatro capítulos da versão `DqjMNYu1` (commit `1b72868bcf`).
> - [x] Recompilar os 512 arquivos de origem em ambiente limpo e conferir os 198 arquivos estáticos pelo SHA-256. Todos coincidiram com o manifesto de produção.

> **Web release workflow · 2026-12-29**
>
> - [x] Add [PR checks and release instructions](docs/WEB_RELEASE.md) for staging and main. Keep the installed PWA origin, four unlocked Preview chapters and Gym Lab. Keep production tuning read-only.
> - [ ] Verify automated staging delivery at the protected fixed address, test the current Git SHA and obtain Jonathan's approval on the staging-to-main PR.
> - [ ] Verify the production Git rebuild against the merged main SHA and check the public game.

> **Web staging · Chapter entry · 2026-12-30**
>
> - [x] Spread scene preparation across frames during the Suzzara and Segunda Passagem briefings. Local Chrome review against `494b7fef` confirmed visible loading and retry instructions at 640 × 320 and 844 × 390. All eight simulated failures preserved the save through retry.
> - [x] Ignore presses that start while launch is disabled. Local Chrome reproduced the issue with the web files in `f2540fb`. After the fix, all eight short taps and holds across readiness kept the same briefing open in both chapters at both sizes. Each fresh tap launched once.
> - [ ] Check staging on physical phones. Hold a touch as launch becomes available, measure the first draw and check longer flights for intermittent pauses. One local Segunda run at 4× CPU slowdown still had a 55 ms task before launch.

> **Web staging · Piave flight controls · 2026-12-30**
>
> - [x] Keep the stick, throttle and held flight keys active across Piave checkpoints. Touch and keyboard weapons require a fresh press. Local Chrome replay confirmed the transition into formation against `dbfa980`. Automated tests covered all three transitions in campaign and replay.
> - [ ] Verify the later transitions in the browser. Physical phone testing and a 90-second flight to check for lost input and intermittent pauses remain open.

> **Web staging · Segunda Passagem loading guidance · 2026-12-30**
>
> - [x] Show connection advice in the briefing and debrief after 10 seconds waiting for defense assets or immediately if the download fails. If the last save failed, warn that reloading could lose progress. The menu stays available. Reopening the mission keeps the original request.
> - [x] Check the briefing on the local build based on `4774f46`. All eight Chrome touch simulations at 844 × 390 and 640 × 320 preserved campaign data and required a fresh tap to launch.
> - [ ] Check the debrief and a failed save in the browser. Physical phone testing and investigation of intermittent flight pauses remain open.

> **Web staging · Segunda Passagem climb over Pisa · 2026-12-30**
>
> - [x] Spread shadow work across frames when scenery arrives during the climb. Keep the previous ground shadows visible until the new mask is ready.
> - [x] Compare two pairs of simulated touch flights against `9d74eb8` in Chromium on a Mac. With the same delayed cottage download, the longest frame gaps during the climb fell from 52.0 to 19.4 ms and from 60.4 to 20.2 ms. The stick stayed active through both turns.
> - [x] Investigate the separate pause at the first flashback. The new build still showed gaps of 56.9 and 52.4 ms there.

> **Web staging · Segunda Passagem flashback · 2026-12-30**
>
> - [x] Prepare the Brazil scenery across frames during the approach and boarding. Pause preparation while the player pauses the flashback.
> - [x] Compare one pair of simulated touch flights against `809c37d` in Chromium on a Mac. The gap between animation callbacks at entry fell from 53.7 to 21.2 ms. The fades matched in the sampled frames. Pause, skip and replay preserved the chapter and save bytes.
> - [x] Measure the first Rio draw under the wake and the return to rail flight. Gaps reached 53.2 and 59.6 ms respectively. See the follow-up below.

> **Web staging · Piave bridge and railway · 2026-12-30**
>
> - [x] Align the train wheels and drawbars with the rails in Piave and Segunda Passagem. Grade the farm road over the ballast and leave the rail heads exposed.
> - [x] Keep the engine level before it commits to the crossing. Once it commits, let it roll onto the fallen span before stopping. The paired desktop replay confirmed the stop at tick 188. All 1,270 tests passed on the candidate based on `ec5a046`.
> - [ ] Revisit water contact at the tip of the collapsed south span. In late stops, the locomotive nose or the last boxcar can dip into the river.

> **Web staging · Mission scenery and Gym Lab · 2026-12-30**
>
> - [x] Update vegetation, crossings, airfield props and buildings across four missions. Add Gym Lab views for inspection and retry missing scenery textures. Check the Pisa escorts on their wheels and confirm Piave braking still stops the train at tick 188.
> - [x] Start linking Brazil shaders on deck and cache terrain and sky bounds before the first Rio frame. Two simulated touch flights in Chromium on a Mac measured gaps of 48.8 and 48.0 ms at Rio. All 1,317 tests passed on the candidate based on `863a518`.
> - [ ] Profile the return to rail flight after the flashback closes. Both gaps exceeded the 50 ms target at 60.7 and 65.6 ms.
> - [ ] Check the Pisa climb, Rio transition and return to flight on a physical phone and in Safari. Verify touch input, memory use and audio during replay.

> **Prévia web · Fala final de Ramos no Piave · 2026-12-31**
>
> - [x] Reproduzir falas de briefing e fechamento pelo WebAudio desbloqueado com pré-carregamento de `ramos-return.mp3` em `RETURN_TO_BASE`, retenção limitada aos buffers ativo e próximo, pré-carregamento único e retomada síncrona no toque após falha ou bloqueio.
> - [x] Verificar na versão candidata sobre `78ba0e37`: análise de tipos sem erros, 1.325 testes em 106 arquivos, builds de produção e QA sem vazamentos, áudio audível nas duas frases em Chromium e WebKit com toque simulado, controles de pausa, mudo e pulo, além de repetição na mesma sessão.
> - [ ] Testar a reprodução pelos alto-falantes e o uso de memória em iPhone físico, no Safari do iOS e no PWA instalado.

> **Web staging · Campanha · 31/12/2026**
>
> - [x] Unificar legendas, leitura, pausa e repetição nas cenas e nos briefings dos quatro capítulos. Atualizar as falas e o diário de Ramos.
> - [x] Reservar a abertura do Piave com Ramos para a campanha. A seleção de missão começa nas ordens do comandante.

> **Prévia web · Abertura de Suzzara em vídeo · 01/01/2027**
>
> - [x] Substituir a abertura de Suzzara pelos dois clipes H.264 mudos em `faststart` (`formation.mp4` e `diary.mp4`, sem faixa de áudio) sincronizados com a narração em português, legendas, pausa, leitura, repetição, pulo e ordens interativas no mapa, usando os quadros estáticos aprovados (`formation.webp` e `diary.webp`) como fallback de erro ou movimento reduzido e preservando `04-ruth.webp` no epílogo da aliança.
> - [x] Corrigir o pré-carregamento oculto e o seek em subquadro pausado para compatibilidade com WebKit, aposentar `07-pisa.webp` do build de produção e validar análise de tipos, 1.369 testes em 107 arquivos, builds de QA, prévia e produção sem vazamentos.
> - [x] Conferir movimento em Chrome e WebKit a 844 × 390 sobre `688fe33`. Os dois vídeos chegaram ao fim (2,420 s e 6,800 s). A pausa sem legenda durou cerca de 0,5 s antes do mapa.
> - [x] Move diary captions over the window and keep the ring, gloves, book and face visible in landscape. Chrome and WebKit passed at 640 × 320, 844 × 390 and 1280 × 720. After playback starts, a frozen narration clock now triggers fallback after 500 ms. Loading still allows six seconds. All 1,370 tests and the QA, preview and production builds passed.
> - [ ] Validar sincronização com áudio audível em staging e no celular antes da aprovação para `main`. No teste local sem interface, o relógio de áudio travou e a abertura usou o temporizador de contingência.

> **Web staging · Historical opening · 1 January 2027**
>
> - [x] Play the 36.5-second film only after the player confirms New Game. End on the emblem, then play the occupied formation and Ramos's diary once. Continue, mission selection, Gym and restart bypass the film.
> - [x] Keep all eight captions clear of the emblem. Chrome showed 12 px of clearance at 568 × 320. All 1,377 tests, TypeScript diagnostics, three builds and both release checks passed against the candidate based on `a3201e1` (same tree as staging `6fdbb15`).
> - [ ] Verify the protected staging revision and check audible playback on a phone before production approval.

> **Web staging · Ramos after the Suzzara blast · 2 January 2027**
>
> - [x] Play the 41.121 s film after the live radio and metal strike. Start the memories at 4.601 s. End caption 12 at 40.971 s and hold Suffolk for 150 ms in silence. Open the interactive Commander briefing when playback ends or the stills reach 41.121 s. The player starts training manually.
> - [x] Hold the clear cockpit image from the live strike until the first video frame is ready during normal playback.
> - [x] Keep the windshield opaque during both opening lines when reduced motion is on or the film fails or stalls. End on the Suffolk taxi image.
> - [x] Preserve passage replay, reading, pause, skip and the single save at Suffolk orders. Replay the sixth passage from 32.491 s.
> - [x] Let players retry Livorno and the Ramos film after a playback failure or enable motion for one scene. Offer captioned stills when the film fails.
> - [x] Retry blocked playback on a tap with the chosen sound setting. After a media error or stall in Livorno or the Ramos film, download the MP4 and let the player tap Reproduzir. Show a short failure reason and a diagnostic code on private staging. Cancel the download on skip or when the player chooses stills.
> - [x] Ship the High 3.2 mobile export at `ramos-v7-mobile.mp4` with the original AAC mix and 12 captions. If the downloaded film fails or the browser blocks playback twice, let the player open the film in a new tab. Hold the game until the player chooses photos, advances or skips.
> - [x] Give the Ramos recovery buttons their own row above the picture. The row collapses during ordinary playback.
> - [x] Release the impact call after its full duration if the audio clock has stopped for at least 500 ms of active play. Drop queued effects and enter the flashback once. Let slower audio finish while its clock advances.
> - [x] Offer retry and captioned stills after ten seconds without a new video frame during visible Ramos playback, even when captions advance. Count ten seconds of frozen media time even during a seek or on browsers without frame callbacks.
> - [x] Keep the old cockpit captions out of the prologue even if film setup stops midway. Offer recovery when playback throws or the video ends before the Suffolk hold. Check the media position and duration against the 41.121 s cut.
> - [x] Let testers start the narrated film directly in Suzzara Gym. Show the exit reason, position, frame reports and sound setting locally. Speaker output still needs a device check.
> - [ ] Check Suzzara and Realengo at 844 × 390 in WebKit and Chrome. Verify that recovery controls clear the picture and paused controls.
> - [ ] Check the full attack through Suffolk orders with audible playback, touch and controller input. Verify the deployed media on iPhone and in the installed PWA.
