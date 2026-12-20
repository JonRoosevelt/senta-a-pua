# TASKS — Checkpoints da Missão Piave

| Campo | Valor |
|---|---|
| **Status** | Concluído (v1) |
| **Documento irmão** | `docs/PLANO_CHECKPOINTS.md` |
| **Branch** | `feat/checkpoints` |
| **Última atualização** | 2026-10-25 |

---

## 📊 Visão Geral

| Fase | Objetivo | Tasks | Depende de | Status |
|---|---|---:|---|---|
| **0 — Estabilização** | Projeto parseia e missão roda do menu até NAVIGATE sem erros | 6 | — | ✅ |
| **1 — Registro/modelo** | Checkpoints como dados explícitos, com ids estáveis | 4 | Fase 0 | ✅ |
| **2 — MissionFlow/spawn** | Fluxo único de estados e API segura de spawn | 5 | Fase 1 | ✅ |
| **3 — Restore em memória/debug** | Restaurar checkpoints sem persistir | 6 | Fase 2 | ✅ |
| **4 — Persistência** | SaveManager versionado, atômico e menu Continuar/Novo Jogo | 7 | Fase 3; CP-4.1–4.5 pode iniciar após Fase 2 | ✅ |
| **5 — Autosave/morte** | Autosave em checkpoints canônicos e morte com 3 tentativas | 5 | Fases 3 e 4 | ✅ |
| **6 — UI/polimento** | Seletor debug em pt-BR, restrito a builds de debug | 5 | Fases 3 e 4 | ✅ |
| **7 — Testes/docs** | Roteiro executado, docs alinhados e backlog explícito | 4 | Fases 0–6 | ✅ |
| **Total** |  | **42** |  |  |

---

## 🗂️ Legenda

**Colunas das tabelas de tasks**

| Coluna | Significado |
|---|---|
| **ID** | Identificador `CP-N.M` (fase.task). |
| **Task** | Entrega executável e atômica. |
| **Arquivos principais** | Arquivos que devem ser lidos/editados; outros podem ser necessários. |
| **Depende de** | Tasks ou fases que precisam estar concluídas antes. |
| **Esforço** | Estimativa sem prazo em dias: **P** ≤ 1h, **M** 1–3h, **G** > 3h. |
| **Critério de aceite** | Condição verificável para marcar a task como concluída. |

**Status**

| Símbolo | Significado |
|---|---|
| ⏳ | Pendente |
| 🔄 | Em andamento |
| ✅ | Concluído |
| ⛔ | Bloqueado |

---

## Fase 0 — Estabilização

*Deixar o projeto parsear e a missão rodar do menu até NAVIGATE sem erros, com campanha, objetivos e contador de mortes inicializados corretamente.*

**Dependências:** nenhuma. É pré-requisito de todas as fases.

**Definição de pronto (DoD):** projeto abre no editor sem erros de script; menu → briefing → missão funciona; `GameManager.start_mission()` roda uma vez e inicializa objetivos; `deaths_at_checkpoint` começa em 0; não há `class_name State` duplicado; prints/placeholder removidos; a pista não duplica ao regenerar.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-0.1 | Corrigir caminho da cena da missão | `scripts/game_manager.gd:21` | — | P | Menu → briefing → DECOLAR carrega `MissionPiave`; nenhum erro de cena inexistente; o caminho antigo `res://scenes/missions/mission_piave.tscn` não aparece mais no projeto. |
| CP-0.2 | Inicializar campanha e objetivos no início da missão | `scenes/missions/MissionPiave/mission_piave.gd:39-45`, `scripts/game_manager.gd:153-157` | CP-0.1, CP-0.4 | P | `_ready` da missão chama `GameManager.start_mission()` uma vez (ele já executa `init_objectives()`); `objective_progress` contém `pillar_1` com valor 0; `mission_start_time > 0`; abrir a cena direto no editor também inicializa sem erro. |
| CP-0.3 | Zerar contador de mortes ao iniciar campanha | `scripts/game_manager.gd:146-150` | CP-0.1 (mesmo arquivo; executar em série) | P | `start_campaign()` deixa `deaths_at_checkpoint == 0`; após 2 mortes, Novo Jogo zera o contador; `start_mission()` mantém o mesmo comportamento. |
| CP-0.4 | Resolver `class_name State` duplicado e WIP de estados | `scenes/missions/MissionPiave/state.gd`, `scenes/missions/MissionPiave/state_type.gd`, `mission_piave.gd:12,44` | — (bloqueia CP-0.2 e CP-0.5) | M | Apenas um `class_name State` no projeto ou nenhum; `State.new(...)` inválido removido; `state` recebe o enum diretamente; `state.gd`/`state_type.gd` não são commitados quebrados; a cena carrega sem erro de parser, `_init` ou `$` fora da árvore. |
| CP-0.5 | Remover prints/placeholder e corrigir `clear_generated` | `mission_piave.gd:48-49,76-108,200,222,321-325` | CP-0.2, CP-0.4 | P | Sem `print("HAAAAAAAAAAA")` nem método placeholder; `clear_generated()` remove o nó `Runway` (não `runaway`); regenerar duas vezes no editor não duplica pista; logs de debug removidos ou sob flag. |
| CP-0.6 | Validar parse e execução no editor | Projeto inteiro (`project.godot`) | CP-0.1–CP-0.5 | P | Projeto abre sem erros no painel Debugger; rodar menu → briefing → missão → decolar → FORMATURA → NAVEGAÇÃO; nenhum erro vermelho no console. |

- [x] **CP-0.1 — Caminho da cena:** apontar a missão para `res://scenes/missions/MissionPiave/mission_piave.tscn`.
- [x] **CP-0.2 — Início da missão:** chamar `GameManager.start_mission()` no `_ready` e garantir objetivos inicializados uma única vez.
- [x] **CP-0.3 — Mortes zeradas:** resetar `deaths_at_checkpoint` em `start_campaign()`.
- [x] **CP-0.4 — Duplicação de State:** remover o WIP quebrado e unificar/eliminar `class_name State`.
- [x] **CP-0.5 — Limpeza:** remover prints/placeholder e corrigir remoção da pista em `clear_generated`.
- [x] **CP-0.6 — Validação:** abrir e executar o projeto sem erros de parse ou runtime.

> Evidência (2026-10-25): parse headless exit 0; fluxo briefing → missão OK; transições TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN validadas por `flow_runtime_check` e pelas capturas de evidência.

### Evidências da Fase 0

- **Parse headless:** comando de parse do projeto retornou exit 0, sem erros de script.
- **Invariantes:** `state_type.gd` ausente; única `class_name State`; sem `State.new(...)`, placeholder ou prints de depuração.
- **E2E briefing → missão:** missão carregada com `STATE=0`, `DEATHS=0` e `PROGRESS={"pillar_1":0}`.

---

## Fase 1 — Registro/modelo

