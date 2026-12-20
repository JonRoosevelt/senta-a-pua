# debug_ui_check.gd — teste headless da Fase 6 (seletor de checkpoints e DebugHUD).
#
# Uso:
#   godot --headless --path . res://tests/debug_ui_check.tscn
#
# Roda em build de debug (OS.is_debug_build() == true) com autoloads disponíveis.
# Usa caminho de save isolado e limpa no início/fim.
extends Node

const CHECKPOINTS_SCENE := preload("res://scenes/hud/Checkpoints.tscn")
const DEBUG_HUD_SCENE := preload("res://scenes/hud/debug_hud.tscn")
const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const CHECKPOINT_REGISTRY = preload("res://scenes/missions/MissionPiave/checkpoint_registry.gd")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")

const TEST_SAVE_PATH := "user://test_debug_ui_checkpoints.json"
const EXPECTED_IDS := ["takeoff", "form_up", "navigate", "target_run"]
const EXPECTED_NAMES := ["Decolagem", "Formação", "Navegação", "Corrida ao Alvo"]
const DISTANCE_TOLERANCE := 20.0

var _checks := 0
var _failures := 0
var _selected_id: String = ""


func _ready() -> void:
	SaveManager.save_path = TEST_SAVE_PATH
	SaveManager.delete_save()
	_run.call_deferred()


func _run() -> void:
	print("=== Checkpoints — Fase 6 (UI de debug) ===")

	await _test_checkpoint_selector()
	await _test_debug_hud()
	await _test_debug_mission()
	await _test_selector_jump_e2e()

	_cleanup()

	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		get_tree().quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		get_tree().quit(1)


# ── 1. Seletor: itens, sinais e toggle F9 ─────────────────────
func _test_checkpoint_selector() -> void:
	_check("debug: build de debug", OS.is_debug_build())

	var selector = CHECKPOINTS_SCENE.instantiate()
	add_child(selector)
	await get_tree().process_frame

	var option: OptionButton = selector.get_node_or_null(
		"PanelContainer/VBoxContainer/OptionButton"
	)
	_check("seletor: OptionButton existe", option != null)
	if option == null:
		selector.queue_free()
		await get_tree().process_frame
		return

	_check("seletor: visível em debug", selector.visible)
	_check("seletor: exatamente 4 itens", option.item_count == 4)

	var ids_ok := true
	var names_ok := true
	for i in mini(option.item_count, EXPECTED_IDS.size()):
		if option.get_item_metadata(i) != EXPECTED_IDS[i]:
			ids_ok = false
		if option.get_item_text(i) != EXPECTED_NAMES[i]:
			names_ok = false
	_check(
		"seletor: ids estáveis na ordem",
		ids_ok and option.item_count == EXPECTED_IDS.size(),
	)
	_check(
		"seletor: nomes pt-BR na ordem",
		names_ok and option.item_count == EXPECTED_NAMES.size(),
	)

	# Seleção programática + emissão do sinal, como o OptionButton faria.
	selector.checkpoint_selected.connect(_on_checkpoint_selected)
	_selected_id = ""
	option.select(2)
	option.item_selected.emit(2)
	await get_tree().process_frame
	_check("seletor: Navegação emite checkpoint_selected", _selected_id == "navigate")
	selector.checkpoint_selected.disconnect(_on_checkpoint_selected)

	_check(
		"seletor: registra _unhandled_input",
		selector.is_processing_unhandled_input(),
	)

	# F9 alterna a visibilidade; a visibilidade original é restaurada ao final.
	var was_visible: bool = selector.visible
	var toggle := InputEventKey.new()
	toggle.keycode = KEY_F9
	toggle.pressed = true
	selector._unhandled_input(toggle)
	_check("seletor: F9 alterna a visibilidade (handler direto)", selector.visible != was_visible)
	selector._unhandled_input(toggle)
	_check("seletor: F9 restaura a visibilidade (handler direto)", selector.visible == was_visible)

	var echo := InputEventKey.new()
	echo.keycode = KEY_F9
	echo.pressed = true
	echo.echo = true
	selector._unhandled_input(echo)
	_check("seletor: eco de F9 é ignorado", selector.visible == was_visible)

	# Evento real pelo viewport: prova que o handler está registrado na árvore e
	# recebe a tecla via pipeline de input (não apenas por chamada direta). Em
	# headless o viewport processa o evento no mesmo frame do push_input.
	var real_press := InputEventKey.new()
	real_press.keycode = KEY_F9
	real_press.physical_keycode = KEY_F9
	real_press.pressed = true
	get_viewport().push_input(real_press)
	await get_tree().process_frame
	_check(
		"seletor: F9 real pelo viewport alterna a visibilidade",
		selector.visible != was_visible,
	)

	var real_release := InputEventKey.new()
	real_release.keycode = KEY_F9
	real_release.physical_keycode = KEY_F9
	real_release.pressed = false
	get_viewport().push_input(real_release)
	var real_press_again := InputEventKey.new()
	real_press_again.keycode = KEY_F9
	real_press_again.physical_keycode = KEY_F9
	real_press_again.pressed = true
	get_viewport().push_input(real_press_again)
	await get_tree().process_frame
	_check(
		"seletor: segundo F9 real restaura a visibilidade",
		selector.visible == was_visible,
	)

	selector.queue_free()
	await get_tree().process_frame


