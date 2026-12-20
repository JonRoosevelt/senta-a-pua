# mission_piave.gd — Missão 1: Batismo de Fogo — Ponte do Piave
@tool
extends Node3D

const RUNWAY_POS: Vector3 = Vector3(0, 0.1, -300) # North end of map, facing south (away from mountains)

# ── Runway ────────────────────────────────────────────────────
@export var runway_length: float = 800.0
@export var runway_width: float = 40.0

# Máquina de estados única; HUD/rádio reagem ao sinal state_entered.
var flow: MissionFlow
# Checkpoint aplicado por último (restauração inicial ou jump de debug).
var current_checkpoint_id: String = ""
# Último banner de checkpoint exibido (usado por testes; não é API pública).
var last_banner_title: String = ""
var last_banner_text: String = ""

# ── Radio / HUD ───────────────────────────────────────────────
var radio_label: Label
var radio_tween: Tween
var radio_queue: Array = []
var radio_active: bool = false

# -- Points ---
@onready var formation_point: Marker3D = $FormationPoint
@export var formation_radius := 200.0
@onready var ip_point: Marker3D = $IPPoint
@export var ip_radius := 200.0


@export_tool_button("Generate All")
var generate_button = generate_scene

@export var hud_scene: PackedScene
@export var debug_hud_scene: PackedScene
@export var checkpoints_scene: PackedScene

var hud: HUD
var debug_hud: DebugHUD
var checkpoints: Checkpoints


func _ready() -> void:
	if Engine.is_editor_hint():
		return

	generate_scene()
	_start_mission_scene()


# ═══════════════════════════════════════════════════════════════
# ── Process Loop ──────────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════
func _process(delta: float) -> void:
	var player = get_node_or_null("Player")

	if player and debug_hud and flow:
		debug_hud.update_debug(
			CheckpointRegistry.get_state_display_name(flow.state),
			player.global_position,
			formation_point.global_position,
			player.global_position.distance_to(formation_point.global_position),
			formation_radius,
		)

	if flow:
		flow.process(delta)


func generate_scene() -> void:
	clear_generated()
	_setup_runway()


func _start_mission_scene() -> void:
	# Detecta a pendência antes de consumi-la: só um início limpo grava o save
	# inicial. Restore/Continue (pendência) preservam o save já existente.
	var had_pending := GameManager.has_pending_checkpoint()
	GameManager.start_mission()

	hud = hud_scene.instantiate()
	add_child(hud)
	# Somente início limpo mostra o banner de missão; restore/Continue exibe o
	# banner do checkpoint em _apply_checkpoint().
	if not had_pending:
		hud.show_mission(
			"MISSION",
			"Take off from the airfield",
		)

	# HUDs de debug só existem em builds de debug; em release as referências
	# permanecem nulas e todos os acessos são protegidos.
	if OS.is_debug_build():
		if debug_hud_scene:
			debug_hud = debug_hud_scene.instantiate()
			add_child(debug_hud)

		if checkpoints_scene:
			checkpoints = checkpoints_scene.instantiate()
			add_child(checkpoints)
			# A instância do HUD é nova a cada carga; conectar uma vez basta.
			if not checkpoints.checkpoint_selected.is_connected(jump_to_checkpoint):
				checkpoints.checkpoint_selected.connect(jump_to_checkpoint)

	_setup_radio_hud()
	_setup_flow()
	_restore_pending_checkpoint()

	# Início limpo cria o save de takeoff para que "Continuar" exista desde já.
	# Rodar a cena direto no editor (F6) não inicia campanha nem grava nada.
	if not had_pending and GameManager.campaign_started:
		_persist_checkpoint("takeoff")


func _setup_flow() -> void:
	flow = MissionFlow.new()
	flow.setup(
		get_node_or_null("Player") as Node3D,
		formation_point,
		ip_point,
		formation_radius,
		ip_radius,
		RUNWAY_POS.y,
	)
	flow.state_entered.connect(_on_flow_state_entered)


func clear_generated() -> void:
	var old := get_node_or_null("Runway")
	if old:
		remove_child(old)
		old.queue_free()


# ═══════════════════════════════════════════════════════════════
# ── State Management ──────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════
# Reação da cena ao fluxo: transições normais repetem HUD/rádio; restaurações
# e saltos de debug usam skip_transition e não repetem a mensagem.
func _on_flow_state_entered(new_state: int, skip_transition: bool) -> void:
	if skip_transition:
		return

	match new_state:
		PiaveConsts.MissionState.TAKEOFF:
			_radio(
				"Senta a Púa, aqui Controle. Inteligência informa movimentação ferroviária inimiga sobre o Rio Piave. \nSua missão é interromper esse tráfego.",
				6.0,
			)
		PiaveConsts.MissionState.FORM_UP:
			hud.show_mission("MISSION", "Form up with your squadron")
			_radio(
				"Formem na minha asa. Rumo ao Piave",
				4.0,
			)
		PiaveConsts.MissionState.NAVIGATE:
			_radio("Mantenha o rumo. O alvo deve estar a poucos minutos.", 4.0)
		# Future states will be filled in as we implement them

	# Autosave apenas em transições naturais de checkpoints canônicos.
	# Restore e jump de debug entram com skip_transition e nunca chegam aqui.
	var def := CheckpointRegistry.get_enabled_by_state(new_state)
	if def != null and def.savable:
		_persist_checkpoint(def.id)


