# 💾 Plano de Checkpoints — Missão 1 (Piave)

**Status:** Implementado e auditado (v1)  
**Branch:** `feat/checkpoints`  
**Escopo:** Retomada de missão por checkpoint e salto de debug na Missão 1  
**Documento irmão:** [`docs/TASKS_CHECKPOINTS.md`](TASKS_CHECKPOINTS.md) — desdobramento executável deste plano (documento irmão; tasks CP-0.1 a CP-7.4)

---

## 🎯 Objetivo

Permitir que o jogador **retome a missão no último checkpoint** — inclusive após fechar o jogo — e que o desenvolvedor **pule para qualquer checkpoint implementado** pelo HUD de debug, sem duplicar lógica de transição, posicionamento ou objetivos.

O checkpoint é um ponto de retomada **curado e semanticamente significativo**, não um dump arbitrário do estado do mundo. O mesmo registro de checkpoints alimenta o save automático, a restauração após morte e o menu de debug.

---

## 🧭 Escopo

### Dentro do escopo (v1)

- Registro explícito de checkpoints com `id` estável, estado associado, nome em pt-BR, ordem, spawn e flags de restauração.
- Checkpoints habilitados: `takeoff`, `form_up`, `navigate`, `target_run`.
- `MissionFlow` único, centralizando transições e handlers, com injeção explícita de dependências.
- Nova API de spawn aéreo/terrestre no player.
- Restauração em memória (jump de debug) e persistente (`SaveManager` + JSON versionado).
- Save automático apenas em checkpoints canônicos.
- Menu principal com **Continuar** e **Novo Jogo**.
- Morte restaurando o último checkpoint, com limite de 3 mortes por checkpoint.
- UI de debug listando apenas checkpoints habilitados, com nome pt-BR.

### Fora do escopo (v1)

- Serialização do mundo destrutível (ponte, Flak, inimigos, detritos).
- Checkpoints dos estados de Supressão, Reação Alemã e Debriefing (dependem de gameplay inexistente).
- Save manual em voo, múltiplos slots, nuvem ou save entre missões.
- Reconstrução determinística de eventos de rádio, clima ou formação de esquadrilha.
- Arte final de UI; a v1 descreve comportamento, não layout definitivo.

---

## 🧱 Princípios e Decisões

| ID | Decisão | Consequência prática |
|---|---|---|
| **D1** | A unidade selecionável é um **checkpoint curado**, não um estado interno. | `id` string estável (`"takeoff"`, `"form_up"`, `"navigate"`, `"target_run"`) desacopla save/UI do enum. |
| **D2** | `PiaveConsts.MissionState` permanece como detalhe de implementação. | Um `CheckpointRegistry` mapeia `id`, `state`, nome pt-BR, ordem, spawn, flags e `enabled`. |
| **D3** | A v1 expõe somente checkpoints implementados. | `target_identified`, `attack_target`, `egress`, `return_to_base` ficam com `enabled=false` até existir estado real. A UI nunca lista `MissionState.keys()` cru. |
| **D4** | O WIP `state.gd` é refatorado em uma classe única de fluxo (`MissionFlow`). | Elimina `state_type.gd`, duplicação de constantes/handlers e `$`/`@onready` em objeto fora da árvore. Player, `FormationPoint` e `IPPoint` são injetados explicitamente. |
| **D5** | Novo autoload `SaveManager`, separado do `GameManager`. | `has_save()`, `save_snapshot()`, `load_save()`, `delete_save()`, `get_last_checkpoint()`. JSON versionado em `user://senta_a_pua_save.json`, escrita atômica. |
| **D6** | Snapshot v1 é um retrato do jogador, objetivos e campanha. | `version: 1`; mundo destrutível não entra na v1 (limitação documentada). |
| **D7** | `GameManager.pending_checkpoint_id` orienta a carga da cena. | `mission_piave._ready()` consome o checkpoint; player recebe `reset_for_spawn(...)`; estado entra com `skip_transition`. |
| **D8** | Jump de debug **não grava save**. | Restauração em memória com `persist=false`; save só em checkpoints canônicos. |
| **D9** | Menu ganha **Continuar** quando há save. | **Novo Jogo** limpa o save explicitamente; game over/victory mantêm o comportamento atual. |
| **D10** | Fase 0 de estabilização é pré-requisito de tudo. | Corrigir path, iniciar missão/objetivos, limpar prints, corrigir `Runway` e resolver `class_name State`. |
| **D11** | Morte continua via `reload_current_scene()`. | A carga restaura o último checkpoint e respeita 3 mortes por checkpoint (`docs/DISCOVERY_MISSAO1.md:54-57`). |

