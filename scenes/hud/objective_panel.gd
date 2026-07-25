extends PanelContainer
class_name ObjectivePanel

@onready var title: Label = $MarginContainer/VBoxContainer/Title
@onready var objective: Label = $MarginContainer/VBoxContainer/Objective

const HIDDEN_OFFSET := Vector2(-450, 0)
const SHOWN_POSITION := Vector2(24, 24)
const HIDDEN_POSITION := Vector2(0, 24)
const ANIMATION_DURATION := 0.3
const DISPLAY_DURATION := 4.0

@export var hidden_offset = Vector2(-450, 0)

var final_position: Vector2


func _ready() -> void:
	final_position = position
	position += hidden_offset
	modulate.a = 0.0
	hide()


func show_mission(title_text: String, objective_text: String) -> void:
	title.text = title_text
	objective.text = objective_text

	show()

	position = SHOWN_POSITION + HIDDEN_OFFSET
	modulate.a = 0.0

	var showing_tween := create_tween().set_parallel()

	showing_tween.tween_property(self, "position", SHOWN_POSITION, ANIMATION_DURATION)
	showing_tween.tween_property(self, "modulate:a", 1.0, ANIMATION_DURATION)
	await showing_tween.finished
	await get_tree().create_timer(DISPLAY_DURATION).timeout

	var hiding_tween := create_tween().set_parallel()
	hiding_tween.tween_property(self, "position", HIDDEN_POSITION, ANIMATION_DURATION)
	hiding_tween.tween_property(self, "modulate:a", 0.0, ANIMATION_DURATION)
	await hiding_tween.finished
	hide()