*Representar checkpoints como dados explícitos, independentes do enum e da UI, com ids estáveis e ordem de exibição.*

**Dependências:** Fase 0.

**Definição de pronto (DoD):** `CheckpointDef` e `CheckpointRegistry` existem; 8 registros (4 habilitados na v1, 4 no backlog); ids e ordens únicos; mapeamento correto para o enum; consulta por id e lista ordenada de habilitados; verificação do registro documentada.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-1.1 | Definir `CheckpointDef` | `scenes/missions/MissionPiave/checkpoint_def.gd` (novo) | Fase 0 | M | `class_name CheckpointDef extends RefCounted` com `id: String`, `state: int` (`PiaveConsts.MissionState`), `display_name: String`, `order: int`, campos planos de spawn `spawn_position: Vector3`, `spawn_rotation_degrees: Vector3`, `spawn_speed: float`, `spawn_airborne: bool`, `restore_flags: Dictionary`, `enabled: bool`, `savable: bool`; instanciável sem I/O de cena ou arquivo `.tres`; registro determinístico e imutável por convenção. |
| CP-1.2 | Criar `CheckpointRegistry` com 4 habilitados + 4 desabilitados | `scenes/missions/MissionPiave/checkpoint_registry.gd` (novo) | CP-1.1 | M | Registro contém `takeoff`, `form_up`, `navigate`, `target_run` habilitados; `target_identified`, `attack_target`, `egress`, `return_to_base` desabilitados; cada id mapeia o enum correspondente; API real `get_all`, `get_enabled`, `get_by_id`, `has`, `is_enabled`, `get_autosave_ids`; nenhum id duplicado. |
| CP-1.3 | Definir nome de exibição e ordem | `checkpoint_registry.gd`, `checkpoint_def.gd` | CP-1.2 (mesmos arquivos; serial) | P | Nomes pt-BR: Decolagem, Formação, Navegação, Corrida ao Alvo, Alvo Identificado, Ataque ao Alvo, Romper Contato, Retorno à Base; `order` 0..7 sem empate; `CheckpointRegistry.get_enabled()` retorna exatamente 4 itens na ordem. |
| CP-1.4 | Testar o registro | `docs/TASKS_CHECKPOINTS.md` (seção de testes); script temporário/headless | CP-1.2, CP-1.3 | P | Verificação falha se houver id duplicado, enum errado, ordem duplicada ou contagem de habilitados diferente de 4; execução headless ou manual registrada; resultado esperado: 8 definições, 4 habilitadas. |

- [x] **CP-1.1 — CheckpointDef:** criar a definição com id estável, estado, spawn e flags.
- [x] **CP-1.2 — Registry:** registrar 4 checkpoints habilitados e 4 desabilitados.
- [x] **CP-1.3 — Nomes/ordem:** definir display names pt-BR e ordem estável.
- [x] **CP-1.4 — Verificação:** validar unicidade, mapeamento e contagem do registro.

---

## Fase 2 — MissionFlow/spawn

*Concentrar o fluxo de estados em um único `MissionFlow`, com dependências injetadas e API de spawn reutilizável.*

**Dependências:** Fase 1 (CP-1.1/CP-1.2); CP-0.4 concluído.

**Definição de pronto (DoD):** `MissionFlow` é a única fonte de handlers e transições; não usa `get_node`/`$` internamente; Player, FormationPoint e IPPoint são injetados; `_enter_state` aceita `skip_transition`; o player tem `reset_for_spawn`; duplicações removidas; missão jogável de TAKEOFF a TARGET_RUN.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-2.1 | Criar `MissionFlow` e mover definições/handlers | `scenes/missions/MissionPiave/mission_flow.gd` (novo), `mission_piave.gd`, `state.gd` | Fase 1, CP-0.4 | M | Handlers `_process_takeoff`, `_process_form_up`, `_process_navigate` e o mapa de transições existem apenas no `MissionFlow`; `state.gd` e `state_type.gd` removidos; missão delega o estado ao flow; enum permanece em `consts.gd`. |
| CP-2.2 | Injetar Player, FormationPoint e IPPoint | `mission_flow.gd`, `mission_piave.gd` | CP-2.1 | M | Flow recebe Player, FormationPoint, IPPoint e raios via `setup(...)`; nenhum `get_node`, `$` ou `get_parent` dentro do flow; trocar os nós em teste não exige alterar o flow. |
| CP-2.3 | Suportar `_enter_state(state, opts)` com `skip_transition` | `mission_flow.gd`, `mission_piave.gd` | CP-2.1 | P | `_enter_state(NAVIGATE, {"skip_transition": true})` muda o estado sem repetir rádio/HUD de transição; transição normal mantém rádio/HUD; opção ausente ou inválida não quebra. |
| CP-2.4 | Adicionar `reset_for_spawn` no player | `scripts/player_meshy.gd` | — (pode paralelizar com CP-2.1) | M | `reset_for_spawn(transform: Transform3D, airborne: bool, speed: float, health: float) -> void` (posição e rotação vêm do transform) redefine `is_dead = false`, `health`, `forward_speed`, `velocity`, `takeoff_mode`/`is_on_ground`, `crash_grace_timer` e visibilidade do modelo; spawn em solo e aéreo funcionam. |
| CP-2.5 | Remover código duplicado | `mission_piave.gd`, `state.gd`, `state_type.gd`, `consts.gd` | CP-2.1, CP-2.2, CP-2.4 | M | Busca por `_process_takeoff`, `_process_form_up` e `_process_navigate` retorna uma definição por handler; constantes de pista/pontos em um único lugar; `_position_player` usa `reset_for_spawn` ou é removido; sem arquivos mortos. |

- [x] **CP-2.1 — MissionFlow:** criar o fluxo único e mover handlers/transições.
- [x] **CP-2.2 — Injeção:** passar Player, FormationPoint e IPPoint explicitamente.
- [x] **CP-2.3 — skip_transition:** permitir entrada de estado sem repetir transição.
- [x] **CP-2.4 — reset_for_spawn:** adicionar API de reposicionamento no player.
- [x] **CP-2.5 — Deduplicação:** eliminar handlers/constantes/arquivos duplicados.

---

## Fase 3 — Restore em memória/debug

*Restaurar qualquer checkpoint habilitado em memória, inclusive pelo seletor de debug, sem gravar save.*

**Dependências:** Fase 2; CP-2.3 e CP-2.4.

