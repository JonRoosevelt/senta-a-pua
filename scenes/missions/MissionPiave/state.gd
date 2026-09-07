extends Node

class_name State

var MissionState = PiaveConsts.MissionState

var mission: Dictionary = {
	"name": "Piave",
	"checkpoints": [
		{
			"id": MissionState.TAKEOFF,
			"points": [{
					"name": "formation_point",
					"values": { "point": formation_point },
				}],
		}
	],
}
