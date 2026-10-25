# flow_runtime_check.gd — teste headless da Fase 7 (transições reais de estado).
#
# Uso:
#   godot --headless --path . res://tests/flow_runtime_check.tscn
#
# Instancia a missão real e percorre TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN
# posicionando o player. Fecha a evidência de CP-0.6, mas NÃO simula o input de
# decolagem: o player é reposicionado diretamente para cada transição.
# Usa caminho de save isolado e limpa no início/fim.
extends Node

const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")

const TEST_SAVE_PATH := "user://test_flow_runtime.json"

var _checks := 0
var _failures := 0


func _ready() -> void:
	SaveManager.save_path = TEST_SAVE_PATH
	SaveManager.delete_save()
	_run.call_deferred()


func _run() -> void:
	print("=== Checkpoints — Fase 7 (transições reais de estado) ===")
	print("[INFO] CP-0.6: TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN com a missão real.")
	print("[INFO] Limitação: não simula input de decolagem do jogador; posiciona o player.")

	GameManager.clear_pending_checkpoint()
	GameManager.start_campaign()
	GameManager.deaths_at_checkpoint = 0
	GameManager.score = 0
	GameManager.init_objectives()

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)
	await _settle(3)

	var player = mission.get_node_or_null("Player")
	_check("missão instanciada sem pendência", mission.flow != null and player != null)
	if mission.flow == null or player == null:
		_finish()
		return

	_check("estado inicial TAKEOFF", mission.flow.state == PIAVE_CONSTS.MissionState.TAKEOFF)
	_check("save inicial takeoff", SaveManager.get_last_checkpoint() == "takeoff")

	# TAKEOFF → FORM_UP: fora do chão e acima da pista.
	player.reset_for_spawn(
		Transform3D(Basis.IDENTITY, Vector3(0, 210, -500)),
		true,
		0.0,
	)
	await _settle(3)
	_check(
		"TAKEOFF → FORM_UP",
		mission.flow.state == PIAVE_CONSTS.MissionState.FORM_UP,
	)
	_check("autosave form_up", SaveManager.get_last_checkpoint() == "form_up")

	# FORM_UP → NAVIGATE: entrar no raio do FormationPoint.
	var formation_point := mission.get_node_or_null("FormationPoint") as Node3D
	if formation_point:
		player.global_position = formation_point.global_position
		player.is_on_ground = false
	await _settle(3)
	_check(
		"FORM_UP → NAVIGATE",
		mission.flow.state == PIAVE_CONSTS.MissionState.NAVIGATE,
	)
	_check("autosave navigate", SaveManager.get_last_checkpoint() == "navigate")

	# NAVIGATE → TARGET_RUN: entrar no raio do IPPoint.
	var ip_point := mission.get_node_or_null("IPPoint") as Node3D
	if ip_point:
		player.global_position = ip_point.global_position
		player.is_on_ground = false
	await _settle(3)
	_check(
		"NAVIGATE → TARGET_RUN",
		mission.flow.state == PIAVE_CONSTS.MissionState.TARGET_RUN,
	)
	_check("autosave target_run", SaveManager.get_last_checkpoint() == "target_run")

	# TARGET_RUN permanece estável (sem handler de transição nesta fase).
	await _settle(5)
	_check(
		"TARGET_RUN estável após frames",
		mission.flow.state == PIAVE_CONSTS.MissionState.TARGET_RUN,
	)

	mission.queue_free()
	await get_tree().physics_frame
	_finish()


func _finish() -> void:
	SaveManager.delete_save()
	SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
	GameManager.clear_pending_checkpoint()

	print("")
	if _failures == 0:
		print("[PASS] %d checks" % _checks)
		get_tree().quit(0)
	else:
		print("[FAIL] %d de %d checks falharam" % [_failures, _checks])
		get_tree().quit(1)


# Aguarda process (onde o MissionFlow roda) e physics em cada iteração.
func _settle(frames: int) -> void:
	for i in frames:
		await get_tree().process_frame
		await get_tree().physics_frame


func _check(name: String, condition: bool) -> void:
	_checks += 1
	if condition:
		print("[PASS] ", name)
	else:
		_failures += 1
		print("[FAIL] ", name)
