# save_manager_check.gd — teste headless da Fase 4 (SaveManager + menu).
#
# Uso:
#   godot --headless --path . res://tests/save_manager_check.tscn
#
# Roda com autoloads (GameManager e SaveManager). Usa um caminho isolado em
# user:// e limpa no início e no fim para não tocar no save real.
extends Node

const TEST_SAVE_PATH := "user://test_save_checkpoints.json"
const TMP_PATH := TEST_SAVE_PATH + ".tmp"
const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const MENU_SCENE := preload("res://scenes/menu.tscn")
const CHECKPOINTS_SCENE := preload("res://scenes/hud/Checkpoints.tscn")
const PIAVE_CONSTS := preload("res://scenes/missions/MissionPiave/consts.gd")

const NAVIGATE_STATE := PIAVE_CONSTS.MissionState.NAVIGATE
const SPAWN_POSITION := Vector3(0, 100, 2500)
const SPAWN_ROTATION_DEGREES := Vector3(0, 180, 0)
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
	print("=== SaveManager — Fase 4 (persistência + menu) ===")

	_test_round_trip()
	_test_double_save_and_write_failure()
	_test_corruption()
	await _test_disabled_checkpoint()
	_test_delete()
	await _test_apply_save_and_restore()
	_test_start_mission_deaths()
	_test_start_campaign_clears_edges()
	await _test_continue_then_new_game()
	_test_persist_death_state()
	_test_pilots_lost_round_trip()
	_test_strict_validation()
	await _test_finished_campaign_persist()
	await _test_save_preserved_after_campaign_end()
	await _test_direct_scene_start_does_not_save()
	await _test_direct_scene_transition_and_death_do_not_save()
	_test_save_checkpoint_requires_campaign()
	await _test_checkpoints_input_processing()
	await _test_menu_visibility()

	_cleanup()

	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		get_tree().quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		get_tree().quit(1)


# ── Round-trip de build_snapshot + save_snapshot + load_save ──
func _test_round_trip() -> void:
	_seed_game_state()
	var snapshot := _build_test_snapshot()

	_check("save: snapshot válido para o schema", SaveSchema.validate(snapshot).is_empty())
	_check("save: save_snapshot retorna true", SaveManager.save_snapshot(snapshot))
	_check("save: arquivo criado", FileAccess.file_exists(TEST_SAVE_PATH))
	_check("save: nenhum .tmp restante", not FileAccess.file_exists(TMP_PATH))
	_check("save: has_save true", SaveManager.has_save())
	_check("save: get_last_checkpoint", SaveManager.get_last_checkpoint() == "navigate")

	var loaded := SaveManager.load_save(true)
	_check("load: dicionário não vazio", not loaded.is_empty())

	# Campos de topo e inteiros normalizados.
	_check(
		"load: version int == 1",
		typeof(loaded.get("version")) == TYPE_INT and loaded.get("version") == 1,
	)
	_check("load: mission_id", loaded.get("mission_id") == "piave")
	_check("load: checkpoint_id", loaded.get("checkpoint_id") == "navigate")
	_check(
		"load: state int == NAVIGATE",
		typeof(loaded.get("state")) == TYPE_INT and loaded.get("state") == NAVIGATE_STATE,
	)
	_check(
		"load: deaths_at_checkpoint int",
		typeof(loaded.get("deaths_at_checkpoint")) == TYPE_INT
		and loaded.get("deaths_at_checkpoint") == 2,
	)
	_check(
		"load: saved_at int",
		typeof(loaded.get("saved_at")) == TYPE_INT and int(loaded.get("saved_at")) > 0,
	)
	_check("load: flags dicionário", typeof(loaded.get("flags")) == TYPE_DICTIONARY)

	var player: Dictionary = loaded.get("player", { })
	var position: Array = player.get("position", [])
	var rotation: Array = player.get("rotation", [])
	_check(
		"load: player.position round-trip",
		position.size() == 3
		and absf(position[0] - SPAWN_POSITION.x) < FLOAT_TOLERANCE
		and absf(position[1] - SPAWN_POSITION.y) < FLOAT_TOLERANCE
		and absf(position[2] - SPAWN_POSITION.z) < FLOAT_TOLERANCE,
	)
	_check(
		"load: player.rotation em graus",
		rotation.size() == 3 and absf(absf(rotation[1]) - 180.0) < FLOAT_TOLERANCE,
	)
	_check(
		"load: player.speed round-trip",
		absf(float(player.get("speed")) - 60.0) < FLOAT_TOLERANCE,
	)
	_check(
		"load: player.health round-trip",
		absf(float(player.get("health")) - 85.0) < FLOAT_TOLERANCE,
	)

	var objectives: Dictionary = loaded.get("objectives", { })
	var progress: Dictionary = objectives.get("progress", { })
	_check("load: objectives.progress", int(progress.get("pillar_1", 0)) == 1)
	_check(
		"load: objectives.completed",
		objectives.get("completed") == ["pillar_1"],
	)

	var campaign: Dictionary = loaded.get("campaign", { })
	_check(
		"load: campaign.mission_index int",
		typeof(campaign.get("mission_index")) == TYPE_INT
		and campaign.get("mission_index") == 0,
	)
	_check(
		"load: campaign.pilot_index int",
		typeof(campaign.get("pilot_index")) == TYPE_INT
		and campaign.get("pilot_index") == 2,
	)
	_check(
		"load: campaign.score int",
		typeof(campaign.get("score")) == TYPE_INT and campaign.get("score") == 7,
	)
	_check(
		"load: campaign.dead_pilots",
		campaign.get("dead_pilots")
		== ["Ten. Rui Moreira Lima", "Cap. Joel Miranda"],
	)