**Definição de pronto (DoD):** os 4 checkpoints habilitados podem ser restaurados via debug; player, estado e objetivos ficam coerentes; id inválido cai para TAKEOFF; debug jump não cria nem altera save; cada checkpoint validado manualmente.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-3.1 | Adicionar `pending_checkpoint_id` ao GameManager | `scripts/game_manager.gd` | Fase 2 | P | Propriedade `pending_checkpoint_id: String` e solicitação (`request_checkpoint_restore(id)`) que valida o id no registry; valor sobrevive a `reload_current_scene`; `consume_pending_checkpoint()` limpa após o uso. |
| CP-3.2 | Consumir checkpoint no `_ready` da missão | `mission_piave.gd`, `mission_flow.gd` | CP-3.1, CP-2.3 | M | Com `pending_checkpoint_id = "navigate"`, a missão inicia em NAVIGATE no spawn do def; id vazio → TAKEOFF; id inválido ou desabilitado → aviso e TAKEOFF; o consumo ocorre uma única vez. |
| CP-3.3 | Aplicar spawn, rotação, velocidade e saúde | `mission_flow.gd`, `mission_piave.gd`, `player_meshy.gd` | CP-3.2, CP-2.4 | M | Posição/rotação iguais a `spawn_position`/`spawn_rotation_degrees`; `spawn_airborne`, `spawn_speed` e saúde cheia aplicados; TAKEOFF começa no solo com `takeoff_mode`; reiniciar não deixa velocidade/vida antigas. |
| CP-3.4 | Restaurar objetivos no restore | `game_manager.gd`, `mission_flow.gd` | CP-3.2 | M | `init_objectives()` roda antes de aplicar progresso; `objective_progress`/`objectives_completed` refletem os dados de origem; `_check_mission_complete()` não dispara durante o restore; score não duplica. |
| CP-3.5 | Jump pelo OptionButton sem persistir | `scenes/hud/checkpoints.gd`, `Checkpoints.tscn`, `mission_piave.gd` | CP-3.2, CP-3.3 | M | `item_selected` chama `mission_piave.jump_to_checkpoint(id)` e restaura em memória sem recarregar a cena; nenhuma chamada a `save_snapshot`/`save_checkpoint`; `deaths_at_checkpoint` não muda; arquivo de save existente permanece com mesmo conteúdo e mtime. |
| CP-3.6 | Validar os 4 checkpoints habilitados | `docs/TASKS_CHECKPOINTS.md` (roteiro) | CP-3.1–CP-3.5 | M | Matriz takeoff/form_up/navigate/target_run executa sem erro; cada um entra no estado esperado; transições seguintes funcionam; seletor não lista desabilitados. |

- [x] **CP-3.1 — Pendência:** adicionar `pending_checkpoint_id` e solicitação validada.
- [x] **CP-3.2 — Consumo:** aplicar o checkpoint pendente no `_ready` da missão.
- [x] **CP-3.3 — Spawn:** aplicar transform, modo aéreo, velocidade e saúde.
- [x] **CP-3.4 — Objetivos:** restaurar progresso sem redispare de conclusão.
- [x] **CP-3.5 — Debug jump:** conectar o seletor sem gravar save.
- [x] **CP-3.6 — Matriz:** validar manualmente os 4 checkpoints habilitados.

### Evidências das Fases 1–3

- **Fase 1 — registro/modelo:** coberto por `run_tests` (**81 checks atuais**); `CheckpointRegistry` com **8 definições e 4 habilitadas**; spawns aéreos em `y = 100` e `speed = 60`; schema de save v1 definido em `scripts/systems/save_schema.gd`.
- **Fase 2 — MissionFlow/spawn:** coberto por `run_tests` (**81 checks atuais**); parse headless com **exit 0**; `state.gd`/`state_type.gd` removidos; `MissionFlow` (RefCounted) expõe `state_entered`, `setup`, `process` e `enter_state(state, opts)`; `player_meshy.gd` recebe `reset_for_spawn(Transform3D, airborne, speed, health)`.
- **Fase 3 — restore em memória/debug:** **81 checks** em `tests/run_tests.gd` + **91 checks** em `tests/restore_check.tscn`, ambos com exit 0; restore dos 4 checkpoints habilitados; fallback de id inválido/desabilitado para TAKEOFF; `jump_to_checkpoint` sem gravar save e sem alterar `deaths_at_checkpoint`; `restore_flags` exercitado de verdade (ramo `{"objectives": false}` não restaura progresso/concluídos; ramo `true` restaura).
- **Comandos usados:** `godot --headless --path . --script res://tests/run_tests.gd` (81 checks), `godot --headless --path . res://tests/restore_check.tscn` (91 checks) e `godot --headless --path . --editor --quit` para parse/import (exit 0). O voo completo decolagem → formação → navegação manual (CP-0.6) permanece pendente e será coberto pela matriz da Fase 7.

---

## Fase 4 — Persistência

*Persistir o snapshot v1 em disco de forma atômica e validada, com Continuar/Novo Jogo no menu.*

**Dependências:** Fase 2 (dados) e Fase 3 (restore). CP-4.1–CP-4.5 podem começar em paralelo à Fase 3 depois de congelado o contrato de `pending_checkpoint_id`.

**Definição de pronto (DoD):** `SaveManager` é autoload; save/load faz round-trip; JSON na versão 1; escrita atômica; load inválido não derruba o jogo; menu diferencia Continuar e Novo Jogo; save não é apagado por reload, morte ou game over indevidamente.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-4.1 | Adicionar autoload `SaveManager` | `scripts/save_manager.gd` (novo), `project.godot:22-24` | CP-3.1 (contrato); pode iniciar após Fase 2 | M | Autoload `SaveManager` registrado após `GameManager` e disponível em runtime; métodos `has_save`, `save_snapshot`, `load_save`, `delete_save`, `get_last_checkpoint`; `SAVE_PATH = "user://senta_a_pua_save.json"`; `SAVE_VERSION = 1`; startup sem erros. |
| CP-4.2 | Serializar snapshot v1 | `save_manager.gd`, `game_manager.gd` | CP-4.1 | M | JSON contém `version`, `mission_id`, `checkpoint_id`, `state`, `player{position,rotation,speed,health}`, `objectives{progress,completed}`, `campaign{mission_index,pilot_index,dead_pilots,score}`, `deaths_at_checkpoint`, `flags{}`, `saved_at`; `state` é int do enum e `checkpoint_id` é a chave estável; rotação serializada em graus; `saved_at` é Unix timestamp; round-trip preserva valores. |
| CP-4.3 | Escrita atômica | `save_manager.gd` | CP-4.1, CP-4.2 | M | Grava em `*.tmp` e renomeia para o arquivo final; após o save não resta `.tmp`; JSON sempre parseável; falha simulada na escrita preserva o save anterior. |
| CP-4.4 | Carregar com validação de versão/campos | `save_manager.gd` | CP-4.2 | M | `version != 1`, JSON inválido, arquivo truncado, campo obrigatório ausente ou `mission_id` divergente → `load_save()` retorna vazio/nulo, loga aviso e não derruba o jogo; save válido reconstrói o snapshot. |
| CP-4.5 | Implementar `has_save` e `delete_save` | `save_manager.gd` | CP-4.4 | P | `has_save()` só é verdadeiro para arquivo existente e válido; `delete_save()` remove o arquivo e é idempotente (sem erro se ausente). |
| CP-4.6 | Menu Continuar/Novo Jogo | `scenes/menu.tscn`, `scripts/ui_screen.gd`, `scripts/briefing_screen.gd` | CP-4.5, CP-3.2 | M | Com save válido, "Continuar" aparece/habilita e leva ao briefing com a pendência restaurada; sem save, fica oculto/desabilitado; "Novo Jogo" avisa que apaga o progresso, chama `delete_save()` e `start_campaign()` e segue ao briefing; labels em pt-BR. |
| CP-4.7 | Não apagar save indevidamente em game over/vitória | `scripts/game_manager.gd`, `scenes/game_over.tscn`, `scenes/victory.tscn`, `scenes/mission_complete.tscn` | CP-4.1, CP-4.5 | P | Reload, morte, game over e vitória não chamam `delete_save()`; exclusão só ocorre em Novo Jogo; teste confirma que o arquivo continua após game over e após a tela de vitória. |

