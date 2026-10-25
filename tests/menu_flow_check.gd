# menu_flow_check.gd — E2E dos botões do menu (Continuar/Novo Jogo) e game over.
#
# Uso:
#   godot --headless --path . res://tests/menu_flow_check.tscn
#
# A cena de teste é substituída por change_scene_to_file, então os checks rodam
# em um observer persistente adicionado a get_tree().root (como no
# death_reload_check). Percorre navegação real:
#   menu → Continuar → briefing → missão (NAVIGATE)
#   game over → Reorganizar (preserva o arquivo)
#   menu → Novo Jogo → briefing → missão (TAKEOFF)
# Usa save isolado em user:// e limpa no início/fim.
extends Node

const OBSERVER_NAME := "MenuFlowObserver"


func _ready() -> void:
	_spawn_observer.call_deferred()


func _spawn_observer() -> void:
	var observer := MenuFlowObserver.new()
	observer.name = OBSERVER_NAME
	get_tree().root.add_child(observer)


class MenuFlowObserver:
	extends Node

	const MENU_PATH := "res://scenes/menu.tscn"
	const BRIEFING_PATH := "res://scenes/briefing.tscn"
	const MISSION_PATH := "res://scenes/missions/MissionPiave/mission_piave.tscn"
	const GAME_OVER_PATH := "res://scenes/game_over.tscn"
	const TEST_SAVE_PATH := "user://test_menu_flow.json"
	const NAVIGATE_STATE := PiaveConsts.MissionState.NAVIGATE
	const TAKEOFF_STATE := PiaveConsts.MissionState.TAKEOFF
	const NAVIGATE_POSITION := Vector3(0, 100, 2500)
	const NAVIGATE_ROTATION_DEGREES := Vector3(0, 180, 0)
	const SPAWN_SPEED := 60.0
	const SNAPSHOT_HEALTH := 85.0
	const DISTANCE_TOLERANCE := 20.0
	const SCENE_TIMEOUT := 10.0

	var _checks := 0
	var _failures := 0


	func _ready() -> void:
		SaveManager.save_path = TEST_SAVE_PATH
		SaveManager.delete_save()
		_run.call_deferred()


	func _run() -> void:
		print("=== Checkpoints — E2E menu (Continuar/Novo Jogo/game over) ===")

		# ── Fase 1: Continuar ────────────────────────────────────
		_reset_game()
		GameManager.objective_progress["pillar_1"] = 1
		GameManager.objectives_completed = ["pillar_1"]
		var snapshot := GameManager.build_snapshot(
			"navigate",
			NAVIGATE_STATE,
			_make_transform(NAVIGATE_POSITION, NAVIGATE_ROTATION_DEGREES),
			SPAWN_SPEED,
			SNAPSHOT_HEALTH,
		)
		_check("continue: save válido em navigate", SaveManager.save_snapshot(snapshot))

		var change_error := get_tree().change_scene_to_file(MENU_PATH)
		_check("continue: menu carregado", change_error == OK)
		var menu := await _await_scene(MENU_PATH)
		if menu == null:
			_check("continue: cena menu disponível", false)
			_finish()
			return
		await _settle(2)

		var continue_button := menu.get_node_or_null(
			"CenterContainer/VBoxContainer/ContinueButton"
		) as Button
		var invalid_label := menu.get_node_or_null(
			"CenterContainer/VBoxContainer/InvalidSaveLabel"
		) as Label
		_check(
			"continue: botão Continuar visível",
			continue_button != null and continue_button.visible,
		)
		_check(
			"continue: aviso de save inválido oculto",
			invalid_label != null and not invalid_label.visible,
		)

		menu._on_continue_button_pressed()
		var briefing := await _await_scene(BRIEFING_PATH)
		_check("continue: briefing carregado", briefing != null)
		if briefing == null:
			_finish()
			return
		await _settle(2)
		_check(
			"continue: save de navigate preservado",
			SaveManager.get_last_checkpoint() == "navigate",
		)

		briefing._on_start_button_pressed()
		var mission := await _await_scene(MISSION_PATH)
		_check("continue: missão carregada", mission != null)
		if mission == null:
			_finish()
			return
		await _settle(4)

		_check(
			"continue: flow em NAVIGATE",
			mission.flow != null and mission.flow.state == NAVIGATE_STATE,
		)
		_check(
			"continue: current_checkpoint_id == navigate",
			mission.current_checkpoint_id == "navigate",
		)
		_check(
			"continue: pendência consumida",
			not GameManager.has_pending_checkpoint()
			and GameManager.pending_checkpoint_id.is_empty(),
		)
		_check(
			"continue: briefings/objetivos do save",
			GameManager.objective_progress.get("pillar_1") == 1
			and GameManager.objectives_completed == ["pillar_1"],
		)
		var player = mission.get_node_or_null("Player")
		if player:
			_check(
				"continue: player no spawn de navigate",
				player.global_position.distance_to(NAVIGATE_POSITION) < DISTANCE_TOLERANCE,
			)
		else:
			_check("continue: Player existe", false)
		_check(
			"continue: missão não regravou o save",
			SaveManager.get_last_checkpoint() == "navigate",
		)

		# ── Fase 2: game over → Reorganizar preserva o arquivo ───
		change_error = get_tree().change_scene_to_file(GAME_OVER_PATH)
		_check("game over: cena carregada", change_error == OK)
		var game_over := await _await_scene(GAME_OVER_PATH)
		_check("game over: tela disponível", game_over != null)
		if game_over == null:
			_finish()
			return
		await _settle(2)

		var reorganize := game_over.get_node_or_null(
			"CenterContainer/VBoxContainer/StartButton"
		) as Button
		_check("game over: botão Reorganizar existe", reorganize != null)
		if reorganize:
			reorganize.pressed.emit()
		var briefing_after_game_over := await _await_scene(BRIEFING_PATH)
		_check("game over: Reorganizar leva ao briefing", briefing_after_game_over != null)
		_check(
			"game over: arquivo de save preservado",
			FileAccess.file_exists(TEST_SAVE_PATH),
		)
		_check("game over: campanha reiniciada em memória", GameManager.campaign_started)

		# ── Fase 3: Novo Jogo ────────────────────────────────────
		change_error = get_tree().change_scene_to_file(MENU_PATH)
		_check("novo jogo: menu recarregado", change_error == OK)
		var menu_new := await _await_scene(MENU_PATH)
		if menu_new == null:
			_check("novo jogo: cena menu disponível", false)
			_finish()
			return
		await _settle(2)
		var continue_new := menu_new.get_node_or_null(
			"CenterContainer/VBoxContainer/ContinueButton"
		) as Button
		_check(
			"novo jogo: Continuar visível antes de apagar",
			continue_new != null and continue_new.visible,
		)

		menu_new._on_new_game_button_pressed()
		_check("novo jogo: arquivo apagado", not FileAccess.file_exists(TEST_SAVE_PATH))
		_check("novo jogo: campanha marcada como iniciada", GameManager.campaign_started)
		_check(
			"novo jogo: campanha zerada",
			GameManager.current_pilot_index == 0
			and GameManager.score == 0
			and GameManager.dead_pilots.is_empty(),
		)
		_check("novo jogo: sem pendência", not GameManager.has_pending_checkpoint())

		var briefing_new := await _await_scene(BRIEFING_PATH)
		_check("novo jogo: briefing carregado", briefing_new != null)
		if briefing_new == null:
			_finish()
			return
		await _settle(2)
		briefing_new._on_start_button_pressed()
		var mission_new := await _await_scene(MISSION_PATH)
		_check("novo jogo: missão carregada", mission_new != null)
		if mission_new == null:
			_finish()
			return
		await _settle(4)

		_check(
			"novo jogo: flow em TAKEOFF",
			mission_new.flow != null and mission_new.flow.state == TAKEOFF_STATE,
		)
		_check(
			"novo jogo: current_checkpoint_id == takeoff",
			mission_new.current_checkpoint_id == "takeoff",
		)
		_check(
			"novo jogo: autosave inicial de takeoff recriado",
			SaveManager.get_last_checkpoint() == "takeoff",
		)

		_finish()


	# ── Helpers ───────────────────────────────────────────────
	func _await_scene(path: String) -> Node:
		var deadline := Time.get_ticks_msec() + int(SCENE_TIMEOUT * 1000.0)
		while Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
			var scene := get_tree().current_scene
			if scene == null or not is_instance_valid(scene):
				continue
			if scene.scene_file_path == path:
				return scene
		return null


	func _settle(frames: int) -> void:
		for i in frames:
			await get_tree().process_frame
			await get_tree().physics_frame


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
