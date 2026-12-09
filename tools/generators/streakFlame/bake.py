"""Bakes iOS GameCompletionFlow.StreakFlameMotion into the streakFlame component's timelines."""
import json
import math
import os
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
FPS = 60
LOOP = 10.0
BREATH_LOOP = 11.0
FILL = 0.4
EMBERS = 16
SPARKS = 28
STOKE_SPARKS = 16
STRIPS = 32
STRIP = 250 / STRIPS
OVERLAP = 0.5


def r(x, d=4):
    return round(x, d)


def hsh(v, salt):
    s = math.sin(v * 12.9898 + salt * 78.233) * 43758.5453
    return s - math.floor(s)


def clamp(v):
    return min(1.0, max(0.0, v))


def ease_cubic(p):
    return 1 - (1 - clamp(p)) ** 3


def periodic(rate, k, period):
    w0 = 2 * math.pi / period
    return max(1, round(rate * k / w0)) * w0


def noise(t, rate, seed, period=LOOP):
    """iOS StreakFlameNoise.value(t * rate, seed) with each frequency rounded to repeat every `period` seconds."""
    a = math.sin(periodic(rate, 1.7, period) * t + seed)
    b = 0.6 * math.sin(periodic(rate, 3.1, period) * t + seed * 1.3)
    c = 0.3 * math.sin(periodic(rate, 7.3, period) * t + seed * 2.1)
    return (a + b + c) / 1.9


def flicker_pose(tau, settle):
    flicker = noise(tau, 2.4, 0)
    sway = noise(tau, 1.3, 4)
    shimmer = noise(tau, 1.6, 7)
    return {
        "sy": 0.035 * settle * flicker,
        "sx": -0.02 * settle * flicker,
        "rot": math.radians(2.2 * settle * sway),
        "glow": 0.12 * settle * shimmer,
    }


def ember(index, tau, intensity):
    """iOS StreakFlameParticles.embers for one ember, with each lane's life fitted to the loop so it repeats."""
    seed = float(index)
    base_life = 1.5 + 0.9 * hsh(seed, 1)
    cycles = max(1, round(LOOP / base_life))
    life = LOOP / cycles
    clock = tau + hsh(seed, 2) * life
    cycle = math.floor(clock / life)
    age = clock - cycle * life
    p = age / life
    lane = hsh(seed + (cycle % cycles) * 13, 3) - 0.5
    drift = math.sin(age * 3.2 + seed) * 14 * p
    return {
        "x": lane * 90 + drift,
        "y": -20 - (150 * p + 20 * p * p),
        "scale": 1 - 0.65 * p,
        "opacity": intensity * min(1, p * 6) * (1 - p),
        "cycle": cycle,
        "life": life,
        "age": age,
    }


def spark(index, elapsed, seed, count):
    if elapsed < 0 or elapsed >= 0.85:
        return None
    fade = 1 - elapsed / 0.85
    key = index + seed * 31
    spread = index + hsh(key, 5) * 0.6
    angle = spread / count * 2 * math.pi
    speed = 220 + 140 * hsh(key, 6)
    travel = 72 + speed * (1 - math.exp(-4 * elapsed)) / 4
    lift = 70 * elapsed * elapsed
    return {"x": math.cos(angle) * travel, "y": 25 + math.sin(angle) * travel - lift, "scale": fade, "opacity": fade, "base": 3 + 3.5 * hsh(key, 7)}


def ring(elapsed):
    if elapsed < 0 or elapsed >= 0.55:
        return {"scale": 1, "width": 1, "opacity": 0}
    p = elapsed / 0.55
    radius = 80 + 110 * ease_cubic(p)
    width = 1 + 10 * (1 - p)
    scale = (radius + width / 2) / 190
    return {"scale": scale, "width": width / scale, "opacity": 0.55 * (1 - p)}


def glow_values(glow, lit):
    scale = (120 + 40 * glow) / 160
    return {"scale": scale / (0.9375 if lit else 1), "opacity": min(1.4, glow) / 1.4}


TONES = ["token:shared.accents.yellow.base", "token:shared.accents.orange.base", "token:shared.accents.orange.soft"]


class Tracks:
    def __init__(self):
        self.tracks = {}

    def key(self, part, field, frame, value, easing=None):
        keys = self.tracks.setdefault((part, field), [])
        entry = [r(frame, 3), value if isinstance(value, str) else r(value)]
        if easing:
            entry.append(easing)
        if keys and keys[-1][0] == entry[0] and len(keys) >= 2 and keys[-2][0] == entry[0]:
            keys[-1] = entry
            return
        keys.append(entry)

    def out(self, docs=None):
        docs = docs or {}
        result = []
        for (part, field), keys in self.tracks.items():
            track = {"part": part, "field": field, "keys": keys}
            if (part, field) in docs:
                track["doc"] = docs[(part, field)]
            result.append(track)
        return result