---

## 🗺️ Mapa Design × Código × Checkpoint

O design canônico define **8 estados** (`docs/MISSAO1_DESIGN.md:48-169`); o código tem **10 enums** (`scenes/missions/MissionPiave/consts.gd:4-15`). O registro de checkpoints absorve a diferença: checkpoints são pontos de retomada, não espelham necessariamente cada enum.

| # Design | Estado no design | Enum(s) correspondente(s) | Checkpoint `id` | Status | Observação |
|---|---|---|---|---|---|
| 1 | Decolagem | `TAKEOFF` | `takeoff` | ✅ Implementado | Único spawn com API de solo (`set_takeoff_mode`). |
| — | *(não existe)* | `FORM_UP` | `form_up` | ✅ Implementado | Transição operacional criada no código; ver decisão aberta. |
| 2 | Navegação | `NAVIGATE` | `navigate` | ✅ Implementado | Voo até o IP; hoje só `_process` trata a transição. |
| 3 | Reconhecimento | `TARGET_RUN`, `TARGET_RUN_ANALYSIS`, `TARGET_IDENTIFIED` | `target_run` | ✅ Implementado (parcial) | Um checkpoint cobre a entrada da corrida; análise/identificação ainda não têm lógica. |
| 4 | Supressão das Defesas | *(sem enum)* | — | ⏳ Lacuna | Sem estado nem gameplay; não entra na v1. |
| 5 | Ataque ao Objetivo Principal | `ATTACK_TARGET` | `attack_target` | ⏳ Backlog | Registro existe com `enabled=false`. |
| 6 | Reação Alemã | *(sem enum)* | — | ⏳ Lacuna | Sem estado nem gameplay; não entra na v1. |
| 7 | Romper Contato | `EGRESS`, `RETURN_TO_BASE` | `egress`, `return_to_base` | ⏳ Backlog | Registros com `enabled=false` até os estados existirem. |
| 8 | Debriefing | `DEBRIEFING` | `debriefing` | ⏳ Futuro | Estado terminal; não é um ponto de retomada da v1. |

Checkpoints de design citados em `docs/MISSAO1_DESIGN.md:111` (localizar ponte), `:133` (dano significativo) e `:153` (deixar a área) permanecem como **intenção de design**. Na v1, apenas o primeiro tem correspondência prática (`target_run`); os demais dependem dos estados 4–7.

---

## 🏗️ Arquitetura

```mermaid
graph TD
    Menu["Menu principal"] -->|"Novo Jogo"| GM["GameManager (autoload)"]
    Menu -->|"Continuar"| GM
    Menu --> Briefing["Briefing"]
    Briefing -->|"carrega mission.scene"| MP["MissionPiave"]
    GM -->|"campanha, objetivos, pending_checkpoint_id"| MP
    GM --> SM["SaveManager (autoload)"]
    SM --> Disk["user://senta_a_pua_save.json"]
    MP --> MF["MissionFlow"]
    MP --> Player["Player (player_meshy.gd)"]
    MF --> Registry["CheckpointRegistry"]
    MF --> Player
    MF -->|"checkpoint canônico"| GM
    Debug["Debug UI: Checkpoints + DebugHUD"] -->|"jump_to(id)"| MF
    MF -->|"estado + spawn"| MP
```

### Responsabilidades

| Componente | Responsabilidade | Não faz |
|---|---|---|
| **Menu / Briefing** | Escolher Novo Jogo ou Continuar; iniciar campanha/missão. | Não lê nem grava JSON diretamente. |
| **GameManager** | Estado de campanha em memória, objetivos, pilotos, mortes por checkpoint, `pending_checkpoint_id`. Monta o snapshot e delega disco ao `SaveManager`. | Não define spawn nem transições de missão. |
| **SaveManager** | Persistência atômica, versionamento, validação e leitura do JSON. | Não conhece `MissionState`, `Player` ou cenas. |
| **MissionPiave** | Cena da missão; instancia HUDs, posiciona o player e delega o fluxo ao `MissionFlow`. | Não mantém handlers duplicados nem dicionário de missão paralelo. |
| **MissionFlow** | Registro de checkpoints, transições, handlers de estado e aplicação de spawn/restauração. | Não escreve em disco. |
| **CheckpointRegistry** | Definições `CheckpointDef`, ordem, `enabled` e nomes pt-BR. | Não executa transições. |
| **Player** | Movimento, dano, morte e nova API `reset_for_spawn(...)`. | Não decide qual checkpoint restaurar. |
| **Debug UI** | Listar checkpoints habilitados e solicitar `jump_to(id)`. | Não altera o save. |

