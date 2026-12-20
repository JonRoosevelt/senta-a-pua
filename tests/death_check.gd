# death_check.gd — teste headless da Fase 5 (autosave, morte e 3 tentativas).
#
# Uso:
#   godot --headless --path . res://tests/death_check.tscn
#
# Roda com autoloads (GameManager e SaveManager). Usa um caminho isolado em
# user:// e limpa no início/fim para não tocar no save real.
extends Node

const TEST_SAVE_PATH := "user://test_death_checkpoints.json"
const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const CHECKPOINT_REGISTRY = preload("res://scenes/missions/MissionPiave/checkpoint_registry.gd")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")
const PLAYER_SCRIPT = preload("res://scripts/player_meshy.gd")

# Spawns aéreos avançam alguns metros nos frames de física aguardados.
const DISTANCE_TOLERANCE := 20.0
const HEALTH_TOLERANCE := 0.01
const FLOAT_TOLERANCE := 0.01

var _checks := 0
var _failures := 0


func _ready() -> void:
	SaveManager.save_path = TEST_SAVE_PATH
	SaveManager.delete_save()
	_run.call_deferred()


func _run() -> void:
	print("=== Checkpoints — Fase 5 (autosave, morte e 3 tentativas) ===")

	var mission = await _test_initial_autosave()
	await _test_natural_transition(mission)
	await _test_restore_does_not_autosave()
	await _test_death_restore()
	await _test_death_restore_full_health()
	await _test_three_deaths()
	await _test_fallback_without_save()
	await _test_disabled_checkpoint_fallback()
	await _test_corrupted_save_fallback()

	_cleanup()

	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		get_tree().quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		get_tree().quit(1)


