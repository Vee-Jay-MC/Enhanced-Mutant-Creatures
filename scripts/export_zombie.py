"""Exports the Mutant Zombie clips named on the command line from its .bbmodel into the resource pack.
Everything else in the shipped file (sounds, particles, playback speeds, other clips) stays as it is.
usage: python scripts/export_zombie.py rage_counter victory      no names: check that every shipped clip equals the model"""
import json, pathlib, re, sys
import hitstop

ROOT = pathlib.Path(__file__).resolve().parent.parent
MODEL = ROOT / "models/Mutant Zombie/Mutant Zombie.bbmodel"
SHIPPED = ROOT / "addon/Enhanced Mutant Creatures RP/animations/mutant_zombie.animation.json"
FLIP = {"rotation": (-1, -1, 1), "position": (-1, 1, 1), "scale": (1, 1, 1)}  # Blockbench space to pack space


def clip(source: dict) -> dict:
    out = {}
    if source["loop"] == "loop":
        out["loop"] = True
    elif source["loop"] == "hold":
        out["loop"] = "hold_on_last_frame"
    if source["length"]:
        out["animation_length"] = source["length"]
    bones = out["bones"] = {}
    for animator in source["animators"].values():
        bone = bones.setdefault(re.sub(r"\W+", "_", animator["name"].strip().lower()), {})
        for key in sorted(animator["keyframes"], key=lambda k: k["time"]):
            value = key["data_points"][0]
            bone.setdefault(key["channel"], {})[str(float(key["time"]))] = [
                round(float(value[axis]) * flip, 4) + 0.0 for axis, flip in zip("xyz", FLIP[key["channel"]])]
    return out


def keys(channel) -> dict:
    return {round(float(t), 4): v for t, v in ({"0": channel} if isinstance(channel, list) else channel).items()}


def differences() -> list[str]:
    """Clips whose shipped keyframes no longer match the model."""
    model = {a["name"]: a for a in json.loads(MODEL.read_text(encoding="utf-8"))["animations"]}
    shipped = json.loads(SHIPPED.read_text(encoding="utf-8"))["animations"]
    wrong = []
    for name, source in model.items():
        if name == "look_at_target":  # expressions, not keyframes
            continue
        a, b = clip(source)["bones"], shipped.get("animation.mutant_zombie." + name, {}).get("bones", {})
        same = a.keys() == b.keys() and all(a[n].keys() == b[n].keys() for n in a) and all(
            keys(a[n][ch]).keys() == keys(b[n][ch]).keys() and
            all(abs(x - y) < .002 for t, v in keys(a[n][ch]).items() for x, y in zip(v, keys(b[n][ch])[t]))
            for n in a for ch in a[n])
        if not same:
            wrong.append(name)
    return wrong


if __name__ == "__main__":
    names = sys.argv[1:]
    if names:
        model = {a["name"]: a for a in json.loads(MODEL.read_text(encoding="utf-8"))["animations"]}
        raw = SHIPPED.read_text(encoding="utf-8")
        shipped = json.loads(raw)
        for name in names:
            old = shipped["animations"].get("animation.mutant_zombie." + name, {})
            shipped["animations"]["animation.mutant_zombie." + name] = {
                **{k: v for k, v in old.items() if k not in ("loop", "animation_length", "bones")}, **clip(model[name])}
            hitstop.pace(shipped["animations"]["animation.mutant_zombie." + name]) if "anim_time_update" not in old else None
        SHIPPED.write_text(json.dumps(shipped, indent=None if "\n" not in raw else 1 if "\n \"" in raw else 2), encoding="utf-8")
    wrong = differences()
    print("Zombie clips that differ from the model:", ", ".join(wrong) if wrong else "none")
    sys.exit(bool(wrong))
