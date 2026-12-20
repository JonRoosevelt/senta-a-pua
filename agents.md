# Senta a Pua! — Agentes

Regras e contexto para agentes de IA que trabalham neste projeto.

---

## 📋 Regras Fundamentais

### 1. NUNCA commitar sem autorização explícita
- **Não faça `git commit` até que o usuário diga explicitamente que está pronto.**
- O fluxo correto: implementar → usuário testa/revisa → usuário diz "pode commitar" → commitar.
- Isso vale para qualquer mudança, por menor que seja.
- Se precisar salvar trabalho em andamento, use `git stash` ou aguarde.

### 2. Plano de Desenvolvimento é a fonte da verdade
- O arquivo [`PLANO_DE_DESENVOLVIMENTO.md`](./PLANO_DE_DESENVOLVIMENTO.md) descreve TODAS as fases — concluídas, em andamento e futuras.
- **Toda decisão de implementação deve consultar o plano primeiro.**
- Se algo não está no plano, pergunte se deve estar ou se é uma adição válida.

### 3. Atualizar o plano a cada commit significativo
- Após qualquer commit que adicione/altere funcionalidade, **atualize o plano**:
  - Marque checkboxes concluídos `[x]`
  - Adicione novas fases se necessário
  - Atualize o progresso na nota de rodapé
  - Atualize commits de referência
- Commits triviais (typos, formatação, debug logs) não precisam de update.
- Se a mudança afeta o diagrama Mermaid, atualize também.

### 4. Sempre seguir a ordem das fases
- Não pule fases a menos que explicitamente autorizado.
- Se uma fase futura depende de algo ainda não feito, priorize a fase atual.
- O diagrama Mermaid mostra as dependências — respeite a topologia.

### 5. Commits em português, conventional commits
- Formato: `tipo(escopo): mensagem em português`
- Tipos: `feat`, `fix`, `refactor`, `chore`, `docs`, `style`, `perf`, `test`
- Escopos: `piave`, `enemy`, `player`, `hud`, `terrain`, `env`, `ui`, `campaign`
- Exemplo: `feat(piave): sistema de rio procedural com segmentos curvos`

---

## 🎮 Sobre o Projeto

**Senta a Pua!** é um jogo de combate aéreo na Godot 4, ambientado na campanha do 1º Grupo de Aviação de Caça (1º GAvCa) da FAB na Itália durante a Segunda Guerra Mundial (1944-1945).

- **Engine:** Godot 4.7 (Forward+)
- **Linguagem:** GDScript
- **Direção de arte:** Low-poly estilizado com iluminação atmosférica
- **Assets:** Modelos Meshy AI (.glb) + Ultimate Nature Pack (Quaternius)
- **Cena principal:** `res://scenes/menu.tscn`
- **AutoLoad:** `GameManager` (`res://scripts/game_manager.gd`)

### Estrutura de diretórios
```
scenes/           # Cenas Godot (.tscn)
  missions/       # Cenas específicas de missão
  environment/    # Componentes de ambiente (ground, river)
scripts/          # GDScripts
assets/           # Assets do jogo
  meshy/          # Modelos 3D gerados por Meshy AI (.glb + texturas)
  LowPolyEnvPack/ # Assets de ambiente low-poly
  terrain/        # Assets de terreno (heightmaps, texturas)
data_directory/   # Config do Terrain3D
piave/            # Dados de heightmap do Terrain3D
docs/             # Documentação de design e descoberta
addons/           # Plugins Godot (godot-neovim, terrain_3d, terrabrush)
```

---

## 🔧 Convenções de Código

### Godot / GDScript
- Use `@export` para parâmetros ajustáveis no Inspector
- Prefira `CharacterBody3D` para entidades com física, `StaticBody3D` para objetos de cenário
- Sempre use `Area3D` ou sinais de colisão para dano, não dependa de `name` checks
- Use grupos (`add_to_group("enemy")`) para categorização
- `queue_free()` em vez de `free()` — sempre
- Verifique `is_instance_valid()` antes de acessar nós após potenciais `queue_free()`
- Prefira cenas autocontidas: cada cena de missão gera seu próprio ambiente, terreno e iluminação

