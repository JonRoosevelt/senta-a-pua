# save_schema.gd — Schema e validação do snapshot de checkpoint (v1).
#
# Sem I/O de disco: o SaveManager (Fase 4) lê/escreve o JSON e deve normalizar
# números antes de validar. O JSON do Godot devolve todo número como float;
# campos marcados como inteiros aqui exigem TYPE_INT exato, então o loader deve
# converter os inteiros (version, state, campaign.*, deaths_at_checkpoint,
# saved_at) antes de chamar validate().
#
# `mission_id` é apenas exigido não vazio. Comparar com a missão atual (ex.:
# "piave") é responsabilidade do chamador, que conhece o contexto de campanha.
class_name SaveSchema
extends RefCounted

const VERSION := 1


static func validate(data: Dictionary) -> PackedStringArray:
	var errors := PackedStringArray()

	var version = data.get("version")
	if typeof(version) != TYPE_INT:
		errors.append("version: campo ausente ou não inteiro")
	elif version != VERSION:
		errors.append("version: esperado %d, recebido %d" % [VERSION, version])

	_validate_non_empty_string(data, "mission_id", errors)
	_validate_non_empty_string(data, "checkpoint_id", errors)

	var state = data.get("state")
	if typeof(state) != TYPE_INT:
		errors.append("state: campo ausente ou não inteiro")
	elif state < 0:
		errors.append("state: deve ser >= 0")

	var player = data.get("player")
	if typeof(player) != TYPE_DICTIONARY:
		errors.append("player: dicionário ausente")
	else:
		_validate_vector3(player, "position", "player.position", errors)
		_validate_vector3(player, "rotation", "player.rotation", errors)
		_validate_number(player, "speed", "player.speed", errors)
		_validate_number(player, "health", "player.health", errors)

	var objectives = data.get("objectives")
	if typeof(objectives) != TYPE_DICTIONARY:
		errors.append("objectives: dicionário ausente")
	else:
		if typeof(objectives.get("progress")) != TYPE_DICTIONARY:
			errors.append("objectives.progress: dicionário ausente")
		var completed = objectives.get("completed")
		if typeof(completed) != TYPE_ARRAY:
			errors.append("objectives.completed: array ausente")
		else:
			for i in completed.size():
				if typeof(completed[i]) != TYPE_STRING:
					errors.append("objectives.completed[%d]: esperado string" % i)
					break

	var campaign = data.get("campaign")
	if typeof(campaign) != TYPE_DICTIONARY:
		errors.append("campaign: dicionário ausente")
	else:
		_validate_int_field(campaign, "mission_index", "campaign.mission_index", errors)
		_validate_int_field(campaign, "pilot_index", "campaign.pilot_index", errors)
		if typeof(campaign.get("dead_pilots")) != TYPE_ARRAY:
			errors.append("campaign.dead_pilots: array ausente")
		_validate_int_field(campaign, "score", "campaign.score", errors)
		# Campo opcional (saves v1 anteriores não o possuem).
		if campaign.has("pilots_lost_this_mission"):
			var lost = campaign.get("pilots_lost_this_mission")
			if typeof(lost) != TYPE_INT or lost < 0:
				errors.append("campaign.pilots_lost_this_mission: esperado inteiro >= 0")

	var deaths = data.get("deaths_at_checkpoint")
	if typeof(deaths) != TYPE_INT:
		errors.append("deaths_at_checkpoint: campo ausente ou não inteiro")
	elif deaths < 0:
		errors.append("deaths_at_checkpoint: deve ser >= 0")

	if typeof(data.get("flags")) != TYPE_DICTIONARY:
		errors.append("flags: dicionário ausente")

	if typeof(data.get("saved_at")) != TYPE_INT:
		errors.append("saved_at: campo ausente ou não inteiro")

	return errors


static func _validate_non_empty_string(
	data: Dictionary,
	key: String,
	errors: PackedStringArray,
) -> void:
	var value = data.get(key)
	if typeof(value) != TYPE_STRING:
		errors.append("%s: campo ausente ou não string" % key)
	elif value.strip_edges().is_empty():
		errors.append("%s: não pode ser vazio" % key)


static func _validate_vector3(
	data: Dictionary,
	key: String,
	label: String,
	errors: PackedStringArray,
) -> void:
	var value = data.get(key)
	if typeof(value) != TYPE_ARRAY:
		errors.append("%s: array de 3 números ausente" % label)
		return
	if value.size() != 3:
		errors.append("%s: esperado array de 3 números" % label)
		return
	for i in value.size():
		if not _is_number(value[i]):
			errors.append("%s[%d]: esperado número" % [label, i])
			return


static func _validate_number(
	data: Dictionary,
	key: String,
	label: String,
	errors: PackedStringArray,
) -> void:
	if not _is_number(data.get(key)):
		errors.append("%s: esperado número" % label)


static func _validate_int_field(
	data: Dictionary,
	key: String,
	label: String,
	errors: PackedStringArray,
) -> void:
	if typeof(data.get(key)) != TYPE_INT:
		errors.append("%s: campo ausente ou não inteiro" % label)


static func _is_number(value: Variant) -> bool:
	var value_type := typeof(value)
	return value_type == TYPE_INT or value_type == TYPE_FLOAT
