"""Writes components/goalBank.bba.json: the level end TODAY'S GOAL screen banking a run's question coins into the ring,
1:1 with iOS HomeLevelsGame.LevelProgressViewController (+Bank, +BankArc, +Rings), BankCoinFlight (+Path, +Pose), GoalRingsView
(+Bank) and LevelEndBank.Brainblast+UIKit. The flight is computed here the way iOS computes it at run time, for the run in the
reference recording: five coins leaving the results tab bar, the ring going from 0 to 5 of 18. The ring, coin, badge, ripple and
glow pulse are copied from goalRings, bankCoin and gainBubble so they stay identical."""
import copy
import json
import math
import os
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
FPS = 60
DT = 1 / FPS
W, H = 390, 760
COINS = 5
GOAL = 18
BEFORE = 0
RING_SIZE = 236
STROKE = RING_SIZE * 0.095
RADIUS = RING_SIZE / 2 - STROKE / 2
TITLE_TOP = 148
RING_TOP = TITLE_TOP + 43 + 20
CX, CY = W / 2, RING_TOP + RING_SIZE / 2
BANNER_TOP = RING_TOP + RING_SIZE + 26
TAB_Y = 712
COIN_BOX = 64
GATE_OUT = 46
LAUNCH_AT = 0.3
STAGGER = 0.06
RISE = 0.16
V0 = 200
TRACK_SCALE = STROKE * 1.3 / 42
LANDED_SCALE = STROKE / 42
TURNS = 3
TRAIL_LAYERS = [("trailWide", 0.7, 16 / 3), ("trailMid", 0.5, 32 / 3), ("trailNarrow", 0.3, 16)]
FLAME = "M12 1.5 C12.6 4.6 14.9 6.3 16.6 8.4 C18.4 10.6 19.5 12.9 19.5 15.2 C19.5 19.4 16.2 22.5 12 22.5 C7.8 22.5 4.5 19.4 4.5 15.3 C4.5 12.6 5.9 10.4 7.6 8.9 C7.8 10.8 8.7 12.1 10 12.6 C9.6 9.2 10.4 4.6 12 1.5 Z"


def r(x, d=3):
    return round(x, d)


def load(name):
    return json.load(open(f"{ROOT}/components/{name}.bba.json"))["component"]


RINGS = load("goalRings")
COIN = load("bankCoin")
BUBBLE = load("gainBubble")


def smoothstep(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def clamp(x, lo, hi):
    return min(hi, max(lo, x))


def tab_centers():
    """Question tab circles in the results tab bar: padding 6, the 48pt goal tab, a 1.5pt divider, then 48pt tabs 6 apart."""
    width = 6 + 48 + 6 + 1.5 + 6 + COINS * 48 + (COINS - 1) * 6 + 6
    left = W / 2 - width / 2
    first = left + 6 + 48 + 6 + 1.5 + 6 + 24
    return [(first + i * 54, TAB_Y) for i in range(COINS)]


def flight_path(start, landing_angle):
    """BankCoinFlight+Path: a cubic up to the entry gate, then a counter-clockwise orbit that spirals in onto the track."""
    e = -10.0
    gate = (CX + (RADIUS + GATE_OUT) * math.cos(math.radians(e)), CY + (RADIUS + GATE_OUT) * math.sin(math.radians(e)))
    reach = math.dist(start, gate)
    heading = (0.0, -1.0)
    gate_heading = (math.sin(math.radians(e)), -math.cos(math.radians(e)))
    p0, p3 = start, gate
    p1 = (start[0] + heading[0] * reach * 0.25, start[1] + heading[1] * reach * 0.25)
    p2 = (gate[0] - gate_heading[0] * reach * 0.5, gate[1] - gate_heading[1] * reach * 0.5)
    points = []
    for i in range(101):
        t = i / 100
        a, b, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3
        points.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], False))
    to_landing = (e - landing_angle) % 360
    if to_landing < 80 + 24:
        to_landing += 360
    to_join = max(80, to_landing - 100)
    s = 0.0
    while s <= to_landing + 1e-6:
        if s <= to_join - 70:
            radius = RADIUS + GATE_OUT
        elif s < to_join:
            radius = RADIUS + GATE_OUT - GATE_OUT * smoothstep((s - (to_join - 70)) / 70)
        else:
            radius = RADIUS
        angle = math.radians(e - s)
        points.append((CX + radius * math.cos(angle), CY + radius * math.sin(angle), s >= to_join))
        s += 2
    lengths = [0.0]
    for a, b in zip(points, points[1:]):
        lengths.append(lengths[-1] + math.dist(a[:2], b[:2]))
    track_at = next(lengths[i] for i, p in enumerate(points) if p[2])
    return points, lengths, track_at


