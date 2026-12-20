extends Control

const BRIEFING_SCENE := "res://scenes/briefing.tscn"


# Apenas o menu principal tem ContinueButton; game_over/victory não.
func _ready() -> void:
	var continue_button := get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	if continue_button:
		continue_button.visible = SaveManager.has_save()

	# Arquivo presente mas não retomável (corrompido ou campanha encerrada):
	# explica por que Continuar não aparece, sem oferecer uma ação que falharia.
	var invalid_label := get_node_or_null(
		"CenterContainer/VBoxContainer/InvalidSaveLabel"
	) as Label
	if invalid_label:
		invalid_label.visible = SaveManager.save_file_exists() and not SaveManager.has_save()


# Continuar: delega ao GameManager (testável) e só navega se o save foi aplicado.
func _on_continue_button_pressed() -> void:
	if not GameManager.continue_campaign():
		push_warning("[UI] Continuar ignorado: save não pôde ser aplicado.")
		return

	get_tree().change_scene_to_file(BRIEFING_SCENE)


# Novo Jogo: única ação do menu que apaga o progresso. A exclusão e o reset da
# campanha vivem no GameManager para serem testáveis sem trocar de cena.
func _on_new_game_button_pressed() -> void:
	GameManager.start_new_game()
	get_tree().change_scene_to_file(BRIEFING_SCENE)


# Mantido para game_over/victory: NÃO apaga o save nessas telas.
func _on_start_button_pressed() -> void:
	GameManager.start_campaign()
	# Go to briefing screen for first mission
	get_tree().change_scene_to_file(BRIEFING_SCENE)


func _on_menu_button_pressed() -> void:
	get_tree().change_scene_to_file("res://scenes/menu.tscn")


func _on_quit_button_pressed() -> void:
	get_tree().quit()
