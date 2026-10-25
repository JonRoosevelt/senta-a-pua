# save_manager.gd — Persistência do snapshot de checkpoint (v1).
#
# Responsável apenas por disco, versionamento e validação. Recebe/entrega
# Dictionaries e consulta o GameManager (missões/pilotos) e o CheckpointRegistry
# para validar o contexto do save; não conhece Player, HUD nem cenas.
#
# Escrita atômica: grava em `<save_path>.tmp`, relê e valida o JSON efetivamente
# gravado e só então renomeia para o destino. Em qualquer falha o tmp é removido
# e o save anterior permanece intacto. O JSON do Godot devolve todo número como
# float; load_save() normaliza apenas inteiros exatos, valida o schema e aplica
# as regras semânticas (enum/checkpoint, faixas de campanha, saúde e progresso).
extends Node

const DEFAULT_SAVE_PATH := "user://senta_a_pua_save.json"
const TMP_SUFFIX := ".tmp"
const SAVE_VERSION := SaveSchema.VERSION

# Override em testes para isolar o arquivo real.
var save_path: String = DEFAULT_SAVE_PATH


# Verdadeiro somente se o arquivo existe, parseia, valida e aponta para uma
# missão conhecida. Nunca crasha: qualquer erro vira "sem save".
func has_save(quiet := true) -> bool:
	if not FileAccess.file_exists(save_path):
		return false
	return not load_save(quiet).is_empty()


# Valida antes de gravar e grava de forma atômica. Retorna false sem substituir
# o save anterior se o snapshot for inválido ou a escrita/rename falhar.
func save_snapshot(snapshot: Dictionary) -> bool:
	var errors := SaveSchema.validate(snapshot)
	if not errors.is_empty():
		push_warning("[SaveManager] Snapshot inválido: %s" % ", ".join(errors))
		return false

	# full_precision evita perda de precisão em posição/rotação no round-trip.
	var json := JSON.stringify(snapshot, "\t", false, true)
	var tmp_path := save_path + TMP_SUFFIX
	var file := FileAccess.open(tmp_path, FileAccess.WRITE)
	if file == null:
		push_warning(
			"[SaveManager] Falha ao abrir %s: %s"
			% [tmp_path, error_string(FileAccess.get_open_error())]
		)
		_remove_if_exists(tmp_path)
		return false

	file.store_string(json)
	var write_error := file.get_error()
	if write_error != OK:
		push_warning(
			"[SaveManager] Falha ao gravar %s: %s"
			% [tmp_path, error_string(write_error)]
		)
		file.close()
		_remove_if_exists(tmp_path)
		return false
	file.close()
	var close_error := file.get_error()
	if close_error != OK:
		push_warning(
			"[SaveManager] Falha ao fechar %s: %s"
			% [tmp_path, error_string(close_error)]
		)
		_remove_if_exists(tmp_path)
		return false

	# Relê o tmp e valida o que foi efetivamente gravado (não a string em memória).
	var written := FileAccess.get_file_as_string(tmp_path)
	if written.is_empty():
		push_warning("[SaveManager] Conteúdo gravado vazio; save anterior preservado.")
		_remove_if_exists(tmp_path)
		return false

	var parser := JSON.new()
	if parser.parse(written) != OK or typeof(parser.data) != TYPE_DICTIONARY:
		push_warning("[SaveManager] Conteúdo gravado não parseia; save anterior preservado.")
		_remove_if_exists(tmp_path)
		return false

	# O JSON relido devolve inteiros como float; normalize antes de validar.
	var written_data: Dictionary = parser.data
	if not _normalize_ints(written_data):
		push_warning("[SaveManager] Conteúdo gravado com inteiros inválidos; save anterior preservado.")
		_remove_if_exists(tmp_path)
		return false

	var written_errors := SaveSchema.validate(written_data)
	if not written_errors.is_empty():
		push_warning(
			"[SaveManager] Conteúdo gravado inválido: %s; save anterior preservado."
			% ", ".join(written_errors)
		)
		_remove_if_exists(tmp_path)
		return false

	var rename_error := DirAccess.rename_absolute(tmp_path, save_path)
	if rename_error != OK:
		push_warning(
			"[SaveManager] Falha no rename atômico (%s); save anterior preservado."
			% error_string(rename_error)
		)
		_remove_if_exists(tmp_path)
		return false

	return true