def at_distance(points, lengths, d):
    d = clamp(d, 0, lengths[-1])
    lo, hi = 0, len(lengths) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if lengths[mid] <= d:
            lo = mid
        else:
            hi = mid
    span = lengths[hi] - lengths[lo] or 1
    k = (d - lengths[lo]) / span
    return (points[lo][0] + (points[hi][0] - points[lo][0]) * k, points[lo][1] + (points[hi][1] - points[lo][1]) * k)


def simulate():
    """Each coin's pose every frame, and the landing times, as BankCoinFlight times them."""
    tabs = tab_centers()
    order = list(reversed(range(COINS)))
    flights = []
    last_arrival = 0.0
    for launch_index, tab in enumerate(order):
        launch = LAUNCH_AT + STAGGER * launch_index
        landing_fraction = (BEFORE + launch_index + 1) / GOAL
        landing_angle = -90 + 360 * landing_fraction
        start = (tabs[tab][0], tabs[tab][1] - 16)
        points, lengths, track_at = flight_path(start, landing_angle)
        length = lengths[-1]
        begin = launch + RISE
        duration = clamp(length / 1100, 0.75, 1.6)
        duration = max(duration, last_arrival + 0.1 - begin)
        arrival = begin + duration
        last_arrival = arrival
        start_slope = min(V0 * duration, 2.2 * length)
        end_slope = 0.55 * length
        flights.append({
            "tab": tab, "launch": launch, "begin": begin, "duration": duration, "arrival": arrival, "origin": tabs[tab],
            "points": points, "lengths": lengths, "track_at": track_at, "length": length,
            "start_slope": start_slope, "end_slope": end_slope, "landing_angle": landing_angle, "fraction": landing_fraction,
        })
    for flight in flights:
        poses = {}
        frame = int(flight["launch"] * FPS)
        end = int((flight["arrival"] + 0.08) * FPS) + 1
        for f in range(frame, end + 1):
            t = f / FPS
            poses[f] = pose(flight, t)
        flight["poses"] = poses
    return flights


def pose(flight, t):
    ox, oy = flight["origin"]
    if t <= flight["launch"]:
        return {"x": ox, "y": oy, "scale": 1, "spin": 0, "rotate": 0, "opacity": 1, "d": 0, "s": 0, "on_track": False}
    if t < flight["begin"]:
        u = (t - flight["launch"]) / RISE
        return {"x": ox, "y": oy - 16 * u * u, "scale": 1 + 0.08 * smoothstep(u), "spin": 0, "rotate": 0, "opacity": 1, "d": 0, "s": 16 * u * u, "on_track": False}
    u = clamp((t - flight["begin"]) / flight["duration"], 0, 1)
    length = flight["length"]
    d = (u ** 3 - 2 * u ** 2 + u) * flight["start_slope"] + (-2 * u ** 3 + 3 * u ** 2) * length + (u ** 3 - u ** 2) * flight["end_slope"]
    d = clamp(d, 0, length)
    x, y = at_distance(flight["points"], flight["lengths"], d)
    track_at = flight["track_at"]
    reach = smoothstep(d / track_at) if track_at > 0 else 1
    scale = 1.08 + (TRACK_SCALE - 1.08) * reach
    lay = 0.0
    if d > track_at:
        ride = length - track_at
        lay = smoothstep((d - (track_at + 0.65 * ride)) / max(1e-6, 0.35 * ride))
        scale = TRACK_SCALE + (LANDED_SCALE - TRACK_SCALE) * lay
    spin = -2 * math.pi * TURNS * reach
    rotate = 0.32 * math.sin(d / 420 * 2 * math.pi) * (1 - lay)
    opacity = 1.0
    if t > flight["arrival"]:
        opacity = clamp(1 - (t - flight["arrival"]) / 0.072, 0, 1)
    return {"x": x, "y": y, "scale": scale, "spin": spin, "rotate": rotate, "opacity": opacity, "d": d, "s": 16 + d, "on_track": d >= track_at}