def frames(duration, step):
    n = int(round(duration * FPS / step))
    return [i * step for i in range(n + 1)]


def add_embers(t, start_tau, duration, intensity_at):
    """Ember keys over `duration` seconds from loop time `start_tau`: 9 samples a cycle, and a jump (opacity 0 both sides) at each respawn."""
    for index in range(EMBERS):
        part = f"ember{index}"
        first = ember(index, start_tau, intensity_at(0))
        life = first["life"]
        times = {0.0, duration}
        cycle_start = start_tau - first["age"]
        k = 0
        while cycle_start + k * life / 8 <= start_tau + duration + 1e-9:
            local = cycle_start + k * life / 8 - start_tau
            if 0 < local < duration:
                times.add(round(local, 6))
            k += 1
        for when in sorted(times):
            e = ember(index, start_tau + when, intensity_at(when))
            frame = when * FPS
            respawn = e["age"] < 1e-6 and when > 0
            if respawn:
                before = ember(index, start_tau + when - 1e-6, intensity_at(when))
                for field, value in [("translateX", before["x"]), ("translateY", before["y"]), ("scale", before["scale"]), ("opacity", 0)]:
                    t.key(part, field, frame, value)
            for field, value in [("translateX", e["x"]), ("translateY", e["y"]), ("scale", e["scale"]), ("opacity", e["opacity"])]:
                t.key(part, field, frame, value)


def add_sparks(t, count, seed, pop_frame, duration_frames, pop_time):
    for index in range(count):
        part = f"spark{index}"
        t.key(part, "opacity", 0, 0, "hold")
        size = 3 + 3.5 * hsh(index, 7)
        for f in [pop_frame + i * 2 for i in range(26)] + [pop_frame + 51]:
            if f > duration_frames:
                break
            s = spark(index, (f - pop_frame) / FPS, seed, count) or {"x": spark(index, 0.8499, seed, count)["x"], "y": spark(index, 0.8499, seed, count)["y"], "scale": 0, "opacity": 0}
            s = {**s, "scale": s["scale"] * s.get("base", size) / size}
            for field in ["translateX", "translateY", "scale", "opacity"]:
                t.key(part, field, f, s[{"translateX": "x", "translateY": "y"}.get(field, field)])


def ignite():
    t = Tracks()
    duration = FILL + 1.0
    for f in frames(duration, 1):
        s = f / FPS
        fp = clamp(s / FILL)
        since_pop = s - FILL
        settle = clamp(since_pop)
        tau = s - duration
        fl = flicker_pose(tau, settle)
        sy, sx = 1.0, 1.0
        glow = 0.75 * fp
        if since_pop < 0:
            squash = 0.08 * fp
            sy -= squash
            sx += 0.75 * squash
        else:
            decay = math.exp(-4.5 * since_pop)
            phase = 13 * since_pop
            sy += decay * (-0.08 * math.cos(phase) + 0.3 * math.sin(phase))
            sx += decay * (0.06 * math.cos(phase) - 0.22 * math.sin(phase))
            glow += 0.8 * math.exp(-3.5 * since_pop)
        sy += fl["sy"]
        sx += fl["sx"]
        glow += fl["glow"]
        e = ease_cubic(fp)
        t.key("flame", "scaleY", f, sy)
        t.key("flame", "scaleX", f, sx)
        t.key("flame", "rotate", f, fl["rot"])
        if f <= int(FILL * FPS) and f % 2 == 0:
            level = f"sin(pi * ({r(e)} + {r(1 - e)} * fillFrom))"
            for i in range(STRIPS):
                wave = r(9 * math.sin(3 * math.pi * (i + 0.5) / STRIPS + 5 * s), 3)
                t.key(f"fill{i}", "translateY", f, f"{r(250 * (1 - e), 3)} * (1 - fillFrom) + {wave} * {level}")
                t.key(f"fire{i}", "translateY", f, f"{r(-250 * (1 - e), 3)} * (1 - fillFrom) - {wave} * {level}")
        g = glow_values(glow, True)
        t.key("glow", "scale", f, g["scale"])
        t.key("glow", "opacity", f, g["opacity"])
        rg = ring(since_pop)
        t.key("ring", "scale", f, rg["scale"])
        t.key("ring", "strokeWidth", f, rg["width"])
        t.key("ring", "opacity", f, rg["opacity"])
    total = int(duration * FPS)
    add_sparks(t, SPARKS, 0, int(FILL * FPS), total, FILL)
    add_embers(t, -duration, duration, lambda when: clamp((when - FILL) / 0.6))
    return t, total