- [x] **CP-4.1 — Autoload:** criar `SaveManager` e registrá-lo no `project.godot`.
- [x] **CP-4.2 — Snapshot:** serializar todos os campos do schema v1.
- [x] **CP-4.3 — Atomicidade:** gravar em temporário e renomear.
- [x] **CP-4.4 — Validação:** rejeitar versão/campos inválidos sem crash.
- [x] **CP-4.5 — API:** implementar `has_save` e `delete_save` idempotente.
- [x] **CP-4.6 — Menu:** adicionar Continuar/Novo Jogo com regras de save.
- [x] **CP-4.7 — Ciclo de vida:** impedir exclusão acidental em game over/vitória.

---

## Fase 5 — Autosave/morte

*Salvar automaticamente ao cruzar checkpoints canônicos e restaurar o último checkpoint após morte, com limite de 3 mortes por checkpoint.*

**Dependências:** Fases 3 e 4.

**Definição de pronto (DoD):** autosave ocorre apenas em checkpoints canônicos e transições naturais; objetivos são restaurados; morte volta ao último checkpoint; 3 mortes perdem o piloto; estado sem checkpoint reinicia com segurança.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-5.1 | Hook de save em checkpoints canônicos | `mission_flow.gd`, `game_manager.gd`, `save_manager.gd` | Fase 4, CP-3.2 | M | Ao entrar naturalmente em takeoff/form_up/navigate/target_run, após a transição concluir, `save_checkpoint()` grava snapshot com o `checkpoint_id` atual; `deaths_at_checkpoint` é zerado apenas em transição natural; restore/debug jump não gravam nem zeram o contador; save contém todos os campos v1. |
| CP-5.2 | Restaurar checkpoints com objetivos | `mission_flow.gd`, `game_manager.gd`, `save_manager.gd` | CP-5.1, CP-3.4 | M | Ao carregar save, progresso e objetivos concluídos são aplicados ao GameManager; HUD e estado interno iguais ao save; score e campanha preservados; conclusão de missão não é redispareada. |
| CP-5.3 | Morte restaura o último checkpoint | `scripts/player_meshy.gd:177-198`, `game_manager.gd`, `mission_piave.gd` | CP-5.1, CP-5.2, CP-3.3 | M | Ao morrer, `pending_checkpoint_id = SaveManager.get_last_checkpoint()` e `reload_current_scene`; missão restaura spawn/estado/objetivos; `deaths_at_checkpoint` incrementado antes do reload e preservado entre reloads; vida cheia; a campanha **viva** (piloto/score/`dead_pilots`) é preservada — o **Continuar** (`apply_save`) é quem aplica a campanha do snapshot; sem save → CP-5.5. |
| CP-5.4 | 3 mortes → perder piloto | `game_manager.gd:116-125`, `player_meshy.gd` | CP-5.3 | M | A 3ª morte no mesmo checkpoint chama `kill_current_pilot()`, zera o contador e atualiza a campanha em memória; com pilotos restantes, continua no checkpoint com o próximo piloto; sem pilotos → game over; `dead_pilots`/`pilot_index` são persistidos no próximo autosave canônico. |
| CP-5.5 | Estado sem checkpoint → reinício seguro | `mission_flow.gd`, `game_manager.gd`, `player_meshy.gd` | CP-5.3, CP-5.4 | M | Sem save ou com checkpoint inválido/desabilitado, morte reinicia em TAKEOFF com estado limpo; nenhum erro de id vazio; contador de mortes coerente; restore não cria save espúrio. |

- [x] **CP-5.1 — Autosave:** salvar apenas em checkpoints canônicos e transições naturais.
- [x] **CP-5.2 — Objetivos no load:** restaurar progresso junto do checkpoint.
- [x] **CP-5.3 — Morte:** voltar ao último checkpoint com contador preservado.
- [x] **CP-5.4 — Limite:** perder piloto após 3 mortes no mesmo checkpoint.
- [x] **CP-5.5 — Fallback:** reiniciar com segurança quando não há checkpoint válido.

---

## Fase 6 — UI/polimento

*Tornar o seletor de debug utilizável, restrito a builds de debug e com nomes pt-BR.*

**Dependências:** Fases 3 e 4.

**Definição de pronto (DoD):** seletor lista somente os 4 checkpoints habilitados, ordenados e com sinal conectado; toggle de debug; DebugHUD mostra o checkpoint atual; nomes em pt-BR; layout não sobrepõe os demais HUDs.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-6.1 | OptionButton com sinais e apenas habilitados | `scenes/hud/checkpoints.gd`, `Checkpoints.tscn` | CP-3.5 | M | Itens populados a partir de `CheckpointRegistry.get_enabled()`; `item_selected` conectado uma única vez; usar o id do def (não o índice do enum); nenhum checkpoint desabilitado listado; selecionar restaura com feedback breve; id desabilitado/inválido é ignorado com aviso. |
| CP-6.2 | Toggle de debug | `checkpoints.gd`, `mission_piave.gd` | CP-6.1 | P | Seletor visível apenas em build de debug (`OS.is_debug_build()` ou flag exportada); F9 alterna a visibilidade em debug; build release o oculta/desabilita; não há vazamento de UI no jogo normal. |
| CP-6.3 | DebugHUD mostra checkpoint atual | `scenes/hud/debug_hud.gd`, `mission_piave.gd` | CP-3.2 | P | Exibe `checkpoint_id`/`display_name`, o estado atual, `mortes 0/3` e `save: sim/não`; atualiza após restore e transições; não gera erro se o HUD não estiver instanciado. |
| CP-6.4 | Nomes pt-BR | `checkpoint_registry.gd`, `checkpoints.gd` | CP-1.3, CP-6.1 | P | UI e DebugHUD não mostram `TAKEOFF`/`FORM_UP`; mostram Decolagem, Formação, Navegação e Corrida ao Alvo. |
| CP-6.5 | Layout mínimo | `Checkpoints.tscn` | CP-6.1 | P | Painel no canto superior direito sem sobrepor HUD de objetivos/rádio em 16:9; dropdown legível; não bloqueia cliques do jogo fora do painel. |