def ring_fill(flights, total_frames):
    """The ring's arc: a critically damped spring (omega 2 pi / 0.34) whose target steps one coin at each landing."""
    omega = 2 * math.pi / 0.34
    x, v = BEFORE / GOAL, 0.0
    landings = sorted(f["arrival"] for f in flights)
    values = []
    for frame in range(total_frames + 1):
        t = frame / FPS
        landed = sum(1 for a in landings if a <= t)
        target = (BEFORE + landed) / GOAL
        v += (omega * omega * (target - x) - 2 * omega * v) * DT
        x += v * DT
        values.append(x)
    return values


def keys_from(series, step=2, digits=3):
    frames = sorted(series)
    picked = [f for f in frames if (f - frames[0]) % step == 0]
    if picked[-1] != frames[-1]:
        picked.append(frames[-1])
    out = []
    for f in picked:
        value = r(series[f], digits)
        if len(out) >= 2 and out[-1][1] == value and out[-2][1] == value:
            out[-1] = [f, value]
        else:
            out.append([f, value])
    return out


def coin_part(index, number):
    coin = copy.deepcopy(COIN["parts"]["coin"])
    coin["fill"] = "token:shared.status.answer.correct"
    coin["lit"] = False
    coin["backFill"] = "token:shared.accents.green.base"
    coin["shadowColor"] = "token:shared.accents.green.base"
    coin["shadowRadius"] = 12
    coin["shadowOpacity"] = 0
    number_part = coin["children"].pop("coinNumber")
    number_part["text"] = str(number)
    coin["children"] = {f"coinNumber{index}": number_part}
    return {
        "type": "group", "width": COIN_BOX, "height": COIN_BOX, "alignX": "start", "alignY": "start",
        "doc": f"Question {number}'s coin, as bankCoin draws it (a right answer's face), launched from its tab",
        "children": {f"coinFace{index}": coin},
    }


def trail_parts(flight):
    """A coin's trail as iOS BankCoinFlight+Pose draws it: three strokes of its own flight path in the ring color at 0.16,
    0.7, 0.5 and 0.3 of the coin wide, over its newest third, two thirds and all of its last 16 frames, with round caps."""
    ox, oy = flight["origin"]
    points = [(ox, oy)] + [(x, y) for x, y, _ in flight["points"]]
    d = "M" + " L".join(f"{r(x, 2)} {r(y, 2)}" for x, y in points)
    return {
        f"{name}{flight['tab']}": {
            "type": "path", "width": W, "height": H, "alignX": "start", "alignY": "start", "viewBox": [0, 0, W, H], "d": d,
            "stroke": "token:shared.accents.green.base alpha(0.16)", "strokeWidth": r(42 * width), "trim": 0, "trimStart": 0, "opacity": 0,
        }
        for name, width, _ in TRAIL_LAYERS
    }