def flicker():
    t = Tracks()
    for f in frames(LOOP, 3):
        s = f / FPS
        fl = flicker_pose(s, 1)
        t.key("flame", "scaleY", f, 1 + fl["sy"])
        t.key("flame", "scaleX", f, 1 + fl["sx"])
        t.key("flame", "rotate", f, fl["rot"])
        g = glow_values(0.75 + fl["glow"], True)
        t.key("glow", "scale", f, g["scale"])
        t.key("glow", "opacity", f, g["opacity"])
    add_embers(t, 0, LOOP, lambda when: 1)
    return t, int(LOOP * FPS)


def stoke():
    t = Tracks()
    duration = 1.2
    for f in frames(duration, 1):
        s = f / FPS
        tau = s - duration
        fl = flicker_pose(tau, 1)
        wave = math.exp(-5 * s) * math.sin(15 * s)
        t.key("flame", "scaleY", f, 1 + fl["sy"] + 0.16 * wave)
        t.key("flame", "scaleX", f, 1 + fl["sx"] - 0.11 * wave)
        t.key("flame", "rotate", f, fl["rot"])
        g = glow_values(0.75 + fl["glow"] + 0.6 * math.exp(-3 * s), True)
        t.key("glow", "scale", f, g["scale"])
        t.key("glow", "opacity", f, g["opacity"])
        rg = ring(s)
        t.key("ring", "scale", f, rg["scale"])
        t.key("ring", "strokeWidth", f, rg["width"])
        t.key("ring", "opacity", f, rg["opacity"])
    total = int(duration * FPS)
    add_sparks(t, STOKE_SPARKS, 1, 0, total, 0)
    add_embers(t, -duration, duration, lambda when: 1)
    return t, total


def breathe():
    t = Tracks()
    for f in frames(BREATH_LOOP, 2):
        s = f / FPS
        breath = 0.015 * math.sin(periodic(2.2, 1, BREATH_LOOP) * s)
        shiver = noise(s, 9, 1, BREATH_LOOP)
        bob = -7 * (0.5 + 0.5 * math.sin(periodic(4, 1, BREATH_LOOP) * s))
        t.key("flame", "scaleY", f, f"1 + {r(breath, 5)} * (1 - charge) / (1 - 0.06 * charge)")
        t.key("flame", "scaleX", f, f"1 - {r(breath * 0.5, 5)} * (1 - charge) / (1 + 0.04 * charge)")
        t.key("flame", "rotate", f, f"{r(math.radians(2.5 * shiver), 5)} * charge")
        t.key("arrow", "translateY", f, f"{r(bob, 3)} * step(0, lift)")
    return t, int(BREATH_LOOP * FPS)


def particle(index, kind):
    tone = TONES[index % 3]
    if kind == "spark":
        size = 2 * (3 + 3.5 * hsh(index, 7))
    else:
        size = 2 * (2.5 + 3 * hsh(float(index), 4))
    return {
        "type": "ellipse", "width": r(size, 2), "height": r(size, 2), "fill": tone, "opacity": 0,
        "shadowColor": "token:shared.accents.orange.base", "shadowOpacity": 0.6, "shadowRadius": 4,
    }


ARROW = "M11.5 1.5 L21.5 11.5 L15.5 11.5 L15.5 21.5 L7.5 21.5 L7.5 11.5 L1.5 11.5 Z"


