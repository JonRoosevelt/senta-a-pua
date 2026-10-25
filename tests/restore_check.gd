# restore_check.gd — teste de cena headless da Fase 3 (restore em memória).
#
# Uso:
#   godot --headless --path . res://tests/restore_check.tscn
#
# Roda com autoloads (GameManager), diferente do runner --script. Para cada
# checkpoint habilitado, solicita a pendência, instancia a missão e valida
# estado, spawn e invariantes (mortes e save intactos).
extends Node

const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const CHECKPOINT_REGISTRY = preload("res://scenes/missions/MissionPiave/checkpoint_registry.gd")
const CHECKPOINT_DEF = preload("res://scenes/missions/MissionPiave/checkpoint_def.gd")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")
const PLAYER_SCRIPT = preload("res://scripts/player_meshy.gd")

const ENABLED_IDS := ["takeoff", "form_up", "navigate", "target_run"]
const DISTANCE_TOLERANCE := 20.0
const HEALTH_TOLERANCE := 0.01
const TEST_SAVE_PATH := "user://test_restore_checkpoints.json"

var _checks := 0
var _failures := 0
var _save_before: Dictionary = { }
var _save_after_fallback: Dictionary = { }


func _ready() -> void:
	# Isola o save real: a Fase 5 grava autosave de takeoff em início limpo.
	SaveManager.save_path = TEST_SAVE_PATH
	SaveManager.delete_save()
	# Nós só têm global_transform válido após o início do loop; adia a execução.
	_run.call_deferred()


func _run() -> void:
	print("=== Checkpoints — Fase 3 (restore em memória) ===")
	# Simula o caminho do menu: só uma campanha iniciada grava autosave inicial.
	GameManager.start_campaign()
	_save_before = _save_state()

	await _test_checkpoint_matrix()
	_check("restore em memória não grava save", _save_state() == _save_before)
	await _test_snapshot_restore()
	_check("snapshot restore não grava save", _save_state() == _save_before)
	await _test_death_health_restore()
	await _test_restore_flags_objectives()
	await _test_fallback()
	_save_after_fallback = _save_state()
	_check(
		"fallback: início limpo cria autosave takeoff (Fase 5)",
		SaveManager.get_last_checkpoint() == "takeoff",
	)
	await _test_jump_does_not_touch_deaths()
	_check("jump de debug não grava save", _save_state() == _save_after_fallback)

	_check(
		"SaveManager autoload disponível (Fase 4)",
		get_tree().root.get_node_or_null("SaveManager") != null,
	)

	_cleanup()

	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		get_tree().quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		get_tree().quit(1)


# ── Matriz dos 4 checkpoints habilitados ──────────────────────
func _test_checkpoint_matrix() -> void:
	GameManager.deaths_at_checkpoint = 0
	var deaths_before: int = GameManager.deaths_at_checkpoint

	for id in ENABLED_IDS:
		var requested: bool = GameManager.request_checkpoint_restore(id)
		_check("'%s': request retorna true" % id, requested)

		var mission = await _spawn_mission()
		var def = CHECKPOINT_REGISTRY.get_by_id(id)
		var label: String = id
		if def:
			label = def.display_name

		_check("'%s': flow entra no estado de '%s'" % [id, label], mission.flow.state == def.state)
		_check("'%s': current_checkpoint_id atualizado" % id, mission.current_checkpoint_id == id)
		_check(
			"'%s': banner do restore é CHECKPOINT" % id,
			mission.last_banner_title == "CHECKPOINT",
		)
		_check(
			"'%s': banner exibe '%s'" % [id, label],
			mission.last_banner_text == label,
		)
		_check(
			"'%s': HUD mostra o display_name no ObjectivePanel" % id,
			_hud_objective_text(mission) == label,
		)

		var player = mission.get_node_or_null("Player")
		if player and def:
			var distance: float = player.global_position.distance_to(def.spawn_position)
			_check(
				"'%s': player a %.2f m do spawn (< %.0f m)" % [id, distance, DISTANCE_TOLERANCE],
				distance < DISTANCE_TOLERANCE,
			)
			# Solo vs. aéreo: takeoff é o único def com spawn_airborne=false.
			_check(
				"'%s': is_on_ground == not spawn_airborne" % id,
				player.is_on_ground == (not def.spawn_airborne),
			)
			_check(
				"'%s': takeoff_mode == not spawn_airborne" % id,
				player.takeoff_mode == (not def.spawn_airborne),
			)
			if def.spawn_airborne:
				_check(
					"'%s': spawn aéreo começa com velocidade > 0" % id,
					player.forward_speed > 0.0,
				)
			else:
				_check(
					"'%s': takeoff começa com forward_speed == 0" % id,
					is_zero_approx(player.forward_speed),
				)
		else:
			_check("'%s': player e def existem" % id, false)

		_check(
			"'%s': deaths_at_checkpoint inalterado" % id,
			GameManager.deaths_at_checkpoint == deaths_before,
		)
		_check("'%s': pendência consumida uma única vez" % id, not GameManager.has_pending_checkpoint())

		await _free_mission(mission)