def ring_parts():
    p = RINGS["parts"]
    ring = {
        "glow": {**copy.deepcopy(p["easyGlow"]), "opacity": 0},
        "track": copy.deepcopy(p["easyTrack"]),
        "ring": {**copy.deepcopy(p["easyRing"]), "trim": BEFORE / GOAL},
        "tip": {**copy.deepcopy(p["easyTip"]), "rotate": r(2 * math.pi * BEFORE / GOAL), "opacity": min(1, BEFORE / GOAL * 250)},
    }
    ring["tip"]["children"] = {"tipDot": ring["tip"]["children"].pop("easyTipDot")}
    ripple = p["easyBurst"]["children"]["easyRipple"]
    for k in range(COINS):
        ring[f"rippleTurn{k}"] = {"type": "group", "width": RING_SIZE, "height": RING_SIZE, "children": {f"ripple{k}": copy.deepcopy(ripple)}}
    counts = {f"count{n}": {"type": "text", "text": str(BEFORE + n), "style": "token:type.goalCount", "color": "token:shared.text.primary", "opacity": 1 if n == 0 else 0} for n in range(COINS + 1)}
    ring["center"] = {
        "type": "group", "stack": "column", "width": "hug", "height": "hug",
        "children": {
            "countRow": {
                "type": "group", "stack": "row", "gap": 1, "width": "hug", "height": "hug",
                "children": {
                    "countBox": {"type": "group", "width": "hug", "height": "hug", "children": counts},
                    "goalText": {**copy.deepcopy(p["center"]["children"]["countRow"]["children"]["goalText"]), "text": f"/{GOAL}"},
                },
            },
            "unitText": {**copy.deepcopy(p["center"]["children"]["unitText"]), "text": "QUESTIONS"},
        },
    }
    badge = copy.deepcopy(BUBBLE["parts"]["bubble"])
    badge["children"]["gainText"]["text"] = f"+{COINS}"
    badge["opacity"] = 0
    badge["translateY"] = -56.5
    ring["bubble"] = badge
    return ring


def parts():
    out = {
        "title": {"type": "text", "text": "TODAY'S GOAL", "style": "token:type.goalScreenTitle", "color": "token:shared.text.primary", "alignY": "start", "translateY": TITLE_TOP},
        "ringBox": {"type": "group", "width": RING_SIZE, "height": RING_SIZE, "alignY": "start", "translateY": RING_TOP, "children": ring_parts()},
        "banner": {
            "type": "rect", "width": W - 32, "height": "hug", "minHeight": 52, "cornerRadius": 18, "alignY": "start", "translateY": BANNER_TOP,
            "fill": "token:shared.accents.green.base alpha(0.12)", "padding": [8, 16, 8, 16], "opacity": 0,
            "children": {
                "bannerRow": {
                    "type": "group", "stack": "row", "gap": 8, "width": "hug", "height": "hug",
                    "children": {
                        "bannerFlame": {"type": "path", "width": 17, "height": 17, "viewBox": [0, 0, 24, 24], "d": FLAME, "fill": "token:shared.accents.orange.base"},
                        "bannerText": {"type": "text", "text": "=banner", "style": "token:type.goalBanner", "color": "token:shared.accents.green.deep"},
                    },
                }
            },
        },
    }
    for flight in sorted(FLIGHTS, key=lambda f: f["tab"]):
        out.update(trail_parts(flight))
    tabs = tab_centers()
    for i in range(COINS):
        part = coin_part(i, i + 1)
        part["translateX"] = r(tabs[i][0] - COIN_BOX / 2)
        part["translateY"] = r(tabs[i][1] - COIN_BOX / 2)
        out[f"coin{i}"] = part
    return out


def shift(tracks, by, rename=None):
    out = []
    for track in tracks:
        part = rename.get(track["part"], track["part"]) if rename else track["part"]
        out.append({**track, "part": part, "keys": [[r(k[0] + by), *k[1:]] for k in track["keys"]]})
    return out


