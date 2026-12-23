"""Hit-stop for the boss clips. While the server sets infected:hitstop, every clip of the boss stands still
(v.flow is 0), so a heavy blow freezes both fighters for a few ticks. The exporters call these, and
build_addon.py checks that every boss clip and client entity carries them.
"""

INIT = "v.flow = 1;"
PRE = "v.flow = q.property('infected:hitstop') ? 0 : 1;"


def pace(clip):
    """The clip's time stands still while v.flow is 0. Returns the clip."""
    rule = clip.get("anim_time_update")
    clip["anim_time_update"] = rule.replace("q.delta_time", "q.delta_time * v.flow", 1) if rule else "q.anim_time + q.delta_time * v.flow"
    return clip


def scripts(old=None):
    """Client entity scripts with v.flow set up, keeping any other lines."""
    old = dict(old or {})
    old["initialize"] = [INIT] + [l for l in old.get("initialize", []) if l != INIT]
    old["pre_animation"] = [PRE] + [l for l in old.get("pre_animation", []) if l != PRE]
    return old


def paced(clip):
    return "q.delta_time * v.flow" in clip.get("anim_time_update", "")
