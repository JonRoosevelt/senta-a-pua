extends Node

# === Campaign Data ===

var pilots: Array = [
	"Ten. Rui Moreira Lima",
	"Cap. Joel Miranda",
	"Ten. Alberto Torres",
	"Ten. Danilo Moura",
	"Cap. Newton Lagares",
	"Ten. Josino Maia",
]

# === Mission 1: Batismo de Fogo — Ponte de Piave ===
var missions: Array = [
	{
		"id": "piave",
		"title": "Missão 1: Batismo de Fogo",
		"subtitle": "Novembro de 1944 — Rio Piave, Vêneto",
		"briefing": "Recém-chegados à Itália, o 1º GAvCa recebe sua primeira missão de combate real. Uma ponte ferroviária vital sobre o Rio Piave está sendo usada pelos alemães para mover suprimentos à Linha Gótica. O comando aliado ordena sua destruição imediata.\n\nA ponte é defendida por artilharia antiaérea e caças inimigos patrulham a área. A neblina matinal do outono italiano pode dificultar a visibilidade — use-a a seu favor.\n\nLembre-se: esta é a primeira impressão do Brasil na guerra aérea. Senta a Pua!",
		"scene": "res://scenes/missions/MissionPiave/mission_piave.tscn",
		"objectives": [
			{
				"id": "pillar_1",
				"label": "Destruir pilar norte da ponte",
				"type": "bridge_pillar",
				"target": 1,
			},
		],
		# Enemy counts for scene spawning
		"enemy_fighters": 2,
		"enemy_towers": 3,
		"checkpoint_deaths": 3, # deaths allowed before losing a pilot
	}
]

# === Campaign State ===

var current_pilot_index: int = 0
var dead_pilots: Array = []
var current_mission_index: int = 0
var score: int = 0
var pilots_lost_this_mission: int = 0
var mission_start_time: float = 0.0
var deaths_at_checkpoint: int = 0
# Verdadeiro após Novo Jogo/Continuar. Rodar a cena da missão direto no editor
# (F6) mantém false e não deve gravar autosave nem sobrescrever o save real.
var campaign_started: bool = false

# Objective tracking
var objective_progress: Dictionary = { } # {"obj_id": current_count}
var objectives_completed: Array = [] # ["obj_id", ...]

# === Pilot Management ===


func get_current_pilot() -> String:
	if current_pilot_index < pilots.size():
		return pilots[current_pilot_index]
	return "Piloto Substituto"


func kill_current_pilot() -> void:
	var dead_pilot = get_current_pilot()
	if not dead_pilot in dead_pilots:
		dead_pilots.append(dead_pilot)
	pilots_lost_this_mission += 1
	current_pilot_index += 1


func is_campaign_over() -> bool:
	return current_pilot_index >= pilots.size()

# === Objective System ===


func init_objectives() -> void:
	objective_progress.clear()
	objectives_completed.clear()
	var mission = get_current_mission()
	for obj in mission.get("objectives", []):
		objective_progress[obj["id"]] = 0


func report_objective(objective_type: String) -> void:
	var mission = get_current_mission()
	for obj in mission.get("objectives", []):
		if obj["type"] == objective_type and not obj["id"] in objectives_completed:
			objective_progress[obj["id"]] = min(
				objective_progress.get(obj["id"], 0) + 1,
				obj["target"],
			)
			score += 1

			if objective_progress[obj["id"]] >= obj["target"]:
				objectives_completed.append(obj["id"])
				_check_mission_complete()
			return


func _check_mission_complete() -> void:
	var mission = get_current_mission()
	var all_done = true
	for obj in mission.get("objectives", []):
		if not obj["id"] in objectives_completed:
			all_done = false
			break

	if all_done:
		await get_tree().create_timer(2.0).timeout
		if current_mission_index < missions.size() - 1:
			get_tree().change_scene_to_file("res://scenes/mission_complete.tscn")
		else:
			get_tree().change_scene_to_file("res://scenes/victory.tscn")

# === Checkpoint System ===