# ── Duas gravações + falha de escrita preserva o anterior ─────
func _test_double_save_and_write_failure() -> void:
	_seed_game_state()
	var first := _build_test_snapshot()
	_check("duplo: primeiro save", SaveManager.save_snapshot(first))

	# Segundo snapshot válido, com saúde diferente.
	var second := _build_test_snapshot()
	second["player"]["health"] = 55.0
	_check("duplo: segundo save", SaveManager.save_snapshot(second))
	_check("duplo: sem .tmp", not FileAccess.file_exists(TMP_PATH))

	var parsed = JSON.parse_string(FileAccess.get_file_as_string(TEST_SAVE_PATH))
	_check("duplo: JSON final parseável", typeof(parsed) == TYPE_DICTIONARY)
	# O arquivo final deve ser exatamente o snapshot relido do .tmp antes do rename.
	_check(
		"duplo: arquivo final reflete o snapshot relido",
		typeof(parsed) == TYPE_DICTIONARY
		and parsed.get("checkpoint_id") == "navigate"
		and absf(float(parsed.get("player", { }).get("health", 0.0)) - 55.0) < FLOAT_TOLERANCE,
	)

	var loaded := SaveManager.load_save(true)
	_check(
		"duplo: segundo valor prevalece",
		absf(float(loaded.get("player", { }).get("health")) - 55.0) < FLOAT_TOLERANCE,
	)

	# Snapshot inválido não sobrescreve o save existente.
	var invalid := _build_test_snapshot()
	invalid["version"] = 99
	_check("falha: snapshot inválido retorna false", not SaveManager.save_snapshot(invalid))
	var after_invalid := SaveManager.load_save(true)
	_check(
		"falha: save anterior preservado",
		absf(float(after_invalid.get("player", { }).get("health")) - 55.0) < FLOAT_TOLERANCE,
	)
	_check("falha: nenhum .tmp restante", not FileAccess.file_exists(TMP_PATH))

	# Falha de abertura (diretório inexistente) também retorna false sem crash.
	var original_path := SaveManager.save_path
	SaveManager.save_path = "user://diretorio_inexistente_check/save.json"
	var valid := _build_test_snapshot()
	_check("falha: erro de escrita retorna false", not SaveManager.save_snapshot(valid))
	_check(
		"falha: erro de escrita não deixa .tmp",
		not FileAccess.file_exists(SaveManager.save_path + ".tmp"),
	)
	SaveManager.save_path = original_path


# ── Save corrompido/versão/campo/missão ───────────────────────
func _test_corruption() -> void:
	_seed_game_state()
	var valid := _build_test_snapshot()

	_write_raw("{ isso não é json")
	_check_corrupt("json inválido")

	var valid_text := JSON.stringify(valid)
	_write_raw(valid_text.substr(0, int(valid_text.length() / 2.0)))
	_check_corrupt("json truncado")

	var wrong_version := valid.duplicate(true)
	wrong_version["version"] = 99
	_write_raw(JSON.stringify(wrong_version))
	_check_corrupt("version desconhecida")

	var missing_field := valid.duplicate(true)
	missing_field.erase("checkpoint_id")
	_write_raw(JSON.stringify(missing_field))
	_check_corrupt("campo obrigatório ausente")

	var unknown_mission := valid.duplicate(true)
	unknown_mission["mission_id"] = "outra_missao"
	_write_raw(JSON.stringify(unknown_mission))
	_check_corrupt("mission_id desconhecido")

	_check(
		"corrompido: get_last_checkpoint vazio",
		SaveManager.get_last_checkpoint().is_empty(),
	)


func _check_corrupt(label: String) -> void:
	_check("corrompido (%s): load_save vazio" % label, SaveManager.load_save(true).is_empty())
	_check("corrompido (%s): has_save false" % label, not SaveManager.has_save())


# ── Checkpoint desabilitado não é um save válido ──────────────
func _test_disabled_checkpoint() -> void:
	_seed_game_state()
	var snapshot := _build_test_snapshot()
	snapshot["checkpoint_id"] = "attack_target"
	snapshot["state"] = PIAVE_CONSTS.MissionState.ATTACK_TARGET

	# O formato é aceito na escrita; a semântica é rejeitada na leitura.
	_check("desabilitado: save_snapshot aceita gravar", SaveManager.save_snapshot(snapshot))
	_check("desabilitado: load_save retorna vazio", SaveManager.load_save(true).is_empty())
	_check("desabilitado: has_save false", not SaveManager.has_save())
	_check("desabilitado: get_last_checkpoint vazio", SaveManager.get_last_checkpoint().is_empty())

	var menu := MENU_SCENE.instantiate()
	add_child(menu)
	await get_tree().process_frame
	var continue_button := menu.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	_check(
		"desabilitado: menu não mostra Continuar",
		continue_button != null and not continue_button.visible,
	)
	menu.queue_free()
	await get_tree().process_frame

	SaveManager.delete_save()


# ── delete_save ───────────────────────────────────────────────
func _test_delete() -> void:
	_seed_game_state()
	_check("delete: save criado antes", SaveManager.save_snapshot(_build_test_snapshot()))

	_write_raw_at(TMP_PATH, "tmp")
	SaveManager.delete_save()
	_check("delete: arquivo removido", not FileAccess.file_exists(TEST_SAVE_PATH))
	_check("delete: .tmp removido", not FileAccess.file_exists(TMP_PATH))
	_check("delete: has_save false", not SaveManager.has_save())

	SaveManager.delete_save()
	_check("delete: idempotente sem erro", not SaveManager.has_save())


