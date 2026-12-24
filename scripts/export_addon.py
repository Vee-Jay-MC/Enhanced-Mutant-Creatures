"""Builds and installs the 'Infected Mutants' Minecraft Bedrock addon (RP + BP)
directly from the read-only Mutant Zombie.bbmodel source.

Reuses the Blockbench Bedrock geometry & animation codec from
models/Mutant Zombie/scripts/export_addon.py without modifying anything inside
models/Mutant Zombie/.

Outputs two separate packs (no .mcaddon):
  - <workspace>/addon/Enhanced Mutant Creatures RP
  - <workspace>/addon/Enhanced Mutant Creatures BP
And installs them (overwriting existing installs) into Minecraft Bedrock's
development_resource_packs and development_behavior_packs folders.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from pathlib import Path
from PIL import Image

# ---------------------------------------------------------------------------
# Paths (SOURCE is strictly read-only!)
# ---------------------------------------------------------------------------
WORKSPACE = Path(__file__).resolve().parents[1]
SOURCE_DIR = WORKSPACE / "models" / "Mutant Zombie"
BBMODEL_PATH = SOURCE_DIR / "Mutant Zombie.bbmodel"
TEXTURE_SRC = SOURCE_DIR / "textures" / "mutant.png"
PORTRAIT_SRC = SOURCE_DIR / "renders" / "portrait-refined.png"

ADDON_DIR = WORKSPACE / "addon"
RP_NAME = "Enhanced Mutant Creatures RP"
BP_NAME = "Enhanced Mutant Creatures BP"

NS = "infected"
ID = "mutant_zombie"
FULL = f"{NS}:{ID}"
SHARD_ID = f"{NS}:infected_shard"
PROJ_ID = "crystal_projectile"
PROJ_FULL = f"{NS}:{PROJ_ID}"

PACK_VERSION = [1, 0, 0]
MIN_ENGINE = [1, 21, 40]
SERVER_SCRIPT_VERSION = "1.15.0"


def bone_name(name: str) -> str:
    return re.sub(r"\W+", "_", name.strip().lower())


def num(v) -> int | float:
    f = round(float(v), 4)
    return int(f) if f == int(f) else f


def val(s):
    try:
        return num(s)
    except (ValueError, TypeError):
        return s


def write_file(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, str):
        path.write_text(data, encoding="utf-8")
    else:
        path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# 1. Geometry & Animations (exported cleanly from read-only .bbmodel)
# ---------------------------------------------------------------------------
def export_geometry(model: dict, identifier=ID, normalize=bone_name, bounds=(10, 9, 3.0)) -> dict:
    elements = {e["uuid"]: e for e in model["elements"]}
    groups = {g["uuid"]: g for g in model["groups"]}
    bones = []

    def convert_cube(e: dict) -> dict:
        f, t = e["from"], e["to"]
        size = [num(b - a) for a, b in zip(f, t)]
        c: dict = {
            "origin": [num(-t[0]), num(f[1]), num(f[2])],
            "size": size,
        }
        if e.get("inflate"):
            c["inflate"] = num(e["inflate"])
        if any(e.get("rotation", [0, 0, 0])):
            o, r = e["origin"], e["rotation"]
            c["pivot"] = [num(-o[0]), num(o[1]), num(o[2])]
            c["rotation"] = [num(-r[0]), num(-r[1]), num(r[2])]
        uv = {}
        for face_name, fc in e["faces"].items():
            if fc.get("texture") is None:
                continue
            u = fc["uv"]
            orig = [u[0], u[1]]
            sz = [u[2] - u[0], u[3] - u[1]]
            if face_name in ("up", "down"):
                orig = [orig[0] + sz[0], orig[1] + sz[1]]
                sz = [-sz[0], -sz[1]]
            uv_entry: dict = {
                "uv": [num(x) for x in orig],
                "uv_size": [num(x) for x in sz],
            }
            if fc.get("rotation"):
                uv_entry["uv_rotation"] = fc["rotation"]
            uv[face_name] = uv_entry
        c["uv"] = uv
        return c

    def walk(node: dict, parent: str | None) -> None:
        g = groups[node["uuid"]]
        o = g["origin"]
        b: dict = {
            "name": normalize(g["name"]),
            "pivot": [num(-o[0]), num(o[1]), num(o[2])],
        }
        if parent:
            b["parent"] = parent
        if any(g.get("rotation", [0, 0, 0])):
            r = g["rotation"]
            b["rotation"] = [num(-r[0]), num(-r[1]), num(r[2])]
        cubes = [convert_cube(elements[c]) for c in node["children"] if isinstance(c, str)]
        if cubes:
            b["cubes"] = cubes
        bones.append(b)
        for c in node["children"]:
            if isinstance(c, dict):
                walk(c, b["name"])

    for root_node in model["outliner"]:
        walk(root_node, None)

    assert sum(len(b.get("cubes", [])) for b in bones) == len(model["elements"]), "Cube count mismatch"
    assert len({b["name"] for b in bones}) == len(bones), "Duplicate bone name"

    return {
        "format_version": "1.16.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": f"geometry.{identifier}",
                    "texture_width": model["resolution"]["width"],
                    "texture_height": model["resolution"]["height"],
                    "visible_bounds_width": bounds[0],
                    "visible_bounds_height": bounds[1],
                    "visible_bounds_offset": [0, bounds[2], 0],
                },
                "bones": bones,
            }
        ],
    }


def convert_channel_vec(channel: str, xyz: list) -> list:
    """Convert Blockbench viewport keyframe space into Minecraft Bedrock animation space.
    Matches Blockbench's Bedrock codec:
      - rotation: [-x, -y, z] (numeric keyframes; Molang queries like query.target_* are already Bedrock space)
      - position: [-x, y, z]
      - scale:    [x, y, z]
    """
    x, y, z = xyz
    if channel == "rotation":
        return [
            num(-x) if isinstance(x, (int, float)) else x,
            num(-y) if isinstance(y, (int, float)) else y,
            z,
        ]
    if channel == "position":
        return [
            num(-x) if isinstance(x, (int, float)) else x,
            y,
            z,
        ]
    return [x, y, z]


def export_animations(model: dict) -> dict:
    # Timeline sound events synced 1:1 to the overhauled 40fps animation keyframes
    anim_sounds = {
        "attack_cleave": {
            "0.15": {"effect": "attack_windup"},
            "0.56": {"effect": "heavy_step"},
            "0.6": {"effect": "cleave_slash"},
        },
        "attack_uppercut": {
            "0.15": {"effect": "attack_windup"},
            "0.6": {"effect": "uppercut_smash"},
            "0.97": {"effect": "heavy_step"},
        },
        "throw": {
            "0.3": {"effect": "heavy_step"},
            "0.45": {"effect": "attack_windup"},
            "0.82": {"effect": "crystal_throw"},
            "1.32": {"effect": "heavy_step"},
        },
        "teleport": {
            "0.08": {"effect": "teleport_charge"},
            "0.56": {"effect": "teleport_implode"},
            "0.8": {"effect": "teleport_arrive"},
        },
        "roar": {
            "0.34": {"effect": "heavy_step"},
            "0.7": {"effect": "roar"},
        },
        "vortex": {
            "0.3": {"effect": "heavy_step"},
            "2.36": {"effect": "heavy_step"},
        },
        "spawn": {
            "0.0": {"effect": "emerge"},
            "0.16": {"effect": "emerge_break"},
            "0.61": {"effect": "emerge_break"},
            "1.75": {"effect": "emerge_break"},
            "2.3": {"effect": "heavy_step"},
            "2.56": {"effect": "crystal_flare"},
        },
        "death": {
            "0.0": {"effect": "death"},
            "1.05": {"effect": "heavy_step"},
            "2.15": {"effect": "death_fall"},
            "2.34": {"effect": "emerge_break"},
        },
    }

    # Match walk/run playback speed to actual ground speed (scaled 1.05x) to prevent foot sliding:
    #   walk: 28 px stride * 1.05 / 16 = 1.8375 blocks per 1.50s cycle -> 1.225 blocks/s
    #   run:  32 px stride * 1.05 / 16 = 2.1000 blocks per 0.80s cycle -> 2.625 blocks/s
    anim_time_updates = {
        "attack": "q.anim_time + q.delta_time * 0.75",  # 0.60s contact at tick 16
        "walk": "q.anim_time + q.delta_time * math.clamp(q.ground_speed / 1.225, 0.7, 1.75)",
        "run": "q.anim_time + q.delta_time * math.clamp(q.ground_speed / 2.625, 0.8, 1.55)",
    }

    anims = {}
    for a in model["animations"]:
        out: dict = {}
        if a["loop"] == "loop":
            out["loop"] = True
        elif a["loop"] == "hold":
            out["loop"] = "hold_on_last_frame"
        if a["length"]:
            out["animation_length"] = num(a["length"])
        if a["name"] in anim_time_updates:
            out["anim_time_update"] = anim_time_updates[a["name"]]

        bs: dict = {}
        for an in a["animators"].values():
            chans: dict = {}
            for k in sorted(an["keyframes"], key=lambda kf: kf["time"]):
                ch = k["channel"]
                raw_vec = [val(k["data_points"][0][axis]) for axis in "xyz"]
                chans.setdefault(ch, {})[str(num(k["time"]))] = convert_channel_vec(ch, raw_vec)
            for ch, ks in chans.items():
                bs.setdefault(bone_name(an["name"]), {})[ch] = (
                    next(iter(ks.values())) if len(ks) == 1 else ks
                )
        out["bones"] = bs

        if a["name"] in anim_sounds:
            out["sound_effects"] = anim_sounds[a["name"]]

        anims[f"animation.{ID}.{a['name']}"] = out

    # Client-side looping Phase 2 Enrage Aura (crackling violet sparks + dark obsidian smoke)
    anims[f"animation.{ID}.enrage_aura"] = {
        "loop": True,
        "animation_length": 1.0,
        "particle_effects": {
            "0.0": [
                {"effect": "enrage_smoke"},
                {"effect": "enrage_sparks"},
            ]
        },
    }

    return {"format_version": "1.8.0", "animations": anims}


# ---------------------------------------------------------------------------
# 2. Resource Pack Assets (controllers, render controller, sounds, icon, shard)
# ---------------------------------------------------------------------------
def build_animation_controllers(
    has_throw: bool = True,
    has_teleport: bool = True,
    has_cleave: bool = True,
    has_uppercut: bool = True,
    has_vortex: bool = True,
    has_barrage: bool = True,
) -> dict:
    P = lambda n: f"q.property('{NS}:{n}')"
    DYING = P("dying")
    CHASE = P("chasing")
    ENRAGED = P("enraged")
    EMERGE = P("emerging")
    ROAR = P("roaring")
    THROW = P("throwing")
    TELEPORT = P("teleporting")
    VORTEX = P("vortexing")
    BARRAGE = P("barraging")
    ATK_VAR = P("attack_variant")
    MOVING = "q.modified_move_speed > 0.08"
    ATK = "q.is_delayed_attacking"
    ATK_SLAM = P("slamming")
    ATK_CLEAVE = f"({ATK} && {ATK_VAR} == 1)"
    ATK_UPPERCUT = f"({ATK} && {ATK_VAR} == 2)"
    THROW_ANIM = "throw" if has_throw else "attack"
    TELEPORT_ANIM = "teleport" if has_teleport else "roar"
    CLEAVE_ANIM = "attack_cleave" if has_cleave else "attack"
    UPPERCUT_ANIM = "attack_uppercut" if has_uppercut else "attack"
    VORTEX_ANIM = "vortex" if has_vortex else "roar"
    BARRAGE_ANIM = "throw_barrage" if has_barrage else THROW_ANIM

    attack_exits = [
        {"vortexing": VORTEX},
        {"barraging": BARRAGE},
        {"attacking_slam": ATK_SLAM},
        {"dying": DYING},
        {"roaring": ROAR},
        {"teleporting": TELEPORT},
        {"throwing": THROW},
        {"run": f"!{ATK} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
        {"walk": f"!{ATK} && q.all_animations_finished && {MOVING}"},
        {"default": f"!{ATK} && q.all_animations_finished"},
    ]

    return {
        "format_version": "1.10.0",
        "animation_controllers": {
            f"controller.animation.{ID}.move": {
                "initial_state": "default",
                "states": {
                    "default": {
                        "animations": ["idle"],
                        "blend_transition": 0.25,
                        "transitions": [
                            {"emerge": EMERGE},
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"teleporting": TELEPORT},
                            {"throwing": THROW},
                            {"attacking_slam": ATK_SLAM},
                            {"attacking_cleave": ATK_CLEAVE},
                            {"attacking_uppercut": ATK_UPPERCUT},
                            {"run": f"{MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": MOVING},
                        ],
                    },
                    "walk": {
                        "animations": ["walk"],
                        "blend_transition": 0.2,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"teleporting": TELEPORT},
                            {"throwing": THROW},
                            {"attacking_slam": ATK_SLAM},
                            {"attacking_cleave": ATK_CLEAVE},
                            {"attacking_uppercut": ATK_UPPERCUT},
                            {"run": f"{MOVING} && ({CHASE} || {ENRAGED})"},
                            {"default": f"!({MOVING})"},
                        ],
                    },
                    "run": {
                        "animations": ["run"],
                        "blend_transition": 0.18,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"teleporting": TELEPORT},
                            {"throwing": THROW},
                            {"attacking_slam": ATK_SLAM},
                            {"attacking_cleave": ATK_CLEAVE},
                            {"attacking_uppercut": ATK_UPPERCUT},
                            {"walk": f"{MOVING} && !({CHASE} || {ENRAGED})"},
                            {"default": f"!({MOVING})"},
                        ],
                    },
                    "emerge": {
                        "animations": ["spawn"],
                        "blend_transition": 0.2,
                        "transitions": [
                            {"dying": DYING},
                            {"default": f"!{EMERGE} && q.all_animations_finished"},
                        ],
                    },
                    # Roar is full-body (hips + legs), so it lives exclusively inside move_controller
                    "roaring": {
                        "animations": ["roar"],
                        "blend_transition": 0.15,
                        "transitions": [
                            {"dying": DYING},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"teleporting": TELEPORT},
                            {"throwing": THROW},
                            {"attacking_slam": ATK_SLAM},
                            {"attacking_cleave": ATK_CLEAVE},
                            {"attacking_uppercut": ATK_UPPERCUT},
                            {"run": f"!{ROAR} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": f"!{ROAR} && q.all_animations_finished && {MOVING}"},
                            {"default": f"!{ROAR} && q.all_animations_finished"},
                        ],
                    },
                    # Phase 2 Crystal Vortex Pull -> Nova (full-body anchored channel, exclusive)
                    "vortexing": {
                        "animations": [VORTEX_ANIM],
                        "blend_transition": 0.12,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"run": f"!{VORTEX} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": f"!{VORTEX} && q.all_animations_finished && {MOVING}"},
                            {"default": f"!{VORTEX} && q.all_animations_finished"},
                        ],
                    },
                    # Phase 2 Retreat Teleport -> 6-Spike Back-Pluck Barrage (full-body anchored, exclusive)
                    "barraging": {
                        "animations": [BARRAGE_ANIM],
                        "blend_transition": 0.08,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"run": f"!{BARRAGE} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": f"!{BARRAGE} && q.all_animations_finished && {MOVING}"},
                            {"default": f"!{BARRAGE} && q.all_animations_finished"},
                        ],
                    },
                    "teleporting": {
                        "animations": [TELEPORT_ANIM],
                        "blend_transition": 0.08,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"run": f"!{TELEPORT} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": f"!{TELEPORT} && q.all_animations_finished && {MOVING}"},
                            {"default": f"!{TELEPORT} && q.all_animations_finished"},
                        ],
                    },
                    "throwing": {
                        "animations": [THROW_ANIM],
                        "blend_transition": 0.12,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"teleporting": TELEPORT},
                            {"run": f"!{THROW} && q.all_animations_finished && {MOVING} && ({CHASE} || {ENRAGED})"},
                            {"walk": f"!{THROW} && q.all_animations_finished && {MOVING}"},
                            {"default": f"!{THROW} && q.all_animations_finished"},
                        ],
                    },
                    "attacking_slam": {
                        "animations": ["attack"],
                        "blend_transition": 0.1,
                        "transitions": [
                            {"dying": DYING},
                            {"roaring": ROAR},
                            {"vortexing": VORTEX},
                            {"barraging": BARRAGE},
                            {"default": f"!{ATK_SLAM}"},
                        ],
                    },
                    "attacking_cleave": {
                        "animations": [CLEAVE_ANIM],
                        "blend_transition": 0.1,
                        "transitions": attack_exits,
                    },
                    "attacking_uppercut": {
                        "animations": [UPPERCUT_ANIM],
                        "blend_transition": 0.1,
                        "transitions": attack_exits,
                    },
                    "dying": {
                        "animations": ["death"],
                        "blend_transition": 0.12,
                    },
                },
            },
            f"controller.animation.{ID}.hurt": {
                "initial_state": "default",
                "states": {
                    "default": {
                        "transitions": [
                            {
                                "flinch": f"q.hurt_time > 0 && !{DYING} && !{EMERGE} && !{TELEPORT} && !{ROAR} && !{VORTEX} && !{BARRAGE}"
                            }
                        ]
                    },
                    "flinch": {
                        "animations": ["hurt"],
                        "blend_transition": 0.04,
                        "transitions": [
                            {
                                "default": f"{DYING} || {TELEPORT} || {ROAR} || {VORTEX} || {BARRAGE} || (q.all_animations_finished && q.hurt_time == 0)"
                            }
                        ],
                    },
                },
            },
        },
    }


def build_render_controller() -> dict:
    return {
        "format_version": "1.10.0",
        "render_controllers": {
            f"controller.render.{ID}": {
                "geometry": "Geometry.default",
                "materials": [{"*": "Material.default"}],
                "textures": ["Texture.default"],
                # Subtle violet-magenta surge when enraged (<= 50% HP)
                "overlay_color": {
                    "r": f"q.property('{NS}:enraged') ? 0.55 : 0.0",
                    "g": "0.0",
                    "b": f"q.property('{NS}:enraged') ? 0.65 : 0.0",
                    "a": f"q.property('{NS}:enraged') ? (0.14 + 0.10 * math.sin(q.life_time * 360.0)) : 0.0",
                },
            }
        },
    }


def build_client_entity(anim_names: list[str]) -> dict:
    P = lambda n: f"q.property('{NS}:{n}')"
    short = {n.split(".")[-1]: n for n in anim_names}
    for ctrl in ("move", "hurt"):
        short[f"{ctrl}_controller"] = f"controller.animation.{ID}.{ctrl}"

    return {
        "format_version": "1.10.0",
        "minecraft:client_entity": {
            "description": {
                "identifier": FULL,
                "materials": {"default": "entity_alphatest"},
                "textures": {"default": f"textures/entity/{ID}"},
                "geometry": {"default": f"geometry.{ID}"},
                "animations": short,
                "particle_effects": {
                    "enrage_smoke": f"{NS}:enrage_aura_smoke",
                    "enrage_sparks": f"{NS}:enrage_aura_sparks",
                },
                "scripts": {
                    # Model is 62.9 px (3.93 blocks) tall; 1.05 scale (1.5x of 0.7) renders at ~4.13 blocks
                    # matching the 2.1x3.9 collider & eye height (~3.21 vs ~3.32 blocks).
                    "scale": "1.05",
                    "animate": [
                        {
                            "look_at_target": f"!{P('dying')} && !{P('emerging')} && !{P('roaring')} && !{P('teleporting')} && !{P('slamming')} && !{P('vortexing')} && !{P('barraging')}"
                        },
                        {
                            "enrage_aura": f"{P('enraged')} && !{P('dying')} && !{P('teleporting')}"
                        },
                        "move_controller",
                        "hurt_controller",
                    ],
                },
                "sound_effects": {
                    "attack_windup": "mob.zoglin.angry",
                    "heavy_step": "mob.ravager.step",
                    "cleave_slash": "mob.ravager.bite",
                    "uppercut_smash": "mob.irongolem.throw",
                    "crystal_throw": "mob.irongolem.throw",
                    "crystal_flare": "block.amethyst_block.chime",
                    "teleport_charge": "mob.endermen.portal",
                    "teleport_implode": "mob.endermen.portal",
                    "teleport_arrive": "mob.endermen.portal",
                    "roar": "mob.ravager.roar",
                    "emerge": "mob.warden.emerge",
                    "emerge_break": "dig.gravel",
                    "death": "mob.ravager.death",
                    "death_fall": "mace.heavy_smash_ground",
                },
                "render_controllers": [f"controller.render.{ID}"],
                "spawn_egg": {
                    "base_color": "#3d5a2e",
                    "overlay_color": "#a435d8",
                },
            }
        },
    }


def build_sounds_json() -> dict:
    return {
        "entity_sounds": {
            "entities": {
                FULL: {
                    "volume": 1.3,
                    "pitch": [0.5, 0.65],
                    "events": {
                        "ambient": {
                            "sound": "mob.husk.ambient",
                            "volume": 1.2,
                            "pitch": [0.5, 0.65],
                        },
                        "hurt": {
                            "sound": "mob.ravager.hurt",
                            "volume": 1.2,
                            "pitch": [0.65, 0.8],
                        },
                        "death": {
                            "sound": "mob.ravager.death",
                            "volume": 1.4,
                            "pitch": [0.6, 0.75],
                        },
                        "step": {
                            "sound": "mob.ravager.step",
                            "volume": 1.0,
                            "pitch": [0.65, 0.8],
                        },
                        "attack": {
                            "sound": "mob.irongolem.throw",
                            "volume": 1.2,
                            "pitch": [0.6, 0.75],
                        },
                    },
                }
            }
        }
    }


def generate_particle_atlas(dest_path: Path) -> None:
    """Generate a 32x32 RGBA pixel-art particle sprite sheet (4x4 grid of 8x8 cells):
      Row 0 (y=0):  4 jagged obsidian/crystal shards
      Row 1 (y=8):  4 emissive crackling violet-magenta sparks & arcs
      Row 2 (y=16): 4-frame billowing dark-obsidian smoke flipbook
      Row 3 (y=24): 4 angular obsidian debris chips
    """
    pal = {
        ".": (0, 0, 0, 0),
        "K": (10, 6, 22, 255),       # deep obsidian core
        "d": (32, 20, 52, 255),      # dark indigo obsidian
        "s": (74, 52, 92, 255),      # beveled obsidian ridge
        "l": (128, 102, 148, 255),   # sharp lavender specular edge
        "v": (152, 46, 212, 255),    # vibrant amethyst crystal
        "m": (218, 78, 248, 255),    # bright magenta glow
        "W": (255, 232, 255, 255),   # white-hot electric core
        # Translucent smoke grays (tinted by particle_appearance_tinting)
        "1": (215, 195, 230, 75),
        "2": (225, 205, 240, 140),
        "3": (240, 225, 250, 205),
    }

    rows = [
        # Row 0 (y=0..7): 4 jagged obsidian/crystal shards (8x8 each)
        [
            "...l.... ...K.... .....m.. ........",
            "..lsl... ..KdK... ....mvm. ..lK....",
            "..dKd... .KdvKK.. ...mvdd. .KsKK...",
            ".lKdKl.. .dvmKdK. ..svddK. .KKvKd..",
            ".dKvdK.. .KdvKdK. .lvKdK.. ..dKKK..",
            "..dKd... ..KKdK.. .dKKK... ...KK...",
            "..KKK... ...KK... ..KK.... ........",
            "...K.... ........ ........ ........",
        ],
        # Row 1 (y=8..15): 4 crackling emissive violet-white sparks (8x8 each)
        [
            "....m... ...m.... ......m. ........",
            "...mW... ...m.... .....mW. ...m....",
            "..mWm... .m.W.m.. ....mWm. ..mWm...",
            "..mWmm.. mmWWWmm. ...mWm.. .mWWWm..",
            "...mWm.. .m.W.m.. ..mWm... ..mWm...",
            "....Wm.. ...m.... .mWm.... ...m....",
            "...mW... ...m.... .m...... ........",
            "..m..... ........ ........ ........",
        ],
        # Row 2 (y=16..23): 4-frame expanding/dissipating smoke flipbook (8x8 each)
        [
            "........ ..121... .12221.. ..111...",
            "..121... .123321. 1233221. .12121..",
            ".12321.. 1233321. 2322321. 11.1111.",
            ".23332.. 2333332. 2212221. 121.121.",
            ".12321.. 1233321. 122121.. .11.11..",
            "..121... .12321.. .1211... ..1..1..",
            "........ ..121... ..11.... ........",
            "........ ........ ........ ........",
        ],
        # Row 3 (y=24..31): 4 angular obsidian rock/debris chips (8x8 each)
        [
            "........ ........ ........ ........",
            "..ls.... ........ ...sK... ........",
            ".lKKd... ..sdK... ..sKKd.. ..lK....",
            ".dKKK... .dKKKd.. ..KKKd.. .dKKd...",
            "..KK.... ..KKd... ...KK... ..KK....",
            "........ ...K.... ........ ........",
            "........ ........ ........ ........",
            "........ ........ ........ ........",
        ],
    ]

    img = Image.new("RGBA", (32, 32))
    px = img.load()
    for block_idx, block in enumerate(rows):
        y_off = block_idx * 8
        for local_y, line in enumerate(block):
            cells = line.split(" ")
            assert len(cells) == 4, f"Expected 4 sprite cells per row, got {len(cells)}"
            for cell_idx, cell in enumerate(cells):
                assert len(cell) == 8, f"Expected 8px cell, got {len(cell)} in '{cell}'"
                x_off = cell_idx * 8
                for local_x, ch in enumerate(cell):
                    px[x_off + local_x, y_off + local_y] = pal[ch]

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(dest_path)


def build_custom_particles() -> dict[str, dict]:
    """Custom .particle.json effects (format_version 1.10.0) for Phase 2 Enrage Aura & Ground Slam."""
    tex = "textures/particle/infected_particles"

    return {
        # 1. Continuous dark-obsidian smoke billowing off enraged Mutant Zombie
        "enrage_aura_smoke": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:enrage_aura_smoke",
                    "basic_render_parameters": {
                        "material": "particles_blend",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_steady": {
                        "spawn_rate": 16,
                        "max_particles": 50,
                    },
                    "minecraft:emitter_lifetime_once": {"active_time": 1.05},
                    "minecraft:emitter_shape_box": {
                        "offset": [0, 2.0, 0],
                        "half_dimensions": [1.0, 1.5, 1.0],
                        "direction": [0, 1, 0],
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.8, 1.4)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(0.5, 1.3)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-45, 45)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, 1.4, 0],
                        "linear_drag_coefficient": 1.6,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "0.24 + v.particle_random_1 * 0.16 + (v.particle_age / v.particle_lifetime) * 0.22",
                            "0.24 + v.particle_random_1 * 0.16 + (v.particle_age / v.particle_lifetime) * 0.22",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "flipbook": {
                                "base_UV": [0, 16],
                                "size_UV": [8, 8],
                                "step_UV": [8, 0],
                                "frames_per_second": 4,
                                "max_frame": 4,
                                "stretch_to_lifetime": True,
                            },
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [0.18, 0.04, 0.30, 0.0],
                                "0.25": [0.34, 0.07, 0.52, 0.72],
                                "0.75": [0.16, 0.03, 0.26, 0.42],
                                "1.0": [0.06, 0.02, 0.12, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 2. Continuous emissive crackling violet-obsidian sparks on enraged Mutant Zombie
        "enrage_aura_sparks": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:enrage_aura_sparks",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_steady": {
                        "spawn_rate": 24,
                        "max_particles": 60,
                    },
                    "minecraft:emitter_lifetime_once": {"active_time": 1.05},
                    "minecraft:emitter_shape_box": {
                        "offset": [0, 2.1, 0],
                        "half_dimensions": [1.2, 1.75, 1.2],
                        "direction": "outwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.25, 0.55)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(1.2, 3.2)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-280, 280)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, 2.2, 0],
                        "linear_drag_coefficient": 3.0,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.12 + v.particle_random_1 * 0.11) * (1.0 - v.particle_age / v.particle_lifetime * 0.5)",
                            "(0.12 + v.particle_random_1 * 0.11) * (1.0 - v.particle_age / v.particle_lifetime * 0.5)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": ["Math.floor(v.particle_random_2 * 4) * 8", 8],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [1.0, 0.80, 1.0, 1.0],
                                "0.35": [0.80, 0.24, 1.0, 0.95],
                                "0.75": [0.46, 0.08, 0.78, 0.55],
                                "1.0": [0.22, 0.02, 0.42, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 3. Explosive Phase 2 transformation burst of amethyst sparks & shards
        "enrage_burst": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:enrage_burst",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 72},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_sphere": {
                        "offset": [0, 0, 0],
                        "radius": 0.9,
                        "direction": "outwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.45, 0.9)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(5.0, 12.0)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-360, 360)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, -6.0, 0],
                        "linear_drag_coefficient": 2.4,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.18 + v.particle_random_1 * 0.16) * (1.0 - v.particle_age / v.particle_lifetime * 0.65)",
                            "(0.18 + v.particle_random_1 * 0.16) * (1.0 - v.particle_age / v.particle_lifetime * 0.65)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.6 ? 8 : 0",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [1.0, 0.86, 1.0, 1.0],
                                "0.35": [0.82, 0.25, 1.0, 0.95],
                                "0.75": [0.42, 0.07, 0.72, 0.55],
                                "1.0": [0.18, 0.02, 0.35, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 4. Purple-black obsidian shockwave shards erupting along the 12-block Ground Slam wave
        "slam_wave_shards": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:slam_wave_shards",
                    "basic_render_parameters": {
                        "material": "particles_alpha",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 7},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_point": {
                        "offset": [0, 0.08, 0],
                        "direction": [
                            "Math.random(-0.55, 0.55)",
                            "Math.random(0.85, 1.45)",
                            "Math.random(-0.55, 0.55)",
                        ],
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.35, 0.62)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(4.5, 8.8)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-420, 420)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, -20.0, 0],
                        "linear_drag_coefficient": 1.0,
                    },
                    "minecraft:particle_motion_collision": {
                        "collision_drag": 6.0,
                        "coefficient_of_restitution": 0.3,
                        "collision_radius": 0.06,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.14 + v.particle_random_1 * 0.12) * (1.0 - Math.pow(v.particle_age / v.particle_lifetime, 3))",
                            "(0.14 + v.particle_random_1 * 0.12) * (1.0 - Math.pow(v.particle_age / v.particle_lifetime, 3))",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.72 ? 0 : 8",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [1.0, 0.90, 1.0, 1.0],
                                "0.5": [0.88, 0.72, 1.0, 1.0],
                                "1.0": [0.55, 0.38, 0.72, 1.0],
                            },
                        }
                    },
                },
            },
        },
        # 5. Heavy fist-ground crater burst & obsidian spike shatter chunks
        "slam_fist_impact": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:slam_fist_impact",
                    "basic_render_parameters": {
                        "material": "particles_alpha",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 26},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_disc": {
                        "offset": [0, 0.12, 0],
                        "radius": 0.55,
                        "plane_normal": "y",
                        "direction": [
                            "Math.random(-0.9, 0.9)",
                            "Math.random(0.75, 1.65)",
                            "Math.random(-0.9, 0.9)",
                        ],
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.45, 0.85)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(5.5, 11.5)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-480, 480)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, -22.0, 0],
                        "linear_drag_coefficient": 1.1,
                    },
                    "minecraft:particle_motion_collision": {
                        "collision_drag": 5.0,
                        "coefficient_of_restitution": 0.35,
                        "collision_radius": 0.08,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.17 + v.particle_random_1 * 0.14) * (1.0 - Math.pow(v.particle_age / v.particle_lifetime, 3))",
                            "(0.17 + v.particle_random_1 * 0.14) * (1.0 - Math.pow(v.particle_age / v.particle_lifetime, 3))",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.55 ? 0 : (v.particle_random_3 < 0.8 ? 8 : 24)",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [1.0, 0.92, 1.0, 1.0],
                                "0.5": [0.90, 0.76, 1.0, 1.0],
                                "1.0": [0.58, 0.42, 0.74, 1.0],
                            },
                        }
                    },
                },
            },
        },
        # 6. Inward-rushing gravitational vortex strands (inner funnel)
        "vortex_pull_swirl": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:vortex_pull_swirl",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 36},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_disc": {
                        "offset": [0, 0.35, 0],
                        "radius": 16.0,
                        "plane_normal": "y",
                        "surface_only": True,
                        "direction": "inwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.55, 0.80)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(20.0, 28.0)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-360, 360)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, 2.8, 0],
                        "linear_drag_coefficient": 0.35,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.20 + v.particle_random_1 * 0.16) * (1.0 - v.particle_age / v.particle_lifetime * 0.35)",
                            "(0.20 + v.particle_random_1 * 0.16) * (1.0 - v.particle_age / v.particle_lifetime * 0.35)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.7 ? 8 : 0",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [0.45, 0.08, 0.78, 0.0],
                                "0.25": [0.80, 0.24, 1.0, 0.95],
                                "0.75": [1.0, 0.76, 1.0, 1.0],
                                "1.0": [1.0, 0.92, 1.0, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 6b. Colossal outer horizon gravity streaks rushing inward across the 78-block pull zone
        "vortex_pull_far": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:vortex_pull_far",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 64},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_disc": {
                        "offset": [0, 0.8, 0],
                        "radius": 44.0,
                        "plane_normal": "y",
                        "surface_only": True,
                        "direction": "inwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.85, 1.15)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(36.0, 52.0)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-420, 420)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, 2.2, 0],
                        "linear_drag_coefficient": 0.25,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.30 + v.particle_random_1 * 0.24) * (1.0 - v.particle_age / v.particle_lifetime * 0.35)",
                            "(0.30 + v.particle_random_1 * 0.24) * (1.0 - v.particle_age / v.particle_lifetime * 0.35)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.75 ? 8 : 0",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [0.38, 0.06, 0.70, 0.0],
                                "0.2": [0.76, 0.20, 1.0, 0.90],
                                "0.8": [1.0, 0.72, 1.0, 0.95],
                                "1.0": [1.0, 0.90, 1.0, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 7. Imploding chest crystal singularity during Vortex charge/crunch
        "vortex_core_charge": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:vortex_core_charge",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 24},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_sphere": {
                        "offset": [0, 2.2, 0],
                        "radius": 2.5,
                        "surface_only": True,
                        "direction": "inwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.26, 0.42)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(5.5, 9.0)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-420, 420)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, 0, 0],
                        "linear_drag_coefficient": 1.0,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.14 + v.particle_random_1 * 0.12) * (1.0 - v.particle_age / v.particle_lifetime * 0.5)",
                            "(0.14 + v.particle_random_1 * 0.12) * (1.0 - v.particle_age / v.particle_lifetime * 0.5)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": ["Math.floor(v.particle_random_2 * 4) * 8", 8],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [0.72, 0.18, 1.0, 0.4],
                                "0.5": [1.0, 0.72, 1.0, 1.0],
                                "1.0": [1.0, 1.0, 1.0, 0.0],
                            },
                        }
                    },
                },
            },
        },
        # 8. Blazing 360-degree Crystal Nova shockwave ring
        "crystal_nova_ring": {
            "format_version": "1.10.0",
            "particle_effect": {
                "description": {
                    "identifier": f"{NS}:crystal_nova_ring",
                    "basic_render_parameters": {
                        "material": "particles_add",
                        "texture": tex,
                    },
                },
                "components": {
                    "minecraft:emitter_rate_instant": {"num_particles": 128},
                    "minecraft:emitter_lifetime_once": {},
                    "minecraft:emitter_shape_disc": {
                        "offset": [0, 1.3, 0],
                        "radius": 0.7,
                        "plane_normal": "y",
                        "surface_only": True,
                        "direction": "outwards",
                    },
                    "minecraft:particle_lifetime_expression": {
                        "max_lifetime": "Math.random(0.42, 0.72)",
                    },
                    "minecraft:particle_initial_speed": "Math.random(22.0, 34.0)",
                    "minecraft:particle_initial_spin": {
                        "rotation": "Math.random(0, 360)",
                        "rotation_rate": "Math.random(-480, 480)",
                    },
                    "minecraft:particle_motion_dynamic": {
                        "linear_acceleration": [0, -1.5, 0],
                        "linear_drag_coefficient": 2.4,
                    },
                    "minecraft:particle_appearance_billboard": {
                        "size": [
                            "(0.24 + v.particle_random_1 * 0.20) * (1.0 - v.particle_age / v.particle_lifetime * 0.6)",
                            "(0.24 + v.particle_random_1 * 0.20) * (1.0 - v.particle_age / v.particle_lifetime * 0.6)",
                        ],
                        "facing_camera_mode": "rotate_xyz",
                        "uv": {
                            "texture_width": 32,
                            "texture_height": 32,
                            "uv": [
                                "Math.floor(v.particle_random_2 * 4) * 8",
                                "v.particle_random_3 < 0.65 ? 8 : 0",
                            ],
                            "uv_size": [8, 8],
                        },
                    },
                    "minecraft:particle_appearance_tinting": {
                        "color": {
                            "interpolant": "v.particle_age / v.particle_lifetime",
                            "gradient": {
                                "0.0": [1.0, 0.90, 1.0, 1.0],
                                "0.35": [0.85, 0.26, 1.0, 0.95],
                                "0.75": [0.46, 0.08, 0.78, 0.55],
                                "1.0": [0.18, 0.02, 0.36, 0.0],
                            },
                        }
                    },
                },
            },
        },
    }


def generate_pack_icon(dest_paths: list[Path]) -> None:
    icon = Image.open(PORTRAIT_SRC).convert("RGBA")
    w, h = icon.size
    side = min(w, h)
    icon = icon.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2))
    icon = icon.resize((256, 256), Image.LANCZOS)
    for p in dest_paths:
        p.parent.mkdir(parents=True, exist_ok=True)
        icon.save(p)


def generate_infected_shard_icon(dest_path: Path) -> None:
    """Create a crisp 16x16 pixel-art Infected Crystal Shard icon matching the mob's purple crystals."""
    # Palette lifted directly from the Mutant Zombie's purple crystal growth
    pal = {
        ".": (0, 0, 0, 0),
        "K": (18, 12, 30, 255),      # dark obsidian crystal outline
        "d": (66, 50, 78, 255),      # horn shadow
        "v": (129, 39, 174, 255),    # deep violet crystal
        "m": (195, 56, 223, 255),    # bright magenta core
        "p": (250, 101, 255, 255),   # glowing pink highlight
        "W": (255, 241, 255, 255),   # specular crystal glint
        "g": (73, 103, 45, 255),     # infected moss fleck at base
    }
    art = [
        "................",
        ".........K......",
        "........KpK.....",
        ".......KpWK.....",
        ".......KmpK.....",
        "......KvmWK.....",
        ".....KdvmpK.....",
        "....KdvmpK..K...",
        "...KdvmpK..KpK..",
        "...KdvmK..KmpK..",
        "..KgdvK..KvmK...",
        "..KgdvKKdvmK....",
        "..KgddvvvmK.....",
        "...KggdddK......",
        "....KKKKK.......",
        "................",
    ]
    img = Image.new("RGBA", (16, 16))
    px = img.load()
    for y, row in enumerate(art):
        for x, ch in enumerate(row):
            px[x, y] = pal[ch]
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(dest_path)


