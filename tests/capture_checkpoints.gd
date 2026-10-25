# capture_checkpoints.gd — evidência visual da Fase 7 (checkpoints + menu Continuar).
#
# Uso (renderiza de verdade, precisa de display/xvfb):
#   xvfb-run -a -s "-screen 0 1280x720x24" \
#     godot --path . --rendering-method gl_compatibility --resolution 1280x720 \
#     --audio-driver Dummy res://tests/capture_checkpoints.tscn
#
# Para cada checkpoint habilitado: solicita a pendência, instancia a missão como
# filho do runner (sem change_scene), congela o player, seleciona o item no
# seletor de debug e captura o viewport. Também captura o menu com "Continuar"
# visível usando um save isolado. Nunca toca no save real do usuário.
extends Node

const MISSION_SCENE := preload("res://scenes/missions/MissionPiave/mission_piave.tscn")
const MENU_SCENE := preload("res://scenes/menu.tscn")
const PIAVE_CONSTS = preload("res://scenes/missions/MissionPiave/consts.gd")

const CAPTURE_SAVE_PATH := "user://capture_checkpoints.json"
const CHECKPOINT_IDS := ["takeoff", "form_up", "navigate", "target_run"]
const RES_EVIDENCE_DIR := "res://docs/evidence"
const USER_EVIDENCE_DIR := "user://evidence"
const SAMPLE_AXIS := 24

var _evidence_dir: String = ""
var _using_user_dir := false
var _log_lines: PackedStringArray = PackedStringArray()
var _overlay_canvas: CanvasLayer
var _overlay_label: Label
var _captures := 0
var _failures := 0


func _ready() -> void:
	SaveManager.save_path = CAPTURE_SAVE_PATH
	SaveManager.delete_save()
	_run.call_deferred()


func _run() -> void:
	print("=== Checkpoints — Fase 7 (evidência visual) ===")
	_setup_evidence_dir()
	_setup_overlay()

	for checkpoint_id in CHECKPOINT_IDS:
		await _capture_checkpoint(checkpoint_id)

	await _capture_menu()

	_make_contact_sheet()
	_write_log()
	_copy_to_res_if_needed()

	SaveManager.delete_save()
	SaveManager.save_path = SaveManager.DEFAULT_SAVE_PATH
	GameManager.clear_pending_checkpoint()

	print("")
	if _failures == 0:
		print("[CAPTURE] %d capturas OK em %s" % [_captures, _evidence_dir])
		get_tree().quit(0)
	else:
		print("[CAPTURE] %d de %d capturas falharam em %s" % [_failures, _captures, _evidence_dir])
		get_tree().quit(1)


# ── Diretório de evidência ────────────────────────────────────
func _setup_evidence_dir() -> void:
	var res_dir := ProjectSettings.globalize_path(RES_EVIDENCE_DIR)
	var dir_error := DirAccess.make_dir_recursive_absolute(res_dir)
	if dir_error == OK and _dir_writable(res_dir):
		_evidence_dir = res_dir
		print("[CAPTURE] evidência em res://docs/evidence -> %s" % res_dir)
		return

	_using_user_dir = true
	_evidence_dir = ProjectSettings.globalize_path(USER_EVIDENCE_DIR)
	DirAccess.make_dir_recursive_absolute(_evidence_dir)
	print(
		"[CAPTURE] res:// não gravável (%s); evidência em %s"
		% [error_string(dir_error), _evidence_dir]
	)


func _dir_writable(dir: String) -> bool:
	var probe := dir.path_join(".capture_write_probe")
	var file := FileAccess.open(probe, FileAccess.WRITE)
	if file == null:
		return false
	file.store_string("ok")
	file.close()
	DirAccess.remove_absolute(probe)
	return true


# Copia user://evidence para docs/evidence quando res:// não era gravável.
func _copy_to_res_if_needed() -> void:
	if not _using_user_dir:
		return

	var res_dir := ProjectSettings.globalize_path(RES_EVIDENCE_DIR)
	var mkdir_result := OS.execute("mkdir", PackedStringArray(["-p", res_dir]))
	if mkdir_result != 0:
		print("[CAPTURE] cópia para docs/evidence falhou (mkdir exit %d)" % mkdir_result)
		return

	var files := PackedStringArray()
	for checkpoint_id in CHECKPOINT_IDS:
		files.append(_evidence_dir.path_join("checkpoint_%s.png" % checkpoint_id))
	files.append(_evidence_dir.path_join("menu_continue.png"))
	files.append(_evidence_dir.path_join("contact_sheet.png"))
	files.append(_evidence_dir.path_join("capture.log"))

	var copied := 0
	for source in files:
		if not FileAccess.file_exists(source):
			continue
		var copy_result := OS.execute(
			"cp",
			PackedStringArray(["-f", source, res_dir.path_join(source.get_file())]),
		)
		if copy_result == 0:
			copied += 1
	print("[CAPTURE] cópia para docs/evidence: %d arquivos" % copied)