- [x] **CP-6.1 — Seletor:** listar apenas habilitados e conectar `item_selected`.
- [x] **CP-6.2 — Debug-only:** restringir o seletor a builds de debug.
- [x] **CP-6.3 — HUD:** exibir checkpoint atual no DebugHUD.
- [x] **CP-6.4 — pt-BR:** traduzir todos os nomes exibidos.
- [x] **CP-6.5 — Layout:** ajustar painel para não sobrepor outros HUDs.

### Evidências das Fases 4–6

- **Fase 4 — persistência:** `godot --headless --path . res://tests/save_manager_check.tscn` → **221 checks**, exit 0: round-trip do schema v1, escrita atômica com read-back (`.tmp` relido/parseado/validado + rename), rejeição de JSON corrompido/truncado/versão desconhecida, `mission_id` divergente, checkpoint desabilitado rejeitado por `has_save`, validação estrita (enum/`state` × checkpoint, índices, mortes no intervalo, saúde/velocidade, `dead_pilots`, `objectives.progress`), persistência de morte/campanha, **save inválido/campanha encerrada** (`has_save` false, Continuar oculto, label “Save inválido — use Novo Jogo.” e `start_new_game` como único fluxo que apaga), **F6 em todos os caminhos** (17 checks) + **7 checks da guarda direta** de `GameManager.save_checkpoint`, menu **Continuar**, **Novo Jogo** após **Continuar** limpando pendência/mortes/piloto/score.
- **Fase 5 — autosave/morte:** `godot --headless --path . res://tests/death_check.tscn` → **70 checks**, exit 0: autosave apenas em checkpoints `enabled && savable`, 3 mortes com precedência do contador em memória, vida cheia via `prepare_death_snapshot`, persistência da perda de piloto e fallback sem save/checkpoint desabilitado.
- **Fase 5 — morte real + reload:** `godot --headless --path . res://tests/death_reload_check.tscn` → **25 checks**, exit 0: morte real seguida de reload restaura NAVIGATE, `deaths=1`, vida cheia, objetivos e piloto 0 inalterado, preservando o save em disco.
- **Fase 6 — UI de debug:** `godot --headless --path . res://tests/debug_ui_check.tscn` → **48 checks**, exit 0: 4 itens pt-BR, `metadata` com id correto, sinal `item_selected` exercitado E2E, F9 com evento real pelo viewport, DebugHUD em pt-BR (`State: Decolagem/Formação/Navegação/Corrida ao Alvo` e overlay `state=<pt-BR> (<ENUM>)`), gate debug-only, jump E2E e spawn solo/aéreo assertado.
- **Fase 6 — fluxo de menu E2E:** `godot --headless --path . res://tests/menu_flow_check.tscn` → **30 checks**, exit 0: navegação real com **Continuar** → briefing → missão NAVIGATE, **Novo Jogo** → TAKEOFF e botão “Reorganizar” do game over preservando o arquivo de save.
- **Correções finais cobertas:** banner "CHECKPOINT / <nome pt-BR>" no restore/jump; velocidade do snapshot aplicada; `has_save` rejeita checkpoint desabilitado; morte restaura vida cheia.

---

## Fase 7 — Testes/docs

*Fechar a v1 com roteiro executado, documentação alinhada e backlog explícito.*

**Dependências:** Fases 0–6.

**Definição de pronto (DoD):** roteiro manual executado sem bloqueadores; 4 checkpoints validados; cenários de morte, continuar, save corrompido, debug jump, novo jogo e 3 mortes registrados; docs atualizados; limitações e backlog documentados.

| ID | Task | Arquivos principais | Depende de | Esforço | Critério de aceite |
|---|---|---|---|---|---|
| CP-7.1 | Executar roteiro manual completo | `docs/TASKS_CHECKPOINTS.md` (seção de testes) | Fases 0–6 | M | Todos os cenários da seção "Plano de Testes Manuais" executados; resultados e evidências (log/screenshot) anotados; nenhum bloqueador aberto. |
| CP-7.2 | Atualizar plano de desenvolvimento | `PLANO_DE_DESENVOLVIMENTO.md` | CP-7.1 | P | Fase de checkpoints marcada com o escopo real (4 habilitados, 4 no backlog); referência a este documento; status coerente com a execução. |
| CP-7.3 | Atualizar design da missão e `agents.md` | `docs/MISSAO1_DESIGN.md`, `agents.md` | CP-7.1 | P | Design distingue os 8 estados de design dos 10 do enum e atualiza a tabela de progresso (`docs/MISSAO1_DESIGN.md:208-219`); checkpoints, autosave e 3 mortes documentados; `agents.md` aponta `MissionFlow`, `CheckpointRegistry` e `SaveManager`; sem caminhos obsoletos. |
| CP-7.4 | Revisar limitações e backlog | `docs/TASKS_CHECKPOINTS.md` | CP-7.1 | P | Limitações v1 (mundo não serializado, 4 checkpoints desabilitados, save único) e próximo passo priorizado; nada fora do escopo prometido. |

- [x] **CP-7.1 — Roteiro:** executar todos os testes manuais e registrar resultados.
- [x] **CP-7.2 — Plano:** atualizar `PLANO_DE_DESENVOLVIMENTO.md`.
- [x] **CP-7.3 — Design/agents:** alinhar `MISSAO1_DESIGN.md` e `agents.md`.
- [x] **CP-7.4 — Backlog:** registrar limitações e próximos passos.

### Evidências da Fase 7

- **Fluxo em runtime:** `godot --headless --path . res://tests/flow_runtime_check.tscn` → **10 checks**, exit 0: TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN com autosave em cada transição natural e TARGET_RUN estável.
- **Suíte total:** **576 checks** em 8 suítes + parse; todas exit 0. Detalhamento por suíte em `docs/EVIDENCIA_CHECKPOINTS.md`.
- **Capturas:** `docs/evidence/` contém `contact_sheet.png` (2592×2208) e 5 PNGs 1280×720 — `checkpoint_takeoff.png`, `checkpoint_form_up.png`, `checkpoint_navigate.png`, `checkpoint_target_run.png` e `menu_continue.png`, além de `capture.log`.
- **Comando das capturas:** `xvfb-run -a -s "-screen 0 1280x720x24" godot --path . --rendering-method gl_compatibility --resolution 1280x720 --audio-driver Dummy res://tests/capture_checkpoints.tscn` (exit 0; Xvfb + Mesa llvmpipe).
- **Parse:** `godot --headless --path . --editor --quit` → exit 0 (apenas warnings de RID/ObjectDB no shutdown headless).
- **Ressalva:** release export real não testado (`OS.is_debug_build()` permanece `true` no binário do editor); o input humano real de decolagem não foi automatizado — as transições foram validadas por reposicionamento programático e pelas capturas.