# ── apply_save + restore na cena da missão ────────────────────
func _test_apply_save_and_restore() -> void:
	_seed_game_state()
	GameManager.deaths_at_checkpoint = 2

	var snapshot := _build_test_snapshot()
	snapshot["objectives"]["progress"]["pillar_1"] = 1
	snapshot["objectives"]["completed"] = ["pillar_1"]
	snapshot["campaign"]["pilot_index"] = 1
	snapshot["campaign"]["dead_pilots"] = ["Piloto Perdido"]
	snapshot["campaign"]["score"] = 4
	snapshot["deaths_at_checkpoint"] = 2

	_check("apply_save: retorna true", GameManager.apply_save(snapshot))
	_check("apply_save: mission_index", GameManager.current_mission_index == 0)
	_check("apply_save: pilot_index", GameManager.current_pilot_index == 1)
	_check("apply_save: dead_pilots", GameManager.dead_pilots == ["Piloto Perdido"])
	_check("apply_save: score", GameManager.score == 4)
	_check("apply_save: deaths_at_checkpoint", GameManager.deaths_at_checkpoint == 2)
	_check(
		"apply_save: objetivos restaurados",
		GameManager.objective_progress.get("pillar_1") == 1
		and GameManager.objectives_completed == ["pillar_1"],
	)
	_check(
		"apply_save: pendência criada",
		GameManager.pending_checkpoint_id == "navigate",
	)

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check(
		"restore: estado NAVIGATE",
		mission.flow != null and mission.flow.state == NAVIGATE_STATE,
	)
	_check("restore: checkpoint atual", mission.current_checkpoint_id == "navigate")
	_check("restore: sem mudança de cena", get_tree().current_scene == self)
	_check("restore: pendência consumida", not GameManager.has_pending_checkpoint())
	_check(
		"restore: deaths_at_checkpoint preservado",
		GameManager.deaths_at_checkpoint == 2,
	)
	_check(
		"restore: objetivos restaurados",
		GameManager.objective_progress.get("pillar_1") == 1
		and GameManager.objectives_completed == ["pillar_1"],
	)

	var player = mission.get_node_or_null("Player")
	if player:
		_check(
			"restore: spawn do snapshot",
			player.global_position.distance_to(SPAWN_POSITION) < DISTANCE_TOLERANCE,
		)
		_check(
			"restore: saúde do snapshot",
			absf(player.health - 85.0) < HEALTH_TOLERANCE,
		)
		var forward: Vector3 = -player.global_transform.basis.z
		_check(
			"restore: rotação voltada para +Z",
			forward.dot(Vector3(0, 0, 1)) > 0.99,
		)
	else:
		_check("restore: player existe", false)

	# mission_id/checkpoint inválidos não alteram estado nem criam pendência.
	GameManager.consume_pending_checkpoint()
	var invalid := snapshot.duplicate(true)
	invalid["mission_id"] = "outra_missao"
	_check("apply_save: missão desconhecida retorna false", not GameManager.apply_save(invalid))
	_check("apply_save: falha não cria pendência", not GameManager.has_pending_checkpoint())

	mission.queue_free()
	await get_tree().physics_frame


# ── start_mission com/sem pendência ───────────────────────────
func _test_start_mission_deaths() -> void:
	GameManager.consume_pending_checkpoint()
	GameManager.deaths_at_checkpoint = 2
	_check(
		"start_mission: pendência solicitada",
		GameManager.request_checkpoint_restore("navigate"),
	)
	GameManager.start_mission()
	_check(
		"start_mission: com pendência preserva mortes",
		GameManager.deaths_at_checkpoint == 2,
	)

	GameManager.consume_pending_checkpoint()
	GameManager.deaths_at_checkpoint = 2
	GameManager.start_mission()
	_check(
		"start_mission: sem pendência zera mortes",
		GameManager.deaths_at_checkpoint == 0,
	)


# ── Novo Jogo limpa pendência e contadores ─────────────────────
func _test_start_campaign_clears_edges() -> void:
	_seed_game_state()
	GameManager.deaths_at_checkpoint = 2
	GameManager.pilots_lost_this_mission = 3
	_check(
		"novo jogo: pendência criada antes",
		GameManager.request_checkpoint_restore("navigate"),
	)

	GameManager.start_campaign()

	_check("novo jogo: sem pendência residual", not GameManager.has_pending_checkpoint())
	_check("novo jogo: pending_checkpoint_id vazio", GameManager.pending_checkpoint_id.is_empty())
	_check("novo jogo: pending_snapshot vazio", GameManager.pending_snapshot.is_empty())
	_check("novo jogo: deaths_at_checkpoint zerado", GameManager.deaths_at_checkpoint == 0)
	_check("novo jogo: current_pilot_index zerado", GameManager.current_pilot_index == 0)
	_check("novo jogo: dead_pilots vazio", GameManager.dead_pilots.is_empty())
	_check("novo jogo: score zerado", GameManager.score == 0)
	_check("novo jogo: mortes da missão zeradas", GameManager.pilots_lost_this_mission == 0)