def generate_crystal_projectile_texture(dest_path: Path) -> None:
    """Create a 16x16 jagged dark obsidian spike texture matching the Mutant Zombie's back spines."""
    # Exact RGB palette sampled from Spinal growth, Left spines & Central crystal on textures/mutant.png
    pal = {
        "K": (5, 2, 17, 255),        # pitch-black obsidian shadow
        "o": (11, 8, 23, 255),       # deep obsidian body
        "d": (27, 18, 40, 255),      # dark indigo obsidian facet
        "p": (33, 24, 46, 255),      # matte plum-obsidian ridge
        "s": (66, 50, 78, 255),      # beveled slate-obsidian highlight
        "l": (102, 83, 112, 255),    # sharp pale-lavender obsidian edge gleam
        "v": (129, 39, 174, 255),    # subtle infected amethyst fracture vein
    }
    art = [
        "KKooddssllddooKK",
        "KoodpdsllsdppooK",
        "KoodddsllspddooK",
        "KoKddpdsldppdoKK",
        "KooKdddvldpdooKK",
        "KoodpddvsddpooKK",
        "KKoodppvsdddooKK",
        "KoodpddlsddppooK",
        "KooddsslspdddooK",
        "KoKddpslsdpddoKK",
        "KooKdddvddpdooKK",
        "KoodpddvldppooKK",
        "KKoodppsldddooKK",
        "KoodpdsllsdppooK",
        "KoodddsllddddooK",
        "KKooodddddooooKK",
    ]
    img = Image.new("RGBA", (16, 16))
    px = img.load()
    for y, row in enumerate(art):
        for x, ch in enumerate(row):
            px[x, y] = pal[ch]
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(dest_path)