# ── Overlay de legenda ────────────────────────────────────────
func _setup_overlay() -> void:
	_overlay_canvas = CanvasLayer.new()
	_overlay_canvas.name = "CaptureOverlay"
	_overlay_canvas.layer = 128
	add_child(_overlay_canvas)

	_overlay_label = Label.new()
	_overlay_label.name = "CaptureLabel"
	_overlay_label.position = Vector2(16, 12)
	_overlay_label.add_theme_font_size_override("font_size", 20)
	_overlay_label.add_theme_color_override("font_color", Color(1, 1, 1, 1))
	_overlay_label.add_theme_color_override("font_outline_color", Color(0, 0, 0, 1))
	_overlay_label.add_theme_constant_override("outline_size", 6)
	_overlay_label.text = "CHECKPOINT: - | state=- | pos=-"
	_overlay_canvas.add_child(_overlay_label)


# ── Captura de checkpoint ─────────────────────────────────────
func _capture_checkpoint(checkpoint_id: String) -> void:
	_captures += 1
	GameManager.clear_pending_checkpoint()

	if not GameManager.request_checkpoint_restore(checkpoint_id):
		_fail(checkpoint_id, "request_checkpoint_restore recusou o id")
		return

	var mission := MISSION_SCENE.instantiate()
	add_child(mission)

	var waits := 0
	while mission.flow == null and waits < 120:
		await get_tree().physics_frame
		waits += 1
	if mission.flow == null:
		_free_mission(mission)
		_fail(checkpoint_id, "flow não inicializou")
		return

	for i in 5:
		await get_tree().physics_frame
	await get_tree().create_timer(0.5).timeout

	var player = mission.get_node_or_null("Player")
	if player:
		# Congela o player para a imagem ficar nítida (posição/estado atuais).
		player.set_physics_process(false)
		player.set_process(false)

	var camera := mission.find_child("Camera3D", true, false) as Camera3D
	if camera:
		camera.make_current()

	_select_option(mission, checkpoint_id)

	var state_name := _state_name(mission.flow.state)
	var position := Vector3.ZERO
	if player:
		position = player.global_position
	var position_text := _format_vec(position)
	_overlay_label.text = "CHECKPOINT: %s | state=%s | pos=%s" % [
		checkpoint_id,
		state_name,
		position_text,
	]

	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()

	var path := _evidence_dir.path_join("checkpoint_%s.png" % checkpoint_id)
	var save_error := image.save_png(path)
	await get_tree().process_frame

	_record(checkpoint_id, state_name, position_text, path, image, save_error == OK)

	_free_mission(mission)
	GameManager.clear_pending_checkpoint()


# Seleciona o item pelo metadata estável (nunca pelo índice do enum).
func _select_option(mission: Node, checkpoint_id: String) -> void:
	if mission.checkpoints == null:
		return
	var option: OptionButton = mission.checkpoints.optionButton
	if option == null:
		return
	for i in option.item_count:
		if option.get_item_metadata(i) == checkpoint_id:
			option.select(i)
			return


# ── Captura do menu com "Continuar" ───────────────────────────
func _capture_menu() -> void:
	_captures += 1
	_overlay_canvas.visible = false

	GameManager.current_mission_index = 0
	var snapshot := GameManager.build_snapshot(
		"navigate",
		PIAVE_CONSTS.MissionState.NAVIGATE,
		Transform3D(Basis.IDENTITY, Vector3(0, 100, 2500)),
		60.0,
		100.0,
	)
	if not SaveManager.save_snapshot(snapshot):
		_overlay_canvas.visible = true
		_fail("menu_continue", "não foi possível criar o save isolado")
		return

	var menu := MENU_SCENE.instantiate()
	add_child(menu)
	for i in 3:
		await get_tree().process_frame
	await get_tree().create_timer(0.3).timeout

	var continue_button := menu.get_node_or_null(
		"CenterContainer/VBoxContainer/ContinueButton"
	) as Button
	var continue_visible := continue_button != null and continue_button.visible
	if not continue_visible:
		print("[CAPTURE] menu: botão Continuar não visível")

	await get_tree().process_frame
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()

	var path := _evidence_dir.path_join("menu_continue.png")
	var save_error := image.save_png(path)
	await get_tree().process_frame

	_record(
		"menu_continue",
		"MENU",
		"-",
		path,
		image,
		save_error == OK,
		continue_visible,
	)

	menu.queue_free()
	for i in 3:
		await get_tree().process_frame
	SaveManager.delete_save()
	_overlay_canvas.visible = true


