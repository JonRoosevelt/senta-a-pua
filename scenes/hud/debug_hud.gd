extends CanvasLayer

class_name DebugHUD

@onready var debug_label: Label = $PanelContainer/Label


func _vec(v: Vector3) -> String:
	return "(%4.0f, %4.0f, %4.0f)" % [v.x, v.y, v.z]


func update_debug(
	state: String,
	player_pos: Vector3,
	formation_pos: Vector3,
	distance: float,
	radius: float,
) -> void:
	debug_label.text = """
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