# ── Snapshot em memória (objetivos + saúde) ───────────────────
func _test_snapshot_restore() -> void:
	var snapshot := {
		"objectives": {
			"progress": { "pillar_1": 1 },
			"completed": ["pillar_1"],
		},
		"player": { "health": 42.0, "speed": 42.0 },
	}

	var requested: bool = GameManager.request_checkpoint_restore("navigate", snapshot)
	_check("snapshot: request retorna true", requested)

	var mission = await _spawn_mission()
	var player = mission.get_node_or_null("Player")

	_check("snapshot: estado NAVIGATE", mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE)
	_check(
		"snapshot: banner do restore é CHECKPOINT",
		mission.last_banner_title == "CHECKPOINT",
	)
	_check(
		"snapshot: banner exibe o display_name de navigate",
		mission.last_banner_text == "Navegação",
	)
	_check(
		"snapshot: objective_progress reflete o snapshot",
		GameManager.objective_progress.get("pillar_1") == 1,
	)
	_check(
		"snapshot: objectives_completed reflete o snapshot",
		GameManager.objectives_completed == ["pillar_1"],
	)
	if player:
		_check(
			"snapshot (Continuar): player.health == 42 vinda do snapshot",
			absf(player.health - 42.0) < HEALTH_TOLERANCE,
		)
		_check(
			"snapshot: player.forward_speed == 42 (snapshot sobrepõe o def)",
			absf(player.forward_speed - 42.0) < 0.5,
		)
	else:
		_check("snapshot: player existe", false)

	# _check_mission_complete() agenda a troca de cena após 2 s; esperar além
	# disso prova que o restore não dispara conclusão de missão.
	await get_tree().create_timer(2.2).timeout
	_check("snapshot: nenhuma mudança de cena", get_tree().current_scene == self)
	_check("snapshot: missão não avançou", GameManager.current_mission_index == 0)

	await _free_mission(mission)