### Modelos Meshy
- Modelos Meshy vêm rotacionados (face para cima em vez de frente). Corrigir com:
  ```gdscript
  model.rotation_degrees = Vector3(0, -90, 0)  # face forward (-Z)
  model.scale = Vector3(5, 5, 5)               # Meshy models are small
  ```
- Escala típica: aviões 5x, construções 3x, pontes 25x/12x/12x
- Texturas vêm como .jpg separados, importados automaticamente pelo Godot

### Física de Voo
- Forward direction = `-global_transform.basis.z`
- Lift = `global_transform.basis.y * 9.8 * speed_ratio`
- Gravity = `Vector3(0, -9.8, 0)`
- Velocidade: 20-65 m/s (~150-480 MPH na escala do HUD)

---

## 💾 Checkpoints & Save

**Arquivos-chave**

- `scenes/missions/MissionPiave/mission_flow.gd` — fluxo único de estados (`enter_state(state, opts)`; `skip_transition`).
- `scenes/missions/MissionPiave/checkpoint_def.gd` — definição do checkpoint (campos planos `spawn_position`, `spawn_rotation_degrees`, `spawn_speed`, `spawn_airborne`, `enabled`, `savable`).
- `scenes/missions/MissionPiave/checkpoint_registry.gd` — registro; use `CheckpointRegistry.get_enabled()`, nunca `MissionState.keys()`.
- `scripts/save_manager.gd` — autoload de persistência atômica (`has_save`, `save_snapshot`, `load_save`, `delete_save`, `get_last_checkpoint`).
- `scripts/systems/save_schema.gd` — schema v1 e validação do snapshot.

**Regras**

- Autosave **somente** em checkpoints com `enabled && savable` e em transição natural de estado. Rodar a cena direto no editor (**F6**) não altera o save em **nenhum** caminho: spawn inicial, transições naturais (`_persist_checkpoint`), morte (`persist_death_state`) e chamada direta de `GameManager.save_checkpoint`; a guarda `campaign_started` atua em defesa em profundidade.
- `mission_piave.jump_to_checkpoint(id)` e o restore usam `skip_transition` e **não** gravam save nem alteram `deaths_at_checkpoint`.
- Limite de **3 mortes por checkpoint** antes de perder o piloto; no restore pós-morte, a vida volta cheia e a campanha **viva** (piloto/score/`dead_pilots`) é preservada — a campanha do snapshot só é aplicada no **Continuar** (`apply_save`). `restore_flags` condiciona a restauração de objetivos e é exercitado em ambos os ramos (`{"objectives": false}` não restaura; `true` restaura); `restore_flags["campaign"]` é informativo.
- **Persistência de morte/campanha:** a cada morte, `GameManager.persist_death_state()` atualiza `campaign.{mission_index,pilot_index,dead_pilots,score,pilots_lost_this_mission}` e `deaths_at_checkpoint` no save, preservando checkpoint/estado/player/objetivos. “Continuar” após perder piloto mantém a perda; game over não é desfeito.
- **Campanha encerrada:** game over/vitória preservam o arquivo (CP-4.7), mas `load_save`/`has_save` rejeitam `pilot_index >= pilots.size()`; “Continuar” fica oculto e o menu avisa “Save inválido — use Novo Jogo.”. **Novo Jogo** (`start_new_game`) é o único fluxo que apaga o save; `continue_campaign` retoma.
- **Validação estrita e atomicidade:** rejeita inteiros fracionários (aceita `1.0`, rejeita `1.9`), enum/`state` × checkpoint, índices de missão/piloto, mortes no intervalo, saúde/velocidade negativas e `objectives.progress` fracionário/negativo; o `.tmp` é relido, parseado e validado antes do rename (falha preserva o save anterior).
- **Atribuição dos testes:** `save_manager_check` cobre save inválido/campanha encerrada (`has_save` false, Continuar oculto, label “Save inválido — use Novo Jogo.” e `start_new_game` como único fluxo que apaga) e F6 em todos os caminhos (17 checks) + guarda direta (7 checks); `menu_flow_check` cobre a navegação real Continuar → briefing → missão NAVIGATE, Novo Jogo → TAKEOFF e o botão “Reorganizar” do game over preservando o arquivo; `restore_check` exercita `restore_flags` nos dois ramos.
- Save único em `user://senta_a_pua_save.json` (JSON versionado, escrita `.tmp` + rename).
- HUDs de debug (seletor de checkpoints e `DebugHUD`) só existem em `OS.is_debug_build()`; **F9** alterna o seletor e o DebugHUD mostra o estado em pt-BR (`State: Decolagem/Formação/Navegação/Corrida ao Alvo`) e o overlay `state=<pt-BR> (<ENUM>)`.

