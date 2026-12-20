# run_tests.gd — Runner headless leve da Fase 1 (sem addons).
#
# Uso:
#   godot --headless --path . --script res://tests/run_tests.gd
#
# Usa load()/preload() explícitos em vez de depender do cache de classes globais:
# o cache só é atualizado quando o editor escaneia o projeto. Os scripts do
# registro ainda referenciam class_names entre si, então rode uma vez
# `godot --headless --path . --editor --quit` após criar/renomear classes.
extends SceneTree

const CHECKPOINT_REGISTRY = preload("res://scenes/missions/MissionPiave/checkpoint_registry.gd")
const MISSION_FLOW = preload("res://scenes/missions/MissionPiave/mission_flow.gd")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")
const SAVE_SCHEMA = preload("res://scripts/systems/save_schema.gd")

# Geometria real de mission_piave.tscn / mission_piave.gd.
const FORMATION_POINT := Vector3(0, 80, 975.778)
const IP_POINT := Vector3(0, 80, 3500)
const POINT_RADIUS := 200.0
const RUNWAY_Y := 0.1

# Cabeceira definida no registro (spawn do checkpoint takeoff).
const TAKEOFF_POSITION := Vector3(0, 1.6, -690)

# Velocidade usada pelos spawns aéreos; deve caber no limite do player.
const AIRBORNE_SPAWN_SPEED := 60.0
const PLAYER_MAX_SPEED := 65.0

# Player falso: só o suficiente para o MissionFlow ler `is_on_ground`.
class FakePlayer:
	extends Node3D
	var is_on_ground: bool = true

var _checks := 0
var _failures := 0


func _initialize() -> void:
	# Os nós de teste só têm global_transform válido dentro da árvore, que entra
	# em atividade após o início do loop; por isso a execução é adiada.
	_run_tests.call_deferred()


func _run_tests() -> void:
	print("=== Checkpoints — Fase 2 (registro + schema + MissionFlow) ===")
	_test_registry()
	_test_spawns()
	_test_schema()
	_test_mission_flow()
	_test_player_api()
	_test_game_manager()
	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		quit(1)


# ── Registry ──────────────────────────────────────────────────
func _test_registry() -> void:
	var all: Array = CHECKPOINT_REGISTRY.get_all()
	_check("registro expõe 8 checkpoints", all.size() == 8)

	var seen_ids := {}
	var orders: Array[int] = []
	var states_valid := true
	for checkpoint in all:
		seen_ids[checkpoint.id] = true
		orders.append(checkpoint.order)
		if checkpoint.state < 0 or checkpoint.state >= PIAVE_CONSTS.MissionState.size():
			states_valid = false

	_check("todos os ids são únicos", seen_ids.size() == all.size())
	_check("todos os states pertencem a MissionState", states_valid)
	_check("ordens são estritamente crescentes", _is_strictly_increasing(orders))

	var enabled: Array = CHECKPOINT_REGISTRY.get_enabled()
	_check("apenas 4 checkpoints habilitados", enabled.size() == 4)
	_check(
		"habilitados na ordem esperada",
		_collect_ids(enabled) == ["takeoff", "form_up", "navigate", "target_run"],
	)

	for id in ["target_identified", "attack_target", "egress", "return_to_base"]:
		_check("id desabilitado existe: %s" % id, CHECKPOINT_REGISTRY.has(id))
		_check("id desabilitado não está habilitado: %s" % id, not CHECKPOINT_REGISTRY.is_enabled(id))

	_check("get_by_id inexistente retorna null", CHECKPOINT_REGISTRY.get_by_id("inexistente") == null)
	_check("has() reconhece id existente", CHECKPOINT_REGISTRY.has("takeoff"))
	_check("has() rejeita id inexistente", not CHECKPOINT_REGISTRY.has("inexistente"))
	_check("is_enabled() reconhece habilitado", CHECKPOINT_REGISTRY.is_enabled("navigate"))
	_check("is_enabled() rejeita id inexistente", not CHECKPOINT_REGISTRY.is_enabled("inexistente"))

	var by_state = CHECKPOINT_REGISTRY.get_enabled_by_state(PIAVE_CONSTS.MissionState.FORM_UP)
	_check("get_enabled_by_state acha o checkpoint do estado", by_state != null and by_state.id == "form_up")
	_check(
		"get_enabled_by_state ignora def desabilitado",
		CHECKPOINT_REGISTRY.get_enabled_by_state(PIAVE_CONSTS.MissionState.TARGET_IDENTIFIED) == null,
	)
	_check("get_enabled_by_state rejeita estado inexistente", CHECKPOINT_REGISTRY.get_enabled_by_state(999) == null)

	var autosave: Array = CHECKPOINT_REGISTRY.get_autosave_ids()
	_check("autosave contém apenas os 4 habilitados", autosave == _collect_ids(enabled))

	var copy: Array = CHECKPOINT_REGISTRY.get_all()
	copy.clear()
	_check("get_all() retorna cópia defensiva", CHECKPOINT_REGISTRY.get_all().size() == 8)

	_check("debriefing fica fora do registro", not CHECKPOINT_REGISTRY.has("debriefing"))