def build_crystal_projectile_geo() -> dict:
    """Tapered obsidian stick/spike modeled after the 4-tier spines on the Mutant Zombie's back.
    Oriented along -Z (sharp tip at -Z, broken base at +Z) so it flies tip-first and embeds deep into ground.
    """
    shaft_uv = {
        "north": {"uv": [4, 4], "uv_size": [8, 8]},
        "south": {"uv": [4, 4], "uv_size": [8, 8]},
        "east": {"uv": [0, 0], "uv_size": [16, 16]},
        "west": {"uv": [0, 0], "uv_size": [16, 16]},
        "up": {"uv": [0, 0], "uv_size": [16, 16]},
        "down": {"uv": [0, 0], "uv_size": [16, 16]},
    }
    return {
        "format_version": "1.16.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": f"geometry.{PROJ_ID}",
                    "texture_width": 16,
                    "texture_height": 16,
                    "visible_bounds_width": 3,
                    "visible_bounds_height": 3,
                    "visible_bounds_offset": [0, 0.5, 0],
                },
                "bones": [
                    {
                        "name": "yaw_pivot",
                        "pivot": [0, 2, 0],
                    },
                    {
                        "name": "spear",
                        "parent": "yaw_pivot",
                        "pivot": [0, 2, 0],
                        "cubes": [
                            # Tier 0: broken thick obsidian base (like Crystal 0 on his spine)
                            {"origin": [-2.0, 0.0, 9.0], "size": [4.0, 4.0, 4.5], "uv": shaft_uv},
                            # Tier 1: stepped obsidian collar (Crystal 1)
                            {"origin": [-1.6, 0.4, 5.0], "size": [3.2, 3.2, 4.5], "uv": shaft_uv},
                            # Tier 2: long slender obsidian shaft (Crystal 2)
                            {"origin": [-1.25, 0.75, -5.5], "size": [2.5, 2.5, 11.0], "uv": shaft_uv},
                            # Tier 3: tapered obsidian tip (Crystal 3)
                            {"origin": [-0.9, 1.1, -9.5], "size": [1.8, 1.8, 4.5], "uv": shaft_uv},
                            # Razor obsidian point (-Z = spear tip)
                            {"origin": [-0.55, 1.45, -11.5], "size": [1.1, 1.1, 2.5], "uv": shaft_uv},
                            # Jagged side splinters echoing the rough obsidian ridge on his back
                            {
                                "origin": [-2.2, 1.1, 4.2],
                                "size": [1.3, 1.3, 4.8],
                                "pivot": [-1.5, 1.8, 6.5],
                                "rotation": [12, 18, 0],
                                "uv": shaft_uv,
                            },
                            {
                                "origin": [0.9, 0.6, 2.2],
                                "size": [1.2, 1.2, 4.2],
                                "pivot": [1.5, 1.2, 4.3],
                                "rotation": [-14, -16, 0],
                                "uv": shaft_uv,
                            },
                        ],
                    },
                ],
            }
        ],
    }


def build_crystal_projectile_anim() -> dict:
    # Bedrock bone rotation conventions (empirically verified against mutant_zombie):
    #   +X tilts the -Z spear tip DOWN toward -Y (into the ground); -X tilts tip UP toward +Y.
    #   +Y rotates clockwise (South -> West -> North -> East), matching Minecraft world yaw.
    # Separating yaw (yaw_pivot) and pitch (spear) guarantees exact spear alignment with zero roll/skew.
    yaw_expr = f"q.property('{NS}:fly_yaw') - q.body_y_rotation"
    return {
        "format_version": "1.8.0",
        "animations": {
            f"animation.{PROJ_ID}.fly": {
                "loop": True,
                "bones": {
                    "yaw_pivot": {"rotation": [0, yaw_expr, 0]},
                    "spear": {
                        "rotation": [
                            "math.atan2(-q.vertical_speed, math.max(q.ground_speed, 0.05))",
                            0,
                            0,
                        ]
                    },
                },
            },
            f"animation.{PROJ_ID}.stuck": {
                "loop": True,
                "bones": {
                    "yaw_pivot": {"rotation": [0, yaw_expr, 0]},
                    "spear": {
                        "rotation": [
                            f"q.property('{NS}:embed_pitch') + (q.anim_time < 0.25 ? math.sin(q.anim_time * 3600.0) * (1.0 - q.anim_time / 0.25) * 5.0 : 0.0)",
                            0,
                            0,
                        ]
                    },
                },
            },
        },
    }