O save é um **snapshot**, não uma reconstrução do mundo: a cena é recarregada do zero e apenas jogador, objetivos, campanha e flags são reaplicados. Ponte, Flak e inimigos voltam ao estado inicial da cena (ver Riscos).

---

## 🗃️ Modelo de Dados

### Snapshot v1

| Campo | Tipo | Descrição |
|---|---|---|
| `version` | `int` | Versão do schema; v1 = `1`. |
| `mission_id` | `string` | `"piave"`; permite rejeitar save de outra missão. |
| `checkpoint_id` | `string` | `id` estável do checkpoint restaurado. |
| `state` | `int` | Valor do enum `PiaveConsts.MissionState` no momento do save. |
| `player.position` | `float[3]` | Posição global em unidades Godot. |
| `player.rotation` | `float[3]` | Rotação Euler em **graus** (convenção de leitura; converter no load). |
| `player.speed` | `float` | Velocidade forward em m/s. |
| `player.health` | `float` | Integridade atual do P-47. |
| `objectives.progress` | `Dictionary` | `{obj_id: contagem}`. |
| `objectives.completed` | `string[]` | IDs concluídos. |
| `campaign.mission_index` | `int` | Índice da missão atual. |
| `campaign.pilot_index` | `int` | Piloto ativo. |
| `campaign.dead_pilots` | `string[]` | Pilotos perdidos. |
| `campaign.score` | `int` | Pontuação. |
| `deaths_at_checkpoint` | `int` | Mortes desde o último checkpoint canônico. |
| `flags` | `Dictionary` | Reservado para estado de mundo; vazio na v1. |
| `saved_at` | `int` | Unix timestamp da gravação. |

### Exemplo de JSON v1

```json
{
  "version": 1,
  "mission_id": "piave",
  "checkpoint_id": "navigate",
  "state": 2,
  "player": {
    "position": [0.0, 420.0, 1200.0],
    "rotation": [0.0, 180.0, 0.0],
    "speed": 60.0,
    "health": 100.0
  },
  "objectives": {
    "progress": { "pillar_1": 0 },
    "completed": []
  },
  "campaign": {
    "mission_index": 0,
    "pilot_index": 0,
    "dead_pilots": [],
    "score": 0
  },
  "deaths_at_checkpoint": 0,
  "flags": {},
  "saved_at": 1760000000
}
```

### `CheckpointDef`

| Campo | Tipo | Exemplo | Descrição |
|---|---|---|---|
| `id` | `String` | `"form_up"` | Chave estável usada por save, UI e debug. |
| `state` | `PiaveConsts.MissionState` | `FORM_UP` | Estado aplicado ao entrar. |
| `display_name` | `String` | `"Formação"` | Rótulo pt-BR na UI. |
| `order` | `int` | `1` | Ordem de progressão. |
| `spawn_position` | `Vector3` | `(0, 350, -200)` | Posição global de retomada. |
| `spawn_rotation_degrees` | `Vector3` | `(0, 180, 0)` | Rotação em graus. |
| `spawn_speed` | `float` | `60.0` | Velocidade inicial (0 no solo; abaixo de `max_speed = 65`). |
| `spawn_airborne` | `bool` | `true` | Define solo vs. voo. |
| `restore_flags` | `Dictionary` | `{"objectives": true}` | Quais grupos restaurar do snapshot. |
| `enabled` | `bool` | `false` | Se aparece na UI/aceita jump. |

Registro inicial proposto: `takeoff` (0, solo), `form_up` (1, aéreo), `navigate` (2, aéreo), `target_run` (3, aéreo), mais `target_identified`, `attack_target`, `egress`, `return_to_base` com `enabled=false`.

---

## 🔄 Fluxos

### (a) Save automático em checkpoint

```mermaid
graph TD
    A["Checkpoint canônico atingido"] --> B{"persist = true?"}
    B -->|"sim"| C["GameManager monta snapshot v1"]
    C --> D["SaveManager.save_snapshot"]
    D --> E["grava arquivo .tmp"]
    E --> F["rename atômico para o destino"]
    F --> G["save válido: menu exibe Continuar"]
    B -->|"não — jump de debug"| H["apenas restauração em memória"]
```

**Continuar no menu:**