def bank():
    flights = FLIGHTS
    last = max(f["arrival"] for f in flights)
    done = last + 0.08
    total = int((done + 1.6) * FPS)
    tracks = []
    for flight in flights:
        i = flight["tab"]
        ox, oy = flight["origin"]
        poses = flight["poses"]
        frames = sorted(poses)
        before = {frames[0] - 1: None}
        series = {field: {} for field in ["x", "y", "scale", "spin", "rotate", "opacity"]}
        for f in frames:
            p = poses[f]
            series["x"][f] = p["x"] - ox
            series["y"][f] = p["y"] - oy
            series["scale"][f] = p["scale"]
            series["spin"][f] = p["spin"]
            series["rotate"][f] = p["rotate"]
            series["opacity"][f] = p["opacity"]
        hold = frames[0]
        for field, part_field in [("x", "translateX"), ("y", "translateY"), ("scale", "scale"), ("rotate", "rotate"), ("opacity", "opacity")]:
            keys = keys_from(series[field])
            if hold > 0:
                keys = [[0, keys[0][1], "hold"]] + keys
            tracks.append({"part": f"coin{i}", "field": part_field, "keys": keys})
        glow = {f: (0.6 if flight["launch"] * FPS < f and poses[f]["opacity"] > 0 else 0) for f in frames}
        tracks.append({"part": f"coinFace{i}", "field": "shadowOpacity", "keys": ([[0, 0, "hold"]] if hold > 0 else []) + keys_from(glow)})
        spin = keys_from(series["spin"])
        tracks.append({"part": f"coinFace{i}", "field": "tiltX", "keys": ([[0, 0, "hold"]] if hold > 0 else []) + spin})
        del before
        length = 16 + flight["length"]
        launch_frame = flight["launch"] * FPS
        for name, width, lag in TRAIL_LAYERS:
            head, tail, stroke, shown = {}, {}, {}, {}
            for f in frames:
                p = poses[f]
                back = poses.get(f - round(lag), poses[frames[0]])
                head[f] = p["s"] / length
                tail[f] = back["s"] / length
                stroke[f] = 42 * width * p["scale"]
                shown[f] = 0 if (p["on_track"] or f < launch_frame or p["opacity"] <= 0) else 1
            for series_, field, digits in [(head, "trim", 5), (tail, "trimStart", 5), (stroke, "strokeWidth", 3), (shown, "opacity", 3)]:
                keys = keys_from(series_, digits=digits)
                tracks.append({"part": f"{name}{i}", "field": field, "keys": ([[0, keys[0][1], "hold"]] if hold > 0 else []) + keys})
    fill = ring_fill(flights, total)
    trim = {f: v for f, v in enumerate(fill)}
    tracks.append({"part": "ring", "field": "trim", "keys": keys_from(trim, step=1, digits=4)})
    tracks.append({"part": "tip", "field": "rotate", "keys": keys_from({f: 2 * math.pi * v for f, v in trim.items()}, step=1, digits=4)})
    tracks.append({"part": "tip", "field": "opacity", "keys": keys_from({f: min(1, v * 250) for f, v in trim.items()}, step=1)})
    landings = sorted(flights, key=lambda f: f["arrival"])
    ripple = RINGS["timelines"]["rippleEasy"]["tracks"]
    for k, flight in enumerate(landings):
        at = r(flight["arrival"] * FPS)
        tracks.append({"part": f"rippleTurn{k}", "field": "rotate", "keys": [[0, r(math.radians(flight["landing_angle"] + 90), 4)]]})
        for track in shift(ripple, at, {"easyRipple": f"ripple{k}"}):
            rest = 0 if track["field"] == "opacity" else track["keys"][0][1]
            track["keys"] = [[0, rest, "hold"]] + track["keys"]
            tracks.append(track)
        for n in range(COINS + 1):
            pass
    count_keys = {n: [[0, 1 if n == 0 else 0, "hold"]] for n in range(COINS + 1)}
    for k, flight in enumerate(landings):
        at = r(flight["arrival"] * FPS)
        count_keys[k].append([at, 0, "hold"])
        count_keys[k + 1].append([at, 1, "hold"])
    for n, keys in count_keys.items():
        keys.append([total, keys[-1][1]])
        tracks.append({"part": f"count{n}", "field": "opacity", "keys": keys})
    done_frame = r(done * FPS)
    tracks += shift(BUBBLE["timelines"]["show"]["tracks"], done_frame)
    pulse = [[0, 0, "hold"], [done_frame, 0, "easeInOut"], [r(done_frame + 0.9 * 0.2 * FPS), 1, "easeInOut"], [r(done_frame + 0.9 * 0.55 * FPS), 1, "easeInOut"], [r(done_frame + 0.9 * FPS), 0]]
    tracks.append({"part": "glow", "field": "opacity", "keys": pulse})
    banner_at = r(done_frame + 0.15 * FPS)
    tracks += [
        {"part": "banner", "field": "opacity", "keys": [[0, 0, "hold"], [banner_at, 0, "spring(0.8)"], [r(banner_at + 0.4 * FPS), 1]]},
        {"part": "banner", "field": "translateY", "keys": [[0, 12, "hold"], [banner_at, 12, "spring(0.8)"], [r(banner_at + 0.4 * FPS), 0]]},
    ]
    cues = [{"at": r(f["launch"] * FPS), "emit": "haptic.bankCoinLifted"} for f in flights]
    cues += [{"at": r(f["arrival"] * FPS), "emit": "haptic.bankCoinLanded", "value": r(k / max(1, COINS - 1))} for k, f in enumerate(landings)]
    cues.append({"at": done_frame, "emit": "haptic.bankFinished"})
    cues.sort(key=lambda c: c["at"])
    summary = ", ".join(f"{r(f['arrival'], 2)}s" for f in landings)
    return {
        "doc": f"The run's {COINS} coins bank into the ring (iOS BankCoinFlight and LevelProgressViewController+Bank), last tab first, 0.06s apart: each rises 16pt over 0.16s, flies a cubic to the gate 46pt outside the ring at -10 degrees, orbits counter-clockwise spiralling in for 70 degrees, rolls 100 degrees on the track and is absorbed (0.072s) with a ripple at the tip, tumbling {TURNS} turns, wobbling and shrinking to the stroke as it goes, with its trail behind it until it reaches the track. Paths are timed by length (len / 1100, 0.75 to 1.6s, landings at least 0.1s apart, Hermite in distance). Landings at {summary}. Each landing steps the ring's critically damped arc (omega 2 pi / 0.34) one coin on and ticks the count; then +{COINS} pops over the count, the glow pulses (0.9s) and the banner rises (0.15s later, spring 0.8). Baked for a {COINS}-coin run from {BEFORE} to {BEFORE + COINS} of {GOAL}.",
        "state": "idle", "duration": total, "hold": True, "tracks": tracks, "cues": cues,
    }