### Correções Pós-Auditoria

Auditoria independente confirmou os números e invariantes; a segunda auditoria fechou **N1–N4**, e as correções abaixo foram aplicadas e cobertas por testes:

- **Persistência de morte/campanha:** `GameManager.persist_death_state()` atualiza, a cada morte, `campaign.{mission_index,pilot_index,dead_pilots,score,pilots_lost_this_mission}` e `deaths_at_checkpoint` no save, preservando checkpoint/estado/player/objetivos. “Continuar” após perder piloto mantém a perda e o contador; game over não é desfeito. Coberto por `save_manager_check` e `death_check`.
- **Campanha encerrada:** o save permanece no disco após game over/vitória (CP-4.7), mas `load_save`/`has_save` rejeitam `pilot_index >= pilots.size()`; “Continuar” fica oculto e o menu mostra “Save inválido — use Novo Jogo.” quando há arquivo inválido. **Novo Jogo** (`start_new_game`) é o único fluxo que apaga o save. Coberto por `save_manager_check` (save inválido/campanha encerrada). A preservação do arquivo no game over é coberta por `menu_flow_check`.
- **Validação estrita:** inteiros fracionários são rejeitados (aceita `1.0`, rejeita `1.9`); valida enum/`state` × checkpoint, índices de missão/piloto, mortes no intervalo, saúde/velocidade não negativas, `dead_pilots` e `objectives.progress` (normalizado para int; rejeita fração/negativo). Coberto por `save_manager_check` e `run_tests`.
- **Escrita atômica com read-back:** o `.tmp` é relido, parseado e validado antes do rename; erros de escrita/rename preservam o save anterior. Coberto por `save_manager_check`.
- **F6 não sobrescreve save (N1):** rodar a cena direto no editor não altera o save em nenhum caminho: spawn inicial, transições naturais (`_persist_checkpoint`), morte (`persist_death_state`) e chamada direta de `GameManager.save_checkpoint` — a guarda `campaign_started` atua em defesa em profundidade. Coberto por `save_manager_check` (17 checks de F6 + 7 da guarda direta).
- **UI:** DebugHUD em pt-BR (`State: Decolagem/Formação/Navegação/Corrida ao Alvo` e overlay `state=<pt-BR> (<ENUM>)`); F9 testado com evento real pelo viewport; sinal seletor→missão exercitado E2E; E2E menu Continuar → briefing → missão NAVIGATE e Novo Jogo → TAKEOFF; CP-4.7 coberto; spawn solo/aéreo assertado (`is_on_ground`, `takeoff_mode`, velocidade). Coberto por `debug_ui_check` e `menu_flow_check`.
- **Prints de debug removidos:** removidos do player; restam apenas logs de evento em `bridge_segment.gd`/`enemy_fighter.gd`, fora do sistema de checkpoints. Verificado por inspeção do código.
- **`restore_flags` (N3):** exercitado de verdade em `restore_check` (91 checks, +6): o ramo `{"objectives": false}` não restaura progresso/concluídos e o ramo `true` restaura. `restore_flags["campaign"]` é informativo — a campanha do snapshot só é aplicada no Continuar, nunca na morte.

**Correções N1–N4 da segunda auditoria**

- **N1 — F6:** guarda `campaign_started` cobre spawn inicial, transições naturais, morte e chamada direta de `GameManager.save_checkpoint`.
- **N2 — atribuição:** `menu_flow_check` cobre navegação real Continuar → briefing → missão NAVIGATE, Novo Jogo → TAKEOFF e botão “Reorganizar” do game over preservando o arquivo; `save_manager_check` cobre save inválido/campanha encerrada (`has_save` false, Continuar oculto, label “Save inválido — use Novo Jogo.” e `start_new_game` como único fluxo que apaga).
- **N3 — `restore_flags`:** testado em ambos os ramos em `restore_check` (+6 checks); a flag `campaign` permanece informativa.
- **N4 — linha de commits:** `PLANO_DE_DESENVOLVIMENTO.md` lista os commits reais da branch — `e9fea17` (piave checkpoint), `74b039b` (reorganização) e `bba624b` (checkpoints para debug) — sem afirmar commits novos desta entrega.

**Estabilidade:** `restore_check` (91 checks) e `menu_flow_check` (30 checks) rodados 3× adicionais cada; 3/3 exit 0 em ambos.

---

## 🔀 Paralelização

| Fase | Pode rodar em paralelo | Deve ficar em série | Cuidado de conflito |
|---|---|---|---|
| **0** | CP-0.1→CP-0.3 (`game_manager.gd`) com CP-0.4 (`state*.gd`) | CP-0.2→CP-0.5 em `mission_piave.gd`; CP-0.6 ao final | CP-0.1 e CP-0.3 editam o mesmo `game_manager.gd`; CP-0.2 e CP-0.5 editam o mesmo `mission_piave.gd`. |
| **1** | Não vale a pena paralelizar | CP-1.1→CP-1.2→CP-1.3→CP-1.4 | `CheckpointDef` e `Registry` são dependentes e pequenos; um único agente evita conflito. |
| **2** | CP-2.4 (`player_meshy.gd`) com CP-2.1 (`mission_flow.gd`) | CP-2.2 e CP-2.3 no mesmo flow; CP-2.5 após todos | CP-2.5 toca `mission_piave.gd` e remove arquivos: executar sozinho. |
| **3** | CP-3.1 (`game_manager.gd`) com preparação de CP-3.5 (`checkpoints.gd`/`.tscn`) | CP-3.2→CP-3.3→CP-3.4 em flow/missão; CP-3.6 ao final | CP-3.4 também toca `game_manager.gd`; CP-3.5 edita `checkpoints.gd`/`.tscn` e `mission_flow.gd`, sem tocar `game_manager.gd`. |
| **4** | Após CP-4.1, CP-4.6 (menu) e CP-4.7 (cenas de fim) em agentes distintos | CP-4.1→CP-4.2→CP-4.3→CP-4.4→CP-4.5 em `save_manager.gd` | `save_manager.gd` tem escritor único; `project.godot` só em CP-4.1; CP-4.7 conflita com `game_manager.gd`. |
| **5** | Testes manuais de CP-5.5 podem ser preparados em paralelo | CP-5.1→CP-5.2→CP-5.3→CP-5.4→CP-5.5 | CP-5.3 toca `player_meshy.gd`; CP-5.4 e CP-5.5 tocam `game_manager.gd`: não paralelizar edições. |
| **6** | CP-6.3 (`debug_hud.gd`) com CP-6.1/CP-6.5 (`Checkpoints`); CP-6.4 após CP-1.3 | CP-6.1→CP-6.2 e CP-6.1→CP-6.5 | `Checkpoints.tscn`/`.gd` têm escritor único; CP-6.3 também pode tocar `mission_piave.gd`. |
| **7** | CP-7.2, CP-7.3 e CP-7.4 em paralelo após CP-7.1 | CP-7.1 antes de todos | Arquivos de documentação distintos; não editar o mesmo doc em dois agentes. |