def component():
    parts = {
        "glow": {
            "type": "ellipse", "width": 320, "height": 320, "translateY": 25, "opacity": 0,
            "doc": "The warm glow behind the flame; its radius and strength follow the flame's glow",
            "gradient": {"colors": ["token:shared.accents.orange.base alpha(0.63)", "token:shared.accents.orange.base alpha(0)"], "start": [0.5, 0.5], "end": [1, 1], "radial": True},
        },
        "ring": {"type": "ellipse", "width": 380, "height": 380, "translateY": 25, "stroke": "token:shared.accents.orange.soft", "strokeWidth": 1, "opacity": 0, "doc": "The shockwave"},
        "flame": {
            "type": "group", "width": 250, "height": 250, "anchorY": 1, "doc": "Squashes, stretches and sways about its base",
            "children": {
                "flameGrey": {"type": "image", "src": "flameGrey", "width": 250, "height": 250, "opacity": 0.3},
                "fill": {
                    "type": "group", "width": 250, "height": 250,
                    "doc": "The fire level, in 32 strips: each strip's window slides down and the colored flame inside slides up as much, so fire fills from the base; while it pours each strip stops at iOS's rolling surface (StreakFlameFillShape). Each strip reaches 0.5pt into the next, so no hairline of the page shows where two antialiased edges meet",
                    "children": {
                        f"fill{i}": {
                            "type": "rect", "width": r(STRIP + (OVERLAP if i < STRIPS - 1 else 0)), "height": 250, "alignX": "start",
                            "translateX": r(i * STRIP), "clip": True, "translateY": 250,
                            "children": {f"fire{i}": {"type": "image", "src": "flame", "width": 250, "height": 250, "alignX": "start", "translateX": r(-i * STRIP), "translateY": -250}},
                        }
                        for i in range(STRIPS)
                    },
                },
            },
        },
    }
    for i in range(SPARKS):
        parts[f"spark{i}"] = particle(i, "spark")
    for i in range(EMBERS):
        parts[f"ember{i}"] = particle(i, "ember")
    parts["arrow"] = {
        "type": "ellipse", "width": 52, "height": 52, "fill": "token:shared.surfaces.page", "translateY": "min(0, lift)",
        "doc": "Swipe up to ignite: bobs at rest, follows the finger while dragging",
        "children": {"arrowGlyph": {"type": "path", "width": 23, "height": 23, "viewBox": [0, 0, 23, 23], "d": ARROW, "fill": "token:shared.accents.orange.base"}},
    }
    idle = {
        "glow.scale": "(120 + 14 * charge) / 160",
        "glow.opacity": "min(1, 0.25 * charge)",
        "flame.scaleX": "1 + 0.04 * charge",
        "flame.scaleY": "1 - 0.06 * charge",
    }
    strips = parts["flame"]["children"]["fill"]["children"]
    for i in range(STRIPS):
        idle[f"fill{i}.translateY"] = "(1 - 0.3 * charge) * 250"
        idle[f"fire{i}.translateY"] = "-(1 - 0.3 * charge) * 250"
    for field, value in idle.items():
        part, name = field.split(".")
        target = parts.get(part) or parts["flame"]["children"].get(part) or strips.get(part) or strips[f"fill{part[4:]}"]["children"][part]
        target[name] = value
    lit = {
        "glow.scale": 0.9375, "glow.opacity": r(0.75 / 1.4),
        "flame.scaleX": 1, "flame.scaleY": 1, "arrow.opacity": 0,
    }
    ignite_t, ignite_d = ignite()
    flicker_t, flicker_d = flicker()
    stoke_t, stoke_d = stoke()
    breathe_t, breathe_d = breathe()
    for i in range(STRIPS):
        lit[f"fill{i}.translateY"] = 0
        lit[f"fire{i}.translateY"] = 0
    fizzle_tracks = [
        track
        for i in range(STRIPS)
        for track in (
            {"part": f"fill{i}", "field": "translateY", "keys": [[0, "-0.3 * fromCharge * 250", "springResponse(0.3, 0.7)"], [30, 0]]},
            {"part": f"fire{i}", "field": "translateY", "keys": [[0, "0.3 * fromCharge * 250", "springResponse(0.3, 0.7)"], [30, 0]]},
        )
    ] + [
        {"part": "flame", "field": "scaleX", "keys": [[0, "1 + 0.04 * fromCharge", "springResponse(0.3, 0.7)"], [30, 1]]},
        {"part": "flame", "field": "scaleY", "keys": [[0, "1 - 0.06 * fromCharge", "springResponse(0.3, 0.7)"], [30, 1]]},
        {"part": "glow", "field": "scale", "keys": [[0, "(120 + 14 * fromCharge) / 120", "springResponse(0.3, 0.7)"], [30, 1]]},
        {"part": "glow", "field": "opacity", "keys": [[0, "min(1, 0.25 * fromCharge)", "springResponse(0.3, 0.7)"], [30, 0]]},
        {"part": "arrow", "field": "translateY", "keys": [[0, "min(0, fromLift)", "springResponse(0.3, 0.7)"], [30, 0]]},
    ]
    timelines = {
        "fizzle": {
            "doc": "The swipe let go short of the threshold (state idle, charge and lift back at 0): the charge drains, the flame and glow relax and the arrow springs back down, on a spring (0.3, 0.7), with the fizzle haptic (iOS withAnimation on dragOffset). Play breathe after it.",
            "duration": 30, "params": {"fromCharge": {"default": 0.6, "doc": "The charge when the finger let go"}, "fromLift": {"default": -60, "doc": "The drag when the finger let go"}},
            "tracks": fizzle_tracks, "cues": [{"at": 0, "emit": "haptic.streakIgnitionFizzled"}],
        },
        "breathe": {
            "doc": "The unlit flame waiting to be lit (state idle): a slow breath, and as the swipe charges it (prop charge, 0 to 1) a shiver; the arrow bobs until the finger takes it (prop lift). 1:1 with iOS StreakFlameMotion.unlitPose and arrowLift, with its frequencies rounded to repeat every 11s.",
            "duration": breathe_d, "loop": True, "tracks": breathe_t.out(),
        },
        "ignite": {
            "doc": "The flame lights (state lit): fire pours up from fillFrom over 0.4s while the flame squashes, then it pops past full height and wobbles down (cue pop: 28 sparks fly out and a shockwave spreads), the glow flares, and embers start to rise. 1:1 with iOS StreakFlameMotion.litPose and StreakFlameParticles. It holds its last frame; play flicker when it ends and it carries on seamlessly.",
            "duration": ignite_d, "state": "lit", "hold": True, "params": {"fillFrom": {"default": 0.3, "doc": "The fire level when the swipe let go (iOS previewFill, at most 0.3)"}},
            "tracks": ignite_t.out(), "cues": [{"at": 0, "emit": "haptic.streakIgnited"}, {"at": int(FILL * FPS), "emit": "pop"}],
        },
        "flicker": {
            "doc": "The lit flame (state lit): it flickers, sways 2.2°, the glow shimmers and 16 embers rise and drift, forever. Frequencies rounded to repeat every 10s.",
            "duration": flicker_d, "state": "lit", "loop": True, "tracks": flicker_t.out(),
        },
        "stoke": {
            "doc": "A tap on the lit flame (state lit): a quick stretch, a glow flash, 16 sparks and a shockwave (iOS applyStoke). It holds where flicker starts, so play flicker after it; the flicker and embers restart from there (iOS keeps them running through the tap).",
            "duration": stoke_d, "state": "lit", "hold": True, "tracks": stoke_t.out(), "cues": [{"at": 0, "emit": "haptic.streakFlameStoked"}],
        },
    }
    return {
        "props": {
            "charge": {"type": "number", "default": 0, "doc": "How far the swipe to ignite has gone, 0 to 1"},
            "lift": {"type": "number", "default": 0, "doc": "The swipe's drag in points (up is negative); the arrow follows it"},
            "arrow": {"type": "bool", "default": False, "doc": "The swipe-up arrow over the unlit flame; hidden unless the host shows it"},
        },
        "width": 380, "height": 380,
        "parts": {"stage": {"type": "group", "width": 380, "height": 380, "children": parts}},
        "variants": {"arrow": {"false": {"arrow.opacity": 0}}},
        "states": {"idle": {}, "lit": lit},
        "machine": [{"state": "idle"}],
        "accessibility": {"role": "image", "label": "Streak flame"},
        "timelines": timelines,
    }