# ── Spawns ────────────────────────────────────────────────────
func _test_spawns() -> void:
	var takeoff = CHECKPOINT_REGISTRY.get_by_id("takeoff")
	_check("takeoff usa a cabeceira real", takeoff.spawn_position.is_equal_approx(TAKEOFF_POSITION))
	_check("takeoff não é aéreo", not takeoff.spawn_airborne)
	_check("takeoff começa parado", is_zero_approx(takeoff.spawn_speed))

	var airborne_ok := true
	var speed_ok := true
	var speed_within_limit := true
	var altitude_ok := true
	for checkpoint in CHECKPOINT_REGISTRY.get_all():
		if checkpoint.id == "takeoff":
			continue
		if not checkpoint.spawn_airborne:
			airborne_ok = false
		if not is_equal_approx(checkpoint.spawn_speed, AIRBORNE_SPAWN_SPEED):
			speed_ok = false
		if checkpoint.spawn_speed > PLAYER_MAX_SPEED:
			speed_within_limit = false
		if not is_equal_approx(checkpoint.spawn_position.y, 100.0):
			altitude_ok = false
	_check("todos os spawns aéreos têm spawn_airborne=true", airborne_ok)
	_check("spawns aéreos usam ~60 m/s", speed_ok)
	_check("spawns aéreos não excedem max_speed (65 m/s)", speed_within_limit)
	_check("spawns aéreos ficam a y=100", altitude_ok)

	var form_up = CHECKPOINT_REGISTRY.get_by_id("form_up")
	_check(
		"form_up fora do raio de formação (não transiciona no frame 1)",
		form_up.spawn_position.distance_to(FORMATION_POINT) > POINT_RADIUS,
	)

	var navigate = CHECKPOINT_REGISTRY.get_by_id("navigate")
	_check(
		"navigate fora do raio do IP (não transiciona no frame 1)",
		navigate.spawn_position.distance_to(IP_POINT) > POINT_RADIUS,
	)
	_check("navigate antes do IP", navigate.spawn_position.z < IP_POINT.z)

	var target_run = CHECKPOINT_REGISTRY.get_by_id("target_run")
	_check("target_run após o IP", target_run.spawn_position.z > IP_POINT.z)


# ── SaveSchema ────────────────────────────────────────────────
func _test_schema() -> void:
	var valid := _valid_snapshot()
	var errors: PackedStringArray = SAVE_SCHEMA.validate(valid)
	_check("schema aceita snapshot válido do plano", errors.is_empty())

	var wrong_version := _valid_snapshot()
	wrong_version["version"] = 2
	_check("schema rejeita versão desconhecida", not SAVE_SCHEMA.validate(wrong_version).is_empty())

	var missing_field := _valid_snapshot()
	missing_field.erase("checkpoint_id")
	_check("schema rejeita campo ausente", not SAVE_SCHEMA.validate(missing_field).is_empty())

	var empty_mission := _valid_snapshot()
	empty_mission["mission_id"] = "   "
	_check("schema rejeita mission_id vazio", not SAVE_SCHEMA.validate(empty_mission).is_empty())

	var wrong_state_type := _valid_snapshot()
	wrong_state_type["state"] = "NAVIGATE"
	_check("schema rejeita state não inteiro", not SAVE_SCHEMA.validate(wrong_state_type).is_empty())

	var wrong_position := _valid_snapshot()
	wrong_position["player"]["position"] = [0.0, 420.0]
	_check("schema rejeita position sem 3 números", not SAVE_SCHEMA.validate(wrong_position).is_empty())

	var wrong_progress := _valid_snapshot()
	wrong_progress["objectives"]["progress"] = []
	_check(
		"schema rejeita objectives.progress não dicionário",
		not SAVE_SCHEMA.validate(wrong_progress).is_empty(),
	)

	var negative_deaths := _valid_snapshot()
	negative_deaths["deaths_at_checkpoint"] = -1
	_check(
		"schema rejeita deaths_at_checkpoint negativo",
		not SAVE_SCHEMA.validate(negative_deaths).is_empty(),
	)

	var missing_flags := _valid_snapshot()
	missing_flags.erase("flags")
	_check("schema rejeita flags ausente", not SAVE_SCHEMA.validate(missing_flags).is_empty())

	var wrong_saved_at := _valid_snapshot()
	wrong_saved_at["saved_at"] = "ontem"
	_check(
		"schema rejeita saved_at não inteiro",
		not SAVE_SCHEMA.validate(wrong_saved_at).is_empty(),
	)