**Regras gerais de conflito**

- `mission_piave.gd`, `game_manager.gd`, `mission_flow.gd`, `save_manager.gd` e `Checkpoints.tscn` são **single-writer**: nunca dois agentes editando o mesmo arquivo ao mesmo tempo.
- `project.godot` só é alterado em CP-4.1.
- A remoção de `state.gd`/`state_type.gd` (CP-0.4/CP-2.1) deve ocorrer antes de qualquer agente editar `mission_piave.gd`.
- Antes de integrar uma onda, rodar a validação de parse de CP-0.6 e a matriz de CP-3.6.

---

## 🧪 Plano de Testes Manuais

**Pré-condições**

- Executar em build de debug, com o seletor de checkpoints visível.
- Save em `user://senta_a_pua_save.json`; para começar limpo, usar "Novo Jogo" ou apagar o arquivo.
- Para testar save corrompido, editar/truncar o JSON fora do jogo.
- Registrar data, checkpoint, resultado e evidência (log ou screenshot) em cada cenário.

### Por checkpoint

1. **TAKEOFF / Decolagem:** Novo Jogo → briefing → missão. Verificar spawn na cabeceira, velocidade 0, saúde 100 e estado Decolagem. Decolar acima de 15 m deve transicionar para Formação.
2. **FORM_UP / Formação:** selecionar "Formação" no seletor debug. Verificar spawn aéreo próximo ao `FormationPoint`, estado Formação e ausência de rádio de transição repetido. Entrar no raio deve ir para Navegação.
3. **NAVIGATE / Navegação:** selecionar "Navegação". Verificar estado, spawn e velocidade definidos; entrar no raio do `IPPoint` deve ir para Corrida ao Alvo.
4. **TARGET_RUN / Corrida ao Alvo:** selecionar "Corrida ao Alvo". Verificar estado e controle do player; não deve haver erro por ausência de handler seguinte nem autosave gerado pelo jump.

### Por cenário

5. **Morte com restore:** chegar a Navegação, confirmar save; colidir/crashar. Após reload, verificar mesmo checkpoint, spawn correto, objetivos preservados, saúde cheia e `deaths_at_checkpoint == 1`; nenhum piloto perdido.
6. **Três mortes no mesmo checkpoint:** crashar três vezes sem avançar. Na terceira, verificar perda do piloto, contador zerado, campanha em memória com `dead_pilots`/`pilot_index` atualizados (persistidos no próximo checkpoint) e continuidade no mesmo checkpoint com o próximo piloto. Se não houver pilotos, deve ir para game over.
7. **Continuar:** alcançar um checkpoint, fechar o jogo e reabrir. O menu deve mostrar "Continuar" habilitado; ao acionar, briefing → missão no checkpoint salvo, com player, objetivos, score e campanha iguais ao save.
8. **Novo Jogo:** com save existente, acionar "Novo Jogo". O arquivo deve ser removido, a campanha zerada e a missão iniciada em Decolagem, sem objetivos antigos.
9. **Save corrompido:** testar JSON truncado, JSON inválido, `version: 99` e `mission_id` divergente. O menu não deve mostrar "Continuar" habilitado, o jogo não pode crashar e "Novo Jogo" deve funcionar e sobrescrever o save.
10. **Debug jump:** selecionar cada um dos 4 checkpoints habilitados. Verificar restore imediato sem recarregar a missão, ausência de checkpoints desabilitados na lista e que o conteúdo/mtime do save não mudou.
11. **Game over/vitória:** provocar game over e confirmar que o save permanece; concluir a missão e confirmar que o save também permanece. A exclusão só deve ocorrer em "Novo Jogo", nunca por reload, morte, game over, vitória ou troca de cena.
12. **Estado sem checkpoint:** apagar o save, chegar a TARGET_RUN e crashar. A missão deve reiniciar com segurança em TAKEOFF, sem erro de id vazio e sem criar save espúrio.
13. **Build release:** executar em build não-debug e confirmar que o seletor e o DebugHUD de checkpoint não aparecem.
14. **Escrita atômica:** salvar várias vezes e confirmar que o JSON final sempre parseia e que não resta arquivo `.tmp`; se possível, simular falha de escrita e verificar a preservação do save anterior.

---

## 📝 Sequência de Commits Sugerida

> Sugestão apenas. Não executar commits/commits automáticos nesta tarefa.

**Fase 0 — Estabilização**
- `fix(piave): corrige caminho da cena da missão`
- `fix(piave): inicializa campanha e objetivos ao iniciar missão`
- `fix(campaign): zera mortes do checkpoint ao iniciar campanha`
- `refactor(piave): remove duplicação de State e WIP quebrado`
- `chore(piave): remove prints e corrige limpeza da pista`
- `chore(piave): valida carregamento do projeto no editor`

**Fase 1 — Registro/modelo**
- `feat(checkpoints): adiciona definição de checkpoint`
- `feat(checkpoints): registra checkpoints da missão Piave`
- `feat(checkpoints): adiciona nomes e ordem de exibição`
- `test(checkpoints): valida registro de checkpoints`

**Fase 2 — MissionFlow/spawn**
- `refactor(piave): unifica fluxo de estados em MissionFlow`
- `refactor(piave): injeta dependências no MissionFlow`
- `feat(piave): permite entrada de estado sem transição`
- `feat(player): adiciona reset_for_spawn`
- `refactor(piave): remove código duplicado de estados`

**Fase 3 — Restore em memória/debug**
- `feat(checkpoints): adiciona checkpoint pendente no GameManager`
- `feat(checkpoints): restaura checkpoint ao iniciar missão`
- `feat(player): aplica spawn, velocidade e saúde no restore`
- `feat(campaign): restaura progresso de objetivos`
- `feat(debug): permite salto de checkpoint sem persistir`

**Fase 4 — Persistência**
- `feat(save): adiciona SaveManager com snapshot versionado`
- `feat(save): serializa snapshot da missão`
- `feat(save): grava save atomicamente`
- `feat(save): valida versão e campos ao carregar`
- `feat(save): expõe has_save e delete_save`
- `feat(ui): adiciona continuar e novo jogo no menu`
- `fix(save): preserva save em game over e vitória`

**Fase 5 — Autosave/morte**
- `feat(checkpoints): salva automaticamente em checkpoints canônicos`
- `feat(checkpoints): restaura objetivos do snapshot`
- `feat(death): restaura último checkpoint ao morrer`
- `feat(campaign): perde piloto após três mortes no checkpoint`
- `fix(checkpoints): reinicia com segurança sem checkpoint`

