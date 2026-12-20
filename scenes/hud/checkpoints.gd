extends CanvasLayer

class_name Checkpoints

signal checkpoint_selected(checkpoint_id: String)

@onready var optionButton: OptionButton = get_node_or_null(
	"PanelContainer/VBoxContainer/OptionButton"
)

const TOGGLE_KEY := KEY_F9


# Somente builds de debug populam e exibem o seletor. Em release a cena pode
# existir na árvore, mas fica invisível, vazia e sem responder ao F9.
func _ready() -> void:
	visible = OS.is_debug_build()
	if not visible:
		return

	# Garante o F9 mesmo se o método não tiver sido registrado automaticamente.
	set_process_unhandled_input(true)

	if optionButton:
		_populate()
	show()


# Lista somente checkpoints habilitados, na ordem do registro. O id estável do
# def vai no metadata do item (o índice do enum não é usado pela UI).
func _populate() -> void:
	if optionButton.item_count == 0:
		for def in CheckpointRegistry.get_enabled():
			optionButton.add_item(def.display_name, def.order)
			var index := optionButton.item_count - 1
			optionButton.set_item_metadata(index, def.id)
		optionButton.select(0)

	if not optionButton.item_selected.is_connected(_on_item_selected):
		optionButton.item_selected.connect(_on_item_selected)


func _unhandled_input(event: InputEvent) -> void:
	if not OS.is_debug_build():
		return

	if (
		event is InputEventKey
		and event.pressed
		and not event.echo
		and event.keycode == TOGGLE_KEY
	):
		visible = not visible
		get_viewport().set_input_as_handled()


func _on_item_selected(index: int) -> void:
	if not optionButton:
		return

	var checkpoint_id = optionButton.get_item_metadata(index)
	if typeof(checkpoint_id) != TYPE_STRING or checkpoint_id.is_empty():
		return

	checkpoint_selected.emit(checkpoint_id)
