"""Writes components/upNextCard.bba.json: the path's footer, 1:1 with iOS HomeLevels.PathBlockBoundaryView (block UP NEXT
card, finish ribbon, TODAY DONE card with or without the goal bar, PLAY AHEAD header, BACK TO button), PathFinishRibbonView,
PathPeriodProgressView, PathGoalBarSparksLayer and PathJumpButton.
carried.json holds the jump button's parts, its press, and the bounce and kick motions from the earlier card, unchanged."""
import json
import os
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
HERE = os.path.dirname(__file__)
FPS = 60
CARRIED = json.load(open(os.path.join(HERE, "carried.json")))

CARD_W = 358
MAX_COLUMNS = 32
CW = "cardWidth"
TW = "(cardWidth - 48)"
BW = "(floor(cardWidth / 14) * 14)"
PAD = 24
TRACK_W = CARD_W - 2 * PAD
TRACK_H = 22
SQUARE = 14
COLUMNS = CARD_W // SQUARE
BAND_W = COLUMNS * SQUARE
LABEL_H = 16
PILL_H = 15 + 10
TITLE_H = 34
GOAL_H = 17 + 10 + TRACK_H
BUTTON_H = 22 + 28 + 4
CARD_H = PAD + PILL_H + 12 + TITLE_H + 20 + GOAL_H + 18 + BUTTON_H + PAD
HEADER_H = PAD + PILL_H + 12 + TITLE_H + PAD
BAND_TOP = LABEL_H + 10
MIN_FILL = f"{TRACK_H} / {TW}"
BOLTS = max(1, TRACK_W // 46)
BOLT_STARTS = [0.1, 0.95, 0.45, 1.6, 1.25, 2.05]
SPARK_CYCLE = 2.6
SHINE_CYCLE = 3.2
SPARKLE_LOOP = 41.6
BOLT_PATH = "M13 2 L4 14 L10 14 L9 22 L18 10 L12 10 L13 2 Z"
ARROW_PATH = "M20 12 L4.5 12 M11 5 L4 12 L11 19"
ICON = 32
TINTS = {
    "selection": "token:shared.selection.tint",
    "blue": "token:shared.text.link",
    "green": "token:shared.accents.green.deep brightness(0.08)",
    "purple": "token:shared.accents.purple.base",
    "orange": "token:shared.accents.orange.deep",
    "red": "token:shared.accents.red.deep",
}


def r(x, d=4):
    return round(x, d)


def f(seconds):
    return r(seconds * FPS, 3)


def checker():
    squares = []
    for row in range(2):
        for col in range(MAX_COLUMNS):
            if (row + col) % 2 == 0:
                x, y = col * SQUARE, row * SQUARE
                squares.append(f"M{x} {y} L{x + SQUARE} {y} L{x + SQUARE} {y + SQUARE} L{x} {y + SQUARE} Z")
    return " ".join(squares)


def zigzag(flip):
    """iOS PathGoalBarSparksLayer's bolt: a 3-segment zigzag 14 wide, inset 18% top and bottom, as a filled 1.6pt line."""
    top, bottom = TRACK_H * 0.18, TRACK_H * 0.82
    xs = [0.65, 0.3, 0.7, 0.35]
    ys = [top, top + (bottom - top) * 0.4, top + (bottom - top) * 0.6, bottom]
    pts = [((1 - x) * 14 if flip else x * 14, y) for x, y in zip(xs, ys)]
    half = 0.8
    quads = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        dx, dy = x1 - x0, y1 - y0
        length = (dx * dx + dy * dy) ** 0.5
        nx, ny = -dy / length * half, dx / length * half
        corners = [(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)]
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(corners, corners[1:] + corners[:1]))
        if area < 0:
            corners.reverse()
        quads.append("M" + " L".join(f"{r(x, 3)} {r(y, 3)}" for x, y in corners) + " Z")
    return " ".join(quads)


def corner(name, align_x, align_y):
    return {"type": "ellipse", "width": 2 * PAD, "height": 2 * PAD, "alignX": align_x, "alignY": align_y, "fill": "token:shared.surfaces.grouped",
            "doc": f"The card's {name} corner, a 24pt circle: with the cross it draws the rounded card at any size and corner radius"}