def build_crystal_projectile_anim_controller() -> dict:
    STUCK = f"q.property('{NS}:stuck')"
    return {
        "format_version": "1.10.0",
        "animation_controllers": {
            f"controller.animation.{PROJ_ID}.state": {
                "initial_state": "flying",
                "states": {
                    "flying": {
                        "animations": ["fly"],
                        "transitions": [{"stuck": STUCK}],
                    },
                    "stuck": {
                        "animations": ["stuck"],
                        "transitions": [{"flying": f"!{STUCK}"}],
                    },
                },
            }
        },
    }


def build_crystal_projectile_render_controller() -> dict:
    STUCK = f"q.property('{NS}:stuck')"
    return {
        "format_version": "1.10.0",
        "render_controllers": {
            f"controller.render.{PROJ_ID}": {
                "geometry": "Geometry.default",
                "materials": [{"*": "Material.default"}],
                "textures": ["Texture.default"],
                # Faint ominous dark-obsidian violet sheen (dimmer once planted in the ground)
                "overlay_color": {
                    "r": "0.32",
                    "g": "0.06",
                    "b": "0.52",
                    "a": f"{STUCK} ? (0.03 + 0.03 * math.sin(q.life_time * 180.0)) : (0.07 + 0.05 * math.sin(q.life_time * 540.0))",
                },
            }
        },
    }


def build_crystal_projectile_client_entity() -> dict:
    return {
        "format_version": "1.10.0",
        "minecraft:client_entity": {
            "description": {
                "identifier": PROJ_FULL,
                "materials": {"default": "entity_alphatest"},
                "textures": {"default": f"textures/entity/{PROJ_ID}"},
                "geometry": {"default": f"geometry.{PROJ_ID}"},
                "animations": {
                    "fly": f"animation.{PROJ_ID}.fly",
                    "stuck": f"animation.{PROJ_ID}.stuck",
                    "state_controller": f"controller.animation.{PROJ_ID}.state",
                },
                "scripts": {"animate": ["state_controller"]},
                "render_controllers": [f"controller.render.{PROJ_ID}"],
            }
        },
    }


# ---------------------------------------------------------------------------
# 3. Behavior Pack Definitions (Entity, Projectile, Item, Loot, Spawn, Script)
# ---------------------------------------------------------------------------
def build_crystal_projectile_server_entity() -> dict:
    return {
        "format_version": "1.21.40",
        "minecraft:entity": {
            "description": {
                "identifier": PROJ_FULL,
                "is_spawnable": False,
                "is_summonable": True,
                "is_experimental": False,
                "properties": {
                    f"{NS}:stuck": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:fly_yaw": {
                        "type": "float",
                        "default": 0.0,
                        "range": [-180.0, 180.0],
                        "client_sync": True,
                    },
                    f"{NS}:embed_pitch": {
                        "type": "float",
                        "default": 72.0,
                        "range": [-88.0, 88.0],
                        "client_sync": True,
                    },
                },
            },
            "component_groups": {
                f"{NS}:proj_flying": {
                    "minecraft:timer": {
                        "time": 12.0,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:proj_despawn"},
                    },
                },
                # Lingers embedded in the ground for 60 seconds (~1 minute) before disappearing
                f"{NS}:proj_stuck": {
                    "minecraft:timer": {
                        "time": 60.0,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:proj_despawn"},
                    },
                },
                f"{NS}:proj_dead": {
                    "minecraft:instant_despawn": {},
                },
            },
            "components": {
                "minecraft:type_family": {"family": ["projectile", "inanimate"]},
                "minecraft:collision_box": {"width": 0.35, "height": 0.35},
                "minecraft:projectile": {
                    "on_hit": {
                        "impact_damage": {
                            "damage": 11,
                            "knockback": True,
                            "semi_random_diff_damage": False,
                            "destroy_on_hit": False,
                        },
                        "mob_effect": {
                            "effect": "poison",
                            "durationeasy": 60,
                            "durationnormal": 80,
                            "durationhard": 100,
                            "amplifier": 0,
                        },
                        "stick_in_ground": {
                            "shake_time": 0.3,
                        },
                    },
                    "power": 3.0,
                    "gravity": 0.025,
                    "inertia": 1.0,
                    "liquid_inertia": 0.9,
                    "uncertainty_base": 1.5,
                    "multiple_targets": False,
                    "stop_on_hurt": True,
                    "should_bounce": False,
                    "hit_sound": "block.amethyst_cluster.break",
                    "hit_ground_sound": "item.trident.hit_ground",
                    "offset": [0, 0, 0],
                },
                # Disable duplicate mob gravity (0.08/tick^2) so only minecraft:projectile's gravity + inertia govern flight
                "minecraft:physics": {
                    "has_gravity": False,
                    "has_collision": True,
                },
                "minecraft:pushable": {
                    "is_pushable": False,
                    "is_pushable_by_piston": False,
                },
                "minecraft:conditional_bandwidth_optimization": {
                    "default_values": {
                        "max_optimized_distance": 80.0,
                        "max_dropped_ticks": 5,
                        "use_motion_prediction_hints": True,
                    }
                },
            },
            "events": {
                "minecraft:entity_spawned": {
                    "add": {"component_groups": [f"{NS}:proj_flying"]},
                    "set_property": {f"{NS}:stuck": False},
                },
                f"{NS}:embed_in_ground": {
                    "remove": {"component_groups": [f"{NS}:proj_flying"]},
                    "add": {"component_groups": [f"{NS}:proj_stuck"]},
                    "set_property": {f"{NS}:stuck": True},
                },
                f"{NS}:proj_despawn": {
                    "remove": {"component_groups": [f"{NS}:proj_flying", f"{NS}:proj_stuck"]},
                    "add": {"component_groups": [f"{NS}:proj_dead"]},
                    "queue_command": {
                        "command": [
                            "particle minecraft:mob_portal ~ ~0.25 ~",
                        ]
                    },
                },
            },
        },
    }