**Verificação** (todas devem terminar com exit 0)

```bash
# Total: 576 checks em 8 suítes (todas exit 0)
godot --headless --path . res://tests/death_reload_check.tscn    # 25 checks
godot --headless --path . res://tests/flow_runtime_check.tscn    # 10 checks
godot --headless --path . res://tests/restore_check.tscn         # 91 checks
godot --headless --path . res://tests/save_manager_check.tscn    # 221 checks
godot --headless --path . res://tests/death_check.tscn           # 70 checks
godot --headless --path . res://tests/debug_ui_check.tscn        # 48 checks
godot --headless --path . res://tests/menu_flow_check.tscn       # 30 checks
godot --headless --path . --script res://tests/run_tests.gd      # 81 checks
godot --headless --path . --editor --quit                        # parse/import

# Capturas de evidência (Xvfb + Mesa llvmpipe)
xvfb-run -a -s "-screen 0 1280x720x24" godot --path . \
  --rendering-method gl_compatibility --resolution 1280x720 \
  --audio-driver Dummy res://tests/capture_checkpoints.tscn
```

---

## 📖 Documentos de Referência

| Documento | Conteúdo |
|---|---|
| [`PLANO_DE_DESENVOLVIMENTO.md`](./PLANO_DE_DESENVOLVIMENTO.md) | Fases completas do desenvolvimento, progresso atual |
| [`docs/DISCOVERY_MISSAO1.md`](./docs/DISCOVERY_MISSAO1.md) | Pesquisa histórica e design da Missão 1 — Ponte de Piave |
| [`docs/PLANO_VISUAL.md`](./docs/PLANO_VISUAL.md) | Referências visuais e plano de refinamento artístico |
| [`docs/MESHY_PROMPTS.md`](./docs/MESHY_PROMPTS.md) | Prompts usados para gerar modelos 3D no Meshy AI |
| [`docs/MISSAO1_DESIGN.md`](./docs/MISSAO1_DESIGN.md) | Design canônico da Missão 1 — 8 estados, objetivos, filosofia |
| [`docs/PLANO_CHECKPOINTS.md`](./docs/PLANO_CHECKPOINTS.md) | Arquitetura de checkpoints, save e seleção de estado |
| [`docs/TASKS_CHECKPOINTS.md`](./docs/TASKS_CHECKPOINTS.md) | Tasks executáveis CP-0.1 a CP-7.4 |
| [`docs/EVIDENCIA_CHECKPOINTS.md`](./docs/EVIDENCIA_CHECKPOINTS.md) | Testes, screenshots e limitações da v1 de checkpoints |
| [`docs/pista_decolagem_referencia.png`](./docs/pista_decolagem_referencia.png) | Screenshot de referência da pista de decolagem |

---

## 🐛 Bugs Conhecidos (atualizados no plano)

Ver tabela de bugs no final do [`PLANO_DE_DESENVOLVIMENTO.md`](./PLANO_DE_DESENVOLVIMENTO.md).

---

## 🚀 Workflow de Desenvolvimento

1. **Consultar** o plano para ver o que deve ser feito em seguida
2. **Implementar** seguindo as convenções acima
3. **Aguardar** o usuário testar e dar o sinal verde
4. **Comitar** (só após autorização explícita) com mensagem em conventional commits
5. **Atualizar** o plano marcando checkboxes concluídos
6. Se a feature é significativa: adicionar nova fase ou expandir fase existente