# Pendência de restauração em memória (Fase 3): define em qual checkpoint a
# próxima carga da missão deve começar. `pending_snapshot` é um retrato parcial
# (apenas `objectives` e `player.health` são usados nesta fase) e NÃO persiste
# em disco. O contador `deaths_at_checkpoint` não é alterado por restore nem por
# jump de debug; apenas `start_mission()`/`checkpoint_death()` o modificam.
var pending_checkpoint_id: String = ""
var pending_snapshot: Dictionary = {}


# Solicita a restauração de um checkpoint habilitado. Não grava save.
# Retorna false (sem tocar na pendência) se o id for inválido/desabilitado.
func request_checkpoint_restore(checkpoint_id: String, snapshot: Dictionary = {}) -> bool:
	if not CheckpointRegistry.is_enabled(checkpoint_id):
		push_warning("[GameManager] Checkpoint inválido ou desabilitado: %s" % checkpoint_id)
		return false

	pending_checkpoint_id = checkpoint_id
	pending_snapshot = snapshot.duplicate(true)
	return true


func has_pending_checkpoint() -> bool:
	return not pending_checkpoint_id.is_empty()


# Consome a pendência uma única vez. Sem pendência, retorna {}.
func consume_pending_checkpoint() -> Dictionary:
	if not has_pending_checkpoint():
		return { }

	var result := {
		"checkpoint_id": pending_checkpoint_id,
		"snapshot": pending_snapshot.duplicate(true),
	}
	pending_checkpoint_id = ""
	pending_snapshot = { }
	return result


# Descarta a pendência sem aplicar nada. Usado como fallback seguro na morte:
# sem save válido, a missão recarregada começa em TAKEOFF.
func clear_pending_checkpoint() -> void:
	pending_checkpoint_id = ""
	pending_snapshot = { }


# Substitui o progresso de objetivos por cópias defensivas. Não chama
# _check_mission_complete(): restaurar não é progressão e não deve mudar cena.
func restore_objectives(progress: Dictionary, completed: Array) -> void:
	objective_progress = progress.duplicate(true)
	objectives_completed = completed.duplicate(true)


func checkpoint_death() -> bool:
	"""Returns true if pilot should be lost (too many deaths at checkpoint)"""
	var mission = get_current_mission()
	var max_deaths = mission.get("checkpoint_deaths", 3)
	deaths_at_checkpoint += 1
	if deaths_at_checkpoint >= max_deaths:
		kill_current_pilot()
		deaths_at_checkpoint = 0
		return true
	return false


func reset_checkpoint_deaths() -> void:
	deaths_at_checkpoint = 0


# Persiste um checkpoint canônico. Retorna false sem gravar se o id não estiver
# habilitado no registry ou se o def não for elegível a autosave.
# Não chama _check_mission_complete(): salvar não é progressão de missão.
func save_checkpoint(
	checkpoint_id: String,
	state: int,
	player_transform: Transform3D,
	speed: float,
	health: float,
) -> bool:
	# Defesa em profundidade: `_persist_checkpoint` já bloqueia F6, mas uma
	# chamada direta com a campanha não iniciada sobrescreveria o save real com a
	# campanha padrão. Verificar campanha antes do checkpoint evita até o warning
	# enganoso de checkpoint inválido nesse cenário.
	if not campaign_started:
		push_warning(
			"[GameManager] save_checkpoint ignorado: campanha não iniciada "
			+ "(execução direta da cena?)."
		)
		return false

	if not CheckpointRegistry.is_enabled(checkpoint_id):
		push_warning(
			"[GameManager] Autosave recusado: checkpoint inválido/desabilitado '%s'."
			% checkpoint_id
		)
		return false

	var def := CheckpointRegistry.get_by_id(checkpoint_id)
	if def == null or not def.savable:
		push_warning(
			"[GameManager] Autosave recusado: checkpoint '%s' não é salvavel." % checkpoint_id
		)
		return false

	# Novo checkpoint canônico zera as mortes ANTES de montar o snapshot.
	deaths_at_checkpoint = 0
	var snapshot := build_snapshot(checkpoint_id, state, player_transform, speed, health)
	return SaveManager.save_snapshot(snapshot)