def unwrap(series):
    frames = sorted(series)
    for a, b in zip(frames, frames[1:]):
        while series[b] - series[a] > math.pi:
            series[b] -= 2 * math.pi
        while series[b] - series[a] < -math.pi:
            series[b] += 2 * math.pi


FLIGHTS = simulate()

doc = {
    "$schema": "../spec/bba.schema.json", "bba": 0, "name": "goalBank",
    "doc": f"The level end TODAY'S GOAL screen as a run's question coins bank into the day's ring: TODAY'S GOAL over one green ring (236pt, the summed goal, iOS GoalRingsView with only its easy ring) with the count, /{GOAL} and QUESTIONS, the +N badge, the next-step banner, and the coins leaving the results tab bar along the bottom. A {W} x {H} screen. Derd over the title is a video and stays the host's. Written by tools/generators/goalBank/bake.py.",
    "fps": FPS,
    "component": {
        "width": W, "height": H,
        "props": {"banner": {"type": "text", "default": f"{GOAL - BEFORE - COINS} more to hit your daily goal!", "doc": "The next-step line (iOS LevelProgress+NextStep)"}},
        "parts": {"screen": {"type": "group", "width": W, "height": H, "children": parts()}},
        "states": {"idle": {}},
        "machine": [{"state": "idle"}],
        "accessibility": {"role": "image", "label": "Today's goal"},
        "timelines": {"bank": bank()},
    },
}
with open(f"{ROOT}/components/goalBank.bba.json", "w") as out:
    json.dump(doc, out, indent=2, ensure_ascii=False)
tl = doc["component"]["timelines"]["bank"]
print("duration", tl["duration"], "keys", sum(len(t["keys"]) for t in tl["tracks"]))
subprocess.run(["npm", "run", "--silent", "bba", "--", "fmt", "components/goalBank.bba.json"], cwd=ROOT, check=True)