def build_server_entity() -> dict:
    no_damage = [{"cause": "all", "deals_damage": "no"}]
    not_own_kind = {
        "all_of": [
            {
                "any_of": [
                    {"test": "is_family", "subject": "other", "value": "player"},
                    {"test": "is_family", "subject": "other", "value": "mob"},
                ]
            },
            {
                "test": "is_family",
                "subject": "other",
                "operator": "!=",
                "value": "mutant_zombie",
            },
            {
                "test": "is_family",
                "subject": "other",
                "operator": "!=",
                "value": "inanimate",
            },
        ]
    }
    smashable_foliage = [
        "oak_leaves",
        "spruce_leaves",
        "birch_leaves",
        "jungle_leaves",
        "acacia_leaves",
        "dark_oak_leaves",
        "mangrove_leaves",
        "cherry_leaves",
        "azalea_leaves",
        "azalea_leaves_flowered",
        "bamboo",
        "vine",
        "wheat",
        "carrots",
        "potatoes",
        "beetroot",
        "melon_block",
        "pumpkin",
        "carved_pumpkin",
        "sweet_berry_bush",
        "short_grass",
        "tall_grass",
        "fern",
        "large_fern",
        "deadbush",
        "snow_layer",
        "web",
        "waterlily",
    ]

    return {
        "format_version": "1.21.40",
        "minecraft:entity": {
            "description": {
                "identifier": FULL,
                "spawn_category": "monster",
                "is_spawnable": True,
                "is_summonable": True,
                # All visual & state entity properties centralized in one place under infected:*
                "properties": {
                    f"{NS}:emerging": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:chasing": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:enraged": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:roaring": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:throwing": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:teleporting": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:slamming": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:vortexing": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:barraging": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:attack_variant": {
                        "type": "int",
                        "default": 1,
                        "range": [1, 2],
                        "client_sync": True,
                    },
                    f"{NS}:dying": {"type": "bool", "default": False, "client_sync": True},
                    f"{NS}:roar_ready": {"type": "bool", "default": True, "client_sync": False},
                    f"{NS}:in_melee_range": {"type": "bool", "default": False, "client_sync": False},
                    f"{NS}:persistent_locked": {"type": "bool", "default": False, "client_sync": False},
                },
            },
            "component_groups": {
                # --- Persistence Group Set (mutually exclusive) ---
                f"{NS}:despawnable": {
                    "minecraft:despawn": {"despawn_from_distance": {}},
                },
                f"{NS}:boss_persistent": {
                    "minecraft:persistent": {},
                },
                # --- Lifecycle Group Set (mutually exclusive) ---
                f"{NS}:emerging": {
                    "minecraft:movement": {"value": 0.0},
                    "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                    "minecraft:damage_sensor": {"triggers": no_damage},
                    "minecraft:timer": {
                        "time": 3.2,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:emerged"},
                    },
                },
                f"{NS}:alive": {
                    "minecraft:pushable": {"is_pushable": True, "is_pushable_by_piston": True},
                    # Smash foliage, vines, crops & light obstacles while moving (Ravager-style)
                    "minecraft:break_blocks": {"breakable_blocks": smashable_foliage},
                    "minecraft:damage_sensor": {
                        "triggers": [
                            {
                                "on_damage": {
                                    "filters": {"test": "has_damage", "value": "fatal"},
                                    "event": f"{NS}:start_dying",
                                },
                                "deals_damage": "no",
                            },
                            # Weakness: fire & lava burn through the crystalline infection (1.5x damage)
                            {
                                "cause": "fire",
                                "damage_multiplier": 1.5,
                                "deals_damage": "yes",
                            },
                            {
                                "cause": "fire_tick",
                                "damage_multiplier": 1.5,
                                "deals_damage": "yes",
                            },
                            {
                                "cause": "lava",
                                "damage_multiplier": 1.5,
                                "deals_damage": "yes",
                            },
                        ]
                    },
                    "minecraft:behavior.hurt_by_target": {
                        "priority": 1,
                        "entity_types": [
                            {
                                "filters": {
                                    "test": "is_family",
                                    "subject": "other",
                                    "operator": "!=",
                                    "value": "mutant_zombie",
                                },
                                "max_dist": 64,
                            }
                        ],
                    },
                    "minecraft:behavior.break_door": {"priority": 4},
                    "minecraft:behavior.nearest_attackable_target": {
                        "priority": 3,
                        "must_see": True,
                        "must_see_forget_duration": 5.0,
                        "reselect_targets": True,
                        "within_radius": 24,
                        "entity_types": [
                            {
                                "filters": not_own_kind,
                                "max_dist": 24,
                            }
                        ],
                    },
                    "minecraft:behavior.random_stroll": {"priority": 6, "speed_multiplier": 0.85},
                    "minecraft:behavior.look_at_player": {
                        "priority": 7,
                        "look_distance": 14,
                        "probability": 0.04,
                    },
                    "minecraft:behavior.random_look_around": {"priority": 8},
                    "minecraft:target_nearby_sensor": {
                        "inside_range": 12.1,
                        "outside_range": 12.5,
                        "must_see": True,
                        "on_inside_range": {"event": f"{NS}:enter_slam_range", "target": "self"},
                        "on_outside_range": {"event": f"{NS}:exit_slam_range", "target": "self"},
                    },
                    "minecraft:environment_sensor": {
                        "triggers": [
                            {
                                "filters": {
                                    "all_of": [
                                        {"test": "has_target", "value": True},
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:chasing",
                                            "value": False,
                                        },
                                    ]
                                },
                                "event": f"{NS}:chase_on",
                            },
                            {
                                "filters": {
                                    "all_of": [
                                        {"test": "has_target", "value": False},
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:chasing",
                                            "value": True,
                                        },
                                    ]
                                },
                                "event": f"{NS}:chase_off",
                            },
                            {
                                "filters": {
                                    "all_of": [
                                        {
                                            "test": "actor_health",
                                            "subject": "self",
                                            "operator": "<=",
                                            "value": 320,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:enraged",
                                            "value": False,
                                        },
                                    ]
                                },
                                "event": f"{NS}:enrage",
                            },
                            {
                                "filters": {
                                    "all_of": [
                                        {"test": "has_target", "value": True},
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:roaring",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:throwing",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:teleporting",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:vortexing",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:barraging",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:slamming",
                                            "value": False,
                                        },
                                        {
                                            "test": "bool_property",
                                            "domain": f"{NS}:roar_ready",
                                            "value": True,
                                        },
                                    ]
                                },
                                "event": f"{NS}:start_roar",
                            },
                        ]
                    },
                },
                f"{NS}:dying": {
                    "minecraft:movement": {"value": 0.0},
                    "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                    "minecraft:damage_sensor": {"triggers": no_damage},
                    "minecraft:timer": {
                        "time": 2.9,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:die"},
                    },
                },
                f"{NS}:cleanup": {
                    "minecraft:movement": {"value": 0.0},
                    "minecraft:pushable": {"is_pushable": False, "is_pushable_by_piston": False},
                    "minecraft:damage_sensor": {"triggers": no_damage},
                    "minecraft:timer": {
                        "time": 0.15,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:despawn"},
                    },
                },
                f"{NS}:dead": {
                    "minecraft:instant_despawn": {},
                },
                # --- Action & Movement Group Set (strictly ONE active during alive) ---
                f"{NS}:phase_normal": {
                    "minecraft:movement": {"value": 0.22},
                    "minecraft:attack": {
                        "damage": 13,
                        "effect_name": "poison",
                        "effect_duration": 6.0,
                    },
                    "minecraft:behavior.delayed_attack": {
                        "priority": 3,
                        "attack_duration": 1.35,
                        "hit_delay_pct": 0.444,
                        "speed_multiplier": 1.25,
                        "track_target": True,
                        "reach_multiplier": 1.8,
                        "on_attack": {"event": f"{NS}:on_melee_hit", "target": "self"},
                    },
                },
                f"{NS}:phase_enraged": {
                    "minecraft:movement": {"value": 0.28},
                    "minecraft:attack": {
                        "damage": 17,
                        "effect_name": "wither",
                        "effect_duration": 5.0,
                    },
                    "minecraft:behavior.delayed_attack": {
                        "priority": 3,
                        "attack_duration": 1.35,
                        "hit_delay_pct": 0.444,
                        "speed_multiplier": 1.38,
                        "track_target": True,
                        "reach_multiplier": 1.9,
                        "on_attack": {"event": f"{NS}:on_melee_hit", "target": "self"},
                    },
                },
                # Frozen in place during 2.70s full-body roar (cinematic + clear punish window)
                f"{NS}:roar_active": {
                    "minecraft:movement": {"value": 0.0},
                    "minecraft:timer": {
                        "time": 2.7,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:finish_roar"},
                    },
                },
                # Planted feet during 1.55s crystal throw (timed by scripts/main.js; no timer collision)
                f"{NS}:throw_active": {
                    "minecraft:movement": {"value": 0.0},
                },
                # Crouched/vanishing during 1.45s behind-target blink (timed by scripts/main.js)
                f"{NS}:teleport_active": {
                    "minecraft:movement": {"value": 0.0},
                },
                # --- Roar Cooldown Timer (mutually exclusive with roar_active) ---
                f"{NS}:roar_cooldown": {
                    "minecraft:timer": {
                        "time": 25.0,
                        "looping": False,
                        "time_down_event": {"event": f"{NS}:roar_ready_up"},
                    },
                },
                f"{NS}:slam_active": {"minecraft:movement": {"value": 0.0}},
                f"{NS}:vortex_active": {"minecraft:movement": {"value": 0.0}},
                f"{NS}:barrage_active": {"minecraft:movement": {"value": 0.0}},
            },
            "components": {
                "minecraft:type_family": {
                    "family": ["mutant_zombie", "zombie", "undead", "monster", "mob"]
                },
                "minecraft:health": {"value": 640, "max": 640},
                "minecraft:collision_box": {"width": 2.1, "height": 3.9},
                "minecraft:boss": {
                    "hud_range": 24,
                    "name": "Mutant Zombie",
                    "should_darken_sky": False,
                },
                "minecraft:movement.basic": {},
                "minecraft:navigation.walk": {
                    "can_path_over_water": True,
                    "avoid_damage_blocks": True,
                    "can_walk": True,
                    "can_break_doors": True,
                },
                "minecraft:annotation.break_door": {},
                "minecraft:jump.static": {},
                "minecraft:physics": {},
                "minecraft:knockback_resistance": {"value": 0.85},
                "minecraft:follow_range": {"value": 32, "max": 48},
                "minecraft:breathable": {
                    "total_supply": 15,
                    "suffocate_time": 0,
                    "breathes_water": True,
                },
                "minecraft:nameable": {},
                "minecraft:loot": {"table": f"loot_tables/entities/{ID}.json"},
                "minecraft:experience_reward": {
                    "on_death": "query.last_hit_by_player ? 45 : 0"
                },
                "minecraft:conditional_bandwidth_optimization": {},
                "minecraft:behavior.float": {"priority": 0},
            },
            "events": {
                "minecraft:entity_spawned": {
                    "add": {"component_groups": [f"{NS}:emerging", f"{NS}:despawnable"]},
                    "set_property": {
                        f"{NS}:emerging": True,
                        f"{NS}:chasing": False,
                        f"{NS}:enraged": False,
                        f"{NS}:roaring": False,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                        f"{NS}:slamming": False,
                        f"{NS}:vortexing": False,
                        f"{NS}:barraging": False,
                        f"{NS}:dying": False,
                        f"{NS}:roar_ready": True,
                        f"{NS}:in_melee_range": False,
                        f"{NS}:persistent_locked": False,
                    },
                    "queue_command": {
                        "command": [
                            "particle minecraft:knockback_roar_particle ~ ~0.2 ~",
                            "camerashake add @a[r=10] 0.18 0.8 positional",
                        ]
                    },
                },
                f"{NS}:emerged": {
                    "remove": {"component_groups": [f"{NS}:emerging"]},
                    "add": {"component_groups": [f"{NS}:alive", f"{NS}:phase_normal"]},
                    "set_property": {f"{NS}:emerging": False},
                },
                f"{NS}:lock_persistence": {
                    "remove": {"component_groups": [f"{NS}:despawnable"]},
                    "add": {"component_groups": [f"{NS}:boss_persistent"]},
                    "set_property": {f"{NS}:persistent_locked": True},
                },
                f"{NS}:chase_on": {
                    "sequence": [
                        {"set_property": {f"{NS}:chasing": True}},
                        {
                            "randomize": [
                                {"weight": 1, "set_property": {f"{NS}:attack_variant": 1}},
                                {"weight": 1, "set_property": {f"{NS}:attack_variant": 2}},
                            ]
                        },
                    ]
                },
                f"{NS}:chase_off": {
                    "set_property": {
                        f"{NS}:chasing": False,
                        f"{NS}:in_melee_range": False,
                    },
                },
                f"{NS}:start_roar": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:throw_active",
                            f"{NS}:teleport_active",
                            f"{NS}:roar_cooldown",
                            f"{NS}:slam_active",
                            f"{NS}:vortex_active",
                            f"{NS}:barrage_active",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:roar_active"]},
                    "set_property": {
                        f"{NS}:slamming": False,
                        f"{NS}:vortexing": False,
                        f"{NS}:barraging": False,
                        f"{NS}:roaring": True,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                        f"{NS}:roar_ready": False,
                    },
                    "queue_command": {
                        "command": [
                            "effect @e[family=mutant_zombie,r=18,rm=1] strength 10 0 true",
                            "effect @e[family=mutant_zombie,r=18,rm=1] speed 10 0 true",
                            "effect @a[r=12] weakness 6 0",
                            "effect @e[family=mob,family=!mutant_zombie,family=!inanimate,r=12,rm=1] weakness 6 0",
                            "particle minecraft:mob_portal ~ ~3.0 ~",
                            "camerashake add @a[r=14] 0.25 1.9 positional",
                        ]
                    },
                },
                f"{NS}:finish_roar": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:roar_active"]},
                            "add": {"component_groups": [f"{NS}:roar_cooldown"]},
                            "set_property": {f"{NS}:roaring": False},
                        },
                        {
                            "filters": {
                                "test": "bool_property",
                                "domain": f"{NS}:enraged",
                                "value": False,
                            },
                            "add": {"component_groups": [f"{NS}:phase_normal"]},
                        },
                        {
                            "filters": {
                                "test": "bool_property",
                                "domain": f"{NS}:enraged",
                                "value": True,
                            },
                            "add": {"component_groups": [f"{NS}:phase_enraged"]},
                        },
                    ]
                },
                f"{NS}:roar_ready_up": {
                    "remove": {"component_groups": [f"{NS}:roar_cooldown"]},
                    "set_property": {f"{NS}:roar_ready": True},
                },
                f"{NS}:start_throw": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:teleport_active",
                            f"{NS}:slam_active",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:throw_active"]},
                    "set_property": {
                        f"{NS}:slamming": False,
                        f"{NS}:throwing": True,
                        f"{NS}:teleporting": False,
                    },
                },
                f"{NS}:finish_throw": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:throw_active"]},
                            "set_property": {f"{NS}:throwing": False},
                        },
                        {
                            "filters": {
                                "all_of": [
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:roaring",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:teleporting",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:dying",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:enraged",
                                        "value": False,
                                    },
                                ]
                            },
                            "add": {"component_groups": [f"{NS}:phase_normal"]},
                        },
                        {
                            "filters": {
                                "all_of": [
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:roaring",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:teleporting",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:dying",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:enraged",
                                        "value": True,
                                    },
                                ]
                            },
                            "add": {"component_groups": [f"{NS}:phase_enraged"]},
                        },
                    ]
                },
                f"{NS}:start_teleport": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:throw_active",
                            f"{NS}:slam_active",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:teleport_active"]},
                    "set_property": {
                        f"{NS}:slamming": False,
                        f"{NS}:teleporting": True,
                        f"{NS}:throwing": False,
                    },
                },
                f"{NS}:finish_teleport": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:teleport_active"]},
                            "set_property": {f"{NS}:teleporting": False},
                        },
                        {
                            "filters": {
                                "all_of": [
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:roaring",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:throwing",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:barraging",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:dying",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:enraged",
                                        "value": False,
                                    },
                                ]
                            },
                            "add": {"component_groups": [f"{NS}:phase_normal"]},
                        },
                        {
                            "filters": {
                                "all_of": [
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:roaring",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:throwing",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:barraging",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:dying",
                                        "value": False,
                                    },
                                    {
                                        "test": "bool_property",
                                        "domain": f"{NS}:enraged",
                                        "value": True,
                                    },
                                ]
                            },
                            "add": {"component_groups": [f"{NS}:phase_enraged"]},
                        },
                    ]
                },
                f"{NS}:enter_slam_range": {"set_property": {f"{NS}:in_melee_range": True}},
                f"{NS}:exit_slam_range": {"set_property": {f"{NS}:in_melee_range": False}},
                f"{NS}:start_slam": {
                    "remove": {"component_groups": [f"{NS}:phase_normal", f"{NS}:phase_enraged", f"{NS}:vortex_active"]},
                    "add": {"component_groups": [f"{NS}:slam_active"]},
                    "set_property": {f"{NS}:slamming": True, f"{NS}:vortexing": False},
                },
                f"{NS}:finish_slam": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:slam_active"]},
                            "set_property": {f"{NS}:slamming": False},
                        },
                        *[
                            {
                                "filters": {"test": "bool_property", "domain": f"{NS}:enraged", "value": rage},
                                "add": {"component_groups": [f"{NS}:phase_{phase}"]},
                            }
                            for phase, rage in (("normal", False), ("enraged", True))
                        ],
                    ],
                },
                f"{NS}:start_vortex": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:throw_active",
                            f"{NS}:teleport_active",
                            f"{NS}:slam_active",
                            f"{NS}:barrage_active",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:vortex_active"]},
                    "set_property": {
                        f"{NS}:vortexing": True,
                        f"{NS}:barraging": False,
                        f"{NS}:slamming": False,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                    },
                },
                f"{NS}:finish_vortex": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:vortex_active"]},
                            "set_property": {f"{NS}:vortexing": False},
                        },
                        *[
                            {
                                "filters": {
                                    "all_of": [
                                        {"test": "bool_property", "domain": f"{NS}:roaring", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:throwing", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:teleporting", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:slamming", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:barraging", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:dying", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:enraged", "value": rage},
                                    ]
                                },
                                "add": {"component_groups": [f"{NS}:phase_{phase}"]},
                            }
                            for phase, rage in (("normal", False), ("enraged", True))
                        ],
                    ],
                },
                f"{NS}:start_barrage": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:throw_active",
                            f"{NS}:teleport_active",
                            f"{NS}:slam_active",
                            f"{NS}:vortex_active",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:barrage_active"]},
                    "set_property": {
                        f"{NS}:barraging": True,
                        f"{NS}:vortexing": False,
                        f"{NS}:slamming": False,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                    },
                },
                f"{NS}:finish_barrage": {
                    "sequence": [
                        {
                            "remove": {"component_groups": [f"{NS}:barrage_active"]},
                            "set_property": {f"{NS}:barraging": False},
                        },
                        *[
                            {
                                "filters": {
                                    "all_of": [
                                        {"test": "bool_property", "domain": f"{NS}:roaring", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:throwing", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:teleporting", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:slamming", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:vortexing", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:dying", "value": False},
                                        {"test": "bool_property", "domain": f"{NS}:enraged", "value": rage},
                                    ]
                                },
                                "add": {"component_groups": [f"{NS}:phase_{phase}"]},
                            }
                            for phase, rage in (("normal", False), ("enraged", True))
                        ],
                    ],
                },
                f"{NS}:on_melee_hit": {
                    # Variant-specific knockback (cleave knockback / uppercut launch) and non-repeating
                    # attack_variant rotation are handled in BP/scripts/main.js on this trigger so
                    # attack_variant stays locked to the striking swing during the hit tick.
                    "queue_command": {
                        "command": [
                            "particle minecraft:knockback_roar_particle ~ ~0.4 ~",
                            "camerashake add @a[r=8] 0.15 0.35 positional",
                        ]
                    },
                },
                f"{NS}:enrage": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:throw_active",
                            f"{NS}:teleport_active",
                            f"{NS}:slam_active",
                            f"{NS}:roar_active",
                            f"{NS}:roar_cooldown",
                            f"{NS}:despawnable",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:roar_active", f"{NS}:boss_persistent"]},
                    "set_property": {
                        f"{NS}:slamming": False,
                        f"{NS}:enraged": True,
                        f"{NS}:roaring": True,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                        f"{NS}:roar_ready": False,
                        f"{NS}:persistent_locked": True,
                    },
                    "queue_command": {
                        "command": [
                            "playsound mob.warden.roar @a ~ ~ ~ 1.2 0.8",
                            f"particle {NS}:enrage_burst ~ ~2.0 ~",
                            "particle minecraft:dragon_death_explosion_emitter ~ ~2.2 ~",
                            "effect @e[family=mutant_zombie,r=20,rm=1] strength 15 1 true",
                            "effect @e[family=mutant_zombie,r=20,rm=1] speed 15 0 true",
                            "effect @a[r=14] weakness 8 0",
                            "effect @e[family=mob,family=!mutant_zombie,family=!inanimate,r=14,rm=1] weakness 8 0",
                            "camerashake add @a[r=16] 0.4 2.1 positional",
                        ]
                    },
                },
                f"{NS}:start_dying": {
                    "remove": {
                        "component_groups": [
                            f"{NS}:alive",
                            f"{NS}:emerging",
                            f"{NS}:phase_normal",
                            f"{NS}:phase_enraged",
                            f"{NS}:roar_active",
                            f"{NS}:roar_cooldown",
                            f"{NS}:throw_active",
                            f"{NS}:teleport_active",
                            f"{NS}:slam_active",
                            f"{NS}:vortex_active",
                            f"{NS}:barrage_active",
                            f"{NS}:despawnable",
                            f"{NS}:boss_persistent",
                        ]
                    },
                    "add": {"component_groups": [f"{NS}:dying"]},
                    "set_property": {
                        f"{NS}:slamming": False,
                        f"{NS}:vortexing": False,
                        f"{NS}:barraging": False,
                        f"{NS}:dying": True,
                        f"{NS}:chasing": False,
                        f"{NS}:roaring": False,
                        f"{NS}:throwing": False,
                        f"{NS}:teleporting": False,
                        f"{NS}:emerging": False,
                    },
                },
                f"{NS}:die": {
                    "remove": {"component_groups": [f"{NS}:dying"]},
                    "add": {"component_groups": [f"{NS}:cleanup"]},
                    "queue_command": {
                        "command": [
                            f'loot spawn ~ ~0.5 ~ loot "entities/{ID}"',
                            "particle minecraft:large_explosion ~ ~1.5 ~",
                        ]
                        + ["summon xp_orb ~ ~0.5 ~"] * 8
                    },
                },
                f"{NS}:despawn": {
                    "remove": {"component_groups": [f"{NS}:cleanup"]},
                    "add": {"component_groups": [f"{NS}:dead"]},
                },
            },
        },
    }