def parts():
    fill = f"max(progress, {MIN_FILL})"
    bolts = {
        f"bolt{i}": {
            "type": "path", "width": 14, "height": TRACK_H, "viewBox": [0, 0, 14, TRACK_H], "d": zigzag(i % 2 == 0),
            "fill": "token:shared.accents.yellow.light", "alignX": "start", "opacity": 0,
            "translateX": f"{r(46 * (i + 0.5) - 7)} + (1 - {fill}) * {TW}",
        }
        for i in range(BOLTS)
    }
    button = json.loads(json.dumps(CARRIED["buttonSlot"]))
    button["children"]["buttonRow"]["children"]["jumpFace"]["tap"] = "action"
    return {
        "footer": {
            "type": "group", "width": CW, "height": "hug",
            "children": {
                "ribbon": {
                    "type": "group", "stack": "column", "gap": 10, "height": "hug", "alignY": "start",
                    "doc": "The finish line in the card's place while the day is open (iOS PathFinishRibbonView): its label over a checkered band",
                    "children": {
                        "ribbonLabel": {"type": "text", "text": "=goalTitle", "style": "token:type.finishLabel", "color": "token:shared.text.secondary"},
                        "band": {
                            "type": "group", "width": BW, "height": 2 * SQUARE,
                            "children": {
                                "bandFace": {
                                    "type": "rect", "cornerRadius": 8, "fill": "token:shared.surfaces.card", "clip": True,
                                    "children": {"checks": {"type": "path", "width": MAX_COLUMNS * SQUARE, "height": 2 * SQUARE, "alignX": "start", "viewBox": [0, 0, MAX_COLUMNS * SQUARE, 2 * SQUARE], "d": checker(), "fill": "token:shared.accents.neutral.eel"}},
                                },
                                "bandBorder": {"type": "rect", "cornerRadius": 8, "stroke": "token:shared.accents.neutral.eel", "strokeWidth": 2},
                            },
                        },
                    },
                },
                "card": {
                    "type": "group", "height": "hug", "alignY": "start",
                    "doc": "The TODAY DONE card (iOS PathBlockBoundaryView): inset 16 in the 390 footer, padding 24, corner 24, surfaces.grouped",
                    "children": {
                        "cardBg": {
                            "type": "group",
                            "doc": "The card's face as four corner circles and a cross, so a reveal can grow it from the band and turn its corners from 8 to 24 with transforms alone",
                            "children": {
                                "bgCrossH": {"type": "group", "padding": [PAD, 0, PAD, 0], "children": {"bgH": {"type": "rect", "fill": "token:shared.surfaces.grouped"}}},
                                "bgCrossV": {"type": "group", "padding": [0, PAD, 0, PAD], "children": {"bgV": {"type": "rect", "fill": "token:shared.surfaces.grouped"}}},
                                "bgTL": corner("top-left", "start", "start"),
                                "bgTR": corner("top-right", "end", "start"),
                                "bgBL": corner("bottom-left", "start", "end"),
                                "bgBR": corner("bottom-right", "end", "end"),
                            },
                        },
                        "content": {
                            "type": "group", "stack": "column", "height": "hug", "padding": PAD,
                            "children": {
                                "pillRow": {
                                    "type": "group", "height": "hug",
                                    "children": {
                                        "pillBox": {
                                            "type": "rect", "width": "hug", "height": "hug", "cornerRadius": 8, "padding": [5, 10, 5, 10],
                                            "fill": "token:shared.accents.green.base", "stack": "row", "gap": 4,
                                            "children": {
                                                "pillCheck": {**CARRIED["pillCheck"], "width": 11, "opacity": 1},
                                                "pillText": {"type": "text", "text": "=pill", "style": "token:type.pill", "color": "token:shared.button.primaryForeground"},
                                            },
                                        }
                                    },
                                },
                                "titleRow": {
                                    "type": "group", "height": "hug", "padding": [12, 0, 0, 0],
                                    "children": {
                                        "titleLine": {
                                            "type": "group", "stack": "row", "width": "hug", "height": "hug", "minHeight": ICON,
                                            "doc": "The block's subject icon and title, centered together as iOS layoutTitleRow does; a day card has no icon",
                                            "children": {
                                                "titleIcon": {
                                                    "type": "group", "width": 0, "height": ICON, "opacity": 0,
                                                    "doc": "The block's subject icon (iOS PathSubjectBlock.iconAssetName, 32pt): a slot the host fills with the app's art",
                                                },
                                                "titleTexts": {
                                                    "type": "group", "width": "hug", "height": "hug",
                                                    "children": {
                                                        "titleText": {"type": "text", "text": "=title", "style": "token:type.upNextTitle", "color": "token:shared.text.primary", "maxLines": 1},
                                                        "shortTitleText": {"type": "text", "text": "=shortTitle", "style": "token:type.upNextTitle", "color": "token:shared.text.primary", "opacity": 0, "maxLines": 1},
                                                    },
                                                },
                                            },
                                        },
                                    },
                                },
                                "metaRow": {
                                    "type": "group", "height": 0, "padding": [8, 0, 0, 0], "opacity": 0,
                                    "doc": "The block card's level count under its title (iOS upNextMeta); text.slate, since text.secondary is under 4.5:1 on surfaces.grouped",
                                    "children": {"metaText": {"type": "text", "text": "=meta", "style": "token:type.upNextMeta", "color": "token:shared.text.slate", "maxLines": 1}},
                                },
                                "goalSection": {
                                    "type": "group", "stack": "column", "gap": 10, "height": "hug", "padding": [20, 0, 0, 0],
                                    "doc": "THIS WEEK'S GOAL over the electric gold bar (iOS PathPeriodProgressView)",
                                    "children": {
                                        "goalHeader": {
                                            "type": "group", "stack": "row", "height": "hug",
                                            "children": {
                                                "boltBox": {"type": "group", "width": 24, "height": "hug", "children": {"goalBolt": {"type": "path", "width": 15, "height": 15, "alignX": "start", "viewBox": [2, 1, 18, 22], "d": BOLT_PATH, "fill": "token:shared.accents.yellow.base"}}},
                                                "goalLabel": {"type": "text", "text": "=goalLabel", "style": "token:type.weekGoalLabel", "color": "token:shared.text.primary"},
                                                "goalSpacer": {"type": "group", "height": 1},
                                                "goalCountBox": {
                                                    "type": "group", "width": "hug", "height": "hug",
                                                    "children": {
                                                        "goalCount": {"type": "text", "text": "=goalCount", "style": "token:type.weekGoalCount", "color": "token:shared.text.primary", "alignX": "end"},
                                                        "previousGoalCount": {"type": "text", "text": "=previousGoalCount", "style": "token:type.weekGoalCount", "color": "token:shared.text.primary", "alignX": "end", "opacity": 0},
                                                    },
                                                },
                                            },
                                        },
                                        "track": {
                                            "type": "rect", "width": TW, "height": TRACK_H, "cornerRadius": TRACK_H / 2, "fill": "token:shared.progress.track", "clip": True,
                                            "children": {
                                                "goalFill": {
                                                    "type": "rect", "cornerRadius": TRACK_H / 2, "clip": True,
                                                    "gradient": {"colors": ["token:shared.accents.yellow.soft", "token:shared.accents.yellow.base", "token:shared.accents.yellow.strong"], "locations": [0, 0.55, 1]},
                                                    "translateX": f"-(1 - {fill}) * {TW}", "opacity": "min(1, progress * 1000)",
                                                    "doc": "The fill, as long as the track and slid left, so its rounded end is exact at any length; at least 22 long once there is any progress",
                                                    "children": {
                                                        **bolts,
                                                        "barShine": {
                                                            "type": "rect", "width": 70, "alignX": "start", "translateX": f"-70 + (1 - {fill}) * {TW}",
                                                            "gradient": {"colors": ["token:shared.accents.yellow.light alpha(0)", "token:shared.accents.yellow.light alpha(0.65)", "token:shared.accents.yellow.light alpha(0)"], "start": [0, 0.5], "end": [1, 0.5]},
                                                            "doc": "The sweep of light along the fill, parked off its left end",
                                                        },
                                                    },
                                                },
                                                "highlightClip": {
                                                    "type": "rect", "width": f"{TW} - 10", "height": 5, "cornerRadius": 2.5,
                                                    "alignX": "start", "alignY": "start", "translateX": 5, "translateY": 3,
                                                    "clip": True, "opacity": "min(1, progress * 1000)",
                                                    "children": {
                                                        "highlight": {
                                                            "type": "rect", "cornerRadius": 2.5,
                                                            "fill": "token:shared.accents.yellow.light alpha(0.7)",
                                                            "translateX": f"-(1 - {fill}) * {TW}",
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                },
                                "buttonSlot": button,
                            },
                        },
                    },
                },
            },
        },
        "backRow": back_row(),
    }


def back_row():
    """iOS PathJumpButton(isCompact: true): the secondary depth button BACK TO <BLOCK> with a leading arrow, 15pt over a
    4pt ledge, insets 10 and 18, corner 14, its label and arrow in the previous block's tint. It draws alone in look back."""
    return {
        "type": "group", "height": 0, "opacity": 0,
        "doc": "The back button, shown alone in look back: the host lays a second upNextCard under the card",
        "children": {
            "backFace": {
                "type": "rect", "width": "hug", "height": "hug", "alignY": "start", "cornerRadius": 14,
                "fill": "token:shared.surfaces.card", "stroke": "token:shared.border.default", "strokeWidth": 1.5,
                "extrude": 4, "extrudeFill": "token:shared.border.default",
                "shadowColor": "token:shared.shadow.default", "shadowOpacity": 1, "shadowRadius": 7, "shadowOffsetY": 5,
                "tap": "action",
                "children": {
                    "backContent": {
                        "type": "group", "stack": "row", "gap": 8, "width": "hug", "height": "hug", "padding": [10, 18, 10, 18],
                        "children": {
                            "backArrow": {"type": "path", "width": 15, "height": 15, "viewBox": [0, 0, 24, 24], "d": ARROW_PATH, "stroke": TINTS["selection"], "strokeWidth": 2.6},
                            "backLabel": {"type": "text", "text": "=action", "style": "token:type.buttonCompact", "color": TINTS["selection"], "maxLines": 1},
                        },
                    }
                },
            }
        },
    }


def held(start, value_from, value_to, length, easing):
    return [[0, value_from, "hold"], [r(start, 3), value_from, easing], [r(start + length, 3), value_to]]


def reveal():
    tracks = []
    grow = "spring(0.78, 0.2)"
    g = f(0.55)
    x0 = f"({CW} - {BW}) / 2"
    x1 = f"({CW} + {BW}) / 2"
    y0, y1 = BAND_TOP, BAND_TOP + 2 * SQUARE
    start = {"bgTL": (f"{x0} + 8", y0 + 8), "bgTR": (f"{x1} - 8", y0 + 8), "bgBL": (f"{x0} + 8", y1 - 8), "bgBR": (f"{x1} - 8", y1 - 8)}
    rest = {"bgTL": (f"{PAD}", f"{PAD}"), "bgTR": (f"{CW} - {PAD}", f"{PAD}"), "bgBL": (f"{PAD}", f"height - {PAD}"), "bgBR": (f"{CW} - {PAD}", f"height - {PAD}")}
    for part, (sx, sy) in start.items():
        rx, ry = rest[part]
        tracks += [
            {"part": part, "field": "translateX", "keys": [[0, f"({sx}) - ({rx})", grow], [g, 0]]},
            {"part": part, "field": "translateY", "keys": [[0, f"{r(sy)} - ({ry})", grow], [g, 0]]},
            {"part": part, "field": "scale", "keys": [[0, r(8 / PAD), grow], [g, 1]]},
        ]
    mid = "height / 2"
    tracks += [
        {"part": "bgH", "field": "scaleX", "keys": [[0, f"{BW} / {CW}", grow], [g, 1]]},
        {"part": "bgH", "field": "scaleY", "keys": [[0, f"{2 * SQUARE - 16} / (height - {2 * PAD})", grow], [g, 1]]},
        {"part": "bgH", "field": "translateY", "keys": [[0, f"{r((y0 + y1) / 2)} - {mid}", grow], [g, 0]]},
        {"part": "bgV", "field": "scaleX", "keys": [[0, f"({BW} - 16) / ({CW} - {2 * PAD})", grow], [g, 1]]},
        {"part": "bgV", "field": "scaleY", "keys": [[0, f"{2 * SQUARE} / height", grow], [g, 1]]},
        {"part": "bgV", "field": "translateY", "keys": [[0, f"{r((y0 + y1) / 2)} - {mid}", grow], [g, 0]]},
        {"part": "cardBg", "field": "opacity", "keys": [[0, 0, "easeOut"], [f(0.22), 1]]},
        {"part": "ribbon", "field": "opacity", "keys": [[0, 1, "easeOut"], [f(0.22), 0]]},
    ]
    for row, at in [("pillRow", 0.20), ("titleRow", 0.25), ("goalSection", 0.30), ("buttonSlot", 0.35)]:
        tracks += [
            {"part": row, "field": "opacity", "keys": held(f(at), 0, 1, f(0.4), "spring(0.85, 0)")},
            {"part": row, "field": "translateY", "keys": held(f(at), 10, 0, f(0.4), "spring(0.85, 0)")},
        ]
    fill_at, fill_len = f(0.75), f(1.1)
    to, before = f"max(progress, {MIN_FILL})", f"max(min(from, progress), {MIN_FILL})"
    # Translate both rounded edges together so the highlight's caps stay circular throughout the fill.
    for part in ("goalFill", "highlight"):
        tracks.append({"part": part, "field": "translateX", "keys": held(fill_at, f"-({to} - {before}) * {TW}", 0, fill_len, "spring(0.82, 0.4)")})
    tracks += [
        {"part": "goalCount", "field": "opacity", "keys": [[0, 0, "hold"], [f(0.6), 1, "hold"], [r(fill_at + fill_len, 3), 1]]},
        {"part": "previousGoalCount", "field": "opacity", "keys": [[0, 1, "hold"], [f(0.6), 0, "hold"], [r(fill_at + fill_len, 3), 0]]},
    ]
    landed = fill_at + fill_len
    tracks += flash(landed)
    for track in CARRIED["bounce"]["tracks"]:
        tracks.append({**track, "keys": [[r(k[0] + f(0.6), 3) if isinstance(k[0], (int, float)) else k[0], *k[1:]] for k in track["keys"]]})
    duration = r(landed + f(0.77), 3)
    return {
        "doc": "The day's last level is done (iOS PathBlockBoundaryView.playCardReveal): the card fades in over the ribbon as the ribbon fades (0.22s, ease out) and grows out of the checkered band, its corners rounding 8 to 24 (0.55s spring, damping 0.78, velocity 0.2); the pill, title, goal and button rise 10pt and fade in at 0.2, 0.25, 0.3 and 0.35s (0.4s spring, damping 0.85). At 0.6s the count turns from previousGoalCount to goalCount and the cue landed fires (the host pops cardConfetti behind the card) with the success haptic and the button bounces; the bar fills from the param from to progress after 0.15s (1.1s spring, damping 0.82, velocity 0.4), then its sparks flash. Play sparkle after it.",
        "state": "idle",
        "with": {"look": "card"},
        "duration": duration,
        "params": {"from": {"default": 0.0968, "doc": "This week's goal before the day's last group, 0 to 1 (previousGoalCount's share)"}},
        "tracks": tracks,
        "cues": [{"at": f(0.6), "emit": "landed", "doc": "Pop cardConfetti behind the card"}, {"at": f(0.6), "emit": "haptic.success"}],
    }


def flicker_keys(begin, keys):
    times, values = [0, 0.15, 0.35, 0.55, 1], [0, 1, 0.25, 0.9, 0]
    for t, v in zip(times, values):
        keys.append([r(begin + f(0.32 * t), 3), v])


def flash(at):
    tracks = []
    for i in range(BOLTS):
        keys = [[0, 0, "hold"]]
        flicker_keys(at + f(0.03 * i), keys)
        tracks.append({"part": f"bolt{i}", "field": "opacity", "keys": keys})
    tracks.append({"part": "barShine", "field": "translateX", "keys": [[0, 0, "hold"], [r(at, 3), 0, "easeInOut"], [r(at + f(0.77), 3), f"{TW} + 70"]]})
    return tracks


def sparkle():
    tracks = []
    loop = f(SPARKLE_LOOP)
    for i in range(BOLTS):
        keys = []
        offset = BOLT_STARTS[i % len(BOLT_STARTS)]
        start = offset
        while start < SPARKLE_LOOP:
            flicker_keys(f(start), keys)
            start += SPARK_CYCLE
        keys = sorted(keys, key=lambda k: k[0])
        cleaned = [[0, 0]] + [k for k in keys if 0 < k[0] < loop] + [[loop, 0]]
        tracks.append({"part": f"bolt{i}", "field": "opacity", "keys": cleaned})
    shine = [[0, 0]]
    sweep = 0.0
    while sweep < SPARKLE_LOOP:
        shine += [[r(f(sweep), 3), 0, "easeInOut"], [r(f(sweep + 1.1), 3), f"{TW} + 70", "hold"]]
        sweep += SHINE_CYCLE
    shine.append([loop, 0])
    tracks.append({"part": "barShine", "field": "translateX", "keys": dedupe(shine)})
    return {
        "doc": "The goal bar's electricity while it has any fill (iOS PathGoalBarSparksLayer): 6 zigzag bolts flicker (opacity 0, 1, 0.25, 0.9, 0 over 0.32s) on a 2.6s cycle, staggered 0.1, 0.95, 0.45, 1.6, 1.25 and 2.05s, and a 70pt sweep of light crosses the fill every 3.2s (1.1s, ease in-out). Loops every 41.6s, the first time both cycles meet.",
        "state": "idle", "with": {"look": "card"}, "duration": loop, "loop": True, "tracks": tracks,
    }


def dedupe(keys):
    out = []
    for k in keys:
        if out and out[-1][0] == k[0]:
            out[-1] = k
        else:
            out.append(k)
    return out


def added():
    start, fade = f(0.06), f(0.16)
    shrink_at, shrink = start + fade, f(0.34)
    spring = "spring(0.86, 0)"
    drop = f"(height - {HEADER_H})"
    tracks = [
        {"part": "buttonSlot", "field": "opacity", "keys": held(start, 1, 0, fade, "easeIn")},
        {"part": "buttonRow", "field": "scale", "keys": held(start, 1, 0.9, fade, "easeIn")},
        {"part": "goalSection", "field": "opacity", "keys": held(start, 1, 0, fade, "easeIn")},
        {"part": "titleText", "field": "opacity", "keys": [[0, 1, "hold"], [r(shrink_at, 3), 0, "hold"], [r(shrink_at + shrink, 3), 0]]},
        {"part": "shortTitleText", "field": "opacity", "keys": [[0, 0, "hold"], [r(shrink_at, 3), 1, "hold"], [r(shrink_at + shrink, 3), 1]]},
    ]
    for part in ["bgBL", "bgBR"]:
        tracks.append({"part": part, "field": "translateY", "keys": held(shrink_at, 0, f"-{drop}", shrink, spring)})
    h_end, v_end = HEADER_H - 2 * PAD, HEADER_H
    tracks += [
        {"part": "bgH", "field": "scaleY", "keys": held(shrink_at, 1, f"{h_end} / (height - {2 * PAD})", shrink, spring)},
        {"part": "bgH", "field": "translateY", "keys": held(shrink_at, 0, f"-{drop} / 2", shrink, spring)},
        {"part": "bgV", "field": "scaleY", "keys": held(shrink_at, 1, f"{v_end} / height", shrink, spring)},
        {"part": "bgV", "field": "translateY", "keys": held(shrink_at, 0, f"-{drop} / 2", shrink, spring)},
    ]
    return {
        "doc": "PLAY AHEAD added a batch (iOS PathBlockBoundaryView.playAddedTransition): after 0.06s the button sinks to 90% and fades with the goal bar, easing in over 0.16s; then the title turns to the short title and the card springs down to its header (0.34s, damping 0.86). It holds there: set look to header (and stop) when the cue added fires, which lays the card out at the same size, then throw the batch's coins and kick the card as each one leaves.",
        "state": "idle", "with": {"look": "card"}, "duration": r(shrink_at + shrink, 3), "hold": True, "tracks": tracks,
        "cues": [{"at": r(shrink_at + shrink, 3), "emit": "added"}],
    }


def bonus():
    return {
        "doc": "The BONUS GOAL finish line arrives under a thrown batch once its coins land (iOS PathBlockBoundaryView ribbon arrival): it rises 18pt and fades in on a 0.45s spring, damping 0.8.",
        "state": "idle", "with": {"look": "ribbon", "goalTitle": "BONUS GOAL"}, "duration": f(0.45),
        "tracks": [
            {"part": "ribbon", "field": "opacity", "keys": [[0, 0, "spring(0.8, 0)"], [f(0.45), 1]]},
            {"part": "ribbon", "field": "translateY", "keys": [[0, 18, "spring(0.8, 0)"], [f(0.45), 0]]},
        ],
    }


def component():
    no_goal = {"goalSection.height": 0, "goalHeader.opacity": 0, "track.opacity": 0}
    variants = {
        "look": {
            "ribbon": {"card.opacity": 0},
            "card": {"ribbon.opacity": 0},
            "header": {
                "ribbon.opacity": 0, "goalSection.height": 0, "goalSection.opacity": 0, "buttonSlot.height": 0, "buttonSlot.opacity": 0,
                "titleText.opacity": 0, "shortTitleText.opacity": 1,
            },
            "block": {
                "ribbon.opacity": 0, **no_goal, "metaRow.height": "hug", "metaRow.opacity": 1,
                "titleIcon.width": ICON, "titleIcon.opacity": 1, "titleLine.gap": 10,
            },
            "back": {"footer.height": 0, "footer.opacity": 0, "backRow.height": "hug", "backRow.opacity": 1},
        },
        "tint": {name: {"jumpLabel.color": color, "backLabel.color": color, "backArrow.stroke": color} for name, color in TINTS.items() if name != "selection"},
        "buttonRole": CARRIED["buttonVariants"],
        "pillDone": {"false": {"pillBox.fill": "token:shared.border.default", "pillBox.gap": 0, "pillCheck.width": 0, "pillCheck.opacity": 0, "pillText.color": "token:shared.text.slate"}},
        "hasGoal": {"false": no_goal},
    }
    kick = {**CARRIED["kick"], "state": "idle", "with": {"look": "header"}}
    bounce = {**CARRIED["bounce"], "state": "idle", "with": {"look": "card"}}
    return {
        "props": {
            "look": {"type": "enum", "values": ["ribbon", "card", "header", "block", "back"], "default": "card", "doc": "ribbon: the finish line while the day is open; card: TODAY DONE; header: the card over a PLAY AHEAD batch; block: a subject block's UP NEXT card (icon slot titleIcon, title, meta, JUMP TO); back: only the BACK TO button, a second instance under the card"},
            "goalTitle": {"type": "text", "default": "TODAY'S GOAL", "doc": "The finish line's label: TODAY'S GOAL, or BONUS GOAL under a batch"},
            "pill": {"type": "text", "default": "TODAY DONE", "doc": "TODAY DONE, or a batch's quip (SUPERB, EXTRA MILE, ON FIRE, UNSTOPPABLE, NEXT LEVEL, LEGENDARY)"},
            "title": {"type": "text", "default": "4 levels done", "doc": "Levels done on the page, e.g. 4 levels done"},
            "shortTitle": {"type": "text", "default": "4 levels", "doc": "The header's title over a batch, e.g. 4 levels"},
            "goalLabel": {"type": "text", "default": "THIS WEEK'S GOAL", "doc": "THIS WEEK'S GOAL or THIS MONTH'S GOAL"},
            "goalCount": {"type": "text", "default": "7 / 31 levels", "doc": "done / total levels"},
            "previousGoalCount": {"type": "text", "default": "3 / 31 levels", "doc": "The count before the day's last group, shown until reveal fills the bar"},
            "progress": {"type": "number", "default": 0.2258, "doc": "The goal's fill, done / total, 0 to 1"},
            "cardWidth": {"type": "number", "default": CARD_W, "doc": "The card's width: the footer's width less 32 (iOS insets the card 16 each side). The band shows its whole 14pt columns and the goal bar spans it less the 24pt padding"},
            "action": {"type": "text", "default": "UNLOCK NOW", "doc": "PLAY AHEAD, UNLOCK NOW when paywalled, JUMP TO <BLOCK> on a block card, BACK TO <BLOCK> in look back"},
            "tint": {"type": "enum", "values": list(TINTS), "default": "selection", "doc": "The section's tint on a secondary button's label and arrow (iOS SubjectCategory.tintColor, by hue): each passes 3:1 for the bold label on surfaces.card in Light and Dark. selection when the section has none"},
            "buttonRole": {"type": "enum", "values": ["secondary", "primary", "waiting"], "default": "secondary", "doc": "primary: PLAY AHEAD; secondary: UNLOCK NOW or JUMP TO on the card face in the tint; waiting: flat and disabled"},
            "meta": {"type": "text", "default": "12 levels", "doc": "The block card's level count under its title"},
            "pillDone": {"type": "bool", "default": True, "doc": "true: the green pill with a check (TODAY DONE); false: the gray UP NEXT pill"},
            "hasGoal": {"type": "bool", "default": True, "doc": "Whether the card shows this week's goal bar (iOS PathBlockBoundary.DayLabels.periodProgress)"},
        },
        "parts": parts(),
        "variants": variants,
        "states": {**CARRIED["states"], "pressed": {**CARRIED["states"]["pressed"], "backFace.extrude": 0, "backFace.shadowOpacity": 0}},
        "machine": [{"when": {"actionPressed": True}, "state": "pressed"}, {"state": "idle"}],
        "transitions": CARRIED["transitions"],
        "events": {"action": {"doc": "The card's button (PLAY AHEAD, UNLOCK NOW, JUMP TO or BACK TO) was tapped. Only the button presses: a tap on the card's body does nothing, as on iOS; accessibility activation sends tap"}},
        "accessibility": {"role": "button", "label": "=action"},
        "timelines": {"reveal": reveal(), "sparkle": sparkle(), "bounce": bounce, "added": added(), "kick": kick, "bonus": bonus()},
    }


doc = {
    "$schema": "../spec/bba.schema.json", "bba": 0, "name": "upNextCard",
    "doc": f"The path's footer, 1:1 with iOS HomeLevels.PathBlockBoundaryView, PathFinishRibbonView, PathPeriodProgressView, PathGoalBarSparksLayer and PathJumpButton. A subject block ends in its UP NEXT card (look block: gray pill, the subject icon in the slot titleIcon, the block's title and level count, and JUMP TO <BLOCK> in the section tint), and BACK TO <BLOCK> is a second instance in look back. On the daily plan, while the day is open it is a finish line (TODAY'S GOAL over a checkered band of whole 14pt columns); when the day's last level is done it grows into the TODAY DONE card (pill, levels done, THIS WEEK'S GOAL over an electric gold bar, and PLAY AHEAD or UNLOCK NOW); PLAY AHEAD shrinks it to a header over the thrown batch, which ends in a BONUS GOAL finish line. The host sets cardWidth to the footer's width less 32; the band's 14pt columns and the goal bar follow it.",
    "fps": FPS, "component": component(),
}
with open(f"{ROOT}/components/upNextCard.bba.json", "w") as out:
    json.dump(doc, out, indent=2, ensure_ascii=False)
print("card", CARD_H, "header", HEADER_H, "keys", sum(len(t["keys"]) for tl in doc["component"]["timelines"].values() for t in tl["tracks"]))
subprocess.run(["npm", "run", "--silent", "bba", "--", "fmt", "components/upNextCard.bba.json"], cwd=ROOT, check=True)