# ── 2. DebugHUD: linha de checkpoint + update_debug ───────────
func _test_debug_hud() -> void:
	var hud = DEBUG_HUD_SCENE.instantiate()
	add_child(hud)
	await get_tree().process_frame

	hud.set_checkpoint("Navegação", 1, 3, true)
	var text: String = hud.get_node("PanelContainer/Label").text
	_check("hud: linha contém o nome", text.contains("Navegação"))
	_check("hud: linha contém as mortes", text.contains("1/3"))
	_check("hud: linha contém save sim", text.contains("sim"))

	# CP-6.4: a UI recebe o nome pt-BR, nunca o enum cru.
	var navigate_name := CHECKPOINT_REGISTRY.get_state_display_name(
		PIAVE_CONSTS.MissionState.NAVIGATE
	)
	hud.update_debug(
		navigate_name,
		Vector3(0, 100, 2500),
		Vector3(0, 80, 975),
		1200.0,
		200.0,
	)
	text = hud.get_node("PanelContainer/Label").text
	_check(
		"hud: update_debug mantém a linha de checkpoint",
		text.contains("Checkpoint: Navegação") and text.contains("1/3") and text.contains("sim"),
	)
	_check("hud: update_debug mostra State: Navegação", text.contains("State: Navegação"))
	_check(
		"hud: update_debug não mostra o enum NAVIGATE",
		not text.contains("State: NAVIGATE"),
	)

	# Cobertura de FORM_UP e TAKEOFF no tradutor e no HUD.
	_check(
		"registro: FORM_UP → Formação",
		CHECKPOINT_REGISTRY.get_state_display_name(PIAVE_CONSTS.MissionState.FORM_UP) == "Formação",
	)
	_check(
		"registro: TAKEOFF → Decolagem",
		CHECKPOINT_REGISTRY.get_state_display_name(PIAVE_CONSTS.MissionState.TAKEOFF)
		== "Decolagem",
	)
	_check(
		"registro: estado inválido → Desconhecido",
		CHECKPOINT_REGISTRY.get_state_display_name(999) == "Desconhecido",
	)
	hud.update_debug(
		CHECKPOINT_REGISTRY.get_state_display_name(PIAVE_CONSTS.MissionState.FORM_UP),
		Vector3(0, 100, 600),
		Vector3(0, 80, 975),
		376.0,
		200.0,
	)
	text = hud.get_node("PanelContainer/Label").text
	_check("hud: FORM_UP exibe Formação", text.contains("State: Formação"))
	_check("hud: FORM_UP não exibe o enum", not text.contains("State: FORM_UP"))
	hud.update_debug(
		CHECKPOINT_REGISTRY.get_state_display_name(PIAVE_CONSTS.MissionState.TAKEOFF),
		Vector3(0, 1.6, -690),
		Vector3(0, 80, 975),
		1665.0,
		200.0,
	)
	text = hud.get_node("PanelContainer/Label").text
	_check("hud: TAKEOFF exibe Decolagem", text.contains("State: Decolagem"))
	_check("hud: TAKEOFF não exibe o enum", not text.contains("State: TAKEOFF"))

	hud.set_checkpoint("Decolagem", 0, 3, false)
	text = hud.get_node("PanelContainer/Label").text
	_check("hud: save ausente exibe não", text.contains("0/3") and text.contains("não"))

	hud.queue_free()
	await get_tree().process_frame