def build_main_script() -> str:
    return f"""import {{ world, system, EntityDamageCause, GameMode }} from "@minecraft/server";

import {{ updateSlam, interruptSlam, isSlamDamage }} from "./slam.js";
import {{ updateVortex, cancelVortex, isVortexDamage }} from "./vortex.js";
import {{ updateBarrage, cancelBarrage }} from "./barrage.js";

const BOSS_ID = "{FULL}";
const PROJ_ID = "{PROJ_FULL}";
const DIMENSIONS = ["overworld", "nether", "the_end"];

// Cooldowns & active state keyed by entity ID
const throwCooldownUntil = new Map();
const teleportCooldownUntil = new Map();
const activeThrows = new Set();
const activeTeleports = new Set();
const activeProjectiles = new Map();
const splashedProjectiles = new Map();
const recentMeleeStrike = new Map();
const crystalSplashTargets = new Map();
const pendingMeleeHits = [];
let meleeFlushScheduled = false;

function isValidTarget(entity) {{
    try {{
        if (!entity || !entity.isValid()) return false;
        if (entity.typeId === BOSS_ID || entity.typeId === PROJ_ID) return false;
        if (entity.typeId === "minecraft:player") {{
            const gm = entity.getGameMode?.();
            if (gm === GameMode.creative || gm === GameMode.spectator) return false;
            return true;
        }}
        const tf = entity.getComponent("minecraft:type_family");
        if (!tf) return false;
        if (tf.hasTypeFamily("mutant_zombie") || tf.hasTypeFamily("inanimate")) return false;
        return tf.hasTypeFamily("mob");
    }} catch {{
        return false;
    }}
}}

function safeKnockback(entity, dx, dz, horiz, vert, impulseHorizScale = 0.28, impulseVertScale = 0.92, clearFirst = true) {{
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    // Players cannot use applyImpulse() in Bedrock; use applyKnockback().
    // Non-player mobs (including 100% knockback-resistant Iron Golems, Wardens, Ravagers)
    // use clearVelocity() + applyImpulse() so boss hits always launch them cleanly.
    if (entity.typeId !== "minecraft:player" && typeof entity.applyImpulse === "function") {{
        try {{
            if (clearFirst && typeof entity.clearVelocity === "function") {{
                entity.clearVelocity();
            }}
            entity.applyImpulse({{
                x: nx * horiz * impulseHorizScale,
                y: vert * impulseVertScale,
                z: nz * horiz * impulseHorizScale,
            }});
            return;
        }} catch {{
            // Fall through to applyKnockback if entity rejects applyImpulse
        }}
    }}
    try {{
        entity.applyKnockback(nx, nz, horiz, vert);
    }} catch {{
        try {{
            entity.applyKnockback({{ x: nx * horiz, z: nz * horiz }}, vert);
        }} catch {{
            // Ignore entities that cannot receive knockback
        }}
    }}
}}

function faceTarget(boss, targetLoc) {{
    try {{
        const loc = boss.location;
        const dx = targetLoc.x - loc.x;
        const dz = targetLoc.z - loc.z;
        const yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
        boss.setRotation({{ x: 0, y: yaw }});
    }} catch {{
        // Ignore if entity became invalid
    }}
}}

function hasClearThrowLine(dim, origin, targetPos) {{
    const dx = targetPos.x - origin.x;
    const dy = targetPos.y - origin.y;
    const dz = targetPos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1.2) return true;
    const dir = {{ x: dx / dist, y: dy / dist, z: dz / dist }};
    try {{
        const hit = dim.getBlockFromRay(origin, dir, {{
            maxDistance: Math.max(1, dist - 1.0),
            includePassableBlocks: false,
            includeLiquidBlocks: false,
        }});
        return !hit;
    }} catch {{
        return true;
    }}
}}

function findThrowTarget(boss) {{
    const dim = boss.dimension;
    const bLoc = boss.location;
    const eyeOrigin = {{ x: bLoc.x, y: bLoc.y + 3.1, z: bLoc.z }};

    let candidates;
    try {{
        candidates = dim.getEntities({{
            location: bLoc,
            maxDistance: 22,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        }});
    }} catch {{
        return null;
    }}

    let bestTarget = null;
    let bestScore = Infinity;

    for (const e of candidates) {{
        if (!isValidTarget(e)) continue;
        const tLoc = e.location;
        const dx = tLoc.x - bLoc.x;
        const dy = tLoc.y - bLoc.y;
        const dz = tLoc.z - bLoc.z;
        const horiz = Math.hypot(dx, dz);
        const dist = Math.hypot(dx, dy, dz);

        // Trigger on pillared/elevated targets (anti-tower) OR mid/long-range targets outside slam range
        const isTowering = dy >= 2.2 && dist <= 19;
        const isRanged = horiz >= 7.0 && dist <= 22;
        if (!isTowering && !isRanged) continue;

        const aimPos = {{ x: tLoc.x, y: tLoc.y + 1.15, z: tLoc.z }};
        if (!hasClearThrowLine(dim, eyeOrigin, aimPos)) continue;

        // Prioritize players and towering targets
        let score = dist;
        if (e.typeId === "minecraft:player") score -= 6;
        if (isTowering) score -= 5;
        if (score < bestScore) {{
            bestScore = score;
            bestTarget = e;
        }}
    }}
    return bestTarget;
}}

function startCrystalThrow(boss, initialTarget, tick) {{
    const bossId = boss.id;
    const enraged = Boolean(boss.getProperty("{NS}:enraged"));
    const cooldownTicks = enraged ? 70 : 110; // 3.5s enraged, 5.5s normal

    activeThrows.add(bossId);
    throwCooldownUntil.set(bossId, tick + cooldownTicks);

    faceTarget(boss, initialTarget.location);
    try {{
        boss.triggerEvent("{NS}:start_throw");
    }} catch {{
        activeThrows.delete(bossId);
        return;
    }}

    // Keep tracking target during step-back and coil hold (0.40s & 0.65s)
    system.runTimeout(() => {{
        try {{
            if (!boss.isValid() || !boss.getProperty("{NS}:throwing")) return;
            if (initialTarget.isValid()) faceTarget(boss, initialTarget.location);
        }} catch {{}}
    }}, 8);
    system.runTimeout(() => {{
        try {{
            if (!boss.isValid() || !boss.getProperty("{NS}:throwing")) return;
            if (initialTarget.isValid()) faceTarget(boss, initialTarget.location);
        }} catch {{}}
    }}, 13);

    // Release frame at t = 0.82s (16 ticks) synced to animation.mutant_zombie.throw
    system.runTimeout(() => {{
        try {{
            if (!boss.isValid()) return;
            if (boss.getProperty("{NS}:dying") || boss.getProperty("{NS}:roaring")) return;
            if (!boss.getProperty("{NS}:throwing")) return;

            const target = initialTarget.isValid() ? initialTarget : findThrowTarget(boss);
            if (!target || !target.isValid()) return;

            const dim = boss.dimension;
            const bLoc = boss.location;
            const tLoc = target.location;
            faceTarget(boss, tLoc);

            const dx0 = tLoc.x - bLoc.x;
            const dz0 = tLoc.z - bLoc.z;
            const horizLen = Math.hypot(dx0, dz0) || 1;
            const fwdX = dx0 / horizLen;
            const fwdZ = dz0 / horizLen;
            // Right-hand side perpendicular vector
            const rightX = -fwdZ;
            const rightZ = fwdX;

            // Spawn crystal out of the Mutant Zombie's right throwing hand
            let spawnLoc = {{
                x: bLoc.x + fwdX * 1.25 + rightX * 0.55,
                y: bLoc.y + 3.15,
                z: bLoc.z + fwdZ * 1.25 + rightZ * 0.55,
            }};
            try {{
                const blk = dim.getBlock(spawnLoc);
                if (blk && !blk.isAir) {{
                    spawnLoc = {{ x: bLoc.x, y: bLoc.y + 3.2, z: bLoc.z }};
                }}
            }} catch {{}}

            const aimY = tLoc.y + 1.25;
            const dx = tLoc.x - spawnLoc.x;
            const dy = aimY - spawnLoc.y;
            const dz = tLoc.z - spawnLoc.z;
            const dist = Math.hypot(dx, dy, dz);

            const speed = enraged ? 2.25 : 1.85;
            const flightTicks = Math.max(4, Math.min(30, dist / speed));
            const gravity = 0.028;
            const velocity = {{
                x: dx / flightTicks,
                y: Math.max(-1.1, Math.min(1.85, dy / flightTicks + 0.5 * gravity * flightTicks)),
                z: dz / flightTicks,
            }};

            const flyYaw = (-Math.atan2(velocity.x, velocity.z) * 180) / Math.PI;
            const proj = dim.spawnEntity(PROJ_ID, spawnLoc);
            try {{
                proj.setRotation({{ x: 0, y: flyYaw }});
                proj.setProperty("{NS}:fly_yaw", Math.max(-180, Math.min(180, flyYaw)));
            }} catch {{}}
            const projComp = proj.getComponent("minecraft:projectile");
            if (projComp) {{
                try {{
                    projComp.owner = boss;
                }} catch {{}}
                projComp.shoot(velocity, {{ uncertainty: 0.06 }});
            }}

            activeProjectiles.set(proj.id, {{
                ownerId: bossId,
                enraged,
                expiresTick: system.currentTick + 140,
            }});

            try {{
                dim.playSound("block.amethyst_cluster.break", spawnLoc, {{ volume: 1.1, pitch: 0.65 }});
                dim.playSound("mob.irongolem.throw", spawnLoc, {{ volume: 1.0, pitch: 0.75 }});
                dim.spawnParticle("minecraft:mob_portal", spawnLoc);
            }} catch {{}}
        }} catch {{
            // Entity removed or chunk unloaded
        }}
    }}, 16);

    // Finish animation at t = 1.55s (31 ticks)
    system.runTimeout(() => {{
        activeThrows.delete(bossId);
        try {{
            if (!boss.isValid()) return;
            if (boss.getProperty("{NS}:throwing")) {{
                boss.triggerEvent("{NS}:finish_throw");
            }}
        }} catch {{}}
    }}, 31);
}}

function handleCrystalImpact(dim, hitLoc, projId, directHitEntityId) {{
    if (projId && splashedProjectiles.has(projId)) return;
    if (projId) splashedProjectiles.set(projId, system.currentTick + 1400);

    const meta = activeProjectiles.get(projId);
    if (meta) activeProjectiles.delete(projId);

    try {{
        dim.playSound("item.trident.hit_ground", hitLoc, {{ volume: 1.1, pitch: 0.72 }});
        dim.playSound("block.amethyst_cluster.break", hitLoc, {{ volume: 1.0, pitch: 0.55 }});
        dim.spawnParticle("minecraft:dust_plume", {{ x: hitLoc.x, y: hitLoc.y + 0.15, z: hitLoc.z }});
        dim.spawnParticle("{NS}:slam_fist_impact", {{ x: hitLoc.x, y: hitLoc.y + 0.15, z: hitLoc.z }});
        dim.spawnParticle("minecraft:mob_portal", {{ x: hitLoc.x, y: hitLoc.y + 0.3, z: hitLoc.z }});
    }} catch {{}}

    let owner = null;
    if (meta?.ownerId) {{
        try {{
            owner = world.getEntity(meta.ownerId);
        }} catch {{}}
    }}

    let nearby;
    try {{
        nearby = dim.getEntities({{
            location: hitLoc,
            maxDistance: 3.0,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        }});
    }} catch {{
        return;
    }}

    const splashDmg = meta?.enraged ? 7 : 5;
    const pushQueue = [];
    for (const e of nearby) {{
        if (!isValidTarget(e)) continue;
        const eLoc = e.location;
        const dx = eLoc.x - hitLoc.x;
        const dz = eLoc.z - hitLoc.z;

        try {{
            e.addEffect(meta?.enraged ? "wither" : "poison", 70, {{ amplifier: 0, showParticles: true }});
        }} catch {{}}

        // Apply splash chip damage to nearby targets (avoid double-hitting the direct impact target)
        if (e.id !== directHitEntityId) {{
            try {{
                crystalSplashTargets.set(e.id, system.currentTick);
                const dmgOpts =
                    owner && owner.isValid()
                        ? {{ cause: EntityDamageCause.entityAttack, damagingEntity: owner }}
                        : {{ cause: EntityDamageCause.magic }};
                e.applyDamage(splashDmg, dmgOpts);
            }} catch {{}}
        }}

        // Queue knockback 1 tick after hit/splash damage so vanilla attack knockback never overwrites it
        pushQueue.push({{ target: e, dx, dz }});
    }}
    if (pushQueue.length > 0) {{
        system.run(() => {{
            for (const item of pushQueue) {{
                try {{
                    if (!item.target.isValid()) continue;
                    safeKnockback(item.target, item.dx, item.dz, 2.6, 0.65, 0.36, 0.98, true);
                }} catch {{}}
            }}
        }});
    }}
}}

function spawnRiftBurst(dim, loc, height = 2.0) {{
    try {{
        dim.spawnParticle("minecraft:mob_portal", {{ x: loc.x, y: loc.y + 0.5, z: loc.z }});
        dim.spawnParticle("minecraft:mob_portal", {{ x: loc.x, y: loc.y + height * 0.65, z: loc.z }});
        dim.spawnParticle("minecraft:dragon_breath_trail", {{ x: loc.x, y: loc.y + height * 0.5, z: loc.z }});
    }} catch {{}}
}}

function isSpotClearForBoss(dim, bx, by, bz) {{
    try {{
        const ground = dim.getBlock({{ x: bx, y: by - 1, z: bz }});
        if (!ground || ground.isAir || ground.isLiquid) return false;

        // Check full 4-block vertical headroom across center + corners matching 2.1x3.9 collider
        const offsets = [
            [0, 0],
            [0.85, 0],
            [-0.85, 0],
            [0, 0.85],
            [0, -0.85],
        ];
        for (let dy = 0; dy < 4; dy++) {{
            for (const [ox, oz] of offsets) {{
                const blk = dim.getBlock({{
                    x: Math.floor(bx + 0.5 + ox),
                    y: by + dy,
                    z: Math.floor(bz + 0.5 + oz),
                }});
                if (!blk) return false;
                if (!blk.isAir) return false;
            }}
        }}
        return true;
    }} catch {{
        return false;
    }}
}}

function findBehindTargetSpot(dim, boss, target) {{
    const tLoc = target.location;
    let fwdX = 0;
    let fwdZ = 1;
    try {{
        const vd = target.getViewDirection();
        const len = Math.hypot(vd.x, vd.z);
        if (len > 0.05) {{
            fwdX = vd.x / len;
            fwdZ = vd.z / len;
        }} else {{
            const dx = tLoc.x - boss.location.x;
            const dz = tLoc.z - boss.location.z;
            const dLen = Math.hypot(dx, dz) || 1;
            fwdX = dx / dLen;
            fwdZ = dz / dLen;
        }}
    }} catch {{}}

    // Strictly behind target first, then narrow flanking arcs if a wall blocks straight behind
    const behindX = -fwdX;
    const behindZ = -fwdZ;
    const anglesDeg = [0, 25, -25, 55, -55, 90, -90];
    const distances = [3.2, 4.2, 2.5];
    const yOffsets = [0, 1, -1, 2, -2];
    const baseY = Math.floor(tLoc.y);

    for (const deg of anglesDeg) {{
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dirX = behindX * cos - behindZ * sin;
        const dirZ = behindX * sin + behindZ * cos;

        for (const dist of distances) {{
            const bx = Math.floor(tLoc.x + dirX * dist);
            const bz = Math.floor(tLoc.z + dirZ * dist);
            for (const dy of yOffsets) {{
                const by = baseY + dy;
                if (isSpotClearForBoss(dim, bx, by, bz)) {{
                    return {{ x: bx + 0.5, y: by, z: bz + 0.5 }};
                }}
            }}
        }}
    }}
    return null;
}}

function findTeleportCandidate(boss) {{
    const dim = boss.dimension;
    const bLoc = boss.location;
    const enraged = Boolean(boss.getProperty("{NS}:enraged"));
    const minDist = enraged ? 6.5 : 9.0;

    let candidates;
    try {{
        candidates = dim.getEntities({{
            location: bLoc,
            maxDistance: 24,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        }});
    }} catch {{
        return null;
    }}

    let best = null;
    let bestScore = Infinity;

    for (const e of candidates) {{
        if (!isValidTarget(e)) continue;
        const tLoc = e.location;
        const dx = tLoc.x - bLoc.x;
        const dy = tLoc.y - bLoc.y;
        const dz = tLoc.z - bLoc.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < minDist || dist > 24) continue;
        // Skip targets high up on narrow 1x1 towers (Crystal Throw handles those)
        if (dy >= 4.0) continue;

        const spot = findBehindTargetSpot(dim, boss, e);
        if (!spot) continue;

        let score = dist;
        if (e.typeId === "minecraft:player") score -= 8;
        if (score < bestScore) {{
            bestScore = score;
            best = {{ target: e, spot }};
        }}
    }}
    return best;
}}

function startBehindTeleport(boss, target, initialSpot, tick) {{
    const bossId = boss.id;
    const enraged = Boolean(boss.getProperty("{NS}:enraged"));
    const cooldownTicks = enraged ? 160 : 300; // 8s enraged, 15s normal

    activeTeleports.add(bossId);
    teleportCooldownUntil.set(bossId, tick + cooldownTicks);
    // Short breather so it doesn't immediately throw right after blinking
    throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 60));

    const dim = boss.dimension;
    faceTarget(boss, target.location);
    try {{
        boss.triggerEvent("{NS}:start_teleport");
    }} catch {{
        activeTeleports.delete(bossId);
        return;
    }}

    // Departure crouch/vanish rift effects
    try {{
        spawnRiftBurst(dim, boss.location, 3.0);
        dim.playSound("mob.endermen.portal", boss.location, {{ volume: 1.2, pitch: 0.6 }});
    }} catch {{}}

    let warningSpot = initialSpot;

    // t = 0.35s (7 ticks): warning swirl & portal hiss behind target before implode (0.56s)
    system.runTimeout(() => {{
        try {{
            if (!boss.isValid() || !boss.getProperty("{NS}:teleporting")) return;
            if (target.isValid()) {{
                const fresh = findBehindTargetSpot(dim, boss, target);
                if (fresh) warningSpot = fresh;
            }}
            if (warningSpot) {{
                spawnRiftBurst(dim, warningSpot, 2.6);
                dim.playSound("mob.endermen.portal", warningSpot, {{ volume: 0.75, pitch: 1.15 }});
            }}
        }} catch {{}}
    }}, 7);

    // t = 0.75s (15 ticks): exact vanished midpoint (0.68-0.80s) of animation.mutant_zombie.teleport
    system.runTimeout(() => {{
        try {{
            if (!boss.isValid()) return;
            if (boss.getProperty("{NS}:dying") || boss.getProperty("{NS}:roaring")) return;
            if (!boss.getProperty("{NS}:teleporting")) return;

            const departLoc = boss.location;
            let dest = warningSpot;
            if (target.isValid()) {{
                const fresh = findBehindTargetSpot(dim, boss, target);
                if (fresh) dest = fresh;
            }}
            if (!dest) return;

            spawnRiftBurst(dim, departLoc, 2.8);
            const moved = boss.tryTeleport(dest, {{
                checkForBlocks: true,
                keepVelocity: false,
            }});

            if (moved) {{
                if (target.isValid()) faceTarget(boss, target.location);
                spawnRiftBurst(dim, dest, 3.2);
                dim.playSound("mob.endermen.portal", dest, {{ volume: 1.4, pitch: 0.55 }});
                dim.playSound("block.amethyst_block.chime", dest, {{ volume: 1.0, pitch: 0.55 }});
                try {{
                    boss.runCommandAsync("camerashake add @a[r=10] 0.22 0.45 positional");
                }} catch {{}}
            }}
        }} catch {{
            // Ignore unloaded chunk or invalid entity
        }}
    }}, 15);

    // t = 1.45s (29 ticks): finish teleport animation and resume combat
    system.runTimeout(() => {{
        activeTeleports.delete(bossId);
        try {{
            if (!boss.isValid()) return;
            if (boss.getProperty("{NS}:teleporting")) {{
                boss.triggerEvent("{NS}:finish_teleport");
            }}
        }} catch {{}}
    }}, 29);
}}

const barrageHelpers = {{
    faceTarget,
    isSpotClearForBoss,
    hasClearThrowLine,
    spawnRiftBurst,
    registerProjectile(projId, ownerId, enraged) {{
        activeProjectiles.set(projId, {{
            ownerId,
            enraged,
            expiresTick: system.currentTick + 140,
        }});
    }},
    onBarrageStarted(bossId, tick) {{
        teleportCooldownUntil.set(bossId, Math.max(teleportCooldownUntil.get(bossId) ?? 0, tick + 150));
        throwCooldownUntil.set(bossId, Math.max(throwCooldownUntil.get(bossId) ?? 0, tick + 120));
    }},
}};

// 1. Periodic scanner: retreat-teleport barrage + vortex + slam + behind-target teleport + crystal throw + recovery
system.runInterval(() => {{
    const tick = system.currentTick;

    // Prune expired projectile & transient melee records
    for (const [id, meta] of activeProjectiles) {{
        if (tick > meta.expiresTick) activeProjectiles.delete(id);
    }}
    for (const [id, exp] of splashedProjectiles) {{
        if (tick > exp) splashedProjectiles.delete(id);
    }}
    for (const [id, strike] of recentMeleeStrike) {{
        if (tick - strike.tick > 10) recentMeleeStrike.delete(id);
    }}
    for (const [id, splashTick] of crystalSplashTargets) {{
        if (tick - splashTick > 10) crystalSplashTargets.delete(id);
    }}

    for (const dimName of DIMENSIONS) {{
        let dim;
        try {{
            dim = world.getDimension(dimName);
        }} catch {{
            continue;
        }}
        let bosses;
        try {{
            bosses = dim.getEntities({{ type: BOSS_ID }});
        }} catch {{
            continue;
        }}

        for (const boss of bosses) {{
            try {{
                if (!boss.isValid()) continue;
                if (boss.getProperty("{NS}:dying") || boss.getProperty("{NS}:emerging")) continue;

                if (updateBarrage(boss, tick, barrageHelpers)) continue;
                if (updateVortex(boss, tick)) continue;
                if (updateSlam(boss, tick)) continue;

                // Safety recovery if world reloaded mid-throw or mid-teleport
                if (boss.getProperty("{NS}:throwing")) {{
                    if (!activeThrows.has(boss.id)) {{
                        boss.triggerEvent("{NS}:finish_throw");
                    }}
                    continue;
                }}
                if (boss.getProperty("{NS}:teleporting")) {{
                    if (!activeTeleports.has(boss.id)) {{
                        boss.triggerEvent("{NS}:finish_teleport");
                    }}
                    continue;
                }}

                if (boss.getProperty("{NS}:roaring")) continue;
                if (!boss.getProperty("{NS}:chasing")) continue;
                if (activeThrows.has(boss.id) || activeTeleports.has(boss.id)) continue;

                // Try Enderman-style blink behind target when off cooldown
                const nextTp = teleportCooldownUntil.get(boss.id) ?? 0;
                if (tick >= nextTp) {{
                    const tpCandidate = findTeleportCandidate(boss);
                    if (tpCandidate) {{
                        startBehindTeleport(boss, tpCandidate.target, tpCandidate.spot, tick);
                        continue;
                    }}
                }}

                // Otherwise try anti-tower / ranged crystal throw
                const nextThrow = throwCooldownUntil.get(boss.id) ?? 0;
                if (tick < nextThrow) continue;

                const target = findThrowTarget(boss);
                if (target) {{
                    startCrystalThrow(boss, target, tick);
                }}
            }} catch {{
                // Skip invalid entity
            }}
        }}
    }}
}}, 10);

// 2. Obsidian spike projectile impact splash + embed in ground for 60s
world.afterEvents.projectileHitBlock.subscribe((ev) => {{
    const proj = ev.projectile;
    const projId = proj?.id;
    let isCrystal = activeProjectiles.has(projId);
    if (!isCrystal) {{
        try {{
            isCrystal = proj?.typeId === PROJ_ID;
        }} catch {{}}
    }}
    if (!isCrystal) return;

    handleCrystalImpact(ev.dimension, ev.location, projId, null);

    try {{
        if (!proj || !proj.isValid() || proj.getProperty("{NS}:stuck")) return;
        const hv = ev.hitVector;
        // Positive pitch in Bedrock bone space tilts the -Z spear tip DOWN into the ground
        let rawPitch = 72;
        if (hv) {{
            const horiz = Math.hypot(hv.x ?? 0, hv.z ?? 0);
            rawPitch = (Math.atan2(-(hv.y ?? -1), horiz) * 180) / Math.PI;
            if (horiz > 0.05) {{
                const hitYaw = (-Math.atan2(hv.x, hv.z) * 180) / Math.PI;
                proj.setProperty("{NS}:fly_yaw", Math.max(-180, Math.min(180, hitYaw)));
            }}
        }}
        let face = null;
        try {{
            face = ev.getBlockHit?.()?.face ?? null;
        }} catch {{}}

        let embedPitch = rawPitch;
        if (face === "Up" || (!face && rawPitch >= 0)) {{
            // Floor hit: stab point-first steeply into the ground (like a planted spear)
            embedPitch = Math.max(58, Math.min(86, rawPitch));
        }} else if (face === "Down") {{
            // Ceiling hit: stab point-first upward into the ceiling
            embedPitch = Math.max(-86, Math.min(-58, rawPitch));
        }} else {{
            // Wall hit: bury point-first straight into the wall along its flight pitch
            embedPitch = Math.max(-35, Math.min(35, rawPitch));
        }}

        proj.setProperty("{NS}:embed_pitch", embedPitch);
        proj.triggerEvent("{NS}:embed_in_ground");
    }} catch {{
        // Ignore if projectile already removed
    }}
}});

world.afterEvents.projectileHitEntity.subscribe((ev) => {{
    const projId = ev.projectile?.id;
    let isCrystal = activeProjectiles.has(projId);
    if (!isCrystal) {{
        try {{
            isCrystal = ev.projectile?.typeId === PROJ_ID;
        }} catch {{}}
    }}
    if (!isCrystal) return;
    const hitEntity = ev.getEntityHit?.()?.entity;
    handleCrystalImpact(ev.dimension, ev.location, projId, hitEntity?.id ?? null);
}});

// 3. Berserker "feeding" momentum: killing any mob heals + surges speed & strength
world.afterEvents.entityDie.subscribe((ev) => {{
    try {{
        const killer = ev.damageSource?.damagingEntity;
        if (!killer || !killer.isValid() || killer.typeId !== BOSS_ID) return;
        if (killer.getProperty("{NS}:dying")) return;

        const health = killer.getComponent("minecraft:health");
        if (health) {{
            const healed = Math.min(health.effectiveMax, health.currentValue + 32);
            health.setCurrentValue(healed);
        }}

        killer.addEffect("speed", 120, {{ amplifier: 0, showParticles: false }});
        killer.addEffect("strength", 120, {{ amplifier: 0, showParticles: false }});

        const kLoc = killer.location;
        const dim = killer.dimension;
        dim.spawnParticle("minecraft:mob_portal", {{ x: kLoc.x, y: kLoc.y + 2.4, z: kLoc.z }});
        dim.spawnParticle("minecraft:dragon_breath_trail", {{ x: kLoc.x, y: kLoc.y + 1.8, z: kLoc.z }});
        dim.playSound("block.amethyst_block.chime", kLoc, {{ volume: 1.2, pitch: 0.55 }});

        const deadLoc = ev.deadEntity?.location;
        if (deadLoc) {{
            dim.spawnParticle("minecraft:mob_portal", {{ x: deadLoc.x, y: deadLoc.y + 0.8, z: deadLoc.z }});
        }}
    }} catch {{
        // Ignore cleanup races
    }}
}});

function flushPendingMeleeHits() {{
    meleeFlushScheduled = false;
    while (pendingMeleeHits.length > 0) {{
        const hit = pendingMeleeHits.shift();
        try {{
            const {{ boss, target, tick }} = hit;
            if (!boss || !boss.isValid() || !target || !target.isValid()) continue;

            const strike = recentMeleeStrike.get(boss.id);
            if (!strike || Math.abs(strike.tick - tick) > 1) continue;

            // 1 = cleave, 2 = uppercut
            if (strike.variant !== 1 && strike.variant !== 2) continue;

            const bLoc = boss.location;
            const tLoc = target.location;
            let dx = tLoc.x - bLoc.x;
            let dz = tLoc.z - bLoc.z;
            if (Math.hypot(dx, dz) < 0.01) {{
                try {{
                    const vd = boss.getViewDirection();
                    dx = vd.x;
                    dz = vd.z;
                }} catch {{
                    dx = 0;
                    dz = 1;
                }}
            }}

            const dim = target.dimension;
            if (strike.variant === 1) {{
                // Cleave haymaker: massive horizontal knockback sending targets (even Iron Golems) sailing back
                safeKnockback(target, dx, dz, strike.enraged ? 5.8 : 4.5, strike.enraged ? 0.72 : 0.62, 0.34, 0.98, true);
                try {{
                    dim.spawnParticle("minecraft:knockback_roar_particle", {{
                        x: tLoc.x,
                        y: tLoc.y + 1.0,
                        z: tLoc.z,
                    }});
                }} catch {{}}
            }} else if (strike.variant === 2) {{
                // Rising uppercut: catapults the opponent (even Iron Golems) way up into the sky
                safeKnockback(target, dx, dz, strike.enraged ? 1.3 : 1.0, strike.enraged ? 2.0 : 1.65, 0.38, 1.0, true);
                try {{
                    dim.spawnParticle("minecraft:knockback_roar_particle", {{
                        x: tLoc.x,
                        y: tLoc.y + 0.3,
                        z: tLoc.z,
                    }});
                    dim.spawnParticle("minecraft:mob_portal", {{
                        x: tLoc.x,
                        y: tLoc.y + 0.5,
                        z: tLoc.z,
                    }});
                }} catch {{}}
            }}
        }} catch {{
            // Ignore entities removed between ticks
        }}
    }}
}}

// 4. Track exact melee variant on strike & rotate non-repeating to next variant after impact settles
world.afterEvents.dataDrivenEntityTrigger.subscribe((ev) => {{
    try {{
        const boss = ev.entity;
        if (!boss || !boss.isValid() || boss.typeId !== BOSS_ID) return;
        if (ev.eventId === "{NS}:start_dying") {{
            cancelVortex(boss);
            cancelBarrage(boss);
            return;
        }}
        if (ev.eventId !== "{NS}:on_melee_hit") return;

        const currentVariant = Number(boss.getProperty("{NS}:attack_variant") ?? 0);
        const enraged = Boolean(boss.getProperty("{NS}:enraged"));
        recentMeleeStrike.set(boss.id, {{
            tick: system.currentTick,
            variant: currentVariant,
            enraged,
        }});

        // Rotate to the other melee animation after the hit tick settles (never repeats twice)
        system.runTimeout(() => {{
            try {{
                if (!boss.isValid() || boss.getProperty("{NS}:dying")) return;
                const nextVariant = currentVariant === 1 ? 2 : 1;
                boss.setProperty("{NS}:attack_variant", nextVariant);
            }} catch {{}}
        }}, 2);
    }} catch {{
        // Ignore invalid entity
    }}
}});

// 5. Persistence lock (when player hits boss) + Cleave knockback / Uppercut sky-launch (when boss hits target)
world.afterEvents.entityHurt.subscribe((ev) => {{
    try {{
        const hurt = ev.hurtEntity;
        if (!hurt || !hurt.isValid()) return;
        const attacker = ev.damageSource?.damagingEntity;

        // Mid-fight persistence lock: once a player damages the boss, it will never despawn
        if (hurt.typeId === BOSS_ID) {{
            interruptSlam(hurt);
            if (!hurt.getProperty("{NS}:dying") && !hurt.getProperty("{NS}:persistent_locked")) {{
                if (attacker && attacker.typeId === "minecraft:player") {{
                    hurt.triggerEvent("{NS}:lock_persistence");
                }}
            }}
            return;
        }}

        // Variant-specific melee launch effects (excludes projectiles & crystal splash)
        if (!attacker || !attacker.isValid() || attacker.typeId !== BOSS_ID) return;
        if (ev.damageSource?.cause !== EntityDamageCause.entityAttack) return;
        if (ev.damageSource?.damagingProjectile) return;

        const tick = system.currentTick;
        if (
            isSlamDamage(attacker, hurt, tick) ||
            isVortexDamage(attacker, hurt, tick) ||
            crystalSplashTargets.get(hurt.id) === tick
        ) {{
            return;
        }}

        pendingMeleeHits.push({{ boss: attacker, target: hurt, tick }});
        if (!meleeFlushScheduled) {{
            meleeFlushScheduled = true;
            system.run(flushPendingMeleeHits);
        }}
    }} catch {{
        // Ignore invalid entity
    }}
}});
"""


