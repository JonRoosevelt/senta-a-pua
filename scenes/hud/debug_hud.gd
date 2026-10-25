extends CanvasLayer

class_name DebugHUD

@onready var debug_label: Label = $PanelContainer/Label

# Linha de checkpoint cacheada: atualizada por set_checkpoint()/update_debug(),
# nunca por frame, para não consultar o save em loop.
var _checkpoint_line: String = "Checkpoint: — | Mortes: 0/3 | Save: não"
var _debug_text: String = ""


func _vec(v: Vector3) -> String:
	return "(%4.0f, %4.0f, %4.0f)" % [v.x, v.y, v.z]


# Atualiza a linha de checkpoint/mortes/save exibida junto do bloco de debug.
func set_checkpoint(display_name: String, deaths: int, max_deaths: int, has_save: bool) -> void:
	var save_text := "sim" if has_save else "não"
	_checkpoint_line = "Checkpoint: %s | Mortes: %d/%d | Save: %s" % [
		display_name,
		deaths,
		max_deaths,
		save_text,
	]
	_refresh_label()


func update_debug(
	state: String,
	player_pos: Vector3,
	formation_pos: Vector3,
	distance: float,
	radius: float,
) -> void:
	_debug_text = """
	State: %s
	Player: %s,
	Formation: %s,
	Distance: %.1f,
	Radius: %.1f
	""" % [
		state,
		_vec(player_pos),
		_vec(formation_pos),
		distance,
		radius,
	]
	_refresh_label()


func _refresh_label() -> void:
	if not debug_label:
		return
	debug_label.text = _checkpoint_line + "\n" + _debug_text