```mermaid
graph TD
    M["Menu principal"] --> H{"SaveManager.has_save()"}
    H -->|"sim"| C["Continuar"]
    H -->|"não"| O["botão oculto"]
    C --> G["GameManager.load_save + pending_checkpoint_id"]
    G --> S["Briefing ou missão conforme decisão aberta"]
    N["Novo Jogo"] --> D["SaveManager.delete_save + start_campaign"]
```

### (b) Morte → restore do checkpoint

```mermaid
stateDiagram-v2
    [*] --> Voando
    Voando --> Morto: crash()
    Morto --> Contagem: checkpoint_death()
    Contagem --> Restaurando: mortes < 3
    Contagem --> PilotoPerdido: mortes >= 3
    Restaurando --> [*]: reload_current_scene()
    [*] --> Restaurado: _ready() consome pending_checkpoint_id
    Restaurado --> Voando
    PilotoPerdido --> Restaurando: há pilotos restantes
    PilotoPerdido --> GameOver: is_campaign_over()
    GameOver --> [*]
```

Notas: a cena recarregada restaura posição, rotação, velocidade, saúde, objetivos e contadores; `deaths_at_checkpoint` é incrementado antes do reload e **não** é zerado pela restauração. Ao atingir 3 mortes, o piloto é perdido e o contador zera para o próximo piloto (`scripts/game_manager.gd:116-125`). O reload atual sempre reinicia em TAKEOFF (`scripts/player_meshy.gd:177-198`); a v1 substitui isso pelo checkpoint pendente.

**Precedência do contador:** no restore pós-morte, o valor vivo de deaths_at_checkpoint no GameManager prevalece sobre o snapshot; o snapshot serve para carregar/reabrir o jogo, não para desfazer o incremento da morte atual. Sem isso, o limite de 3 mortes nunca é atingido.

### (c) Seleção manual no debug

```mermaid
graph TD
    A["OptionButton.item_selected"] --> B{"enabled?"}
    B -->|"não"| I["ignora / item desabilitado"]
    B -->|"sim"| C["mission_piave.jump_to_checkpoint(id)"]
    C --> D["player.reset_for_spawn(position, rotation, airborne, speed, health)"]
    D --> E["_enter_state(state, skip_transition: true)"]
    E --> F["persist = false: não chama SaveManager"]
    F --> G["DebugHUD atualiza checkpoint atual e mortes"]
```

O jump de debug troca apenas o estado em memória. Ele não cria save, não altera `deaths_at_checkpoint` e não deve ser usado para "burlar" o limite de mortes em teste de progressão.

---

## 🖥️ UI

### Debug

Situação atual: `scenes/hud/checkpoints.gd:9-15` popula o `OptionButton` com `MissionState.keys()` cru, sem conectar `item_selected`, e `Checkpoints.tscn` não tem conexões; o painel fica sempre visível.

Comportamento alvo:

- Listar **apenas** checkpoints com `enabled=true`, na ordem de `order`.
- Exibir `display_name` em pt-BR (ex.: `"Decolagem"`, `"Formação"`, `"Navegação"`, `"Corrida ao Alvo"`).
- Conectar `item_selected` a `mission_piave.jump_to_checkpoint(id)`.
- Toggle de visibilidade por tecla de debug (ex.: `F9`), sem depender de arte final.
- `DebugHUD` mostra linha de checkpoint: `CHECKPOINT: navigate · mortes 0/3 · save: sim/não`.
- Checkpoints desabilitados podem existir no registro, mas não aparecem na lista.

### Menu

- **Continuar** visível somente quando `SaveManager.has_save()`.
- **Novo Jogo** chama `SaveManager.delete_save()` e `GameManager.start_campaign()` antes do briefing; deve ficar explícito que apaga o progresso.
- **Continuar** carrega o save e define `pending_checkpoint_id`; se o JSON for inválido, o botão é ocultado e um aviso curto é exibido.
- Game over e victory mantêm o comportamento atual; não há "Continuar" a partir dessas telas na v1.

---

## 🚧 Fases de Implementação

### ✅ Fase 0: Estabilização
*Remover o WIP quebrado e deixar a missão atual executável de ponta a ponta.*

- [x] **Path da missão:** corrigir `"scene"` em `scripts/game_manager.gd` para `res://scenes/missions/MissionPiave/mission_piave.tscn`.
- [x] **Ciclo de missão:** chamar `GameManager.start_mission()` no início da missão, inicializar objetivos e zerar `deaths_at_checkpoint`.
- [x] **Limpeza:** remover `print(...)`, `_handle_change_check_points` e corrigir `clear_generated` de `"runaway"` para `"Runway"`.
- [x] **Duplicidade de classe:** resolver `class_name State` duplicado entre `state.gd` e `state_type.gd`; o WIP foi removido.
- [x] **Sanidade:** menu → briefing → missão funciona sem erro de parse e sem cena ausente.