def build_infected_shard_item() -> dict:
    return {
        "format_version": "1.21.40",
        "minecraft:item": {
            "description": {
                "identifier": SHARD_ID,
                "menu_category": {
                    "category": "items",
                },
            },
            "components": {
                "minecraft:max_stack_size": 64,
                "minecraft:icon": {"textures": {"default": "infected_shard"}},
                "minecraft:display_name": {"value": f"item.{SHARD_ID}.name"},
                "minecraft:rarity": "epic",
                "minecraft:glint": True,
            },
        },
    }


def build_loot_table() -> dict:
    return {
        "pools": [
            {
                "rolls": 1,
                "entries": [
                    {
                        "type": "item",
                        "name": "minecraft:rotten_flesh",
                        "weight": 1,
                        "functions": [
                            {"function": "set_count", "count": {"min": 4, "max": 9}},
                            {"function": "looting_enchant", "count": {"min": 1, "max": 3}},
                        ],
                    }
                ],
            },
            {
                "rolls": 1,
                "entries": [
                    {
                        "type": "item",
                        "name": "minecraft:bone",
                        "weight": 1,
                        "functions": [
                            {"function": "set_count", "count": {"min": 2, "max": 5}},
                            {"function": "looting_enchant", "count": {"min": 0, "max": 2}},
                        ],
                    }
                ],
            },
            {
                "rolls": 1,
                "entries": [
                    {
                        "type": "item",
                        "name": SHARD_ID,
                        "weight": 35,
                        "functions": [
                            {"function": "set_count", "count": {"min": 1, "max": 2}},
                            {"function": "looting_enchant", "count": {"min": 0, "max": 1}},
                        ],
                    },
                    {
                        "type": "empty",
                        "weight": 65,
                    },
                ],
            },
        ]
    }