# ═══════════════════════════════════════════════════════════════
# ── Runway / Airbase ──────────────────────────────────────────
# ═══════════════════════════════════════════════════════════════
func _setup_runway() -> void:
	var runway_root = Node3D.new()
	runway_root.name = "Runway"

	# ── Asphalt strip ─────────────────────────────────────────
	var asphalt_mat = StandardMaterial3D.new()
	asphalt_mat.albedo_color = Color(0.18, 0.18, 0.20)
	asphalt_mat.roughness = 0.9

	var asphalt = MeshInstance3D.new()
	asphalt.name = "Asphalt"
	var asphalt_mesh = BoxMesh.new()
	asphalt_mesh.size = Vector3(runway_width, 0.2, runway_length)
	asphalt_mesh.material = asphalt_mat
	asphalt.mesh = asphalt_mesh
	asphalt.position = RUNWAY_POS + Vector3(0, 0, 0)
	runway_root.add_child(asphalt)

	# ── Center line (dashed white) ─────────────────────────────
	var line_mat = StandardMaterial3D.new()
	line_mat.albedo_color = Color(0.9, 0.9, 0.9)
	line_mat.emission_enabled = true
	line_mat.emission = Color(0.15, 0.15, 0.15)
	line_mat.emission_energy_multiplier = 0.5

	var dash_length = 8.0
	var gap_length = 4.0
	var half_runway = runway_length / 2.0
	var pos_z = -half_runway

	while pos_z < half_runway:
		var dash = MeshInstance3D.new()
		var dash_mesh = BoxMesh.new()
		dash_mesh.size = Vector3(0.6, 0.01, dash_length)
		dash_mesh.material = line_mat
		dash.mesh = dash_mesh
		dash.position = RUNWAY_POS + Vector3(0, 0.11, pos_z + dash_length / 2.0)
		runway_root.add_child(dash)
		pos_z += dash_length + gap_length

	# ── Edge lines ─────────────────────────────────────────────
	var edge_mat = StandardMaterial3D.new()
	edge_mat.albedo_color = Color(0.85, 0.85, 0.85)

	for side in [-1, 1]:
		var edge = MeshInstance3D.new()
		var edge_mesh = BoxMesh.new()
		edge_mesh.size = Vector3(0.4, 0.01, runway_length)
		edge_mesh.material = edge_mat
		edge.mesh = edge_mesh
		edge.position = RUNWAY_POS + Vector3(side * (runway_width / 2.0 - 1.5), 0.11, 0)
		runway_root.add_child(edge)

	# ── Ground collision for runway ───────────────────────────
	var runway_col = StaticBody3D.new()
	runway_col.name = "RunwayCollision"
	var col_shape = CollisionShape3D.new()
	col_shape.shape = BoxShape3D.new()
	col_shape.shape.size = Vector3(runway_width + 4, 0.4, runway_length + 4)
	runway_col.add_child(col_shape)
	runway_col.position = RUNWAY_POS
	runway_root.add_child(runway_col)

	add_child(runway_root)


# ── Checkpoint Restore / Debug Jump ───────────────────────────
# Consome a pendência do GameManager uma única vez. Id válido e habilitado usa
# o spawn do def; ausência cai em takeoff; id inválido/desabilitado avisa e cai
# em takeoff. A pendência é limpa por consume_pending_checkpoint().
func _restore_pending_checkpoint() -> void:
	var pending := GameManager.consume_pending_checkpoint()
	var had_pending := not pending.is_empty()
	var checkpoint_id: String = pending.get("checkpoint_id", "")
	var snapshot_value = pending.get("snapshot", { })
	var snapshot: Dictionary = (
		snapshot_value if typeof(snapshot_value) == TYPE_DICTIONARY else { }
	)

	if not checkpoint_id.is_empty() and CheckpointRegistry.is_enabled(checkpoint_id):
		_apply_checkpoint(CheckpointRegistry.get_by_id(checkpoint_id), snapshot, true)
		return

	if not checkpoint_id.is_empty():
		push_warning(
			"[Piave] Checkpoint pendente inválido/desabilitado: '%s'. Usando takeoff."
			% checkpoint_id
		)
	_apply_checkpoint(CheckpointRegistry.get_by_id("takeoff"), { }, had_pending)


