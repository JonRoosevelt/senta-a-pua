# checkpoint_def.gd — Definição de um checkpoint curado da Missão Piave.
#
# RefCounted (e não Resource): as definições são authored em código, estáticas e
# não precisam de Inspector, cena, herança nem arquivos .tres. Resource exigiria
# I/O/import e permitiria edição acidental no editor; RefCounted mantém o registro
# leve e determinístico. Os campos são somente leitura por convenção: o
# CheckpointRegistry é a fonte única de verdade e não deve ser mutado em runtime.
class_name CheckpointDef
extends RefCounted

var id: String
var state: int # Valor de PiaveConsts.MissionState.
var display_name: String # Rótulo pt-BR exibido na UI.
var order: int # Ordem de progressão; get_all() retorna crescente.
var spawn_position: Vector3
var spawn_rotation_degrees: Vector3
var spawn_speed: float # m/s; 0 no solo.
var spawn_airborne: bool
var restore_flags: Dictionary # Grupos do snapshot a restaurar (ex.: objectives).
var enabled: bool # Aparece na UI/jump de debug.
var savable: bool # Elegível para save automático canônico.


func _init(
	p_id: String,
	p_state: int,
	p_display_name: String,
	p_order: int,
	p_spawn_position: Vector3,
	p_spawn_rotation_degrees: Vector3,
	p_spawn_speed: float = 0.0,
	p_spawn_airborne: bool = false,
	p_restore_flags: Dictionary = {},
	p_enabled: bool = false,
	p_savable: bool = false,
) -> void:
	id = p_id
	state = p_state
	display_name = p_display_name
	order = p_order
	spawn_position = p_spawn_position
	spawn_rotation_degrees = p_spawn_rotation_degrees
	spawn_speed = p_spawn_speed
	spawn_airborne = p_spawn_airborne
	restore_flags = p_restore_flags.duplicate(true)
	enabled = p_enabled
	savable = p_savable