# Atualiza no disco apenas os metadados de campanha/morte, preservando o ponto
# de retomada (checkpoint_id, state, player e objectives) do save existente.
# Assim mortes, perda de piloto e score ocorridos após o checkpoint sobrevivem
# a fechar o jogo, sem criar um novo ponto de retomada.
func persist_death_state() -> bool:
	# Execução direta da cena (F6) nunca inicia campanha: sem esta guarda, a morte
	# gravaria a campanha padrão (pilot_index=0, score=0) sobre o save real.
	if not campaign_started:
		push_warning(
			"[GameManager] persist_death_state ignorado: campanha não iniciada "
			+ "(execução direta da cena?)."
		)
		return false

	var snapshot := SaveManager.load_save(true)
	if snapshot.is_empty():
		push_warning("[GameManager] persist_death_state: sem save válido para atualizar.")
		return false

	var campaign_value = snapshot.get("campaign")
	var campaign: Dictionary = (
		campaign_value if typeof(campaign_value) == TYPE_DICTIONARY else { }
	)
	campaign["mission_index"] = current_mission_index
	campaign["pilot_index"] = current_pilot_index
	campaign["dead_pilots"] = dead_pilots.duplicate(true)
	campaign["score"] = score
	campaign["pilots_lost_this_mission"] = pilots_lost_this_mission
	snapshot["campaign"] = campaign
	snapshot["deaths_at_checkpoint"] = deaths_at_checkpoint
	snapshot["saved_at"] = int(Time.get_unix_time_from_system())

	return SaveManager.save_snapshot(snapshot)

# === Snapshot / Save ===


# Monta o snapshot v1 em memória. Não grava em disco: o caller delega ao
# SaveManager. Rotação é serializada em graus para legibilidade do JSON.
func build_snapshot(
	checkpoint_id: String,
	state: int,
	player_transform: Transform3D,
	speed: float,
	health: float,
) -> Dictionary:
	var mission := get_current_mission()
	var mission_id_value = mission.get("id", "")
	var mission_id: String = mission_id_value if typeof(mission_id_value) == TYPE_STRING else ""

	var euler := player_transform.basis.get_euler()
	return {
		"version": SaveSchema.VERSION,
		"mission_id": mission_id,
		"checkpoint_id": checkpoint_id,
		"state": state,
		"player": {
			"position": [
				player_transform.origin.x,
				player_transform.origin.y,
				player_transform.origin.z,
			],
			"rotation": [
				rad_to_deg(euler.x),
				rad_to_deg(euler.y),
				rad_to_deg(euler.z),
			],
			"speed": speed,
			"health": health,
		},
		"objectives": {
			"progress": objective_progress.duplicate(true),
			"completed": objectives_completed.duplicate(true),
		},
		"campaign": {
			"mission_index": current_mission_index,
			"pilot_index": current_pilot_index,
			"dead_pilots": dead_pilots.duplicate(true),
			"score": score,
			"pilots_lost_this_mission": pilots_lost_this_mission,
		},
		"deaths_at_checkpoint": deaths_at_checkpoint,
		"flags": { },
		"saved_at": int(Time.get_unix_time_from_system()),
	}