**Depende de:** nada.  
**Bloqueia:** todas as fases seguintes.

### ✅ Fase 1: Registro de checkpoints e modelo de dados
*Definir a fonte única de verdade dos checkpoints e o schema do snapshot.*

- [x] **`CheckpointDef`:** campos de `id`, `state`, nome pt-BR, ordem, spawn, flags e `enabled`.
- [x] **Registro:** `takeoff`, `form_up`, `navigate`, `target_run` habilitados; demais desabilitados.
- [x] **Snapshot v1:** schema documentado e exemplo JSON validado.
- [x] **Validação:** rejeitar schema desconhecido, campos ausentes e `mission_id` divergente.

**Depende de:** Fase 0.

### ✅ Fase 2: Refatoração MissionFlow + API de spawn
*Centralizar o fluxo e permitir posicionar o player no ar.*

- [x] **`MissionFlow`:** classe única com registro, transições e handlers; substituir `state.gd` e apagar `state_type.gd`.
- [x] **Injeção explícita:** Player, `FormationPoint`, `IPPoint` e HUD recebidos por parâmetro, sem `$`/`@onready` fora da árvore.
- [x] **API de spawn:** `reset_for_spawn(position, rotation, airborne, speed, health)` em `scripts/player_meshy.gd`.
- [x] **Transição limpa:** `_enter_state(state, {skip_transition: true})` disponível para restauração.

**Depende de:** Fase 1.

### ✅ Fase 3: Restauração em memória e jump de debug
*Validar todo o fluxo sem tocar em disco.*

- [x] **Consumo do pendente:** `mission_piave._ready()` usa `GameManager.pending_checkpoint_id` quando presente.
- [x] **Restauração:** aplicar spawn, estado, objetivos, campanha e `deaths_at_checkpoint` a partir de um snapshot em memória.
- [x] **Jump de debug:** `mission_piave.jump_to_checkpoint(id)` com `skip_transition`, sem gravar save.
- [x] **Fallback:** checkpoint ausente/desabilitado cai em `takeoff` com aviso no log de debug.

**Depende de:** Fase 2.

### ✅ Fase 4: Persistência e menu Continuar
*Sobreviver ao fechamento do jogo.*

- [x] **`SaveManager`:** autoload com `has_save`, `save_snapshot`, `load_save`, `delete_save`, `get_last_checkpoint`.
- [x] **Escrita atômica:** `.tmp` + rename; JSON versionado em `user://senta_a_pua_save.json`.
- [x] **Robustez:** save corrompido ou versão desconhecida não derruba o jogo; botão Continuar some.
- [x] **Menu:** Continuar/Novo Jogo com limpeza explícita do save.

**Depende de:** Fase 3.

### ✅ Fase 5: Checkpoints automáticos e morte
*Fechar o loop de progressão normal.*

- [x] **Save automático:** gravar apenas nas transições canônicas definidas no registro.
- [x] **Morte:** restaurar último checkpoint após `reload_current_scene()`.
- [x] **3 mortes:** perder piloto ao atingir o limite e zerar o contador (`docs/DISCOVERY_MISSAO1.md:54-57`).
- [x] **Novo checkpoint:** zerar `deaths_at_checkpoint` ao gravar checkpoint canônico.

**Depende de:** Fase 4.

### ✅ Fase 6: UI de debug e polimento
*Tornar a ferramenta utilizável no dia a dia.*

- [x] **OptionButton:** somente habilitados, nome pt-BR e `item_selected` conectado.
- [x] **Toggle e HUD:** visibilidade por tecla e indicador de checkpoint/mortes/save no `DebugHUD`.
- [x] **Feedback:** aviso breve ao restaurar e ao ignorar checkpoint desabilitado.
- [x] **Teste de usabilidade:** jump para cada checkpoint sem reiniciar a missão manualmente.

**Depende de:** Fases 3 e 5.

### ✅ Fase 7: Testes, documentação e limpeza
*Garantir que o sistema não regride a missão.*

- [x] **Matriz manual:** executar todos os Critérios de Aceite abaixo.
- [x] **Documentação:** atualizar este plano, o `TASKS_CHECKPOINTS.md` e a tabela de progresso de `docs/MISSAO1_DESIGN.md`.
- [x] **Limpeza:** remover código morto, WIP não utilizado e prints de depuração.
- [x] **Regressão:** decolagem, formação, navegação e briefing continuam funcionando.