# ── 1. Autosave inicial (início limpo) ────────────────────────
func _test_initial_autosave() -> Node:
	_reset_game()
	SaveManager.delete_save()

	var mission = await _spawn_mission()
	var save := SaveManager.load_save(true)

	_check("inicial: save criado em início limpo", not save.is_empty())
	_check("inicial: checkpoint_id == takeoff", save.get("checkpoint_id") == "takeoff")
	_check(
		"inicial: state == TAKEOFF",
		save.get("state") == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("inicial: deaths_at_checkpoint == 0", save.get("deaths_at_checkpoint") == 0)
	_check(
		"inicial: missão entra em TAKEOFF",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("inicial: current_checkpoint_id == takeoff", mission.current_checkpoint_id == "takeoff")

	return mission


# ── 2. Autosave em transição natural; jump não persiste ───────
func _test_natural_transition(mission: Node) -> void:
	var def = CHECKPOINT_REGISTRY.get_by_id("form_up")
	var player = mission.get_node_or_null("Player")
	if player == null or def == null:
		_check("natural: player e def form_up existem", false)
		return

	# Posiciona o player no spawn do checkpoint antes da transição, para que o
	# snapshot capture posição/velocidade/saúde conhecidas.
	player.global_transform = _make_transform(def.spawn_position, def.spawn_rotation_degrees)
	player.forward_speed = def.spawn_speed
	player.health = player.max_health

	# Progresso de objetivo não trivial para validar o restore na morte.
	GameManager.objective_progress["pillar_1"] = 1
	GameManager.objectives_completed = ["pillar_1"]
	GameManager.deaths_at_checkpoint = 2

	mission.flow.enter_state(PIAVE_CONSTS.MissionState.FORM_UP)

	var save := SaveManager.load_save(true)
	_check("natural: checkpoint_id == form_up", save.get("checkpoint_id") == "form_up")
	_check(
		"natural: state == FORM_UP",
		save.get("state") == PIAVE_CONSTS.MissionState.FORM_UP,
	)
	_check("natural: checkpoint canônico zera mortes", GameManager.deaths_at_checkpoint == 0)
	_check("natural: snapshot salva mortes zeradas", save.get("deaths_at_checkpoint") == 0)

	var saved_player: Dictionary = save.get("player", { })
	var position: Array = saved_player.get("position", [])
	_check(
		"natural: snapshot captura a posição do spawn",
		position.size() == 3
		and Vector3(position[0], position[1], position[2]).distance_to(def.spawn_position)
		< DISTANCE_TOLERANCE,
	)
	_check(
		"natural: snapshot captura velocidade",
		absf(float(saved_player.get("speed")) - def.spawn_speed) < FLOAT_TOLERANCE,
	)
	_check(
		"natural: snapshot captura saúde cheia",
		absf(float(saved_player.get("health")) - float(player.max_health)) < HEALTH_TOLERANCE,
	)

	# Jump de debug não grava save nem mexe nas mortes.
	GameManager.deaths_at_checkpoint = 2
	var save_before_jump := _save_state()
	var jumped: bool = mission.jump_to_checkpoint("navigate")
	var save_after_jump := _save_state()

	_check("jump: retorna true para checkpoint habilitado", jumped)
	_check(
		"jump: aplica NAVIGATE",
		mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE,
	)
	_check("jump: não altera deaths_at_checkpoint", GameManager.deaths_at_checkpoint == 2)
	_check("jump: conteúdo/mtime do save inalterados", save_before_jump == save_after_jump)

	await _free_mission(mission)


# ── 3. Restore/Continue não autosalva ─────────────────────────
func _test_restore_does_not_autosave() -> void:
	# O save permanece em form_up desde a transição natural.
	_check("restore: save anterior é form_up", SaveManager.get_last_checkpoint() == "form_up")
	var save_before := _save_state()

	_reset_game()
	GameManager.deaths_at_checkpoint = 0
	_check("restore: request navigate", GameManager.request_checkpoint_restore("navigate"))

	var mission = await _spawn_mission()
	_check(
		"restore: missão entra em NAVIGATE",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE,
	)
	_check("restore: save não é regravado", _save_state() == save_before)
	_check("restore: checkpoint salvo continua form_up", SaveManager.get_last_checkpoint() == "form_up")

	await _free_mission(mission)


# ── 4. Morte: contador preservado e objetivos restaurados ─────
func _test_death_restore() -> void:
	_reset_game()
	GameManager.deaths_at_checkpoint = 0

	var lost_first: bool = GameManager.checkpoint_death()
	var lost_second: bool = GameManager.checkpoint_death()
	_check("morte: 2 mortes não perdem piloto", not lost_first and not lost_second)
	_check("morte: deaths_at_checkpoint == 2", GameManager.deaths_at_checkpoint == 2)
	_check("morte: piloto atual preservado", GameManager.current_pilot_index == 0)

	# Simula o caminho de crash(): carrega o snapshot e solicita o restore sem
	# chamar apply_save() (que desfaria a morte em memória).
	var snapshot := SaveManager.load_save(true)
	_check("morte: snapshot carregado", not snapshot.is_empty())
	GameManager.clear_pending_checkpoint()
	var restored: bool = GameManager.request_checkpoint_restore(
		snapshot.get("checkpoint_id", ""),
		snapshot,
	)
	_check("morte: request_checkpoint_restore aceita o snapshot", restored)

	var save_before := _save_state()
	var mission = await _spawn_mission()
	var player = mission.get_node_or_null("Player")
	var def = CHECKPOINT_REGISTRY.get_by_id("form_up")

	_check("morte: estado restaurado em FORM_UP", mission.flow.state == PIAVE_CONSTS.MissionState.FORM_UP)
	_check("morte: current_checkpoint_id == form_up", mission.current_checkpoint_id == "form_up")
	_check("morte: deaths_at_checkpoint vivo preservado (2)", GameManager.deaths_at_checkpoint == 2)
	_check("morte: piloto não muda no restore", GameManager.current_pilot_index == 0)
	_check(
		"morte: objetivos restaurados",
		GameManager.objective_progress.get("pillar_1") == 1
		and GameManager.objectives_completed == ["pillar_1"],
	)
	_check(
		"morte: restore não grava save",
		_save_state() == save_before and SaveManager.get_last_checkpoint() == "form_up",
	)

	if player and def:
		_check(
			"morte: spawn restaurado",
			player.global_position.distance_to(def.spawn_position) < DISTANCE_TOLERANCE,
		)
		_check(
			"morte: saúde cheia",
			absf(player.health - float(player.max_health)) < HEALTH_TOLERANCE,
		)
	else:
		_check("morte: player e def form_up existem", false)

	await _free_mission(mission)


# ── 4b. Morte restaura vida cheia mesmo com save danificado ──
func _test_death_restore_full_health() -> void:
	_reset_game()
	SaveManager.delete_save()

	var damaged := GameManager.build_snapshot(
		"form_up",
		PIAVE_CONSTS.MissionState.FORM_UP,
		_make_transform(Vector3(0, 100, 600), Vector3(0, 180, 0)),
		60.0,
		42.0,
	)
	_check("vida: snapshot danificado é válido e gravado", SaveManager.save_snapshot(damaged))

	var helper = PLAYER_SCRIPT.new()
	var prepared: Dictionary = helper.prepare_death_snapshot(damaged)
	var prepared_player: Dictionary = prepared.get("player", { })
	var damaged_player: Dictionary = damaged.get("player", { })
	_check(
		"vida: prepare_death_snapshot aplica max_health",
		absf(float(prepared_player.get("health", 0.0)) - helper.max_health) < HEALTH_TOLERANCE,
	)
	_check(
		"vida: snapshot original não é mutado",
		absf(float(damaged_player.get("health", 0.0)) - 42.0) < HEALTH_TOLERANCE,
	)
	_check(
		"vida: demais campos preservados",
		prepared.get("checkpoint_id") == "form_up"
		and prepared.get("state") == PIAVE_CONSTS.MissionState.FORM_UP,
	)

	# Snapshot sem `player` ganha a seção com vida cheia.
	var without_player := { "checkpoint_id": "form_up", "flags": { } }
	var filled: Dictionary = helper.prepare_death_snapshot(without_player)
	var filled_player: Dictionary = filled.get("player", { })
	_check(
		"vida: cria player ausente com vida cheia",
		absf(float(filled_player.get("health", 0.0)) - helper.max_health) < HEALTH_TOLERANCE
		and filled.get("checkpoint_id") == "form_up",
	)
	helper.free()

	# Simula o caminho de crash(): carrega, prepara e solicita o restore.
	var loaded := SaveManager.load_save(true)
	var crash_helper = PLAYER_SCRIPT.new()
	var prepared_for_restore: Dictionary = crash_helper.prepare_death_snapshot(loaded)
	crash_helper.free()

	GameManager.clear_pending_checkpoint()
	_check(
		"vida: request aceita snapshot preparado",
		GameManager.request_checkpoint_restore("form_up", prepared_for_restore),
	)

	var mission = await _spawn_mission()
	var player = mission.get_node_or_null("Player")
	if player:
		_check(
			"vida: restore pós-morte resulta em vida cheia",
			absf(player.health - float(player.max_health)) < HEALTH_TOLERANCE,
		)
	else:
		_check("vida: player da missão existe", false)

	# O ajuste é só em memória: o arquivo continua com a saúde danificada.
	var on_disk := SaveManager.load_save(true)
	var disk_player: Dictionary = on_disk.get("player", { })
	_check(
		"vida: restore não regrava o save danificado",
		absf(float(disk_player.get("health", 0.0)) - 42.0) < HEALTH_TOLERANCE,
	)
	await _free_mission(mission)


# ── 5. Três mortes perdem o piloto ────────────────────────────
func _test_three_deaths() -> void:
	_reset_game()
	GameManager.deaths_at_checkpoint = 0

	var lost_first: bool = GameManager.checkpoint_death()
	var lost_second: bool = GameManager.checkpoint_death()
	var lost_third: bool = GameManager.checkpoint_death()

	_check("3 mortes: apenas a terceira perde o piloto", not lost_first and not lost_second and lost_third)
	_check("3 mortes: piloto avança", GameManager.current_pilot_index == 1)
	_check("3 mortes: contador zera", GameManager.deaths_at_checkpoint == 0)
	_check("3 mortes: piloto morto registrado", GameManager.dead_pilots.size() == 1)
	_check("3 mortes: campanha continua com pilotos restantes", not GameManager.is_campaign_over())

	# O snapshot salvo tem pilot_index 0; o restore não deve rebaixar o piloto.
	var snapshot := SaveManager.load_save(true)
	GameManager.clear_pending_checkpoint()
	_check(
		"3 mortes: request de restore aceita",
		GameManager.request_checkpoint_restore(snapshot.get("checkpoint_id", ""), snapshot),
	)

	var mission = await _spawn_mission()
	_check(
		"3 mortes: continua no mesmo checkpoint",
		mission.flow.state == PIAVE_CONSTS.MissionState.FORM_UP
		and mission.current_checkpoint_id == "form_up",
	)
	_check("3 mortes: novo piloto preservado (snapshot não restaura campanha)", GameManager.current_pilot_index == 1)
	_check("3 mortes: mortes do novo piloto começam em 0", GameManager.deaths_at_checkpoint == 0)
	await _free_mission(mission)

	# Sem pilotos restantes, o crash vai para game over.
	GameManager.current_pilot_index = GameManager.pilots.size()
	_check("3 mortes: is_campaign_over com pilotos esgotados", GameManager.is_campaign_over())


# ── 6. Fallback sem save: reinício seguro em TAKEOFF ──────────
func _test_fallback_without_save() -> void:
	_reset_game()
	SaveManager.delete_save()
	_check("fallback: sem arquivo de save", not FileAccess.file_exists(TEST_SAVE_PATH))
	_check("fallback: load_save retorna vazio", SaveManager.load_save(true).is_empty())

	# Caminho da morte sem save: apenas limpa a pendência; nada é gravado antes
	# de a missão recarregar.
	GameManager.clear_pending_checkpoint()
	_check("fallback: clear_pending_checkpoint limpa a pendência", not GameManager.has_pending_checkpoint())
	_check("fallback: morte sem save não grava arquivo", not FileAccess.file_exists(TEST_SAVE_PATH))

	# Início limpo cria o autosave takeoff por design (documentado): é o mesmo
	# caminho de "Continuar" disponível desde o começo, não um save espúrio.
	var mission = await _spawn_mission()
	_check(
		"fallback: missão reinicia em TAKEOFF",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("fallback: current_checkpoint_id == takeoff", mission.current_checkpoint_id == "takeoff")
	_check(
		"fallback: início limpo cria autosave takeoff (por design)",
		SaveManager.get_last_checkpoint() == "takeoff",
	)
	await _free_mission(mission)


# ── 7. Checkpoint salvo desabilitado cai em TAKEOFF ───────────
func _test_disabled_checkpoint_fallback() -> void:
	_reset_game()
	SaveManager.delete_save()

	# Snapshot válido pelo schema, mas com id desabilitado no registry.
	var snapshot := GameManager.build_snapshot(
		"attack_target",
		PIAVE_CONSTS.MissionState.ATTACK_TARGET,
		_make_transform(Vector3(0, 100, 4200), Vector3(0, 180, 0)),
		60.0,
		100.0,
	)
	_check("desabilitado: save de teste gravado", SaveManager.save_snapshot(snapshot))
	# Semântica do save v1: id desabilitado não é ponto de retomada válido.
	_check("desabilitado: load_save recusa o checkpoint", SaveManager.load_save(true).is_empty())
	_check("desabilitado: has_save false", not SaveManager.has_save())

	GameManager.clear_pending_checkpoint()
	_check(
		"desabilitado: request_checkpoint_restore recusa",
		not GameManager.request_checkpoint_restore("attack_target", snapshot),
	)
	_check("desabilitado: recusa não cria pendência", not GameManager.has_pending_checkpoint())

	# Fallback da morte: sem pendência, a missão recarregada começa em TAKEOFF.
	var mission = await _spawn_mission()
	_check(
		"desabilitado: fallback inicia em TAKEOFF",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check(
		"desabilitado: autosave inicial recupera takeoff",
		SaveManager.get_last_checkpoint() == "takeoff",
	)
	await _free_mission(mission)


# ── 8. Save corrompido não derruba a morte ────────────────────
func _test_corrupted_save_fallback() -> void:
	_reset_game()
	SaveManager.delete_save()
	_write_raw("{ corrompido")
	_check("corrompido: load_save retorna vazio", SaveManager.load_save(true).is_empty())

	GameManager.clear_pending_checkpoint()
	var mission = await _spawn_mission()
	_check(
		"corrompido: reinicia em TAKEOFF sem crash",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	var recovered := SaveManager.load_save(true)
	_check(
		"corrompido: autosave inicial recupera um save válido",
		not recovered.is_empty() and recovered.get("checkpoint_id") == "takeoff",
	)
	await _free_mission(mission)


# ── Helpers ───────────────────────────────────────────────────
func _spawn_mission() -> Node:
	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame
	return mission


func _free_mission(mission: Node) -> void:
	mission.queue_free()
	await get_tree().physics_frame


func _reset_game() -> void:
	GameManager.clear_pending_checkpoint()
	GameManager.start_campaign()
	GameManager.deaths_at_checkpoint = 0
	GameManager.score = 0
	GameManager.init_objectives()


func _make_transform(position: Vector3, rotation_degrees: Vector3) -> Transform3D:
	return Transform3D(
		Basis.from_euler(
			Vector3(
				deg_to_rad(rotation_degrees.x),
				deg_to_rad(rotation_degrees.y),
				deg_to_rad(rotation_degrees.z),
			)
		),
		position,
	)


func _save_state() -> Dictionary:
	if not FileAccess.file_exists(TEST_SAVE_PATH):
		return { "exists": false }
	return {
		"exists": true,
		"mtime": FileAccess.get_modified_time(TEST_SAVE_PATH),
		"content": FileAccess.get_file_as_string(TEST_SAVE_PATH),
	}


func _write_raw(text: String) -> void:
	var file := FileAccess.open(TEST_SAVE_PATH, FileAccess.WRITE)
	if file:
		file.store_string(text)
		file.close()


func _cleanup() -> void:
	SaveManager.delete_save()
	SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
	_reset_game()


func _check(name: String, condition: bool) -> void:
	_checks += 1
	if condition:
		print("[PASS] ", name)
	else:
		_failures += 1
		print("[FAIL] ", name)
