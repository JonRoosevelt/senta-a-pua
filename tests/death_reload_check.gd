# death_reload_check.gd — teste E2E de morte com reload real da cena.
#
# Uso:
#   godot --headless --path . res://tests/death_reload_check.tscn
#
# A cena de teste é substituída por change_scene_to_file/reload_current_scene,
# então quem executa os checks é um observer persistente adicionado a
# get_tree().root (fora do current_scene). Ele sobrevive ao reload e valida o
# caminho completo: restore inicial, crash do Player, reload e restauração.
extends Node

const OBSERVER_NAME := "DeathReloadObserver"


func _ready() -> void:
	_spawn_observer.call_deferred()


func _spawn_observer() -> void:
	var observer := DeathReloadObserver.new()
	observer.name = OBSERVER_NAME
	get_tree().root.add_child(observer)


class DeathReloadObserver:
	extends Node

	const MISSION_SCENE_PATH := "res://scenes/missions/MissionPiave/mission_piave.tscn"
	const TEST_SAVE_PATH := "user://test_death_reload.json"
	const NAVIGATE_STATE := PiaveConsts.MissionState.NAVIGATE
	const SPAWN_POSITION := Vector3(0, 100, 2500)
	const SPAWN_ROTATION_DEGREES := Vector3(0, 180, 0)
	const SPAWN_SPEED := 60.0
	const SNAPSHOT_HEALTH := 42.0
	const HEALTH_TOLERANCE := 0.01
	const SPEED_TOLERANCE := 0.5
	const SCENE_TIMEOUT := 10.0
	const RELOAD_WAIT := 2.5

	var _checks := 0
	var _failures := 0


	func _ready() -> void:
		SaveManager.save_path = TEST_SAVE_PATH
		SaveManager.delete_save()
		_run.call_deferred()


	func _run() -> void:
		print("=== Checkpoints — E2E morte + reload real ===")

		# 1. Snapshot válido em NAVIGATE, vida 42, objetivos e campanha zerada.
		_reset_game()
		GameManager.objective_progress["pillar_1"] = 1
		GameManager.objectives_completed = ["pillar_1"]

		var snapshot := GameManager.build_snapshot(
			"navigate",
			NAVIGATE_STATE,
			_make_transform(SPAWN_POSITION, SPAWN_ROTATION_DEGREES),
			SPAWN_SPEED,
			SNAPSHOT_HEALTH,
		)
		_check("snapshot: schema válido", SaveSchema.validate(snapshot).is_empty())
		_check("snapshot: gravado", SaveManager.save_snapshot(snapshot))
		_check("snapshot: has_save true", SaveManager.has_save())
		_check("snapshot: checkpoint navigate", SaveManager.get_last_checkpoint() == "navigate")
		_check(
			"snapshot: vida 42 e piloto 0",
			absf(float(snapshot["player"]["health"]) - SNAPSHOT_HEALTH) < HEALTH_TOLERANCE
			and int(snapshot["campaign"]["pilot_index"]) == 0
			and int(snapshot["deaths_at_checkpoint"]) == 0,
		)

		# 2. Pendência de restore + troca real de cena.
		_check(
			"restore: request_checkpoint_restore aceita",
			GameManager.request_checkpoint_restore("navigate", snapshot),
		)

		var load_start := Time.get_ticks_msec()
		var change_error := get_tree().change_scene_to_file(MISSION_SCENE_PATH)
		_check("restore: change_scene_to_file aceito", change_error == OK)

		var mission := await _await_mission_scene(0, SCENE_TIMEOUT)
		var load_ms := Time.get_ticks_msec() - load_start
		if mission == null:
			_check("restore: missão carregou", false)
			_finish()
			return

		_check("restore: missão carregou", true)
		_check("restore: flow em NAVIGATE", mission.flow.state == NAVIGATE_STATE)
		_check("restore: current_checkpoint_id navigate", mission.current_checkpoint_id == "navigate")

		var player = mission.get_node_or_null("Player")
		if player == null:
			_check("restore: Player existe", false)
			_finish()
			return
		_check("restore: Player existe", true)
		_check(
			"restore: vida 42 vinda do snapshot",
			absf(player.health - SNAPSHOT_HEALTH) < HEALTH_TOLERANCE,
		)
		_check(
			"restore: objetivos do snapshot",
			GameManager.objective_progress.get("pillar_1") == 1
			and GameManager.objectives_completed == ["pillar_1"],
		)

		# 3. Morte real: crash() incrementa mortes, espera e recarrega a cena.
		# O id é capturado antes do reload: o Node antigo é liberado no processo.
		var old_mission_id := mission.get_instance_id()
		var crash_start := Time.get_ticks_msec()
		player.crash()
		# O crash espera 1.5 s antes do reload; 2.5 s cobre timer + carregamento.
		await get_tree().create_timer(RELOAD_WAIT).timeout

		var reloaded := await _await_mission_scene(old_mission_id, SCENE_TIMEOUT)
		var reload_ms := Time.get_ticks_msec() - crash_start
		# Alguns frames extras para a cena nova assentar antes de validar.
		for i in 3:
			await get_tree().physics_frame

		if reloaded == null:
			_check("reload: nova cena carregou", false)
			_finish()
			return

		var new_player = reloaded.get_node_or_null("Player")
		_check("reload: nova cena carregou", true)
		_check("reload: continua na cena da missão", reloaded.scene_file_path == MISSION_SCENE_PATH)
		_check(
			"reload: nenhuma tela de game over/vitória",
			reloaded.name != "GameOver" and reloaded.name != "Victory",
		)
		_check("reload: flow em NAVIGATE", reloaded.flow.state == NAVIGATE_STATE)
		_check("reload: checkpoint navigate", reloaded.current_checkpoint_id == "navigate")
		_check("reload: deaths_at_checkpoint == 1", GameManager.deaths_at_checkpoint == 1)
		_check("reload: piloto preservado (0)", GameManager.current_pilot_index == 0)
		_check(
			"reload: objetivos restaurados",
			GameManager.objective_progress.get("pillar_1") == 1
			and GameManager.objectives_completed == ["pillar_1"],
		)

		if new_player == null:
			_check("reload: novo Player existe", false)
		else:
			_check("reload: novo Player existe", true)
			_check(
				"reload: vida cheia pós-morte",
				absf(new_player.health - new_player.max_health) < HEALTH_TOLERANCE,
			)

		_check("reload: save ainda existe", SaveManager.has_save())
		_check("reload: save continua navigate", SaveManager.get_last_checkpoint() == "navigate")

		print(
			"[INFO] restore inicial: %d ms | crash -> cena recarregada: %d ms"
			% [load_ms, reload_ms]
		)

		_finish()


	# ── Helpers ───────────────────────────────────────────────
	func _await_mission_scene(previous_id: int, timeout: float) -> Node:
		var deadline := Time.get_ticks_msec() + int(timeout * 1000.0)
		while Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
			var scene := get_tree().current_scene
			if scene == null or not is_instance_valid(scene):
				continue
			if scene.get_instance_id() == previous_id:
				continue
			if scene.get_node_or_null("Player") != null and scene.get("flow") != null:
				return scene
		return null


	func _reset_game() -> void:
		GameManager.clear_pending_checkpoint()
		GameManager.start_campaign()
		GameManager.current_mission_index = 0
		GameManager.current_pilot_index = 0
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


	func _finish() -> void:
		SaveManager.delete_save()
		SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
		GameManager.clear_pending_checkpoint()
		GameManager.deaths_at_checkpoint = 0
		GameManager.start_campaign()
		GameManager.init_objectives()

		print("")
		if _failures == 0:
			print("[PASS] %d checks" % _checks)
			get_tree().quit(0)
		else:
			print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
			get_tree().quit(1)


	func _check(name: String, condition: bool) -> void:
		_checks += 1
		if condition:
			print("[PASS] ", name)
		else:
			_failures += 1
			print("[FAIL] ", name)