# ── Continuar → Novo Jogo não restaura o checkpoint do save ───
func _test_continue_then_new_game() -> void:
	_seed_game_state()
	GameManager.deaths_at_checkpoint = 2
	var snapshot := _build_test_snapshot()

	_check("continuar→novo: apply_save retorna true", GameManager.apply_save(snapshot))
	_check("continuar→novo: pendência do save criada", GameManager.has_pending_checkpoint())

	GameManager.start_campaign()
	SaveManager.delete_save()

	_check("continuar→novo: pendência descartada", not GameManager.has_pending_checkpoint())
	_check("continuar→novo: mortes zeradas", GameManager.deaths_at_checkpoint == 0)
	_check("continuar→novo: save antigo removido", not SaveManager.has_save())

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check(
		"continuar→novo: missão inicia em TAKEOFF",
		mission.flow != null
		and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check(
		"continuar→novo: não aplica o checkpoint do save",
		mission.current_checkpoint_id == "takeoff",
	)
	_check(
		"continuar→novo: autosave inicial de takeoff criado",
		SaveManager.get_last_checkpoint() == "takeoff",
	)
	_check(
		"continuar→novo: sem banner de checkpoint",
		mission.last_banner_title.is_empty(),
	)

	mission.queue_free()
	await get_tree().physics_frame


# ── Persistência de morte/campanha (achado A) ─────────────────
func _test_persist_death_state() -> void:
	SaveManager.delete_save()
	_check("persist: sem save retorna false", not GameManager.persist_death_state())

	# 1 e 2 mortes: contador sobrevive e o checkpoint de retomada não muda.
	_seed_campaign_state(0, [], 0)
	_check("persist: save navigate inicial", SaveManager.save_snapshot(_build_test_snapshot()))

	_check("persist: primeira morte", not GameManager.checkpoint_death())
	_check("persist: 1 morte grava", GameManager.persist_death_state())
	var after_one := SaveManager.load_save(true)
	_check("persist: load após 1 morte", not after_one.is_empty())
	_check("persist: deaths == 1", after_one.get("deaths_at_checkpoint") == 1)
	_check("persist: checkpoint permanece navigate", after_one.get("checkpoint_id") == "navigate")

	_check("persist: segunda morte", not GameManager.checkpoint_death())
	_check("persist: 2 mortes grava", GameManager.persist_death_state())
	var after_two := SaveManager.load_save(true)
	_check("persist: deaths == 2", after_two.get("deaths_at_checkpoint") == 2)
	_check("persist: checkpoint permanece navigate (2)", after_two.get("checkpoint_id") == "navigate")
	_check(
		"persist: piloto preservado após 2 mortes",
		after_two.get("campaign", { }).get("pilot_index") == 0,
	)

	# 3 mortes: piloto perdido, contador zerado e metadados no disco.
	_seed_campaign_state(0, [], 0)
	_check("persist: save navigate para 3 mortes", SaveManager.save_snapshot(_build_test_snapshot()))
	GameManager.checkpoint_death()
	GameManager.checkpoint_death()
	var third_lost: bool = GameManager.checkpoint_death()
	_check("persist: terceira morte perde o piloto", third_lost)
	_check("persist: 3 mortes grava", GameManager.persist_death_state())

	var after_three := SaveManager.load_save(true)
	_check("persist: load após 3 mortes", not after_three.is_empty())
	var loaded_campaign: Dictionary = after_three.get("campaign", { })
	_check("persist: pilot_index == 1", loaded_campaign.get("pilot_index") == 1)
	_check(
		"persist: dead_pilots com 1 nome",
		loaded_campaign.get("dead_pilots") == [GameManager.pilots[0]],
	)
	_check("persist: deaths zerado após perder piloto", after_three.get("deaths_at_checkpoint") == 0)
	_check(
		"persist: pilots_lost_this_mission == 1",
		loaded_campaign.get("pilots_lost_this_mission") == 1,
	)
	_check("persist: checkpoint ainda navigate", after_three.get("checkpoint_id") == "navigate")

	# apply_save/Continuar restaura os metadados persistidos.
	_seed_campaign_state(0, [], 0)
	_check("persist: apply_save do snapshot persistido", GameManager.apply_save(after_three))
	_check("persist: apply_save pilot_index", GameManager.current_pilot_index == 1)
	_check(
		"persist: apply_save dead_pilots",
		GameManager.dead_pilots == [GameManager.pilots[0]],
	)
	_check("persist: apply_save deaths", GameManager.deaths_at_checkpoint == 0)
	_check("persist: apply_save pilots_lost", GameManager.pilots_lost_this_mission == 1)
	GameManager.consume_pending_checkpoint()


# ── pilots_lost_this_mission no snapshot/load/start_mission ───
func _test_pilots_lost_round_trip() -> void:
	_seed_campaign_state(1, GameManager.pilots.slice(0, 1), 0, 2)
	var snapshot := _build_test_snapshot()
	_check(
		"pilots_lost: build_snapshot inclui o campo",
		snapshot.get("campaign", { }).get("pilots_lost_this_mission") == 2,
	)
	_check("pilots_lost: save", SaveManager.save_snapshot(snapshot))
	var loaded := SaveManager.load_save(true)
	_check(
		"pilots_lost: sobrevive ao load",
		loaded.get("campaign", { }).get("pilots_lost_this_mission") == 2,
	)

	GameManager.pilots_lost_this_mission = 0
	_check("pilots_lost: apply_save", GameManager.apply_save(loaded))
	_check("pilots_lost: apply_save restaura", GameManager.pilots_lost_this_mission == 2)
	# Com pendência (reload/Continue), start_mission preserva o valor vivo.
	GameManager.start_mission()
	_check(
		"pilots_lost: start_mission com pendência preserva",
		GameManager.pilots_lost_this_mission == 2,
	)
	GameManager.consume_pending_checkpoint()


# ── Validação estrita (achado C) ──────────────────────────────
func _test_strict_validation() -> void:
	_seed_game_state()
	var base := _build_test_snapshot()

	# Floats exatamente inteiros são aceitos e normalizados para int.
	var exact := base.duplicate(true)
	exact["version"] = 1.0
	exact["state"] = float(NAVIGATE_STATE)
	exact["campaign"]["pilot_index"] = 2.0
	exact["deaths_at_checkpoint"] = 2.0
	exact["objectives"]["progress"]["pillar_1"] = 1.0
	_write_raw(JSON.stringify(exact, "\t", false, true))
	var loaded := SaveManager.load_save(true)
	_check("estrito: floats exatos aceitos", not loaded.is_empty())
	_check(
		"estrito: version normaliza para int",
		typeof(loaded.get("version")) == TYPE_INT and loaded.get("version") == 1,
	)
	_check(
		"estrito: state normaliza para int",
		typeof(loaded.get("state")) == TYPE_INT and loaded.get("state") == NAVIGATE_STATE,
	)
	_check(
		"estrito: pilot_index normaliza para int",
		typeof(loaded.get("campaign", { }).get("pilot_index")) == TYPE_INT,
	)
	_check(
		"estrito: deaths normaliza para int",
		typeof(loaded.get("deaths_at_checkpoint")) == TYPE_INT,
	)
	var objectives: Dictionary = loaded.get("objectives", { })
	var progress: Dictionary = objectives.get("progress", { })
	_check(
		"estrito: progress normalizado para int",
		typeof(progress.get("pillar_1")) == TYPE_INT and progress.get("pillar_1") == 1,
	)

	var bad := base.duplicate(true)
	bad["version"] = 1.9
	_check_rejected("version 1.9", bad)
	bad = base.duplicate(true)
	bad["state"] = 2.9
	_check_rejected("state 2.9", bad)
	bad = base.duplicate(true)
	bad["campaign"]["pilot_index"] = 0.9
	_check_rejected("pilot_index 0.9", bad)
	bad = base.duplicate(true)
	bad["deaths_at_checkpoint"] = 2.9
	_check_rejected("deaths 2.9", bad)
	bad = base.duplicate(true)
	bad["objectives"]["progress"]["pillar_1"] = 1.9
	_check_rejected("progress 1.9", bad)
	bad = base.duplicate(true)
	bad["objectives"]["progress"]["pillar_1"] = -1
	_check_rejected("progress negativo", bad)
	bad = base.duplicate(true)
	bad["state"] = PIAVE_CONSTS.MissionState.FORM_UP
	_check_rejected("state divergente do checkpoint", bad)
	bad = base.duplicate(true)
	bad["state"] = 99
	_check_rejected("state fora do enum", bad)
	bad = base.duplicate(true)
	bad["campaign"]["mission_index"] = 99
	_check_rejected("mission_index 99", bad)
	bad = base.duplicate(true)
	bad["campaign"]["pilot_index"] = 999
	_check_rejected("pilot_index 999", bad)
	bad = base.duplicate(true)
	bad["player"]["health"] = -50.0
	_check_rejected("health negativo", bad)
	bad = base.duplicate(true)
	bad["player"]["speed"] = -1.0
	_check_rejected("speed negativo", bad)
	bad = base.duplicate(true)
	bad["deaths_at_checkpoint"] = 3
	_check_rejected("deaths 3", bad)
	bad = base.duplicate(true)
	bad["campaign"]["dead_pilots"] = ["a", "b", "c", "d", "e", "f", "g"]
	_check_rejected("dead_pilots maior que pilots", bad)
	bad = base.duplicate(true)
	bad["campaign"]["dead_pilots"] = ["ok", 42]
	_check_rejected("dead_pilots com item não-string", bad)


# ── Campanha encerrada permanece no disco, mas não em Continuar ─
func _test_finished_campaign_persist() -> void:
	var size: int = GameManager.pilots.size()
	_seed_campaign_state(size - 1, GameManager.pilots.slice(0, size - 1), 2)
	_check("game over: save prévio válido", SaveManager.save_snapshot(_build_test_snapshot()))
	_check("game over: load antes é válido", not SaveManager.load_save(true).is_empty())

	var lost: bool = GameManager.checkpoint_death()
	_check("game over: terceira morte perde o último piloto", lost)
	_check("game over: campanha encerrada em memória", GameManager.is_campaign_over())
	_check("game over: persist grava", GameManager.persist_death_state())
	_check("game over: arquivo permanece", FileAccess.file_exists(TEST_SAVE_PATH))
	_check("game over: load_save rejeita campanha acabada", SaveManager.load_save(true).is_empty())
	_check("game over: has_save false (Continuar oculto)", not SaveManager.has_save())

	var menu := MENU_SCENE.instantiate()
	add_child(menu)
	await get_tree().process_frame
	var continue_button := menu.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	_check(
		"game over: menu oculta Continuar",
		continue_button != null and not continue_button.visible,
	)
	menu.queue_free()
	await get_tree().process_frame

	# Novo Jogo limpa a campanha e recria o save inicial de takeoff.
	GameManager.start_campaign()
	SaveManager.delete_save()
	_check("game over: Novo Jogo zera pilotos mortos", GameManager.dead_pilots.is_empty())
	_check("game over: Novo Jogo remove o arquivo", not FileAccess.file_exists(TEST_SAVE_PATH))
	_check("game over: Novo Jogo marca campanha iniciada", GameManager.campaign_started)

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame
	_check(
		"game over: Novo Jogo recria autosave takeoff",
		SaveManager.get_last_checkpoint() == "takeoff",
	)
	mission.queue_free()
	await get_tree().physics_frame


# ── CP-4.7: game over/vitória preservam o arquivo de save ─────
# O botão de game over/vitória chama start_campaign() (sem delete_save); somente
# Novo Jogo apaga. O arquivo de campanha encerrada continua no disco, mas deixa
# de ser um ponto de retomada válido (Continuar oculto + aviso no menu).
func _test_save_preserved_after_campaign_end() -> void:
	_seed_campaign_state(0, [], 0)
	_check("cp4.7: save válido antes do fim", SaveManager.save_snapshot(_build_test_snapshot()))

	# Simula a campanha encerrada exatamente como o game over: piloto esgotado e
	# metadados persistidos no arquivo existente.
	GameManager.current_pilot_index = GameManager.pilots.size()
	_check("cp4.7: campanha encerrada em memória", GameManager.is_campaign_over())
	_check("cp4.7: persist grava o estado final", GameManager.persist_death_state())
	_check("cp4.7: arquivo existe após game over", FileAccess.file_exists(TEST_SAVE_PATH))
	_check("cp4.7: load_save retorna vazio", SaveManager.load_save(true).is_empty())
	_check("cp4.7: has_save false", not SaveManager.has_save())
	_check("cp4.7: save_file_exists true (arquivo presente)", SaveManager.save_file_exists())

	var menu := MENU_SCENE.instantiate()
	add_child(menu)
	await get_tree().process_frame
	var continue_button := menu.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	var invalid_label := menu.get_node_or_null(
		"CenterContainer/VBoxContainer/InvalidSaveLabel"
	) as Label
	_check(
		"cp4.7: menu oculta Continuar em campanha encerrada",
		continue_button != null and not continue_button.visible,
	)
	_check(
		"cp4.7: menu avisa save inválido",
		invalid_label != null and invalid_label.visible
		and invalid_label.text == "Save inválido — use Novo Jogo.",
	)
	menu.queue_free()
	await get_tree().process_frame

	# Botão de game over/vitória: start_campaign, sem tocar no arquivo.
	var before := _save_state()
	GameManager.start_campaign()
	_check("cp4.7: start_campaign (game over/vitória) preserva o arquivo", FileAccess.file_exists(TEST_SAVE_PATH))
	_check("cp4.7: conteúdo do arquivo inalterado", _save_state() == before)
	_check("cp4.7: somente Novo Jogo apaga (start_campaign não apaga)", SaveManager.save_file_exists())

	# Por grep nos arquivos de cena/script: nenhuma tela de fim chama delete_save.
	_check(
		"cp4.7: game_over.tscn sem delete_save",
		not _file_contains("res://scenes/game_over.tscn", "delete_save"),
	)
	_check(
		"cp4.7: victory.tscn sem delete_save",
		not _file_contains("res://scenes/victory.tscn", "delete_save"),
	)
	_check(
		"cp4.7: mission_complete.tscn sem delete_save",
		not _file_contains("res://scenes/mission_complete.tscn", "delete_save"),
	)
	_check(
		"cp4.7: mission_complete_screen.gd sem delete_save",
		not _file_contains("res://scripts/mission_complete_screen.gd", "delete_save"),
	)

	# Agora Novo Jogo (start_new_game) é o único caminho que apaga.
	GameManager.start_new_game()
	_check("cp4.7: start_new_game apaga o arquivo", not FileAccess.file_exists(TEST_SAVE_PATH))
	_check("cp4.7: start_new_game marca campanha iniciada", GameManager.campaign_started)
	_check("cp4.7: start_new_game zera a campanha", GameManager.current_pilot_index == 0 and GameManager.score == 0)
	_check("cp4.7: start_new_game sem pendência", not GameManager.has_pending_checkpoint())


# ── Rodar a cena direto (F6) não sobrescreve o save (achado E) ─
func _test_direct_scene_start_does_not_save() -> void:
	_seed_campaign_state(0, [], 0)
	_check("direto: save navigate de referência", SaveManager.save_snapshot(_build_test_snapshot()))
	var before := _save_state()

	# Simula F6: cena rodada sem menu/Novo Jogo, portanto sem campanha iniciada.
	GameManager.clear_pending_checkpoint()
	GameManager.campaign_started = false

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check(
		"direto: missão inicia em TAKEOFF sem campanha",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("direto: não sobrescreve o save", _save_state() == before)
	_check("direto: save continua navigate", SaveManager.get_last_checkpoint() == "navigate")

	mission.queue_free()
	await get_tree().physics_frame
	GameManager.start_campaign()


# ── F6: transição natural e morte não sobrescrevem o save ─────
# `campaign_started=false` (cena rodada direto) bloqueia o autosave inicial, mas
# as transições naturais e a morte também precisam ser bloqueadas: sem as guardas
# de `_persist_checkpoint`/`persist_death_state`, o save real seria substituído
# pela campanha padrão (pilot_index=0, score=0, dead_pilots=[]).
func _test_direct_scene_transition_and_death_do_not_save() -> void:
	var dead: Array = GameManager.pilots.slice(0, 3)
	# Snapshot de referência explícito: não depende do estado vivo do GameManager.
	var reference := _build_explicit_navigate_snapshot(3, dead, 10)
	_check("f6: snapshot de referência válido", SaveSchema.validate(reference).is_empty())
	_check("f6: save de referência gravado", SaveManager.save_snapshot(reference))
	var before := _save_state()

	# Estado vivo zerado e campanha não iniciada (execução direta da cena).
	GameManager.clear_pending_checkpoint()
	GameManager.current_pilot_index = 0
	GameManager.dead_pilots.clear()
	GameManager.score = 0
	GameManager.campaign_started = false
	GameManager.init_objectives()

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check(
		"f6: missão inicia em TAKEOFF sem campanha",
		mission.flow != null and mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF,
	)
	_check("f6: spawn não sobrescreve o save", _save_state() == before)

	# Transição natural (skip_transition=false) para um checkpoint salvavel.
	mission.flow.enter_state(PIAVE_CONSTS.MissionState.FORM_UP)
	_check("f6: transição natural não sobrescreve o save", _save_state() == before)
	var after_transition := SaveManager.load_save(true)
	_check(
		"f6: save continua navigate",
		after_transition.get("checkpoint_id") == "navigate",
	)
	_check(
		"f6: pilot_index continua 3",
		after_transition.get("campaign", { }).get("pilot_index") == 3,
	)
	_check(
		"f6: score continua 10",
		after_transition.get("campaign", { }).get("score") == 10,
	)
	_check(
		"f6: dead_pilots continua com 3 nomes",
		after_transition.get("campaign", { }).get("dead_pilots") == dead,
	)

	# Morte no cenário F6: persist_death_state é recusado e nada muda no disco.
	_check("f6+morte: persist_death_state retorna false", not GameManager.persist_death_state())
	_check("f6+morte: arquivo permanece inalterado", _save_state() == before)
	var after_death := SaveManager.load_save(true)
	_check(
		"f6+morte: piloto preservado",
		after_death.get("campaign", { }).get("pilot_index") == 3,
	)
	_check(
		"f6+morte: dead_pilots preservado",
		after_death.get("campaign", { }).get("dead_pilots") == dead,
	)
	_check(
		"f6+morte: score preservado",
		after_death.get("campaign", { }).get("score") == 10,
	)

	# Com a campanha iniciada (Continue/game over/vitória), o autosave volta.
	GameManager.campaign_started = true
	mission.flow.enter_state(PIAVE_CONSTS.MissionState.FORM_UP)
	_check("f6: com campanha iniciada o autosave volta a gravar", _save_state() != before)
	_check("f6: save atualizado para form_up", SaveManager.get_last_checkpoint() == "form_up")
	var reactivated := SaveManager.load_save(true)
	_check(
		"f6: autosave reativado usa o estado vivo zerado",
		reactivated.get("campaign", { }).get("pilot_index") == 0
		and reactivated.get("campaign", { }).get("score") == 0,
	)

	mission.queue_free()
	await get_tree().physics_frame
	GameManager.start_campaign()


# ── save_checkpoint exige campanha iniciada (defesa em profundidade) ─
# `_persist_checkpoint` já bloqueia F6, mas uma chamada direta a save_checkpoint
# com campaign_started=false não pode sobrescrever o save real com a campanha
# padrão. A guarda fica em GameManager, antes das validações de checkpoint.
func _test_save_checkpoint_requires_campaign() -> void:
	var previous_campaign_started: bool = GameManager.campaign_started
	var dead: Array = GameManager.pilots.slice(0, 3)
	_seed_campaign_state(3, dead, 0)
	var reference := _build_explicit_navigate_snapshot(3, dead, 10)
	_check("campanha: snapshot de referência válido", SaveSchema.validate(reference).is_empty())
	_check("campanha: save de referência gravado", SaveManager.save_snapshot(reference))
	var before := _save_state()

	# Chamada direta sem campanha iniciada (cenário F6): recusada sem tocar disco.
	GameManager.campaign_started = false
	var denied: bool = GameManager.save_checkpoint(
		"navigate", NAVIGATE_STATE, Transform3D.IDENTITY, 60.0, 100.0
	)
	_check("campanha: save_checkpoint direto recusado sem campanha", not denied)
	_check("campanha: arquivo inalterado após recusa", _save_state() == before)

	# Com a campanha iniciada, a mesma chamada grava normalmente.
	GameManager.campaign_started = true
	var written: bool = GameManager.save_checkpoint(
		"navigate", NAVIGATE_STATE, Transform3D.IDENTITY, 60.0, 100.0
	)
	_check("campanha: save_checkpoint grava com campanha iniciada", written)
	_check("campanha: arquivo atualizado com campanha iniciada", _save_state() != before)
	var loaded := SaveManager.load_save(true)
	_check(
		"campanha: save gravado contém a saúde informada",
		not loaded.is_empty()
		and absf(float(loaded.get("player", { }).get("health", 0.0)) - 100.0) < FLOAT_TOLERANCE,
	)

	GameManager.campaign_started = previous_campaign_started


# ── Seletor de debug registra o handler de F9 ─────────────────
func _test_checkpoints_input_processing() -> void:
	var selector = CHECKPOINTS_SCENE.instantiate()
	add_child(selector)
	await get_tree().process_frame

	_check("F9: build de debug", OS.is_debug_build())
	_check(
		"F9: process_unhandled_input habilitado",
		selector.is_processing_unhandled_input(),
	)

	selector.queue_free()
	await get_tree().process_frame


# ── Menu: Continuar visível apenas com save válido ────────────
func _test_menu_visibility() -> void:
	_seed_game_state()
	_check("menu: save válido gravado", SaveManager.save_snapshot(_build_test_snapshot()))

	var menu_with := MENU_SCENE.instantiate()
	add_child(menu_with)
	await get_tree().process_frame
	var continue_with := menu_with.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	var start_with := menu_with.get_node_or_null(
		"CenterContainer/VBoxContainer/StartButton"
	) as Button
	var invalid_with := menu_with.get_node_or_null(
		"CenterContainer/VBoxContainer/InvalidSaveLabel"
	) as Label
	_check("menu: ContinueButton existe", continue_with != null)
	_check(
		"menu: Continuar visível com save",
		continue_with != null and continue_with.visible == SaveManager.has_save(),
	)
	_check(
		"menu: StartButton é NOVO JOGO",
		start_with != null and start_with.text == "NOVO JOGO",
	)
	_check(
		"menu: aviso de save inválido oculto com save válido",
		invalid_with != null and not invalid_with.visible,
	)
	menu_with.queue_free()
	await get_tree().process_frame

	SaveManager.delete_save()
	var menu_without := MENU_SCENE.instantiate()
	add_child(menu_without)
	await get_tree().process_frame
	var continue_without := menu_without.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	var invalid_without := menu_without.get_node_or_null(
		"CenterContainer/VBoxContainer/InvalidSaveLabel"
	) as Label
	_check(
		"menu: Continuar oculto sem save",
		continue_without != null and not continue_without.visible,
	)
	_check(
		"menu: aviso oculto quando não há arquivo",
		invalid_without != null and not invalid_without.visible,
	)
	menu_without.queue_free()
	await get_tree().process_frame

	# Save corrompido: menu não crasha e não oferece Continuar.
	_write_raw("{ corrompido")
	var menu_corrupt := MENU_SCENE.instantiate()
	add_child(menu_corrupt)
	await get_tree().process_frame
	var continue_corrupt := menu_corrupt.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	var invalid_corrupt := menu_corrupt.get_node_or_null(
		"CenterContainer/VBoxContainer/InvalidSaveLabel"
	) as Label
	_check(
		"menu: corrompido oculta Continuar sem crashar",
		continue_corrupt != null and not continue_corrupt.visible,
	)
	_check(
		"menu: corrompido exibe aviso de save inválido",
		invalid_corrupt != null and invalid_corrupt.visible
		and invalid_corrupt.text == "Save inválido — use Novo Jogo.",
	)
	menu_corrupt.queue_free()
	await get_tree().process_frame


# ── Helpers ───────────────────────────────────────────────────
func _seed_game_state() -> void:
	GameManager.pending_checkpoint_id = ""
	GameManager.pending_snapshot = { }
	GameManager.current_mission_index = 0
	GameManager.current_pilot_index = 2
	GameManager.dead_pilots = ["Ten. Rui Moreira Lima", "Cap. Joel Miranda"]
	GameManager.score = 7
	GameManager.pilots_lost_this_mission = 0
	GameManager.deaths_at_checkpoint = 2
	GameManager.init_objectives()
	GameManager.objective_progress["pillar_1"] = 1
	GameManager.objectives_completed = ["pillar_1"]


func _seed_campaign_state(
	pilot_index: int,
	dead: Array,
	deaths: int,
	pilots_lost: int = 0,
) -> void:
	GameManager.clear_pending_checkpoint()
	GameManager.current_mission_index = 0
	GameManager.current_pilot_index = pilot_index
	GameManager.dead_pilots = dead.duplicate(true)
	GameManager.score = 0
	GameManager.pilots_lost_this_mission = pilots_lost
	GameManager.deaths_at_checkpoint = deaths
	GameManager.init_objectives()


func _check_rejected(label: String, snapshot: Dictionary) -> void:
	_write_raw(JSON.stringify(snapshot, "\t", false, true))
	_check("estrito (%s): rejeita" % label, SaveManager.load_save(true).is_empty())


func _save_state() -> Dictionary:
	if not FileAccess.file_exists(TEST_SAVE_PATH):
		return { "exists": false }
	return {
		"exists": true,
		"mtime": FileAccess.get_modified_time(TEST_SAVE_PATH),
		"content": FileAccess.get_file_as_string(TEST_SAVE_PATH),
	}


# Equivalente de `grep` dentro do teste: lê um arquivo do projeto e procura uma
# substring (usado para provar que telas de fim não chamam delete_save).
func _file_contains(path: String, needle: String) -> bool:
	if not FileAccess.file_exists(path):
		return false
	return FileAccess.get_file_as_string(path).contains(needle)


# Snapshot explícito de navigate: independe do estado vivo (usado no cenário F6
# para garantir que transições/morte não o substituam pela campanha padrão).
func _build_explicit_navigate_snapshot(
	pilot_index: int,
	dead: Array,
	score: int,
) -> Dictionary:
	return {
		"version": SaveSchema.VERSION,
		"mission_id": "piave",
		"checkpoint_id": "navigate",
		"state": NAVIGATE_STATE,
		"player": {
			"position": [0.0, 100.0, 2500.0],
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
			"pilot_index": pilot_index,
			"dead_pilots": dead.duplicate(true),
			"score": score,
			"pilots_lost_this_mission": 0,
		},
		"deaths_at_checkpoint": 0,
		"flags": { },
		"saved_at": 1760000000,
	}


func _build_test_snapshot() -> Dictionary:
	return GameManager.build_snapshot(
		"navigate",
		NAVIGATE_STATE,
		_make_transform(SPAWN_POSITION, SPAWN_ROTATION_DEGREES),
		60.0,
		85.0,
	)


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


func _write_raw(text: String) -> void:
	_write_raw_at(TEST_SAVE_PATH, text)


func _write_raw_at(path: String, text: String) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file:
		file.store_string(text)
		file.close()


func _cleanup() -> void:
	SaveManager.delete_save()
	SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
	GameManager.consume_pending_checkpoint()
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