# ── MissionFlow ───────────────────────────────────────────────
func _test_mission_flow() -> void:
	var container := Node3D.new()
	root.add_child(container)

	var player := FakePlayer.new()
	var formation := Node3D.new()
	var ip := Node3D.new()
	container.add_child(player)
	container.add_child(formation)
	container.add_child(ip)

	formation.global_position = FORMATION_POINT
	ip.global_position = IP_POINT

	var flow := MISSION_FLOW.new()
	flow.setup(player, formation, ip, POINT_RADIUS, POINT_RADIUS, RUNWAY_Y)

	var emitted_states: Array[int] = []
	var emitted_skips: Array[bool] = []
	flow.state_entered.connect(
		func(new_state: int, skip_transition: bool) -> void:
			emitted_states.append(new_state)
			emitted_skips.append(skip_transition)
	)

	_check("flow inicia em TAKEOFF", flow.state == PIAVE_CONSTS.MissionState.TAKEOFF)

	# TAKEOFF → FORM_UP exige player aéreo acima de runway_y + 15.
	player.is_on_ground = true
	player.global_position = Vector3(0, 100, 0)
	flow.process(0.0)
	_check("TAKEOFF não transiciona no solo", flow.state == PIAVE_CONSTS.MissionState.TAKEOFF)

	player.is_on_ground = false
	player.global_position = Vector3(0, 16.0, 0)
	flow.process(0.0)
	_check("TAKEOFF → FORM_UP com player aéreo", flow.state == PIAVE_CONSTS.MissionState.FORM_UP)
	_check(
		"transição normal emite skip_transition=false",
		emitted_skips.size() == 1 and emitted_skips[0] == false,
	)

	# FORM_UP → NAVIGATE dentro do raio de formação.
	player.global_position = FORMATION_POINT + Vector3(0, 0, POINT_RADIUS - 1.0)
	flow.process(0.0)
	_check("FORM_UP → NAVIGATE dentro do raio", flow.state == PIAVE_CONSTS.MissionState.NAVIGATE)

	# NAVIGATE → TARGET_RUN dentro do raio do IP.
	player.global_position = IP_POINT + Vector3(0, 0, POINT_RADIUS - 1.0)
	flow.process(0.0)
	_check("NAVIGATE → TARGET_RUN dentro do raio", flow.state == PIAVE_CONSTS.MissionState.TARGET_RUN)

	var target_run_state: int = flow.state
	flow.process(0.0)
	_check("TARGET_RUN em diante é no-op", flow.state == target_run_state)

	# skip_transition: muda o estado sem sinalizar transição natural.
	var emitted_before: int = emitted_states.size()
	flow.enter_state(PIAVE_CONSTS.MissionState.NAVIGATE, { "skip_transition": true })
	_check("skip_transition muda o estado", flow.state == PIAVE_CONSTS.MissionState.NAVIGATE)
	_check(
		"enter_state com skip_transition emite true",
		emitted_states.size() == emitted_before + 1 and emitted_skips[-1] == true,
	)

	flow.enter_state(PIAVE_CONSTS.MissionState.TAKEOFF)
	_check(
		"enter_state normal emite false",
		emitted_skips[-1] == false and flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)

	# Estado fora do enum é rejeitado sem mudar o estado nem emitir.
	var count_before_invalid: int = emitted_states.size()
	flow.enter_state(999)
	_check("estado inválido é rejeitado", flow.state == PIAVE_CONSTS.MissionState.TAKEOFF)
	_check("estado inválido não emite sinal", emitted_states.size() == count_before_invalid)

	# Opção ausente/inválida não quebra e equivale a false.
	flow.enter_state(PIAVE_CONSTS.MissionState.FORM_UP, { "skip_transition": "sim" })
	_check(
		"skip_transition inválido vira false",
		emitted_skips[-1] == false and flow.state == PIAVE_CONSTS.MissionState.FORM_UP,
	)

	# Sem player injetado, process() não quebra nem transiciona.
	var orphan := MISSION_FLOW.new()
	orphan.setup(null, null, null, POINT_RADIUS, POINT_RADIUS, RUNWAY_Y)
	orphan.process(0.0)
	_check("flow sem player não transiciona", orphan.state == PIAVE_CONSTS.MissionState.TAKEOFF)

	container.free()


# ── Player API ────────────────────────────────────────────────
func _test_player_api() -> void:
	# load() em runtime (e não preload) para o compilador já conhecer o autoload
	# GameManager referenciado por player_meshy.gd.
	# Não instancia a cena completa; o script basta para verificar a API.
	var player_script = load("res://scripts/player_meshy.gd")
	var player := CharacterBody3D.new()
	player.set_script(player_script)
	_check("player expõe reset_for_spawn (has_method)", player.has_method("reset_for_spawn"))
	player.free()