def build_spawn_rules() -> dict:
    biome_filter = {
        "all_of": [
            {"test": "has_biome_tag", "value": "monster"},
            {"test": "has_biome_tag", "operator": "!=", "value": "deep_dark"},
            {"test": "has_biome_tag", "operator": "!=", "value": "nether"},
            {"test": "has_biome_tag", "operator": "!=", "value": "the_end"},
        ]
    }
    return {
        "format_version": "1.8.0",
        "minecraft:spawn_rules": {
            "description": {
                "identifier": FULL,
                "population_control": "monster",
            },
            "conditions": [
                {
                    "minecraft:spawns_on_surface": {},
                    "minecraft:brightness_filter": {
                        "min": 0,
                        "max": 7,
                        "adjust_for_weather": True,
                    },
                    "minecraft:difficulty_filter": {"min": "easy", "max": "hard"},
                    "minecraft:weight": {"default": 3},
                    "minecraft:herd": {"min_size": 1, "max_size": 1},
                    "minecraft:density_limit": {"surface": 1},
                    "minecraft:biome_filter": biome_filter,
                },
                {
                    "minecraft:spawns_underground": {},
                    "minecraft:brightness_filter": {
                        "min": 0,
                        "max": 4,
                        "adjust_for_weather": False,
                    },
                    "minecraft:height_filter": {"min": -58, "max": 48},
                    "minecraft:difficulty_filter": {"min": "easy", "max": "hard"},
                    "minecraft:weight": {"default": 2},
                    "minecraft:herd": {"min_size": 1, "max_size": 1},
                    "minecraft:density_limit": {"underground": 1},
                    "minecraft:biome_filter": biome_filter,
                },
            ],
        },
    }


def build_manifests(rp_dir: Path, bp_dir: Path) -> tuple[dict, dict]:
    def load_existing(manifest_path: Path) -> dict | None:
        if not manifest_path.exists():
            return None
        try:
            d = json.loads(manifest_path.read_text(encoding="utf-8"))
            mods = {m["type"]: m["uuid"] for m in d.get("modules", [])}
            return {"header": d["header"]["uuid"], "modules": mods}
        except Exception:
            return None

    existing_rp = load_existing(rp_dir / "manifest.json")
    existing_bp = load_existing(bp_dir / "manifest.json")

    rp_uuid = existing_rp["header"] if existing_rp else str(uuid.uuid4())
    rp_mod_uuid = (existing_rp["modules"].get("resources") if existing_rp else None) or str(uuid.uuid4())
    bp_uuid = existing_bp["header"] if existing_bp else str(uuid.uuid4())
    bp_mod_uuid = (existing_bp["modules"].get("data") if existing_bp else None) or str(uuid.uuid4())
    bp_script_uuid = (existing_bp["modules"].get("script") if existing_bp else None) or str(uuid.uuid4())

    rp_manifest = {
        "format_version": 2,
        "header": {
            "name": RP_NAME,
            "description": "Resource pack for Infected Mutants — adds the Mutant Zombie model, crystal projectiles, animations, sounds, and Infected Crystal Shard textures.",
            "uuid": rp_uuid,
            "version": PACK_VERSION,
            "min_engine_version": MIN_ENGINE,
        },
        "modules": [
            {
                "type": "resources",
                "uuid": rp_mod_uuid,
                "version": PACK_VERSION,
            }
        ],
        "dependencies": [
            {
                "uuid": bp_uuid,
                "version": PACK_VERSION,
            }
        ],
    }

    bp_manifest = {
        "format_version": 2,
        "header": {
            "name": BP_NAME,
            "description": "Behavior pack for Infected Mutants — adds the boss-tier Mutant Zombie brute, crystal throw, feeding frenzy, enrage & slam mechanics, spawns, and loot.",
            "uuid": bp_uuid,
            "version": PACK_VERSION,
            "min_engine_version": MIN_ENGINE,
        },
        "modules": [
            {
                "type": "data",
                "uuid": bp_mod_uuid,
                "version": PACK_VERSION,
            },
            {
                "type": "script",
                "language": "javascript",
                "uuid": bp_script_uuid,
                "entry": "scripts/main.js",
                "version": PACK_VERSION,
            },
        ],
        "dependencies": [
            {
                "uuid": rp_uuid,
                "version": PACK_VERSION,
            },
            {
                "module_name": "@minecraft/server",
                "version": SERVER_SCRIPT_VERSION,
            },
        ],
    }
    return rp_manifest, bp_manifest


def find_com_mojang() -> Path:
    candidates = [
        Path(os.environ.get("APPDATA", "")) / "Minecraft Bedrock" / "Users" / "Shared" / "games" / "com.mojang",
        Path(os.environ.get("LOCALAPPDATA", ""))
        / "Packages"
        / "Microsoft.MinecraftUWP_8wekyb3d8bbwe"
        / "LocalState"
        / "games"
        / "com.mojang",
    ]
    for c in candidates:
        if c.exists():
            return c
    raise FileNotFoundError(f"Could not find com.mojang in any of: {candidates}")


def build_and_install() -> None:
    model = json.loads(BBMODEL_PATH.read_text(encoding="utf-8"))
    geo = export_geometry(model)
    anims_doc = export_animations(model)
    anim_names = list(anims_doc["animations"].keys())

    rp_dir = ADDON_DIR / RP_NAME
    bp_dir = ADDON_DIR / BP_NAME

    rp_manifest, bp_manifest = build_manifests(rp_dir, bp_dir)

    # Clean previous builds (and remove any stale .mcaddon)
    for d in (rp_dir, bp_dir):
        if d.exists():
            shutil.rmtree(d)
    stale_mcaddon = ADDON_DIR / "Enhanced Mutant Creatures.mcaddon"
    if stale_mcaddon.exists():
        stale_mcaddon.unlink()

    # ---------- Resource Pack ----------
    has_throw = f"animation.{ID}.throw" in anim_names
    has_teleport = f"animation.{ID}.teleport" in anim_names
    has_cleave = f"animation.{ID}.attack_cleave" in anim_names
    has_uppercut = f"animation.{ID}.attack_uppercut" in anim_names
    has_vortex = f"animation.{ID}.vortex" in anim_names
    has_barrage = f"animation.{ID}.throw_barrage" in anim_names
    write_file(rp_dir / "manifest.json", rp_manifest)
    write_file(rp_dir / f"models/entity/{ID}.geo.json", geo)
    # Compact JSON for dense 40fps animation data so Bedrock parses it fast with minimal memory footprint
    anim_path = rp_dir / f"animations/{ID}.animation.json"
    anim_path.parent.mkdir(parents=True, exist_ok=True)
    anim_path.write_text(json.dumps(anims_doc, separators=(",", ":")) + "\n", encoding="utf-8")
    write_file(
        rp_dir / f"animation_controllers/{ID}.animation_controllers.json",
        build_animation_controllers(
            has_throw=has_throw,
            has_teleport=has_teleport,
            has_cleave=has_cleave,
            has_uppercut=has_uppercut,
            has_vortex=has_vortex,
            has_barrage=has_barrage,
        ),
    )
    write_file(rp_dir / f"render_controllers/{ID}.render_controllers.json", build_render_controller())
    write_file(rp_dir / f"entity/{ID}.entity.json", build_client_entity(anim_names))
    write_file(rp_dir / "sounds.json", build_sounds_json())

    # Custom particle sprite sheet & emitters (Enrage Aura + Ground Slam Obsidian Shards)
    generate_particle_atlas(rp_dir / "textures/particle/infected_particles.png")
    for pname, pdoc in build_custom_particles().items():
        write_file(rp_dir / f"particles/{pname}.particle.json", pdoc)

    # Thrown obsidian spike projectile RP assets
    write_file(rp_dir / f"models/entity/{PROJ_ID}.geo.json", build_crystal_projectile_geo())
    write_file(rp_dir / f"animations/{PROJ_ID}.animation.json", build_crystal_projectile_anim())
    write_file(
        rp_dir / f"animation_controllers/{PROJ_ID}.animation_controllers.json",
        build_crystal_projectile_anim_controller(),
    )
    write_file(
        rp_dir / f"render_controllers/{PROJ_ID}.render_controllers.json",
        build_crystal_projectile_render_controller(),
    )
    write_file(rp_dir / f"entity/{PROJ_ID}.entity.json", build_crystal_projectile_client_entity())
    generate_crystal_projectile_texture(rp_dir / f"textures/entity/{PROJ_ID}.png")

    # Copy mob texture verbatim (no retexturing)
    mob_tex_dest = rp_dir / f"textures/entity/{ID}.png"
    mob_tex_dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(TEXTURE_SRC, mob_tex_dest)

    # Custom Infected Crystal Shard item texture + atlas entry
    generate_infected_shard_icon(rp_dir / "textures/items/infected_shard.png")
    write_file(
        rp_dir / "textures/item_texture.json",
        {
            "resource_pack_name": "infected_mutants",
            "texture_name": "atlas.items",
            "texture_data": {
                "infected_shard": {
                    "textures": "textures/items/infected_shard",
                }
            },
        },
    )

    # Localization
    write_file(rp_dir / "texts/languages.json", ["en_US"])
    write_file(
        rp_dir / "texts/en_US.lang",
        "\n".join(
            [
                f"entity.{FULL}.name=Mutant Zombie",
                f"entity.{PROJ_FULL}.name=Obsidian Spike",
                f"item.spawn_egg.entity.{FULL}.name=Infected Mutants",
                f"item.{SHARD_ID}.name=Infected Crystal Shard",
            ]
        )
        + "\n",
    )

    # ---------- Behavior Pack ----------
    write_file(bp_dir / "manifest.json", bp_manifest)
    write_file(bp_dir / f"entities/{ID}.json", build_server_entity())
    write_file(bp_dir / f"entities/{PROJ_ID}.json", build_crystal_projectile_server_entity())
    write_file(bp_dir / "items/infected_shard.json", build_infected_shard_item())
    write_file(bp_dir / f"loot_tables/entities/{ID}.json", build_loot_table())
    write_file(bp_dir / f"spawn_rules/{ID}.json", build_spawn_rules())
    write_file(bp_dir / "scripts/main.js", build_main_script())
    write_file(bp_dir / "scripts/slam.js", Path(__file__).with_name("slam.js").read_text(encoding="utf-8"))
    write_file(bp_dir / "scripts/vortex.js", Path(__file__).with_name("vortex.js").read_text(encoding="utf-8"))
    write_file(bp_dir / "scripts/barrage.js", Path(__file__).with_name("barrage.js").read_text(encoding="utf-8"))

    # Pack icons (from portrait-refined.png)
    generate_pack_icon([rp_dir / "pack_icon.png", bp_dir / "pack_icon.png"])

    # ---------- Install directly into com.mojang dev folders ----------
    com_mojang = find_com_mojang()
    dev_rp = com_mojang / "development_resource_packs" / RP_NAME
    dev_bp = com_mojang / "development_behavior_packs" / BP_NAME

    for src, dst in ((rp_dir, dev_rp), (bp_dir, dev_bp)):
        if dst.exists():
            shutil.rmtree(dst)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(src, dst)

    print(f"Exported {len(geo['minecraft:geometry'][0]['bones'])} bones, {len(anim_names)} animations: {anim_names}")
    print(f"RP UUID: {rp_manifest['header']['uuid']}  |  BP UUID: {bp_manifest['header']['uuid']}")
    print(f"Source packs written to:\n  {rp_dir}\n  {bp_dir}")
    print(f"Installed to dev folders:\n  {dev_rp}\n  {dev_bp}")


if __name__ == "__main__":
    build_and_install()