# Lê e valida o save. Retorna {} em qualquer erro, com warning quando !quiet.
# Normaliza os inteiros que o JSON devolve como float e rejeita mission_id
# desconhecido no GameManager.
func load_save(quiet := false) -> Dictionary:
	if not FileAccess.file_exists(save_path):
		_warn(quiet, "[SaveManager] Nenhum save em %s." % save_path)
		return { }

	var text := FileAccess.get_file_as_string(save_path)
	if text.is_empty():
		_warn(quiet, "[SaveManager] Save vazio ou ilegível em %s." % save_path)
		return { }

	var parser := JSON.new()
	if parser.parse(text) != OK:
		_warn(quiet, "[SaveManager] JSON inválido em %s: %s." % [save_path, parser.get_error_message()])
		return { }

	var parsed = parser.data
	if typeof(parsed) != TYPE_DICTIONARY:
		_warn(quiet, "[SaveManager] JSON não é um objeto em %s." % save_path)
		return { }

	var data: Dictionary = parsed
	if not _normalize_ints(data):
		_warn(quiet, "[SaveManager] Campos inteiros fracionários ou inválidos em %s." % save_path)
		return { }

	var errors := SaveSchema.validate(data)
	if not errors.is_empty():
		_warn(quiet, "[SaveManager] Save inválido: %s" % ", ".join(errors))
		return { }

	var mission_id = data.get("mission_id")
	if typeof(mission_id) != TYPE_STRING or GameManager.find_mission_index(mission_id) < 0:
		_warn(quiet, "[SaveManager] mission_id desconhecido: %s" % str(mission_id))
		return { }

	# v1 é single-mission: um checkpoint desabilitado no registry não é um ponto
	# de retomada válido (mesma regra de GameManager.apply_save/request).
	var checkpoint_id = data.get("checkpoint_id")
	if typeof(checkpoint_id) != TYPE_STRING or not CheckpointRegistry.is_enabled(checkpoint_id):
		_warn(quiet, "[SaveManager] checkpoint_id inválido/desabilitado: %s" % str(checkpoint_id))
		return { }

	var semantic_errors := _validate_semantics(data)
	if not semantic_errors.is_empty():
		_warn(quiet, "[SaveManager] Save inconsistente: %s" % ", ".join(semantic_errors))
		return { }

	return data


# True se o arquivo existe, independentemente de ser válido. Usado pelo menu
# para distinguir "sem save" de "save inválido" (campanha encerrada, corrompido).
func save_file_exists() -> bool:
	return FileAccess.file_exists(save_path)


# Remove save e temporário. Idempotente.
func delete_save() -> void:
	_remove_if_exists(save_path)
	_remove_if_exists(save_path + TMP_SUFFIX)


# Último checkpoint persistido; vazio se não houver save válido.
func get_last_checkpoint() -> String:
	var snapshot := load_save(true)
	var checkpoint_id = snapshot.get("checkpoint_id", "")
	if typeof(checkpoint_id) == TYPE_STRING:
		return checkpoint_id
	return ""


# ── Internos ──────────────────────────────────────────────────
# Converte apenas floats exatamente inteiros. Fração em campo inteiro ou em
# objectives.progress invalida o save; tipos errados ficam para o SaveSchema.
func _normalize_ints(data: Dictionary) -> bool:
	for key in ["version", "state", "deaths_at_checkpoint", "saved_at"]:
		if not _intify(data, key):
			return false

	var campaign = data.get("campaign")
	if typeof(campaign) == TYPE_DICTIONARY:
		for key in ["mission_index", "pilot_index", "score"]:
			if not _intify(campaign, key):
				return false
		if campaign.has("pilots_lost_this_mission"):
			if not _intify(campaign, "pilots_lost_this_mission"):
				return false

	var objectives = data.get("objectives")
	if typeof(objectives) == TYPE_DICTIONARY:
		var progress = objectives.get("progress")
		if typeof(progress) == TYPE_DICTIONARY:
			for key in progress.keys():
				if typeof(progress[key]) == TYPE_INT:
					continue
				if not _is_exact_int(progress[key]):
					return false
				progress[key] = int(progress[key])

	return true


func _intify(data: Dictionary, key: String) -> bool:
	var value = data.get(key)
	if typeof(value) == TYPE_INT:
		return true
	if typeof(value) == TYPE_FLOAT:
		if not _is_exact_int(value):
			return false
		data[key] = int(value)
	# Ausente ou de outro tipo: o SaveSchema rejeita com mensagem própria.
	return true


func _is_exact_int(value: Variant) -> bool:
	if typeof(value) == TYPE_INT:
		return true
	if typeof(value) != TYPE_FLOAT:
		return false
	return is_equal_approx(float(value), round(float(value)))