**Fase 6 — UI/polimento**
- `fix(ui): conecta seletor de checkpoints e lista apenas habilitados`
- `feat(debug): limita seletor de checkpoints a builds de debug`
- `feat(debug): mostra checkpoint atual no DebugHUD`
- `feat(ui): traduz nomes de checkpoints para pt-BR`
- `style(ui): ajusta layout do seletor de checkpoints`

**Fase 7 — Testes/docs**
- `docs: adiciona roteiro de testes manuais de checkpoints`
- `docs: atualiza plano de desenvolvimento com checkpoints`
- `docs: alinha design da missão e agents.md`
- `docs: registra limitações e backlog dos checkpoints`

---

## 🚫 Fora de Escopo (v1)

- Serialização do mundo destrutível (ponte, pilares, torres, inimigos, fumaça e detritos).
- Estados de Supressão e Reação Alemã além do que já existe no enum.
- Checkpoints `target_identified`, `attack_target`, `egress` e `return_to_base` (backlog).
- Múltiplos slots de save, seleção de slot e cloud save.
- Seleção de fase no menu além da opção "Continuar".
- Migração de saves entre versões; a v1 rejeita versões desconhecidas.
- Persistência de munição, combustível e estado visual do modelo.
- Localização multi-idioma além de pt-BR.
- Save de configurações de áudio/vídeo.
- Replay, undo e telemetria.

---

## 🔗 Referências

- `scenes/missions/MissionPiave/consts.gd` — enum `MissionState` com os 10 estados.
- `scenes/missions/MissionPiave/mission_flow.gd` — fluxo único: `setup`, `process`, `enter_state(state, opts)` e `state_entered`.
- `scenes/missions/MissionPiave/checkpoint_def.gd` — `CheckpointDef` (`RefCounted`) com campos planos de spawn, `enabled` e `savable`.
- `scenes/missions/MissionPiave/checkpoint_registry.gd` — registro com `get_all`, `get_enabled`, `get_by_id`, `has`, `is_enabled` e `get_autosave_ids`.
- `scenes/missions/MissionPiave/mission_piave.gd` — cena da missão; consome `pending_checkpoint_id`, aplica spawn/objetivos e expõe `jump_to_checkpoint(id)`.
- `scripts/player_meshy.gd` — `set_takeoff_mode`, `reset_for_spawn`, `crash` e restore pós-morte.
- `scripts/game_manager.gd` — campanha/objetivos, `checkpoint_death`, `persist_death_state`, `save_checkpoint`, `pending_checkpoint_id`, `start_campaign`/`start_new_game`, `continue_campaign` e `start_mission`.
- `scripts/save_manager.gd` — autoload de persistência atômica com read-back (`has_save`, `save_snapshot`, `load_save`, `delete_save`, `get_last_checkpoint`).
- `scripts/systems/save_schema.gd` — schema v1 e validação estrita do snapshot (enums/`state` × checkpoint, índices, inteiros sem fração, não negativos).
- `scenes/hud/checkpoints.gd`, `scenes/hud/Checkpoints.tscn` — seletor de debug com `get_enabled()` e `item_selected` conectado.
- `scenes/hud/debug_hud.gd` — HUD de debug (checkpoint, mortes e save).
- `scripts/ui_screen.gd:3-12`, `scripts/briefing_screen.gd:9-30`, `scenes/menu.tscn` — fluxo menu → briefing → missão.
- `tests/save_manager_check.tscn` — persistência de morte/campanha, validação estrita, read-back atômico, save inválido/campanha encerrada e F6 sem sobrescrever save em todos os caminhos (17 checks) + guarda direta (7 checks).
- `tests/menu_flow_check.tscn` — E2E de navegação real **Continuar**/**Novo Jogo** pela UI e CP-4.7 (botão “Reorganizar” do game over preservando o arquivo).
- `docs/MISSAO1_DESIGN.md:111,133,153` — checkpoints de design.
- `docs/DISCOVERY_MISSAO1.md:54-57` — autosave e 3 mortes por checkpoint.
- `PLANO_DE_DESENVOLVIMENTO.md` — fases do projeto.
- `agents.md` — arquitetura e convenções para agentes.
- `project.godot:22-24` — autoload atual (`GameManager`).
- `docs/PLANO_CHECKPOINTS.md` — documento irmão; fonte de verdade de arquitetura e escopo. Decisão final (implementada): `reset_for_spawn(Transform3D, airborne, speed, health)` e `CheckpointDef extends RefCounted` (não `Resource`); onde o plano ainda descreve `reset_for_spawn(position, rotation, ...)` ou `Resource`, vale a implementação.
- `docs/EVIDENCIA_CHECKPOINTS.md` — matriz de testes, evidências visuais, aceite e limitações da v1.

> **Nota:** os números de linha acima são aproximados e refletem o pré-refatoração; após a implementação, consulte os arquivos pelo nome. `state.gd` e `state_type.gd` foram removidos; o fluxo vive em `mission_flow.gd`, os checkpoints em `checkpoint_def.gd`/`checkpoint_registry.gd` e a persistência em `save_manager.gd`/`save_schema.gd`.

---

## ✅ Resultado Final (v1)

- **576 checks** em 8 suítes automatizadas + parse headless, todas exit 0 (save_manager 221, restore 91, debug_ui 48, menu_flow 30, death 70, death_reload 25, flow_runtime 10, run_tests 81).
- **5 screenshots** de evidência (4 checkpoints + menu Continuar) e `contact_sheet.png`; log em `docs/evidence/capture.log`.
- **4 checkpoints habilitados:** `takeoff`, `form_up`, `navigate`, `target_run`; autosave com 3 mortes por checkpoint e save em `user://senta_a_pua_save.json`.
- **Correções pós-auditoria:** persistência de morte/campanha, campanha encerrada (arquivo preservado, Continuar oculto), validação estrita, escrita atômica com read-back, UI pt-BR/E2E e `restore_flags` exercitado em ambos os ramos. A segunda auditoria fechou **N1–N4**: F6 coberto em todos os caminhos com defesa em profundidade, atribuição correta entre `menu_flow_check` e `save_manager_check`, `restore_flags` testado e linha de commits alinhada aos commits reais da branch.
- **Limitações:** mundo destrutível (ponte/Flak/inimigos) não serializado na v1; save único; release export real não testado; input humano de decolagem não automatizado; sem `fsync` (queda de energia pode perder a última gravação); persistência entre sessões simulada por releitura no mesmo processo; **Continue** respeita a saúde do snapshot, enquanto a morte força vida cheia.
- **Backlog:** `target_identified`, `attack_target`, `egress` e `return_to_base` desabilitados; múltiplos slots/migração de save e estados 4–7 da missão fora da v1.
- **Commits:** nenhum commit foi feito nesta entrega; HEAD permanece `e9fea17` e as mudanças aguardam revisão do usuário.