# ── Vida no Continuar × vida cheia após morte ─────────────────
# Continuar aplica a saúde do snapshot; a morte usa prepare_death_snapshot()
# para recomeçar intacto. Cobre a distinção documentada na v1.
func _test_death_health_restore() -> void:
	var snapshot := {
		"objectives": {
			"progress": { "pillar_1": 0 },
			"completed": [],
		},
		"player": { "health": 42.0, "speed": 60.0 },
	}
	_check(
		"morte: request do snapshot de Continuar",
		GameManager.request_checkpoint_restore("navigate", snapshot),
	)
	var mission = await _spawn_mission()
	var player = mission.get_node_or_null("Player")
	_check(
		"morte: Continuar usa a vida do snapshot (42)",
		player != null and absf(player.health - 42.0) < HEALTH_TOLERANCE,
	)
	await _free_mission(mission)

	var helper = PLAYER_SCRIPT.new()
	var prepared: Dictionary = helper.prepare_death_snapshot(snapshot)
	helper.free()
	_check(
		"morte: prepare_death_snapshot aplica vida cheia",
		absf(float(prepared.get("player", { }).get("health", 0.0)) - 100.0) < HEALTH_TOLERANCE,
	)
	_check(
		"morte: request do snapshot pós-morte",
		GameManager.request_checkpoint_restore("navigate", prepared),
	)
	var mission_after_death = await _spawn_mission()
	var player_after_death = mission_after_death.get_node_or_null("Player")
	if player_after_death:
		_check(
			"morte: restore pós-morte usa max_health",
			absf(player_after_death.health - player_after_death.max_health) < HEALTH_TOLERANCE,
		)
		_check(
			"morte: max_health é 100",
			absf(player_after_death.max_health - 100.0) < HEALTH_TOLERANCE,
		)
	else:
		_check("morte: player pós-morte existe", false)
	await _free_mission(mission_after_death)


# ── restore_flags: objetivos só com a flag habilitada ─────────
# Exercita os dois ramos de _apply_checkpoint com defs novos (equivalentes a
# navigate) e um snapshot com progresso não trivial. Não grava save: o spawn usa
# pendência e _apply_checkpoint entra no flow com skip_transition.
func _test_restore_flags_objectives() -> void:
	var snapshot := {
		"objectives": {
			"progress": { "pillar_1": 5 },
			"completed": ["pillar_1"],
		},
	}

	_check(
		"flags: request navigate para isolar o spawn",
		GameManager.request_checkpoint_restore("navigate"),
	)
	var mission = await _spawn_mission()

	var def_false = CHECKPOINT_DEF.new(
		"navigate_without_objectives",
		PIAVE_CONSTS.MissionState.NAVIGATE,
		"Navegação (sem objetivos)",
		2,
		Vector3(0, 100, 2500),
		Vector3(0, 180, 0),
		60.0,
		true,
		{ "objectives": false, "campaign": true },
		true,
		true,
	)
	GameManager.objective_progress.clear()
	GameManager.objectives_completed.clear()

	mission._apply_checkpoint(def_false, snapshot)
	_check(
		"flags: objectives=false não restaura o progresso",
		GameManager.objective_progress.is_empty(),
	)
	_check(
		"flags: objectives=false não restaura os concluídos",
		GameManager.objectives_completed.is_empty(),
	)
	_check(
		"flags: objectives=false ainda aplica estado/spawn",
		mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE
		and mission.current_checkpoint_id == "navigate_without_objectives",
	)

	var def_true = CHECKPOINT_DEF.new(
		"navigate_with_objectives",
		PIAVE_CONSTS.MissionState.NAVIGATE,
		"Navegação (com objetivos)",
		2,
		Vector3(0, 100, 2500),
		Vector3(0, 180, 0),
		60.0,
		true,
		{ "objectives": true, "campaign": true },
		true,
		true,
	)
	GameManager.objective_progress.clear()
	GameManager.objectives_completed.clear()

	mission._apply_checkpoint(def_true, snapshot)
	_check(
		"flags: objectives=true restaura o progresso",
		GameManager.objective_progress.get("pillar_1") == 5,
	)
	_check(
		"flags: objectives=true restaura os concluídos",
		GameManager.objectives_completed == ["pillar_1"],
	)

	await _free_mission(mission)
	GameManager.init_objectives()