doc = {
    "$schema": "../spec/bba.schema.json", "bba": 0, "name": "streakFlame",
    "doc": "The first-streak flame: an unlit grey flame you swipe up to light, which fills with fire, pops with sparks and a shockwave, then flickers and sheds embers. Source: iOS GameCompletionFlow.StreakFlameStage and StreakFlameMotion (flame 250 in a 380 effects square, glow 120 + 40 x glow, sparks and embers with a warm halo). State idle is unlit, lit is lit. While it pours, the fire's surface rolls like iOS's (32 strips stepping at 7.8pt where iOS draws a 6pt polyline); while charging and fizzling it stays flat (iOS rolls it there too). The arrow is drawn here (iOS uses an SF Symbol), and the noise frequencies are rounded so the loops repeat seamlessly. iOS lays it out at 250 x 250 with the effects spilling 65pt past every side; here the component is the 380 square.",
    "fps": FPS, "component": component(),
}
with open(f"{ROOT}/components/streakFlame.bba.json", "w") as out:
    json.dump(doc, out, indent=2, ensure_ascii=False)
print("keys", sum(len(t["keys"]) for tl in doc["component"]["timelines"].values() for t in tl["tracks"]))
subprocess.run(["npm", "run", "--silent", "bba", "--", "fmt", "components/streakFlame.bba.json"], cwd=ROOT, check=True)
