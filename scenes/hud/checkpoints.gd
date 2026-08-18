extends CanvasLayer

class_name Checkpoints

@onready var optionButton: OptionButton = $PanelContainer/OptionButton


# Called when the node enters the scene tree for the first time.
func _ready() -> void:
	var checkpoints := PiaveConsts.MissionState.keys()
	print(checkpoints)
	for c in checkpoints:
		var index := checkpoints.find(c)
		optionButton.add_item(c, index)
	show()
		
	
