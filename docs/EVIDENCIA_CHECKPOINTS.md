# 🧾 Evidências — Checkpoints & Save (v1)

| Campo | Valor |
|---|---|
| **Data** | 2026-10-25 |
| **Branch** | `feat/checkpoints` |
| **Status** | v1 implementada e auditada (Fases 0–7; 2ª auditoria com N1–N4 corrigidos); sem commits |
| **Documento de arquitetura** | [`docs/PLANO_CHECKPOINTS.md`](PLANO_CHECKPOINTS.md) |
| **Tasks** | [`docs/TASKS_CHECKPOINTS.md`](TASKS_CHECKPOINTS.md) |
| **HEAD** | `e9fea17` (nenhum commit novo) |

---

## 🎯 Resumo

- Sistema de checkpoints v1 implementado: 4 checkpoints habilitados (`takeoff`, `form_up`, `navigate`, `target_run`), save em disco, menu **Continuar**, autosave em transições naturais e morte com 3 tentativas por checkpoint.
- **576 checks** em **8 suítes** automatizadas + parse headless; todas com exit 0.
- **Auditoria independente** concluída sobre os números e invariantes; correções pós-auditoria aplicadas (persistência de morte/campanha, política de campanha encerrada, validação estrita, read-back atômico, DebugHUD pt-BR e cobertura E2E de menu/seletor/spawn). A segunda auditoria fechou **N1–N4**: a guarda `campaign_started` (F6) cobre todos os caminhos de save em defesa em profundidade, a matriz de evidências teve as atribuições corrigidas, `restore_flags` passou a ser exercitado de verdade em `restore_check` e a linha de commits foi alinhada aos commits reais da branch.
- **5 screenshots** de evidência (4 checkpoints + menu Continuar) e um `contact_sheet.png`.
- **Nenhum commit foi feito**; as mudanças aguardam revisão do usuário.

---

## ✅ Matriz de Testes

| Suíte | Comando | Checks | Exit | O que prova |
|---|---|---:|---:|---|
| `death_reload_check` | `godot --headless --path . res://tests/death_reload_check.tscn` | 25 | 0 | Morte real + reload: restaura NAVIGATE, `deaths=1`, vida cheia, objetivos restaurados, piloto 0 inalterado e save preservado. |
| `flow_runtime_check` | `godot --headless --path . res://tests/flow_runtime_check.tscn` | 10 | 0 | TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN com autosave em cada transição natural; TARGET_RUN estável. |
| `restore_check` | `godot --headless --path . res://tests/restore_check.tscn` | 91 | 0 | Restore dos 4 checkpoints, fallback, snapshot de objetivos/vida/velocidade 42, banner pt-BR, jump sem save nem mortes e `restore_flags` exercitado: ramo `{"objectives": false}` não restaura progresso/concluídos e ramo `true` restaura. |
| `save_manager_check` | `godot --headless --path . res://tests/save_manager_check.tscn` | 221 | 0 | Round-trip, escrita atômica com read-back, corrupção, versão, `mission_id`, checkpoint desabilitado, validação estrita (enums/índices/int fracionário), persistência de morte/campanha, **save inválido/campanha encerrada** (`has_save` false, Continuar oculto, label “Save inválido — use Novo Jogo.” e `start_new_game` como único fluxo que apaga), **F6 em todos os caminhos** (17 checks) + **7 checks da guarda direta** de `GameManager.save_checkpoint` e menu **Continuar**; **Novo Jogo** após **Continuar** limpa pendência/mortes/piloto/score. |
| `death_check` | `godot --headless --path . res://tests/death_check.tscn` | 70 | 0 | Autosave, 3 mortes, precedência do contador, vida cheia via `prepare_death_snapshot`, persistência da perda de piloto e fallback. |
| `debug_ui_check` | `godot --headless --path . res://tests/debug_ui_check.tscn` | 48 | 0 | 4 itens pt-BR, metadata, sinal, F9 com evento real pelo viewport, DebugHUD em pt-BR, gate debug-only, jump E2E e spawn solo/aéreo assertado. |
| `menu_flow_check` | `godot --headless --path . res://tests/menu_flow_check.tscn` | 30 | 0 | Navegação real pela UI: **Continuar** → briefing → missão NAVIGATE, **Novo Jogo** → TAKEOFF e botão “Reorganizar” do game over preservando o arquivo de save. |
| `run_tests` | `godot --headless --path . --script res://tests/run_tests.gd` | 81 | 0 | Registry, schema, `MissionFlow` unitário e `GameManager` em memória. |
| **Total** | — | **576** | **0** | — |
| Parse/import | `godot --headless --path . --editor --quit` | — | 0 | Projeto parseia/importa (apenas warnings de RID/ObjectDB no shutdown headless). |

> **Estabilidade:** `restore_check` e `menu_flow_check` foram executados 3 vezes adicionais cada (além da rodada da suíte completa); 3/3 execuções com exit 0 em ambos.

---

## 🖼️ Evidências Visuais

