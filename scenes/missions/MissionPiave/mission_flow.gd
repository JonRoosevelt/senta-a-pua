# mission_flow.gd — Máquina de estados única da Missão Piave.
#
# RefCounted e sem nós internos: player, FormationPoint e IPPoint são injetados
# por setup(), portanto o fluxo não acessa a árvore de nós e pode ser testado
# com nós falsos. HUD e rádio ficam na cena da missão, que reage ao sinal
# state_entered — o flow apenas decide transições.
class_name MissionFlow
extends RefCounted

signal state_entered(new_state: int, skip_transition: bool)

# Valor de PiaveConsts.MissionState.
var state: int = PiaveConsts.MissionState.TAKEOFF

var _player: Node3D
var _formation_point: Node3D
var _ip_point: Node3D
var _formation_radius: float = 200.0
var _ip_radius: float = 200.0
var _runway_y: float = 0.0


func setup(
	player: Node3D,
	formation_point: Node3D,
	ip_point: Node3D,
	formation_radius: float,
	ip_radius: float,
	runway_y: float,
) -> void:
	_player = player
	_formation_point = formation_point
	_ip_point = ip_point
	_formation_radius = formation_radius
	_ip_radius = ip_radius
	_runway_y = runway_y


func process(_delta: float) -> void:
	if not _has_player():
		return

	match state:
		PiaveConsts.MissionState.TAKEOFF:
			_process_takeoff()
		PiaveConsts.MissionState.FORM_UP:
			_process_form_up()
		PiaveConsts.MissionState.NAVIGATE:
			_process_navigate()
		# TARGET_RUN em diante: sem handler nesta fase (no-op intencional).
		# A corrida ao alvo e os estados seguintes ainda não têm lógica de
		# transição implementada; process() apenas mantém o estado atual.


func enter_state(new_state: int, opts: Dictionary = {}) -> void:
	if not PiaveConsts.MissionState.values().has(new_state):
		push_warning("[MissionFlow] Estado inválido ignorado: %s" % str(new_state))
		return

	state = new_state
	# Opção ausente ou de tipo inválido equivale a false.
	var skip_value = opts.get("skip_transition", false)
	var skip_transition := false
	if typeof(skip_value) == TYPE_BOOL:
		skip_transition = skip_value
	state_entered.emit(new_state, skip_transition)


# ── Handlers ──────────────────────────────────────────────────
func _process_takeoff() -> void:
	# Decolagem concluída: fora do solo e acima da altura mínima da pista.
	var airborne: bool = _player.get("is_on_ground") == false
	if airborne and _player.global_position.y > _runway_y + 15.0:
		enter_state(PiaveConsts.MissionState.FORM_UP)


func _process_form_up() -> void:
	if not _has_formation_point():
		return
	if _player.global_position.distance_to(_formation_point.global_position) <= _formation_radius:
		enter_state(PiaveConsts.MissionState.NAVIGATE)


func _process_navigate() -> void:
	if not _has_ip_point():
		return
	if _player.global_position.distance_to(_ip_point.global_position) <= _ip_radius:
		enter_state(PiaveConsts.MissionState.TARGET_RUN)


# ── Guardas ───────────────────────────────────────────────────
func _has_player() -> bool:
	return is_instance_valid(_player)


func _has_formation_point() -> bool:
	return is_instance_valid(_formation_point)


func _has_ip_point() -> bool:
	return is_instance_valid(_ip_point)