# Persiste o checkpoint canônico atual via GameManager (que decide se o id é
# salvavel e zera mortes). Retorna false sem gravar se Player/flow ausentes.
func _persist_checkpoint(checkpoint_id: String) -> bool:
	# F6 (execução direta da cena) não inicia campanha e não pode sobrescrever o
	# save real em transições naturais; apenas New Game/Continue habilitam isso.
	if not GameManager.campaign_started:
		return false

	if flow == null:
		push_warning("[Piave] Autosave ignorado: flow indisponível.")
		return false

	var player = get_node_or_null("Player")
	if not player:
		push_warning("[Piave] Autosave ignorado: Player ausente para '%s'." % checkpoint_id)
		return false

	var saved: bool = GameManager.save_checkpoint(
		checkpoint_id,
		flow.state,
		player.global_transform,
		player.forward_speed,
		player.health,
	)
	if saved:
		_update_debug_checkpoint(CheckpointRegistry.get_by_id(checkpoint_id))
	return saved


# Aplica spawn, saúde e objetivos de um checkpoint em memória, sem gravar save
# e sem tocar em deaths_at_checkpoint, score, piloto ou campanha. O contador
# vivo do GameManager prevalece sobre o snapshot: restaurar não desfaz a morte.
func _apply_checkpoint(
	def: CheckpointDef,
	snapshot: Dictionary = { },
	show_banner := false,
) -> void:
	if def == null:
		push_warning("[Piave] CheckpointDef nulo; spawn ignorado.")
		return

	var player := get_node_or_null("Player")
	if not player:
		push_warning("[Piave] Player node not found!")
		return

	var spawn_transform := Transform3D(
		Basis.from_euler(_degrees_to_radians(def.spawn_rotation_degrees)),
		def.spawn_position,
	)
	var health_value := _get_player_max_health(player)
	var speed_value := def.spawn_speed

	# Snapshot em memória: position/rotation em graus, speed e health sobrescrevem
	# o def quando presentes e válidos. Campanha não é restaurada aqui.
	var snapshot_player = snapshot.get("player", { })
	if typeof(snapshot_player) == TYPE_DICTIONARY:
		var position = snapshot_player.get("position")
		if _is_vector3(position):
			spawn_transform.origin = Vector3(position[0], position[1], position[2])

		var rotation_degrees = snapshot_player.get("rotation")
		if _is_vector3(rotation_degrees):
			spawn_transform.basis = Basis.from_euler(
				_degrees_to_radians(
					Vector3(rotation_degrees[0], rotation_degrees[1], rotation_degrees[2])
				)
			)

		var snapshot_speed = snapshot_player.get("speed")
		if typeof(snapshot_speed) == TYPE_INT or typeof(snapshot_speed) == TYPE_FLOAT:
			speed_value = float(snapshot_speed)

		var snapshot_health = snapshot_player.get("health")
		if typeof(snapshot_health) == TYPE_INT or typeof(snapshot_health) == TYPE_FLOAT:
			health_value = float(snapshot_health)

	if player.has_method("reset_for_spawn"):
		player.reset_for_spawn(
			spawn_transform,
			def.spawn_airborne,
			speed_value,
			health_value,
		)
	else:
		push_warning("[Piave] Player sem reset_for_spawn().")

	# `restore_flags` decide quais grupos do snapshot são aplicados. Todos os
	# defs habilitados habilitam "objectives"; um def futuro pode restaurar spawn
	# sem reaplicar objetivos. A campanha do snapshot NUNCA é aplicada aqui: no
	# restore pós-morte o estado vivo (piloto/score/dead_pilots) prevalece, e só
	# o Continuar (`GameManager.apply_save`) aplica `campaign`.
	var snapshot_objectives = snapshot.get("objectives", { })
	if def.restore_flags.get("objectives", false):
		if typeof(snapshot_objectives) == TYPE_DICTIONARY:
			var progress = snapshot_objectives.get("progress")
			var completed = snapshot_objectives.get("completed")
			if typeof(progress) == TYPE_DICTIONARY and typeof(completed) == TYPE_ARRAY:
				GameManager.restore_objectives(progress, completed)

	if flow:
		flow.enter_state(def.state, { "skip_transition": true })

	if show_banner:
		_show_checkpoint_banner(def)

	current_checkpoint_id = def.id
	_update_debug_checkpoint(def)


# Banner do restore/jump: apenas o painel de missão, sem duplicar rádio/HUD.
func _show_checkpoint_banner(def: CheckpointDef) -> void:
	last_banner_title = "CHECKPOINT"
	last_banner_text = def.display_name
	if hud and is_instance_valid(hud):
		hud.show_mission(last_banner_title, last_banner_text)


