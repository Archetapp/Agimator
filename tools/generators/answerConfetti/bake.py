"""Writes animations/answerConfettiGreen.bba.json and answerConfettiRed.bba.json: the burst when an answer is graded.

Pieces pop off the answer's own outline rather than out of its center: each starts at a random point along the box's
edge (so the long top and bottom edges carry most of them), launches outward from that edge with some spread, arcs
and drifts down a little as it slows, spins, and fades. The answer stays readable the whole time. Right is a lively
green spray; wrong is a smaller red one that sags."""
import json
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
FPS = 60

GREENS = [
    "token:shared.status.feedback.success",
    "token:shared.status.feedback.success alpha(0.8)",
    "token:shared.accents.green.base",
    "token:shared.status.feedback.success brightness(0.08)",
    "token:shared.status.feedback.success brightness(-0.12)",
    "token:shared.accents.green.base saturation(-0.15)",
]
REDS = [
    "token:shared.status.feedback.error",
    "token:shared.status.feedback.error alpha(0.8)",
    "token:shared.accents.red.base",
    "token:shared.status.feedback.error brightness(0.08)",
    "token:shared.status.feedback.error brightness(-0.12)",
    "token:shared.accents.red.base saturation(-0.15)",
]

EDGE = {
    "s": "rand(8) * (2 * boxWidth + 2 * boxHeight)",
    "onTop": "1 - step(boxWidth, s)",
    "onRight": "step(boxWidth, s) * (1 - step(boxWidth + boxHeight, s))",
    "onBottom": "step(boxWidth + boxHeight, s) * (1 - step(2 * boxWidth + boxHeight, s))",
    "onLeft": "step(2 * boxWidth + boxHeight, s)",
    "x0": "boxMinX + onTop * s + onRight * boxWidth + onBottom * (2 * boxWidth + boxHeight - s)",
    "y0": "boxMinY + onRight * (s - boxWidth) + onBottom * boxHeight + onLeft * (2 * boxWidth + 2 * boxHeight - s)",
    "normal": "onTop * (0 - pi / 2) + onBottom * (pi / 2) + onLeft * pi",
}


def emitter(doc, shape, count, seed, colors, look):
    lets = dict(EDGE)
    lets.update({
        "w": "mix(4, 8, rand(1))",
        "aspect": "mix(0.3, 1, rand(2))",
        "angle": f"normal + mix(0 - {look['spread']}, {look['spread']}, rand(3))",
        "reach": f"mix({look['reachMin']}, {look['reachMax']}, rand(4)) * (onTop * {look['topBoost']} + onRight + onLeft + onBottom * {look['bottomCut']})",
        "spin": "mix(-360, 360, rand(5)) * pi / 180",
        "dur": f"mix({look['durMin']}, {look['durMax']}, rand(6))",
        "wait": f"rand(7) * {look['wait']}",
        "fall": f"mix({look['fallMin']}, {look['fallMax']}, rand(9))",
    })
    progress = "clamp((t - wait) / dur, 0, 1)"
    eased = f"(1 - pow(1 - {progress}, 2.2))"
    return {
        "type": "emitter",
        "doc": doc,
        "count": count,
        "seed": f"burstSeed + {seed}",
        "start": 0,
        "life": "wait + dur",
        "let": lets,
        "shape": {"type": shape, "width": "w", "height": "w * aspect", "fill": colors},
        "props": {
            "translateX": f"x0 + cos(angle) * reach * {eased}",
            "translateY": f"y0 + sin(angle) * reach * {eased} + fall * {progress} * {progress}",
            "rotate": f"spin * {eased}",
            "scale": f"0.55 + 0.45 * min(1, {progress} * 5)",
            "opacity": f"1 - clamp(({progress} - 0.55) / 0.45, 0, 1)",
        },
    }


def animation(name, doc, colors, look):
    last = look["wait"] + look["durMax"]
    return {
        "$schema": "../spec/bba.schema.json",
        "bba": 0,
        "name": name,
        "doc": doc,
        "fps": FPS,
        "params": {
            "burstSeed": {"default": 1, "doc": "Seeds every piece; pass a new one per burst"},
            "boxMinX": {"default": 50, "doc": "The answer's left edge in the scene container, points"},
            "boxMinY": {"default": 72, "doc": "The answer's top edge in the scene container, points"},
            "boxWidth": {"default": 300, "doc": "The answer's width, points"},
            "boxHeight": {"default": 56, "doc": "The answer's height, points"},
        },
        "nodes": {
            "bits": emitter("Rects", "rect", look["bits"], 0, colors, look),
            "dots": emitter("Circles", "ellipse", look["dots"], 1000, colors, look),
        },
        "timelines": {
            "burst": {
                "doc": "One burst. Ends when the last piece's life is over.",
                "duration": f"({last}) * {FPS}",
                "cues": [{"at": 0, "emit": "burst"}],
            }
        },
        "reduceMotion": "skip",
    }


RIGHT = {
    "bits": 22, "dots": 12, "spread": 0.75, "reachMin": 18, "reachMax": 46, "topBoost": 1.25, "bottomCut": 0.55,
    "durMin": 0.55, "durMax": 0.9, "wait": 0.06, "fallMin": 8, "fallMax": 20,
}
WRONG = {
    "bits": 14, "dots": 8, "spread": 0.6, "reachMin": 12, "reachMax": 30, "topBoost": 0.9, "bottomCut": 0.7,
    "durMin": 0.5, "durMax": 0.8, "wait": 0.05, "fallMin": 16, "fallMax": 32,
}

FILES = {
    "answerConfettiGreen": animation(
        "answerConfettiGreen",
        "The green burst when an answer is graded right: 34 pieces 4 to 8pt across pop off the answer's outline (the box "
        "params), each launched outward from its edge within 0.75 rad, 18 to 46pt (more off the top, less off the bottom), "
        "spinning up to a full turn and drifting 8 to 20pt down as they slow over 0.55 to 0.9s after up to 0.06s, fading "
        "over their last 45%. The answer stays clear. Colors are the iOS mini confetti greens as theme tokens.",
        GREENS, RIGHT),
    "answerConfettiRed": animation(
        "answerConfettiRed",
        "The red burst when an answer is graded wrong: 22 pieces pop off the answer's outline, shorter (12 to 30pt) and "
        "sagging further (16 to 32pt) than the green one, over 0.5 to 0.8s, fading over their last 45%. Colors are the "
        "iOS mini confetti reds as theme tokens.",
        REDS, WRONG),
}

for name, data in FILES.items():
    path = os.path.join(ROOT, "animations", f"{name}.bba.json")
    with open(path, "w") as out:
        json.dump(data, out, indent=2, ensure_ascii=False)
        out.write("\n")
    print("wrote", os.path.relpath(path, ROOT))
