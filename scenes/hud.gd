extends CanvasLayer
class_name HUD

@onready var objective_panel: ObjectivePanel = $ObjectivePanel


func show_mission(title: String, objective: String) -> void:
	objective_panel.show_mission(title, objective)