# Aplica um snapshot em memória: campanha, objetivos e pendência de checkpoint.
# Não inicia cena nem grava save (Fase 5 decide quando persistir). Retorna false
# sem alterar estado se mission_id/checkpoint forem inválidos.
func apply_save(snapshot: Dictionary) -> bool:
	var mission_id_value = snapshot.get("mission_id", "")
	if typeof(mission_id_value) != TYPE_STRING:
		push_warning("[GameManager] apply_save: mission_id ausente.")
		return false

	var mission_index := find_mission_index(mission_id_value)
	if mission_index < 0:
		push_warning("[GameManager] apply_save: missão desconhecida '%s'." % mission_id_value)
		return false

	var checkpoint_id_value = snapshot.get("checkpoint_id", "")
	if typeof(checkpoint_id_value) != TYPE_STRING or checkpoint_id_value.is_empty():
		push_warning("[GameManager] apply_save: checkpoint_id ausente.")
		return false
	var checkpoint_id: String = checkpoint_id_value
	if not CheckpointRegistry.is_enabled(checkpoint_id):
		push_warning(
			"[GameManager] apply_save: checkpoint inválido/desabilitado '%s'." % checkpoint_id
		)
		return false

	current_mission_index = mission_index

	var campaign = snapshot.get("campaign")
	if typeof(campaign) == TYPE_DICTIONARY:
		current_pilot_index = int(campaign.get("pilot_index", 0))
		score = int(campaign.get("score", 0))
		# Saves antigos não têm o campo; ausência equivale a 0.
		pilots_lost_this_mission = int(campaign.get("pilots_lost_this_mission", 0))
		var dead = campaign.get("dead_pilots", [])
		dead_pilots = dead.duplicate(true) if typeof(dead) == TYPE_ARRAY else []

	deaths_at_checkpoint = int(snapshot.get("deaths_at_checkpoint", 0))
	campaign_started = true

	var objectives = snapshot.get("objectives")
	if typeof(objectives) == TYPE_DICTIONARY:
		var progress = objectives.get("progress")
		var completed = objectives.get("completed")
		if typeof(progress) == TYPE_DICTIONARY and typeof(completed) == TYPE_ARRAY:
			restore_objectives(progress, completed)

	if not request_checkpoint_restore(checkpoint_id, snapshot):
		return false
	return true

# === Mission Management ===


func find_mission_index(mission_id: String) -> int:
	for i in missions.size():
		var mission = missions[i]
		if typeof(mission) == TYPE_DICTIONARY and mission.get("id", "") == mission_id:
			return i
	return -1


func get_current_mission() -> Dictionary:
	if current_mission_index < missions.size():
		return missions[current_mission_index]
	return { }


func start_campaign() -> void:
	current_pilot_index = 0
	dead_pilots.clear()
	current_mission_index = 0
	score = 0
	deaths_at_checkpoint = 0
	pilots_lost_this_mission = 0
	campaign_started = true
	# Novo Jogo não pode herdar a pendência de um "Continuar" anterior.
	clear_pending_checkpoint()


func start_mission() -> void:
	mission_start_time = Time.get_ticks_msec() / 1000.0
	# Precedência do estado vivo: com pendência (morte pós-reload ou Continuar),
	# deaths_at_checkpoint e pilots_lost_this_mission são preservados. Apenas o
	# início limpo zera ambos; o snapshot não desfaz a morte atual.
	if not has_pending_checkpoint():
		deaths_at_checkpoint = 0
		pilots_lost_this_mission = 0
	init_objectives()


# Continuar do menu: carrega o save e aplica em memória (campanha, objetivos e
# pendência de checkpoint). Retorna true somente quando o save foi aplicado; a
# navegação de cena fica a cargo do handler da UI.
func continue_campaign() -> bool:
	var snapshot := SaveManager.load_save()
	if snapshot.is_empty():
		push_warning("[GameManager] continue_campaign: save inválido ou ausente.")
		return false
	return apply_save(snapshot)


# Novo Jogo do menu: única rotina autorizada a apagar o save. Também zera a
# campanha/pendência antes de seguir para o briefing. Game over/vitória NÃO usam
# esta rotina (chamam start_campaign), preservando o arquivo (CP-4.7).
func start_new_game() -> void:
	SaveManager.delete_save()
	start_campaign()


func complete_mission() -> void:
	current_mission_index += 1

# === Helpers ===


func get_remaining_pilots() -> int:
	return pilots.size() - current_pilot_index


func get_objective_status() -> Array:
	"""Returns array of {label, progress, target, done} for HUD"""
	var result = []
	var mission = get_current_mission()
	for obj in mission.get("objectives", []):
		result.append(
			{
				"label": obj["label"],
				"progress": objective_progress.get(obj["id"], 0),
				"target": obj["target"],
				"done": obj["id"] in objectives_completed,
			}
		)
	return result