**Depende de:** todas as fases anteriores.

---

## ✅ Critérios de Aceite

- [x] Iniciar a missão por cada checkpoint habilitado (`takeoff`, `form_up`, `navigate`, `target_run`) posiciona o player corretamente, no solo ou no ar; spawn solo/aéreo assertado (`is_on_ground`, `takeoff_mode`, velocidade).
- [x] O HUD de debug lista apenas checkpoints habilitados, com nomes em pt-BR; o estado aparece em pt-BR (Decolagem/Formação/Navegação/Corrida ao Alvo) e há overlay `state=<pt-BR> (<ENUM>)`.
- [x] F9 alterna o seletor com evento real despachado pelo viewport (debug-only).
- [x] Seletor → missão exercitado E2E (`item_selected` até o restore).
- [x] Jump de debug não cria, altera nem apaga save.
- [x] Ao morrer, o jogo recarrega e restaura o player/objetivos do último checkpoint com vida cheia; a campanha **viva** (piloto/score/`dead_pilots`) é preservada — a campanha do snapshot é aplicada apenas no **Continuar** (`apply_save`).
- [x] A cada morte, `campaign.{mission_index,pilot_index,dead_pilots,score,pilots_lost_this_mission}` e `deaths_at_checkpoint` são persistidos no save, preservando checkpoint/estado/player/objetivos; a perda de piloto e o contador sobrevivem entre sessões.
- [x] Três mortes no mesmo checkpoint perdem o piloto e zeram o contador; o piloto seguinte retoma no mesmo checkpoint.
- [x] Fechar e reabrir o jogo exibe **Continuar** e retoma no último checkpoint canônico.
- [x] Fluxo E2E pela UI: **Continuar** → briefing → missão NAVIGATE; **Novo Jogo** → TAKEOFF.
- [x] **Novo Jogo** é o único fluxo que apaga o save e começa em `takeoff` com campanha zerada.
- [x] Save corrompido, truncado ou com `version` desconhecida não quebra o jogo; **Continuar** fica indisponível.
- [x] Campanha encerrada (game over/vitória): o arquivo de save é preservado (CP-4.7), mas `load_save`/`has_save` rejeitam `pilot_index >= pilots.size()`; **Continuar** fica oculto e o menu avisa “Save inválido — use Novo Jogo.”.
- [x] `mission_id` divergente é rejeitado sem carregar a missão errada.
- [x] Validação estrita: inteiros fracionários rejeitados (aceita `1.0`, rejeita `1.9`), enum/`state` × checkpoint, índices de missão/piloto, mortes no intervalo, saúde/velocidade não negativas, `dead_pilots` e `objectives.progress` (int; rejeita fração/negativo).
- [x] Escrita atômica com read-back: `.tmp` relido, parseado e validado antes do rename; falha de escrita/rename preserva o save anterior.
- [x] Rodar a cena direto no editor (F6) não sobrescreve o save em nenhum caminho (spawn inicial, transições naturais, morte e chamada direta de `GameManager.save_checkpoint`), com a guarda `campaign_started` em defesa em profundidade.
- [x] Nenhum checkpoint é gravado durante o jump de debug ou em estado intermediário de transição.
- [x] `restore_flags` condiciona a restauração de objetivos e é exercitado em ambos os ramos (`{"objectives": false}` não restaura; `true` restaura); `restore_flags["campaign"]` é informativo (campanha do snapshot só no Continuar).
- [ ] A missão continua jogável do início ao fim após as refatorações (decolagem → formação → navegação → IP). *Input humano real de decolagem não automatizado; as transições foram testadas programaticamente (`flow_runtime_check`) e por capturas.*
- [x] `state_type.gd` e a duplicidade de `class_name State` não existem mais.
- [x] `docs/MISSAO1_DESIGN.md` e este plano refletem o estado real ao final da Fase 7.

> **Pendência de release:** o seletor/DebugHUD só aparecem em `OS.is_debug_build()`; a validação em um export release real segue pendente (o binário do editor permanece debug). Evidências e comandos em [`docs/EVIDENCIA_CHECKPOINTS.md`](EVIDENCIA_CHECKPOINTS.md).

---

## 📸 Evidências

- **Relatório completo:** [`docs/EVIDENCIA_CHECKPOINTS.md`](EVIDENCIA_CHECKPOINTS.md) — matriz de testes (576 checks em 8 suítes), screenshots, aceite e limitações.
- **Contact sheet:** capturado em 2026-10-25 via Xvfb a partir de imagens 1280×720; composição final em 2592×2208.