# Regras semânticas que dependem de enum/registry/campanha. `save_snapshot` só
# aplica o schema estrutural: um save de campanha encerrada ainda precisa ser
# gravado (CP-4.7), mas não é oferecido como "Continuar".
func _validate_semantics(data: Dictionary) -> PackedStringArray:
	var errors := PackedStringArray()

	var campaign_value = data.get("campaign")
	var campaign: Dictionary = (
		campaign_value if typeof(campaign_value) == TYPE_DICTIONARY else { }
	)
	var player_value = data.get("player")
	var player: Dictionary = (
		player_value if typeof(player_value) == TYPE_DICTIONARY else { }
	)

	var mission_index: int = int(campaign.get("mission_index", -1))
	if mission_index < 0 or mission_index >= GameManager.missions.size():
		errors.append(
			"campaign.mission_index fora de [0, %d]: %d"
			% [GameManager.missions.size() - 1, mission_index]
		)
	else:
		var mission_value = GameManager.missions[mission_index]
		var mission: Dictionary = (
			mission_value if typeof(mission_value) == TYPE_DICTIONARY else { }
		)
		var max_deaths: int = 3
		var max_deaths_value = mission.get("checkpoint_deaths", 3)
		if typeof(max_deaths_value) == TYPE_INT or typeof(max_deaths_value) == TYPE_FLOAT:
			max_deaths = int(max_deaths_value)
		var deaths: int = int(data.get("deaths_at_checkpoint", 0))
		if deaths < 0 or deaths > max_deaths - 1:
			errors.append(
				"deaths_at_checkpoint fora de [0, %d]: %d" % [max_deaths - 1, deaths]
			)

	# Inclui pilot_index == pilots.size() (campanha acabada): o arquivo permanece,
	# mas deixa de ser um ponto de retomada válido.
	var pilot_index: int = int(campaign.get("pilot_index", -1))
	if pilot_index < 0 or pilot_index >= GameManager.pilots.size():
		errors.append(
			"campaign.pilot_index fora de [0, %d]: %d"
			% [GameManager.pilots.size() - 1, pilot_index]
		)

	var state: int = int(data.get("state", -1))
	if not PiaveConsts.MissionState.values().has(state):
		errors.append("state fora de MissionState: %d" % state)

	var checkpoint_value = data.get("checkpoint_id", "")
	var checkpoint_id: String = (
		checkpoint_value if typeof(checkpoint_value) == TYPE_STRING else ""
	)
	var def := CheckpointRegistry.get_by_id(checkpoint_id)
	if def != null and def.state != state:
		errors.append(
			"state %d divergente do checkpoint '%s' (%d)" % [state, checkpoint_id, def.state]
		)

	if _is_number(player.get("health")) and float(player.get("health")) < 0.0:
		errors.append("player.health negativo: %s" % str(player.get("health")))
	if _is_number(player.get("speed")) and float(player.get("speed")) < 0.0:
		errors.append("player.speed negativo: %s" % str(player.get("speed")))

	var objectives_value = data.get("objectives")
	if typeof(objectives_value) == TYPE_DICTIONARY:
		var progress_value = objectives_value.get("progress")
		if typeof(progress_value) == TYPE_DICTIONARY:
			for key in progress_value.keys():
				var value = progress_value[key]
				if typeof(value) == TYPE_INT and value < 0:
					errors.append("objectives.progress['%s'] negativo" % str(key))

	var dead_value = campaign.get("dead_pilots", [])
	if typeof(dead_value) == TYPE_ARRAY:
		var dead: Array = dead_value
		if dead.size() > GameManager.pilots.size():
			errors.append(
				"campaign.dead_pilots maior que pilots (%d > %d)"
				% [dead.size(), GameManager.pilots.size()]
			)
		for i in dead.size():
			if typeof(dead[i]) != TYPE_STRING:
				errors.append("campaign.dead_pilots[%d] não é string" % i)
				break

	if campaign.has("pilots_lost_this_mission"):
		var lost = campaign.get("pilots_lost_this_mission")
		if typeof(lost) != TYPE_INT or int(lost) < 0:
			errors.append("campaign.pilots_lost_this_mission inválido")

	return errors


func _is_number(value: Variant) -> bool:
	var value_type := typeof(value)
	return value_type == TYPE_INT or value_type == TYPE_FLOAT


func _remove_if_exists(path: String) -> void:
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(path)


func _warn(quiet: bool, message: String) -> void:
	if not quiet:
		push_warning(message)
