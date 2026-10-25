# checkpoint_registry.gd — Fonte única de verdade dos checkpoints da Missão Piave.
#
# Spawns referenciam a geometria real de mission_piave.tscn / mission_piave.gd:
#   RUNWAY_POS      = (0, 0.1, -300), runway_length = 800
#   FormationPoint  = (0, 80, 975.778), formation_radius = 200
#   IPPoint         = (0, 80, 3500),    ip_radius = 200
# O voo segue +Z (rotation_degrees.y = 180 => forward +Z). Spawns aéreos ficam a
# y = 100 e a 60 m/s (abaixo de max_speed = 65) e fora dos raios de transição de
# 200 m, para que o estado não avance no primeiro frame.
#
# `debriefing` NÃO entra no registro: é estado terminal, não um ponto de
# retomada. Mantê-lo fora evita expor um checkpoint que nunca poderia ser
# restaurado com segurança.
class_name CheckpointRegistry
extends RefCounted

const _RESTORE_MISSION := { "objectives": true, "campaign": true }

static var _definitions: Array[CheckpointDef] = []


static func get_all() -> Array[CheckpointDef]:
	_ensure_built()
	return _definitions.duplicate()


static func get_enabled() -> Array[CheckpointDef]:
	var result: Array[CheckpointDef] = []
	for checkpoint in get_all():
		if checkpoint.enabled:
			result.append(checkpoint)
	return result


static func get_by_id(id: String) -> CheckpointDef:
	_ensure_built()
	for checkpoint in _definitions:
		if checkpoint.id == id:
			return checkpoint
	return null


static func has(id: String) -> bool:
	return get_by_id(id) != null


static func is_enabled(id: String) -> bool:
	var checkpoint := get_by_id(id)
	return checkpoint != null and checkpoint.enabled


# Primeiro checkpoint habilitado associado ao estado, ou null. Usado pelo
# autosave de transições naturais para descobrir o id canônico do estado.
static func get_enabled_by_state(state: int) -> CheckpointDef:
	for checkpoint in get_all():
		if checkpoint.enabled and checkpoint.state == state:
			return checkpoint
	return null


static func get_autosave_ids() -> Array[String]:
	var ids: Array[String] = []
	for checkpoint in get_enabled():
		if checkpoint.savable:
			ids.append(checkpoint.id)
	return ids


# Rótulo pt-BR de um estado do enum MissionState. A UI (DebugHUD, overlay de
# captura) nunca deve exibir as chaves cruas do enum; esta é a única tradução.
static func get_state_display_name(state: int) -> String:
	match state:
		PiaveConsts.MissionState.TAKEOFF:
			return "Decolagem"
		PiaveConsts.MissionState.FORM_UP:
			return "Formação"
		PiaveConsts.MissionState.NAVIGATE:
			return "Navegação"
		PiaveConsts.MissionState.TARGET_RUN:
			return "Corrida ao Alvo"
		PiaveConsts.MissionState.TARGET_RUN_ANALYSIS:
			return "Análise da Corrida"
		PiaveConsts.MissionState.TARGET_IDENTIFIED:
			return "Alvo Identificado"
		PiaveConsts.MissionState.ATTACK_TARGET:
			return "Ataque ao Alvo"
		PiaveConsts.MissionState.EGRESS:
			return "Romper Contato"
		PiaveConsts.MissionState.RETURN_TO_BASE:
			return "Retorno à Base"
		PiaveConsts.MissionState.DEBRIEFING:
			return "Debriefing"
	return "Desconhecido"


static func _ensure_built() -> void:
	if _definitions.is_empty():
		_definitions = _build_definitions()


static func _build_definitions() -> Array[CheckpointDef]:
	var defs: Array[CheckpointDef] = []

	# 0 — Decolagem: cabeceira real usada pelo spawn inicial da missão:
	# (RUNWAY_POS.x, RUNWAY_POS.y + 1.5, RUNWAY_POS.z - runway_length / 2 + 10).
	defs.append(
		CheckpointDef.new(
			"takeoff",
			PiaveConsts.MissionState.TAKEOFF,
			"Decolagem",
			0,
			Vector3(0, 1.6, -690),
			Vector3(0, 180, 0),
			0.0,
			false,
			_RESTORE_MISSION,
			true,
			true,
		)
	)

	# 1 — Formação: ~376 m do FormationPoint (raio 200), rumo +Z.
	defs.append(
		CheckpointDef.new(
			"form_up",
			PiaveConsts.MissionState.FORM_UP,
			"Formação",
			1,
			Vector3(0, 100, 600),
			Vector3(0, 180, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			true,
			true,
		)
	)

	# 2 — Navegação: antes do IP (z=2500 < 3500) e ~1000 m do IPPoint.
	defs.append(
		CheckpointDef.new(
			"navigate",
			PiaveConsts.MissionState.NAVIGATE,
			"Navegação",
			2,
			Vector3(0, 100, 2500),
			Vector3(0, 180, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			true,
			true,
		)
	)

	# 3 — Corrida ao Alvo: após o IP (z=3800 > 3500), rumo +Z.
	defs.append(
		CheckpointDef.new(
			"target_run",
			PiaveConsts.MissionState.TARGET_RUN,
			"Corrida ao Alvo",
			3,
			Vector3(0, 100, 3800),
			Vector3(0, 180, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			true,
			true,
		)
	)

	# 4–7 — Backlog: registrados para UI futura, desabilitados na v1 (D3).
	defs.append(
		CheckpointDef.new(
			"target_identified",
			PiaveConsts.MissionState.TARGET_IDENTIFIED,
			"Alvo Identificado",
			4,
			Vector3(0, 100, 4000),
			Vector3(0, 180, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			false,
			false,
		)
	)
	defs.append(
		CheckpointDef.new(
			"attack_target",
			PiaveConsts.MissionState.ATTACK_TARGET,
			"Ataque ao Alvo",
			5,
			Vector3(0, 100, 4200),
			Vector3(0, 180, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			false,
			false,
		)
	)
	# Egress e retorno invertem o rumo (-Z) para voltar à base.
	defs.append(
		CheckpointDef.new(
			"egress",
			PiaveConsts.MissionState.EGRESS,
			"Romper Contato",
			6,
			Vector3(0, 100, 4200),
			Vector3(0, 0, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			false,
			false,
		)
	)
	defs.append(
		CheckpointDef.new(
			"return_to_base",
			PiaveConsts.MissionState.RETURN_TO_BASE,
			"Retorno à Base",
			7,
			Vector3(0, 100, 1500),
			Vector3(0, 0, 0),
			60.0,
			true,
			_RESTORE_MISSION,
			false,
			false,
		)
	)

	return defs