# Salto de debug: restaura em memória, sem recarregar a cena, sem gravar save,
# sem mexer em deaths_at_checkpoint e sem consumir/alterar a pendência.
func jump_to_checkpoint(checkpoint_id: String) -> bool:
	if not CheckpointRegistry.is_enabled(checkpoint_id):
		push_warning(
			"[Piave] Jump ignorado: checkpoint inválido/desabilitado '%s'." % checkpoint_id
		)
		return false

	_apply_checkpoint(CheckpointRegistry.get_by_id(checkpoint_id), { }, true)
	return true


func _degrees_to_radians(rotation_degrees: Vector3) -> Vector3:
	return Vector3(
		deg_to_rad(rotation_degrees.x),
		deg_to_rad(rotation_degrees.y),
		deg_to_rad(rotation_degrees.z),
	)


func _is_vector3(value) -> bool:
	if typeof(value) != TYPE_ARRAY or value.size() != 3:
		return false
	for component in value:
		var component_type := typeof(component)
		if component_type != TYPE_INT and component_type != TYPE_FLOAT:
			return false
	return true


func _get_player_max_health(player: Node) -> float:
	var value = player.get("max_health")
	if typeof(value) == TYPE_INT or typeof(value) == TYPE_FLOAT:
		return float(value)
	return 100.0


# Atualiza a linha de checkpoint do DebugHUD. Chamado após aplicar um checkpoint
# e após autosave canônico — nunca por frame, para evitar I/O de has_save().
func _update_debug_checkpoint(def: CheckpointDef) -> void:
	if def == null:
		return
	if not debug_hud or not is_instance_valid(debug_hud):
		return
	if not debug_hud.has_method("set_checkpoint"):
		return

	var max_deaths_value = GameManager.get_current_mission().get("checkpoint_deaths", 3)
	var max_deaths := 3
	if typeof(max_deaths_value) == TYPE_INT or typeof(max_deaths_value) == TYPE_FLOAT:
		max_deaths = int(max_deaths_value)

	debug_hud.set_checkpoint(
		def.display_name,
		GameManager.deaths_at_checkpoint,
		max_deaths,
		SaveManager.has_save(),
	)


# ═══════════════════════════════════════════════════════════════
# ── Radio / HUD Messages ──────────────────────────────────────
# ═══════════════════════════════════════════════════════════════
func _setup_radio_hud() -> void:
	var canvas = CanvasLayer.new()
	canvas.name = "RadioHUD"

	radio_label = Label.new()
	radio_label.name = "RadioLabel"
	radio_label.text = ""
	radio_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	radio_label.vertical_alignment = VERTICAL_ALIGNMENT_BOTTOM
	radio_label.add_theme_font_size_override("font_size", 16)
	radio_label.add_theme_color_override("font_color", Color(0.9, 0.85, 0.7, 1))

	# Position at bottom center of screen
	radio_label.anchor_left = 0.15
	radio_label.anchor_right = 0.85
	radio_label.anchor_bottom = 1.0
	radio_label.offset_bottom = -40

	# Shadow effect via a second label behind it
	var shadow = Label.new()
	shadow.name = "RadioShadow"
	shadow.text = ""
	shadow.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	shadow.vertical_alignment = VERTICAL_ALIGNMENT_BOTTOM
	shadow.add_theme_font_size_override("font_size", 16)
	shadow.add_theme_color_override("font_color", Color(0, 0, 0, 0.5))
	shadow.anchor_left = 0.15
	shadow.anchor_right = 0.85
	shadow.anchor_bottom = 1.0
	shadow.offset_bottom = -42
	shadow.offset_left = 2

	canvas.add_child(shadow)
	canvas.add_child(radio_label)
	add_child(canvas)

	# Connect label text changes to shadow
	radio_label.visibility_changed.connect(func():
			shadow.visible = radio_label.visible)


func _radio(text: String, duration: float = 4.0) -> void:
	radio_queue.append({ "text": text, "duration": duration })
	if not radio_active:
		_show_next_radio()


func _show_next_radio() -> void:
	if radio_queue.is_empty():
		radio_active = false
		return

	radio_active = true
	var entry = radio_queue.pop_front()
	var text: String = entry["text"]
	var hold_duration: float = entry["duration"]

	# Show radio prefix
	radio_label.text = "[RÁDIO] " + text
	radio_label.modulate.a = 0.0
	radio_label.visible = true

	if radio_tween and radio_tween.is_valid():
		radio_tween.kill()

	radio_tween = create_tween()
	radio_tween.set_parallel(false)
	# Fade in
	radio_tween.tween_property(radio_label, "modulate:a", 1.0, 0.3)
	# Hold
	radio_tween.tween_interval(hold_duration)
	# Fade out
	radio_tween.tween_property(radio_label, "modulate:a", 0.0, 0.5)
	radio_tween.tween_callback(_show_next_radio)