Todas as capturas foram feitas em 1280×720; o contact sheet final tem 2592×2208.

![Contact sheet](evidence/contact_sheet.png)

| Arquivo | Checkpoint | Estado | Posição (`capture.log`) | Linha |
|---|---|---|---|---|
| [`checkpoint_takeoff.png`](evidence/checkpoint_takeoff.png) | `takeoff` | TAKEOFF | `(0.0, 2.3, -690.0)` | 1 |
| [`checkpoint_form_up.png`](evidence/checkpoint_form_up.png) | `form_up` | FORM_UP | `(0.0, 94.8, 632.0)` | 2 |
| [`checkpoint_navigate.png`](evidence/checkpoint_navigate.png) | `navigate` | NAVIGATE | `(0.0, 94.8, 2532.0)` | 3 |
| [`checkpoint_target_run.png`](evidence/checkpoint_target_run.png) | `target_run` | TARGET_RUN | `(0.0, 94.8, 3832.0)` | 4 |
| [`menu_continue.png`](evidence/menu_continue.png) | — | MENU | — | 5 |

Log completo (timestamp, bytes e estatísticas de pixel): [`evidence/capture.log`](evidence/capture.log).

---

## 🧭 Matriz de Aceite

Mapeamento dos critérios de [`docs/PLANO_CHECKPOINTS.md`](PLANO_CHECKPOINTS.md#-critérios-de-aceite) para a evidência correspondente.

| Critério | Evidência | Status |
|---|---|---|
| Iniciar por cada checkpoint habilitado posiciona o player corretamente (solo/ar) | `restore_check` + 4 screenshots | ✅ |
| Spawn solo e aéreo assertado (`is_on_ground`, `takeoff_mode`, velocidade) | `debug_ui_check`, `restore_check` | ✅ |
| HUD de debug lista apenas habilitados, com nomes pt-BR | `debug_ui_check` | ✅ |
| DebugHUD mostra estado em pt-BR (Decolagem/Formação/Navegação/Corrida ao Alvo) e overlay `state=<pt-BR> (<ENUM>)` | `debug_ui_check` | ✅ |
| F9 alterna o seletor com evento real despachado pelo viewport | `debug_ui_check` | ✅ |
| Seletor → missão exercitado E2E (sinal `item_selected` até o restore) | `debug_ui_check` | ✅ |
| Jump de debug não cria, altera nem apaga save | `restore_check`, `death_check` | ✅ |
| Morte recarrega e restaura player/objetivos com vida cheia; preserva a campanha viva (piloto/score) — a campanha do snapshot é aplicada no **Continuar** | `death_reload_check`, `death_check` | ✅ |
| A cada morte, `campaign.{mission_index,pilot_index,dead_pilots,score,pilots_lost_this_mission}` e `deaths_at_checkpoint` são persistidos no save, preservando checkpoint/estado/player/objetivos | `save_manager_check`, `death_check` | ✅ |
| Perda de piloto e contador de mortes sobrevivem entre sessões; “Continuar” após perder piloto mantém a perda | `save_manager_check`, `death_check` | ✅ |
| Três mortes no mesmo checkpoint perdem o piloto e zeram o contador | `death_check` | ✅ |
| Game over e vitória preservam o arquivo de save (CP-4.7); “Continuar” fica oculto e o menu avisa “Save inválido — use Novo Jogo.” | `menu_flow_check` (preservação no game over), `save_manager_check` (save inválido/campanha encerrada) | ✅ |
| Fechar e reabrir exibe **Continuar** e retoma no último checkpoint | `save_manager_check`, `menu_flow_check` + `menu_continue.png` | ✅ |
| Fluxo E2E pela UI: **Continuar** → briefing → missão NAVIGATE; **Novo Jogo** → TAKEOFF | `menu_flow_check` | ✅ |
| **Novo Jogo** é o único fluxo que apaga o save e começa em `takeoff` com campanha zerada | `save_manager_check` (`start_new_game` como único fluxo), `menu_flow_check` (navegação real) | ✅ |
| Save corrompido/truncado/versão desconhecida não quebra o jogo | `save_manager_check`, `death_check` | ✅ |
| Validação estrita: enum/`state` × checkpoint, índices de missão/piloto, mortes no intervalo, saúde/velocidade não negativas, `dead_pilots` e `objectives.progress` (int; rejeita fração/negativo); inteiro fracionário rejeitado (aceita 1.0, rejeita 1.9) | `save_manager_check`, `run_tests` | ✅ |
| Escrita atômica com read-back: `.tmp` relido, parseado e validado antes do rename; falha de escrita/rename preserva o save anterior | `save_manager_check` | ✅ |
| Rodar a cena direto no editor (F6) não sobrescreve o save em nenhum caminho: spawn inicial, transições naturais (`_persist_checkpoint`), morte (`persist_death_state`) e chamada direta de `GameManager.save_checkpoint` (defesa em profundidade) | `save_manager_check` (17 checks de F6 + 7 da guarda direta) | ✅ |
| `mission_id` divergente é rejeitado | `save_manager_check` | ✅ |
| Nenhum save durante jump de debug ou transição intermediária | `restore_check`, `death_check` | ✅ |
| `restore_flags` condiciona a restauração de objetivos, exercitado em ambos os ramos: `{"objectives": false}` não restaura progresso/concluídos e `true` restaura; `restore_flags["campaign"]` é informativo (campanha do snapshot só no Continuar) | `restore_check` (91 checks, +6) | ✅ |
| Missão jogável do início ao fim (decolagem → formação → navegação → IP) | `flow_runtime_check` + capturas | ⚠️ Transições validadas programaticamente; input humano real de decolagem não automatizado. |
| `state_type.gd` e duplicidade de `class_name State` não existem mais | Parse + `run_tests` | ✅ |
| Documentação reflete o estado real | Este documento + `TASKS_CHECKPOINTS`/`PLANO_CHECKPOINTS`/`agents.md` | ✅ |
| Seletor/DebugHUD ocultos em build release | `debug_ui_check` cobre o gate `OS.is_debug_build()` | ⚠️ Release export real pendente (binário do editor permanece debug). |

---

## 🔁 Como Reproduzir

```bash
# Suítes de teste (todas exit 0; total 576 checks)
godot --headless --path . res://tests/death_reload_check.tscn    # 25
godot --headless --path . res://tests/flow_runtime_check.tscn    # 10
godot --headless --path . res://tests/restore_check.tscn         # 91
godot --headless --path . res://tests/save_manager_check.tscn    # 221
godot --headless --path . res://tests/death_check.tscn           # 70
godot --headless --path . res://tests/debug_ui_check.tscn        # 48
godot --headless --path . res://tests/menu_flow_check.tscn       # 30
godot --headless --path . --script res://tests/run_tests.gd      # 81

# Parse/import headless
godot --headless --path . --editor --quit

# Capturas de evidência (Xvfb + Mesa llvmpipe)
xvfb-run -a -s "-screen 0 1280x720x24" godot --path . \
  --rendering-method gl_compatibility --resolution 1280x720 \
  --audio-driver Dummy res://tests/capture_checkpoints.tscn
```

Os testes usam arquivos de save isolados em `user://test_*.json` (por exemplo, `user://test_death_checkpoints.json` e `user://test_flow_runtime.json`), sem tocar no save real `user://senta_a_pua_save.json`.

---

## ⚠️ Limitações e Pendências

- **Mundo destrutível não serializado na v1:** ponte, Flak, inimigos, fumaça e detritos voltam ao estado inicial da cena ao restaurar.
- **Save único:** sem múltiplos slots, seleção de slot ou cloud save.
- **4 checkpoints desabilitados:** `target_identified`, `attack_target`, `egress` e `return_to_base` permanecem no backlog até existirem estados/gameplay reais.
- **Release export real não testado:** `OS.is_debug_build()` permanece `true` no binário do editor; a ocultação dos HUDs de debug em um export release ainda precisa ser validada.
- **Input humano real de decolagem não automatizado:** as transições foram validadas por reposicionamento programático e pelas capturas, não por uma sessão manual completa.
- **Continuar vs. morte na campanha/saúde:** **Continuar** (`apply_save`) aplica a campanha do snapshot (piloto/score/`dead_pilots`) e respeita a saúde gravada; a restauração após morte preserva a campanha **viva** e força vida cheia, restaurando apenas player/objetivos do snapshot.
- **Fault injection pós-open não determinístico:** falhas simuladas depois que o arquivo é aberto não são reproduzíveis de forma determinística; a janela é mitigada pelo read-back do `.tmp` antes do rename.
- **Sem `fsync`:** a escrita usa `.tmp` + rename com read-back, mas não força sincronização física do disco; uma queda de energia imediatamente após o save pode perder a última gravação.
- **Persistência entre sessões simulada:** os testes fazem releitura do arquivo no mesmo processo, não um encerramento e reabertura reais do jogo; o comportamento de “fechar e reabrir” é validado por leitura do JSON persistido.
- **Sensibilidade do `menu_flow_check`:** a suíte E2E de menu depende de timeouts e do ambiente headless (carregamento de cena/sinais); execuções em máquinas muito lentas podem exigir folga maior. Foi executada 3× adicionalmente com 3/3 exit 0.
- **`restore_flags["campaign"]` é informativo:** a campanha do snapshot só é aplicada no **Continuar**, nunca na restauração pós-morte; a flag não altera esse comportamento. A restauração de objetivos por `restore_flags` é exercitada em `restore_check`.
- **`docs/evidence/.gdignore`:** evita que o Godot importe os PNGs de evidência (não há `docs/evidence/*.png.import`).
- **Estados 2–8 da missão:** implementação de gameplay ainda pendente; os checkpoints da v1 cobrem apenas a entrada dos estados existentes.

---

## 📌 Nota sobre commits

Nenhum commit foi feito nesta entrega. `HEAD` permanece `e9fea17` (`feat(piave): checkpoint`), e todas as mudanças estão no working tree aguardando revisão do usuário.