# ── Log / estatísticas ────────────────────────────────────────
func _record(
	capture_id: String,
	state_name: String,
	position_text: String,
	path: String,
	image: Image,
	save_ok: bool,
	extra_ok: bool = true,
) -> void:
	var stats := _image_stats(image)
	var bytes := _file_size(path)
	var non_empty := (
		save_ok
		and bytes > 0
		and image.get_width() > 0
		and image.get_height() > 0
	)
	var ok: bool = non_empty and stats["content"] and extra_ok
	if not ok:
		_failures += 1

	var line := "%s | id=%s | state=%s | pos=%s | %s | %d bytes | min=%.4f max=%.4f avg=%.4f | %s" % [
		Time.get_datetime_string_from_system(),
		capture_id,
		state_name,
		position_text,
		path,
		bytes,
		stats["min"],
		stats["max"],
		stats["avg"],
		"OK" if ok else "FAIL",
	]
	_log_lines.append(line)
	print(
		"[CAPTURE] %s state=%s %dx%d %d bytes range=%.4f %s"
		% [
			capture_id,
			state_name,
			image.get_width(),
			image.get_height(),
			bytes,
			stats["max"] - stats["min"],
			"OK" if ok else "FAIL",
		]
	)


func _fail(capture_id: String, reason: String) -> void:
	_failures += 1
	var line := "%s | id=%s | state=- | pos=- | - | 0 bytes | min=0.0000 max=0.0000 avg=0.0000 | FAIL (%s)" % [
		Time.get_datetime_string_from_system(),
		capture_id,
		reason,
	]
	_log_lines.append(line)
	print("[CAPTURE] %s FAIL (%s)" % [capture_id, reason])


# Amostragem em grade ~24x24: min/max/média de luminância.
func _image_stats(image: Image) -> Dictionary:
	var width := image.get_width()
	var height := image.get_height()
	if width <= 0 or height <= 0:
		return { "min": 0.0, "max": 0.0, "avg": 0.0, "content": false }

	var step_x := maxi(1, width / SAMPLE_AXIS)
	var step_y := maxi(1, height / SAMPLE_AXIS)
	var min_lum := 1.0
	var max_lum := 0.0
	var total := 0.0
	var count := 0

	var y := 0
	while y < height:
		var x := 0
		while x < width:
			var color := image.get_pixel(x, y)
			var luminance := 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
			min_lum = minf(min_lum, luminance)
			max_lum = maxf(max_lum, luminance)
			total += luminance
			count += 1
			x += step_x
		y += step_y

	return {
		"min": min_lum,
		"max": max_lum,
		"avg": total / maxf(1.0, float(count)),
		"content": (max_lum - min_lum) > 0.03,
	}


func _write_log() -> void:
	var path := _evidence_dir.path_join("capture.log")
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		print("[CAPTURE] falha ao escrever %s" % path)
		return
	for line in _log_lines:
		file.store_line(line)
	file.close()
	print("[CAPTURE] log: %s" % path)


func _make_contact_sheet() -> void:
	var args := PackedStringArray()
	for checkpoint_id in CHECKPOINT_IDS:
		args.append(_evidence_dir.path_join("checkpoint_%s.png" % checkpoint_id))
	args.append(_evidence_dir.path_join("menu_continue.png"))
	var output := _evidence_dir.path_join("contact_sheet.png")
	args.append_array(["-tile", "2x", "-geometry", "+8+8", "-background", "#202020", output])

	var output_lines: Array = []
	var exit_code := OS.execute("montage", args, output_lines, true)
	if exit_code == 0:
		print("[CAPTURE] contact sheet: %s" % output)
	else:
		print("[CAPTURE] contact sheet indisponível (montage exit %d)" % exit_code)


# ── Helpers ───────────────────────────────────────────────────
# Rótulo do overlay: nome pt-BR com o id do enum entre parênteses, para a
# evidência provar que a UI traduz sem perder o estado real.
func _state_name(state: int) -> String:
	var display_name := CheckpointRegistry.get_state_display_name(state)
	var names := PIAVE_CONSTS.MissionState.keys()
	if state >= 0 and state < names.size():
		return "%s (%s)" % [display_name, names[state]]
	return display_name


func _format_vec(value: Vector3) -> String:
	return "(%.1f, %.1f, %.1f)" % [value.x, value.y, value.z]


func _file_size(path: String) -> int:
	if not FileAccess.file_exists(path):
		return 0
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return 0
	var size := file.get_length()
	file.close()
	return size


func _free_mission(mission: Node) -> void:
	if is_instance_valid(mission):
		mission.queue_free()
	for i in 3:
		await get_tree().physics_frame