# ── Fallback para TAKEOFF ─────────────────────────────────────
func _test_fallback() -> void:
	var invalid_result: bool = GameManager.request_checkpoint_restore("inexistente")
	_check("fallback: id inexistente retorna false", not invalid_result)
	_check("fallback: id inexistente não cria pendência", not GameManager.has_pending_checkpoint())

	var mission = await _spawn_mission()
	_check(
		"fallback: sem pendência inicia em TAKEOFF",
		mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check(
		"fallback: início limpo não mostra banner de checkpoint",
		mission.last_banner_title.is_empty() and mission.last_banner_text.is_empty(),
	)
	_check(
		"fallback: início limpo mostra MISSION / Take off",
		_hud_title_text(mission) == "MISSION"
		and _hud_objective_text(mission) == "Take off from the airfield",
	)
	var save_after_clean := _save_state()
	await _free_mission(mission)

	# Defesa: pendência manual inválida/desabilitada também cai em TAKEOFF e não
	# deve regravar o save do início limpo.
	GameManager.pending_checkpoint_id = "attack_target"
	GameManager.pending_snapshot = { }
	var defense = await _spawn_mission()
	_check(
		"fallback: pendência desabilitada inicia em TAKEOFF",
		defense.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("fallback: pendência é consumida", not GameManager.has_pending_checkpoint())
	_check("fallback: pendência inválida não grava save", _save_state() == save_after_clean)
	await _free_mission(defense)


# ── Jump de debug não altera mortes/pendência ─────────────────
func _test_jump_does_not_touch_deaths() -> void:
	# Restore via pendência isola o teste do autosave inicial de takeoff que um
	# spawn limpo legitimamente gravaria, evitando comparações de mtime instáveis.
	GameManager.pending_checkpoint_id = ""
	GameManager.pending_snapshot = { }
	_check("jump: request navigate para isolar o spawn", GameManager.request_checkpoint_restore("navigate"))

	var mission = await _spawn_mission()
	var save_before_jump := _save_state()
	GameManager.deaths_at_checkpoint = 2

	var jumped: bool = mission.jump_to_checkpoint("navigate")
	_check("jump: checkpoint habilitado retorna true", jumped)
	_check(
		"jump: aplica o estado do checkpoint",
		mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE,
	)
	_check("jump: não altera deaths_at_checkpoint", GameManager.deaths_at_checkpoint == 2)
	_check("jump: não cria pendência", not GameManager.has_pending_checkpoint())
	_check("jump: save permanece inalterado", _save_state() == save_before_jump)

	var state_before_invalid: int = mission.flow.state
	_check("jump: id inválido retorna false", not mission.jump_to_checkpoint("inexistente"))
	_check("jump: id inválido mantém o estado", mission.flow.state == state_before_invalid)

	await _free_mission(mission)
	GameManager.deaths_at_checkpoint = 0


# ── Helpers ───────────────────────────────────────────────────
func _hud_title_text(mission: Node) -> String:
	if mission.hud == null or mission.hud.objective_panel == null:
		return ""
	return mission.hud.objective_panel.title.text


func _hud_objective_text(mission: Node) -> String:
	if mission.hud == null or mission.hud.objective_panel == null:
		return ""
	return mission.hud.objective_panel.objective.text


func _spawn_mission() -> Node:
	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	# _ready roda de forma síncrona em add_child; aguarda alguns frames de física
	# para o player se assentar no spawn.
	for i in 3:
		await get_tree().physics_frame
	return mission


func _free_mission(mission: Node) -> void:
	mission.queue_free()
	await get_tree().physics_frame


func _save_state() -> Dictionary:
	if not FileAccess.file_exists(TEST_SAVE_PATH):
		return { "exists": false }
	return {
		"exists": true,
		"mtime": FileAccess.get_modified_time(TEST_SAVE_PATH),
		"content": FileAccess.get_file_as_string(TEST_SAVE_PATH),
	}


func _cleanup() -> void:
	SaveManager.delete_save()
	SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
	GameManager.clear_pending_checkpoint()
	GameManager.deaths_at_checkpoint = 0
	GameManager.start_campaign()
	GameManager.init_objectives()


func _check(name: String, condition: bool) -> void:
	_checks += 1
	if condition:
		print("[PASS] ", name)
	else:
		_failures += 1
		print("[FAIL] ", name)