# ── GameManager (pendência/restore em memória) ────────────────
func _test_game_manager() -> void:
	# load() em runtime: o modo --script não tem autoload e não deve depender
	# dele no topo do arquivo.
	var gm = load("res://scripts/game_manager.gd").new()

	_check("gm começa sem pendência", not gm.has_pending_checkpoint())
	_check("consume sem pendência retorna {}", gm.consume_pending_checkpoint() == { })

	_check("request válido (navigate) retorna true", gm.request_checkpoint_restore("navigate"))
	_check("request válido cria pendência", gm.has_pending_checkpoint())
	_check("pending_checkpoint_id guarda o id", gm.pending_checkpoint_id == "navigate")

	# Requisição inválida/desabilitada não pode alterar a pendência existente.
	_check(
		"request de id inexistente retorna false",
		not gm.request_checkpoint_restore("inexistente"),
	)
	_check("request inexistente não altera pendência", gm.pending_checkpoint_id == "navigate")
	_check(
		"request de checkpoint desabilitado retorna false",
		not gm.request_checkpoint_restore("attack_target"),
	)
	_check("request desabilitado não altera pendência", gm.pending_checkpoint_id == "navigate")

	var consumed: Dictionary = gm.consume_pending_checkpoint()
	_check("consume devolve o checkpoint_id", consumed.get("checkpoint_id") == "navigate")
	_check("consume devolve snapshot dicionário", typeof(consumed.get("snapshot")) == TYPE_DICTIONARY)
	_check("consume limpa a pendência", not gm.has_pending_checkpoint())
	_check("segundo consume retorna {}", gm.consume_pending_checkpoint() == { })

	# Snapshot é copiado na entrada: mutar a origem não afeta a pendência.
	var snapshot := {
		"objectives": { "progress": { "pillar_1": 1 }, "completed": ["pillar_1"] },
		"player": { "health": 42.0 },
	}
	gm.request_checkpoint_restore("form_up", snapshot)
	snapshot["objectives"]["progress"]["pillar_1"] = 99
	var consumed_snapshot: Dictionary = gm.consume_pending_checkpoint().get("snapshot", { })
	_check(
		"snapshot é duplicado na requisição",
		consumed_snapshot["objectives"]["progress"]["pillar_1"] == 1,
	)

	# restore_objectives substitui por cópias e não dispara conclusão de missão
	# (gm fora da árvore: uma chamada a _check_mission_complete quebraria).
	gm.init_objectives()
	var progress := { "pillar_1": 1 }
	var completed := ["pillar_1"]
	gm.restore_objectives(progress, completed)
	_check("restore copia objective_progress", gm.objective_progress.get("pillar_1") == 1)
	_check("restore copia objectives_completed", gm.objectives_completed == ["pillar_1"])
	progress["pillar_1"] = 99
	completed.append("outro")
	_check("restore usa cópia defensiva do progresso", gm.objective_progress.get("pillar_1") == 1)
	_check("restore usa cópia defensiva dos concluídos", gm.objectives_completed == ["pillar_1"])
	_check("restore não altera score", gm.score == 0)
	_check("restore não consome pendência", not gm.has_pending_checkpoint())

	gm.free()


func _valid_snapshot() -> Dictionary:
	return {
		"version": 1,
		"mission_id": "piave",
		"checkpoint_id": "navigate",
		"state": PIAVE_CONSTS.MissionState.NAVIGATE,
		"player": {
			"position": [0.0, 420.0, 1200.0],
			"rotation": [0.0, 180.0, 0.0],
			"speed": 60.0,
			"health": 100.0,
		},
		"objectives": {
			"progress": { "pillar_1": 0 },
			"completed": [],
		},
		"campaign": {
			"mission_index": 0,
			"pilot_index": 0,
			"dead_pilots": [],
			"score": 0,
		},
		"deaths_at_checkpoint": 0,
		"flags": {},
		"saved_at": 1760000000,
	}


# ── Helpers ───────────────────────────────────────────────────
func _check(name: String, condition: bool) -> void:
	_checks += 1
	if condition:
		print("[PASS] ", name)
	else:
		_failures += 1
		print("[FAIL] ", name)


func _is_strictly_increasing(values: Array[int]) -> bool:
	for i in range(1, values.size()):
		if values[i] <= values[i - 1]:
			return false
	return true


func _collect_ids(checkpoints: Array) -> Array[String]:
	var ids: Array[String] = []
	for checkpoint in checkpoints:
		ids.append(checkpoint.id)
	return ids