![Contact sheet](evidence/contact_sheet.png)

| Checkpoint | Screenshot |
|---|---|
| `takeoff` (TAKEOFF) | [`checkpoint_takeoff.png`](evidence/checkpoint_takeoff.png) |
| `form_up` (FORM_UP) | [`checkpoint_form_up.png`](evidence/checkpoint_form_up.png) |
| `navigate` (NAVIGATE) | [`checkpoint_navigate.png`](evidence/checkpoint_navigate.png) |
| `target_run` (TARGET_RUN) | [`checkpoint_target_run.png`](evidence/checkpoint_target_run.png) |
| Menu **Continuar** | [`menu_continue.png`](evidence/menu_continue.png) |

Log de captura com posições e tamanhos: [`evidence/capture.log`](evidence/capture.log).

---

## ⚠️ Riscos e Limitações

| Risco | Impacto | Mitigação |
|---|---|---|
| **Mundo destrutível não serializado na v1** | Ao retomar em `target_run`, ponte e Flak voltam intactas, podendo contradizer objetivos já concluídos. | Restaurar apenas checkpoints anteriores a objetivos destrutíveis; documentar a limitação; planejar `flags` na v1.1. |
| **Divergência 8 estados × 10 enums** | Checkpoints podem não corresponder às expectativas do design (Reconhecimento subdividido; Supressão/Reação ausentes). | Registro explícito com `enabled`; mapeamento documentado; decisões abertas abaixo. |
| **WIP `state.gd` quebrado (histórico, removido)** | Erro de classe global, `_init` incompatível, `$` fora da árvore e retorno `float` em `_process_navigate`. | Mitigado: Fase 0 estabilizou e a Fase 2 removeu o arquivo; o fluxo vive em `mission_flow.gd`. |
| **`class_name State` duplicado em `state_type.gd` (histórico)** | Falha de parse e bloqueio de todo o projeto. | Mitigado: `state_type.gd` foi apagado e restou uma única classe de fluxo (`MissionFlow`). |
| **Path obsoleto em `game_manager.gd:21`** | Briefing aponta para cena inexistente; fluxo de missão quebra. | Corrigir na Fase 0 e adicionar verificação de existência da cena. |
| **Autoloads e ordem de inicialização** | `SaveManager` pode ser usado antes de `GameManager` ou da cena. | Registrar `SaveManager` após `GameManager`; APIs tolerantes a chamadas precoces. |
| **Morte imediata após restore** | Spawn aéreo perto de Flak/inimigo gera loop de morte. | Janela curta de invulnerabilidade pós-restore e spawns seguros definidos no registro. |
| **Save durante transição** | Snapshot captura estado intermediário e restaura comportamento inconsistente. | Gravar somente em checkpoints canônicos, após a transição concluir. |
| **Save único e sem backup** | Corrupção ou sobrescrita acidental perde o progresso. | Escrita atômica com read-back (`.tmp` relido/parseado/validado antes do rename), validação estrita no load e `.bak` opcional na Fase 4. |
| **Campanha encerrada mantém o arquivo** | Após game over/vitória o save continua no disco (CP-4.7), mas não é retomável. | `load_save`/`has_save` rejeitam `pilot_index >= pilots.size()`; **Continuar** fica oculto, o menu avisa “Save inválido — use Novo Jogo.” e apenas **Novo Jogo** apaga o arquivo. |
| **`restore_flags["campaign"]` é informativo** | Pode sugerir que a campanha do snapshot é aplicada no restore pós-morte. | A campanha do snapshot só é aplicada no **Continuar** (`apply_save`); após a morte prevalece a campanha viva. |
| **API de spawn aéreo inexistente hoje** | Só `set_takeoff_mode()` existe (`scripts/player_meshy.gd:122-128`). | `reset_for_spawn(...)` é entrega explícita da Fase 2. |

---

## ❓ Decisões Abertas