# ── 3. Missão em debug: jump pelo seletor e HUD ───────────────
func _test_debug_mission() -> void:
	GameManager.clear_pending_checkpoint()
	GameManager.start_campaign()
	GameManager.deaths_at_checkpoint = 0
	GameManager.init_objectives()
	SaveManager.delete_save()

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check("e2e: DebugHUD instanciado em debug", mission.debug_hud != null)
	_check("e2e: seletor instanciado em debug", mission.checkpoints != null)
	_check("e2e: save inicial takeoff existe", SaveManager.get_last_checkpoint() == "takeoff")

	var save_before := _save_state()
	var jumped: bool = mission.jump_to_checkpoint("navigate")
	await get_tree().process_frame
	await get_tree().process_frame

	_check(
		"e2e: jump aplica navigate",
		jumped and mission.current_checkpoint_id == "navigate",
	)

	var hud_text := ""
	if mission.debug_hud:
		hud_text = mission.debug_hud.get_node("PanelContainer/Label").text
	_check("e2e: DebugHUD mostra Navegação", hud_text.contains("Navegação"))
	_check("e2e: DebugHUD mostra State: Navegação", hud_text.contains("State: Navegação"))
	_check("e2e: DebugHUD não mostra o enum NAVIGATE", not hud_text.contains("State: NAVIGATE"))
	_check("e2e: DebugHUD mostra mortes 0/3", hud_text.contains("0/3"))
	_check("e2e: DebugHUD mostra save sim", hud_text.contains("sim"))
	_check(
		"e2e: seletor lista 4 checkpoints",
		mission.checkpoints != null and mission.checkpoints.optionButton.item_count == 4,
	)
	_check("e2e: jump não grava save", _save_state() == save_before)

	# FORM_UP e TAKEOFF também aparecem traduzidos no HUD da missão real.
	mission.flow.enter_state(PIAVE_CONSTS.MissionState.FORM_UP, { "skip_transition": true })
	await get_tree().process_frame
	await get_tree().process_frame
	if mission.debug_hud:
		hud_text = mission.debug_hud.get_node("PanelContainer/Label").text
	_check("e2e: DebugHUD mostra State: Formação", hud_text.contains("State: Formação"))

	var jumped_takeoff: bool = mission.jump_to_checkpoint("takeoff")
	await get_tree().process_frame
	await get_tree().process_frame
	if mission.debug_hud:
		hud_text = mission.debug_hud.get_node("PanelContainer/Label").text
	_check("e2e: jump takeoff aplica o checkpoint", jumped_takeoff)
	_check("e2e: DebugHUD mostra State: Decolagem", hud_text.contains("State: Decolagem"))

	mission.queue_free()
	await get_tree().physics_frame


# ── 4. Seletor → missão: sinal real conectado a jump_to_checkpoint ──
# Diferente do teste acima (que chama jump_to_checkpoint direto), este exercita
# o caminho da UI: item do OptionButton → item_selected → checkpoint_selected →
# mission.jump_to_checkpoint, sem gravar save.
func _test_selector_jump_e2e() -> void:
	GameManager.clear_pending_checkpoint()
	GameManager.start_campaign()
	GameManager.deaths_at_checkpoint = 0
	GameManager.init_objectives()
	SaveManager.delete_save()

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	for i in 3:
		await get_tree().physics_frame

	_check("seletor→missão: seletor disponível", mission.checkpoints != null)
	if mission.checkpoints == null:
		mission.queue_free()
		await get_tree().physics_frame
		return

	var option: OptionButton = mission.checkpoints.optionButton
	var navigate_index := -1
	for i in option.item_count:
		if option.get_item_metadata(i) == "navigate":
			navigate_index = i
			break
	_check("seletor→missão: item navigate listado", navigate_index >= 0)
	if navigate_index < 0:
		mission.queue_free()
		await get_tree().physics_frame
		return

	var save_before := _save_state()
	option.select(navigate_index)
	option.item_selected.emit(navigate_index)
	await get_tree().process_frame
	await get_tree().process_frame

	var def = CHECKPOINT_REGISTRY.get_by_id("navigate")
	_check(
		"seletor→missão: flow entra em NAVIGATE",
		mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE,
	)
	_check(
		"seletor→missão: current_checkpoint_id == navigate",
		mission.current_checkpoint_id == "navigate",
	)
	var player = mission.get_node_or_null("Player")
	if player and def:
		var distance: float = player.global_position.distance_to(def.spawn_position)
		_check(
			"seletor→missão: player no spawn de navigate (< %.0f m)" % DISTANCE_TOLERANCE,
			distance < DISTANCE_TOLERANCE,
		)
	else:
		_check("seletor→missão: player e def existem", false)
	_check("seletor→missão: jump de debug não grava save", _save_state() == save_before)
	_check(
		"seletor→missão: save continua takeoff",
		SaveManager.get_last_checkpoint() == "takeoff",
	)

	mission.queue_free()
	await get_tree().physics_frame


# ── Helpers ───────────────────────────────────────────────────
func _on_checkpoint_selected(checkpoint_id: String) -> void:
	_selected_id = checkpoint_id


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


func _check(name: String, condition: bool) -> void:
	_checks += 1
	if condition:
		print("[PASS] ", name)
	else:
		_failures += 1
		print("[FAIL] ", name)