1. **Granularidade dos checkpoints:** um checkpoint por estado do design, por enum ou apenas em marcos de gameplay? A v1 usa marcos (`target_run` cobre todo o Reconhecimento); os checkpoints de design em `docs/MISSAO1_DESIGN.md:111`, `:133` e `:153` só serão honrados quando os estados existirem.
2. **`FORM_UP` vira estado canônico?** Hoje existe apenas no código. Se a formação for removida/absorvida pela Navegação, o checkpoint `form_up` deve sair do registro ou permanecer como debug?
3. **Quando habilitar Supressão e Reação Alemã?** Depende de definir seus enums, gatilhos e duração; até lá, não criar checkpoints "fantasma".
4. **Flags de mundo entram na v1.1?** Escopo mínimo provável: ponte destruída, Flak neutralizadas, inimigos vivos. Exige IDs estáveis de objetos de cena.
5. **Continuar leva ao briefing ou direto à missão?** Ir ao briefing permite revisar objetivos, mas exige pular a decolagem; ir direto é mais rápido, porém quebra a fantasia de continuidade.
6. **Convenção de rotação no JSON:** graus (legibilidade) ou radianos (round-trip direto)? Este plano assume graus e conversão no load.

---

## 🔗 Referências

### Documentos

- [`docs/MISSAO1_DESIGN.md`](MISSAO1_DESIGN.md) — fluxo de 8 estados (`:48-169`), checkpoints de design (`:111`, `:133`, `:153`) e tabela de progresso (`:208-219`).
- [`docs/DISCOVERY_MISSAO1.md`](DISCOVERY_MISSAO1.md:54-57) — regra de 3 mortes por checkpoint.
- [`docs/TASKS_CHECKPOINTS.md`](TASKS_CHECKPOINTS.md) — desdobramento executável.
- [`PLANO_DE_DESENVOLVIMENTO.md`](../PLANO_DE_DESENVOLVIMENTO.md) — estilo de fases e progresso do projeto.

### Código

- `scenes/missions/MissionPiave/consts.gd:4-15` — enum `MissionState` com 10 estados.
- `scenes/missions/MissionPiave/mission_piave.gd:12` — `state` sem tipagem; `:48-49` placeholder; `:55-73` `_process` parcial; `:81-102` `start_mission` local; `:105-108` bug `"runaway"`; `:114-130` `_enter_state`; `:204-222` `_position_player`; `:304-337` transições.
- `state.gd`/`state_type.gd` — WIP removido na Fase 0/2; o fluxo atual vive em `scenes/missions/MissionPiave/mission_flow.gd`.
- `scenes/missions/MissionPiave/checkpoint_def.gd`, `checkpoint_registry.gd` — modelo e registro de checkpoints implementados.
- `scripts/save_manager.gd`, `scripts/systems/save_schema.gd` — persistência versionada e schema v1.
- `scripts/player_meshy.gd:122-128` — `set_takeoff_mode()`; `:177-198` — `crash()`, `checkpoint_death()` e `reload_current_scene()`.
- `scripts/game_manager.gd:21` — path obsoleto da cena; `:74-79` `init_objectives()`; `:116-125` `checkpoint_death()`; `:132-135` `save_checkpoint()`; `:146-157` `start_campaign()`/`start_mission()`.
- `scenes/hud/checkpoints.gd:9-15` — OptionButton com `MissionState.keys()` sem conexão.
- `scripts/briefing_screen.gd:25-27` — uso de `mission["scene"]` (quebrado pelo path obsoleto).
- `scripts/ui_screen.gd:3-6` — Novo Jogo chama `start_campaign()` sem limpar save.
- `project.godot:18` — main scene `menu.tscn`; `:22-24` — autoload `GameManager`.

---

> [!NOTE]
> **Estado atual (v1):** Fases 0–7 concluídas; **v1 implementada e auditada (2ª auditoria com N1–N4 corrigidos); 576 checks; correções pós-auditoria aplicadas**. `CheckpointDef`/`CheckpointRegistry` (8 definições, 4 habilitadas) e `MissionFlow` centralizam o fluxo; o `SaveManager` grava em disco (`user://senta_a_pua_save.json`) com escrita atômica e read-back, e o menu oferece **Continuar**; autosave ocorre apenas em checkpoints `enabled && savable` e a morte respeita 3 tentativas por checkpoint. Mortes/campanha são persistidas a cada morte; campanha encerrada mantém o arquivo, mas oculta **Continuar**. A guarda `campaign_started` cobre todos os caminhos de save (F6 incluso) e `restore_flags` é exercitado nos dois ramos.
>
> **Evidências:** **576 checks** em 8 suítes + parse, todas exit 0, e 5 screenshots em [`docs/EVIDENCIA_CHECKPOINTS.md`](EVIDENCIA_CHECKPOINTS.md).
>
> **Próximo passo:** implementar os Estados 2–8 da missão (`docs/MISSAO1_DESIGN.md`) e endereçar o backlog de checkpoints desabilitados (`target_identified`, `attack_target`, `egress`, `return_to_base`). Release export real e input humano de decolagem continuam como validações pendentes.
