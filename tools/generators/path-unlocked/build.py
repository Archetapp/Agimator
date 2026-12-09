import json, math
T = lambda t: "token:" + t
W, H = 342, 533
DIGIT_W, DIGIT_H = 41, 76
WIDE = "M62.38 -56.14 L82.75 -39.04 L-20.09 83.53 L-40.47 66.43 Z"
THIN = "M89.19 -33.64 L103.74 -21.43 L0.90 101.14 L-13.66 88.93 Z"

parts = {}
tracks_intro, cues_intro, tracks_shine = [], [], []

def tr(lst, part, field, keys, about=None):
    t = {"part": part, "field": field, "keys": keys}
    if about: t["doc"] = about
    lst.append(t)

def at(w, h, cx, cy, **kw):
    return dict(width=w, height=h, alignX="start", alignY="start",
                translateX=round(cx - w / 2, 2), translateY=round(cy - h / 2, 2), **kw)

parts["card"] = {"type": "rect", "width": "fill", "height": "fill", "cornerRadius": 28,
    "cornerStyle": "continuous", "fill": T("shared.surfaces.page"),
    "stroke": T("shared.border.default"), "strokeWidth": 1.5,
    "doc": "The showcase box: the page color inside a 1.5pt border, 28pt corners"}

def coin(name, label, cx, cy, s, big=False):
    g = at(84, 74, cx, cy + 5 * s, type="group", scale=round(s, 4))
    g["doc"] = f"Level coin {label}: the Home path coin (levelButton's 84 x 64 face on a 10pt extrusion) at {round(s*84)}pt"
    ch = {}
    if big:
        ch[name + "Halo"] = {"type": "ellipse", "width": 94.64, "height": 85.04,
            "fill": T("shared.accents.blue.soft alpha(0.45)"), "opacity": 0,
            "doc": "The unlock flash behind the ring (levelButton halo)"}
        ch[name + "Shock"] = {"type": "ellipse", "width": 84, "height": 74, "stroke": T("shared.accents.blue.soft"),
            "strokeWidth": 5, "strokeAlign": "center", "opacity": 0,
            "doc": "The shockwave that rings out as the coin lands"}
        ch[name + "Ring"] = {"type": "ellipse", "width": 94.64, "height": 85.04, "stroke": T("shared.accents.blue.soft"),
            "strokeWidth": 8, "scale": 1.06, "opacity": 1,
            "doc": "The current level ring (levelButton ringPulse), in accents.blue.soft as on the Figma A2 screen"}
    face = {"type": "ellipse", "width": 84, "height": 64, "alignY": "start", "viewAngle": "acos(64 / 84)",
        "extrude": 10, "fill": T("shared.button.primaryBackground"),
        "extrudeFill": T("shared.accents.blue.deep"), "backFill": T("shared.accents.blue.deep"), "children": {}}
    if big:
        face["children"][name + "Glints"] = {"type": "ellipse", "width": 74, "height": 54, "clip": True, "opacity": 0.28,
            "doc": "Clips the glint sweep to the face (levelButton glints)",
            "children": {
                name + "WideSweep": {"type": "path", "d": WIDE, "viewBox": [0, 0, 74, 54], "width": 74, "height": 54,
                    "fill": T("shared.text.overlay"), "translateX": -117.6},
                name + "ThinSweep": {"type": "path", "d": THIN, "viewBox": [0, 0, 74, 54], "width": 74, "height": 54,
                    "fill": T("shared.text.overlay"), "translateX": -117.6}}}
    face["children"][name + "Number"] = {"type": "text", "text": label, "style": T("type.levelNumber"),
        "color": T("shared.button.primaryForeground"), "maxLines": 1, **({"scale": 0.82} if big else {})}
    ch[name + "Face"] = face
    if big:
        for i in range(6):
            a = -math.pi / 2 + i * math.pi / 3 + 0.3
            ch[f"{name}Spark{i}"] = {"type": "path", "width": 11 if i % 2 == 0 else 8, "height": 11 if i % 2 == 0 else 8,
                "viewBox": [0, 0, 1, 1], "d": "M0.5 0 L1 0.5 L0.5 1 L0 0.5 Z",
                "fill": T("shared.accents.yellow.base" if i % 2 == 0 else "shared.accents.blue.soft"), "opacity": 0,
                "doc": f"A spark thrown out at {round(math.degrees(a))} degrees as the coin lands"}
    g["children"] = ch
    parts[name] = g

coin("coin1", "1", 57, 69, 54 / 84)
coin("coin2", "2", 121, 51, 54 / 84)
coin("coin3", "3", 185, 69, 54 / 84)
for i, x in enumerate([226, 240, 254]):
    parts[f"dot{i}"] = at(8, 8, x, 70, type="ellipse", fill=T("shared.progress.track"),
        doc="A step of the trail to the current level")
    parts[f"dotLit{i}"] = at(8, 8, x, 70, type="ellipse", fill=T("shared.accents.blue.base"), opacity=1,
        doc="The step lit blue as the path unlocks")
coin("big", "=total", 295, 63, 66 / 84, big=True)

cols = {"hundreds": 10, "tens": 20, "ones": 40}
ROLL_AT = {"hundreds": "hundreds", "tens": "10 + tens", "ones": "30 + ones"}
count = at(DIGIT_W * 3, DIGIT_H, W / 2, 156, type="group", stack="row",
    doc="The level count as an odometer: each digit's column rolls up to its digit (params hundreds, tens, ones)")
count["children"] = {}
for name, n in cols.items():
    count["children"][f"{name}Window"] = {"type": "rect", "width": DIGIT_W, "height": DIGIT_H, "clip": True,
        "children": {f"{name}Roll": {"type": "group", "stack": "column", "width": DIGIT_W, "height": "hug",
            "alignY": "start", "translateY": f"-{DIGIT_H} * ({ROLL_AT[name]})", "children": {
                f"{name}Digit{k}": {"type": "text", "text": str(k % 10), "style": T("type.unlockCount"),
                    "color": T("shared.text.primary"), "maxLines": 1} for k in range(n)}}}}
parts["count"] = count
parts["caption"] = {"type": "text", "text": "levels, all yours", "style": T("type.unlockCaption"),
    "color": T("shared.text.slate"), "alignY": "start", "translateY": 196}

rows = [("math", "Math", "mathCount", "blue", 248, "mathShare"),
        ("reading", "Reading", "readingCount", "green", 304, "readingShare"),
        ("writing", "Writing", "writingCount", "purple", 360, "writingShare")]
for key, label, prop, acc, y, share in rows:
    bw = f"264 * {share}"
    parts[key + "Row"] = {"type": "group", "width": W, "height": 52, "alignX": "start", "alignY": "start",
        "translateY": y, "doc": f"{label}: its subject coin, name, level count and share of the path", "children": {
        key + "Coin": {"type": "ellipse", "width": 26, "height": 22, "alignX": "start", "alignY": "start",
            "translateX": 20, "translateY": 2, "viewAngle": "acos(22 / 26)", "extrude": 4,
            "fill": T(f"shared.accents.{acc}.base"), "extrudeFill": T(f"shared.accents.{acc}.strong")},
        key + "Label": {"type": "text", "text": label, "style": T("type.title"), "color": T("shared.text.primary"),
            "alignX": "start", "alignY": "start", "translateX": 58, "translateY": -1},
        key + "Count": {"type": "text", "text": "=" + prop, "style": T("type.unlockRowCount"),
            "color": T("shared.text.primary"), "alignX": "end", "alignY": "start", "translateX": -20, "translateY": 0},
        key + "Track": {"type": "rect", "width": 264, "height": 8, "cornerRadius": 4, "alignX": "start",
            "alignY": "start", "translateX": 58, "translateY": 30, "fill": T("shared.progress.track")},
        key + "Bar": {"type": "rect", "width": bw, "height": 8, "cornerRadius": 4, "clip": True, "alignX": "start",
            "alignY": "start", "translateX": 58, "translateY": 30, "children": {
            key + "Fill": {"type": "rect", "width": bw, "height": 8, "cornerRadius": 4,
                "fill": T(f"shared.accents.{acc}.base")}}}}}

for k, (key, val, lab, x) in enumerate([("questions", "=questions", "questions", 16)]):
    parts[key + "Card"] = {"type": "rect", "width": 310, "height": 84, "cornerRadius": 18, "cornerStyle": "continuous",
        "fill": T("shared.surfaces.grouped"), "alignX": "start", "alignY": "start", "translateX": x, "translateY": 424,
        "stack": "column", "gap": 5, "padding": [14, 0, 0, 0], "children": {
        key + "Value": {"type": "text", "text": val, "style": T("type.statValue"), "color": T("shared.text.primary"), "alignY": "start"},
        key + "Label": {"type": "text", "text": lab, "style": T("type.unlockStatLabel"), "color": T("shared.text.slate"), "alignY": "start"}}}

# MARK: intro
def appear(part, s, d=6, ease="easeOut"):
    tr(tracks_intro, part, "opacity", [[0, 0, "hold"], [s, 0, ease], [s + d, 1]])

FALL = "cubic(.55,0,.9,.6)"
for i, s in enumerate([0, 7, 14]):
    c = f"coin{i+1}"; land = s + 28
    appear(c, s, 4)
    tr(tracks_intro, c, "translateY", [[0, -90, "hold"], [s, -90, FALL], [land, 0]], f"Coin {i+1} drops in")
    tr(tracks_intro, c, "scale", [[0, 0.7, "hold"], [s, 0.7, "easeOut"], [land, 1]])
    tr(tracks_intro, c + "Face", "tiltX", [[0, "2*pi", "hold"], [s, "2*pi", "cubic(.25,.5,.45,1)"], [land, 0]])
    tr(tracks_intro, c + "Face", "extrude", [[0, 10, "hold"], [land, 3, "easeOut"], [land + 9, 10]], "Lands pressed and springs back up")
    cues_intro.append({"at": land, "emit": "haptic.land", "value": 0.5})
for i in range(3):
    s = 34 + 4 * i
    appear(f"dot{i}", s, 4)
    tr(tracks_intro, f"dot{i}", "scale", [[0, 0, "hold"], [s, 0, "spring(0.5)"], [s + 14, 1]])
    l = 52 + 5 * i
    appear(f"dotLit{i}", l, 4)
    tr(tracks_intro, f"dotLit{i}", "scale", [[0, 1.6, "hold"], [l, 1.6, "easeOut"], [l + 10, 1]])
    cues_intro.append({"at": l, "emit": "haptic.tick"})
B, BL = 62, 96
appear("big", B, 4)
tr(tracks_intro, "big", "translateY", [[0, -120, "hold"], [B, -120, FALL], [BL, 0]], "The current level drops in")
tr(tracks_intro, "big", "scale", [[0, 0.7, "hold"], [B, 0.7, "easeOut"], [BL, 1]])
tr(tracks_intro, "bigFace", "tiltX", [[0, "4*pi", "hold"], [B, "4*pi", "cubic(.25,.5,.45,1)"], [BL, 0]], "Two flips on the way down")
tr(tracks_intro, "bigFace", "extrude", [[0, 10, "hold"], [BL, 3, "easeOut"], [BL + 10, 10]])
tr(tracks_intro, "bigHalo", "scale", [[0, 0.98, "hold"], [BL, 0.98, "easeOut"], [BL + 12, 1.25]], "Unlock flash (levelButton unlock)")
tr(tracks_intro, "bigHalo", "opacity", [[0, 0, "hold"], [BL, 1, "easeOut"], [BL + 12, 0]])
tr(tracks_intro, "bigRing", "scale", [[0, 0.86, "hold"], [BL, 0.86, "cubic(0.15, 0.85, 0.3, 1)"], [BL + 24, 1]])
tr(tracks_intro, "bigRing", "opacity", [[0, 0, "hold"], [BL, 0.6, "cubic(0.15, 0.85, 0.3, 1)"], [BL + 24, 1]])
tr(tracks_intro, "bigShock", "scale", [[0, 1, "hold"], [BL, 1, "easeOut"], [BL + 30, 1.8]])
tr(tracks_intro, "bigShock", "opacity", [[0, 0, "hold"], [BL, 0.9, "easeIn"], [BL + 30, 0]])
for i in range(6):
    a = -math.pi / 2 + i * math.pi / 3 + 0.3
    r = 78 if i % 2 == 0 else 64
    sp = f"bigSpark{i}"
    tr(tracks_intro, sp, "opacity", [[0, 0, "hold"], [BL + 2, 1, "hold"], [BL + 40, 0]])
    tr(tracks_intro, sp, "translateX", [[0, 0, "hold"], [BL + 2, 0, "easeOut"], [BL + 30, round(r * math.cos(a), 1)]])
    tr(tracks_intro, sp, "translateY", [[0, 0, "hold"], [BL + 2, 0, "easeOut"], [BL + 30, round(r * 0.88 * math.sin(a), 1)]])
    tr(tracks_intro, sp, "scale", [[0, 0, "hold"], [BL + 2, 0, "easeOut"], [BL + 16, 1.2, "easeIn"], [BL + 40, 0]])
    tr(tracks_intro, sp, "rotate", [[0, 0, "hold"], [BL + 2, 0], [BL + 40, "pi"]])
cues_intro += [{"at": BL, "emit": "landed"}, {"at": BL, "emit": "haptic.levelUnlocked"}]

C = 100
appear("count", C, 6)
tr(tracks_intro, "count", "translateY", [[0, 12, "hold"], [C, 12, "easeOut"], [C + 12, 0]])
ROLL = "cubic(0.3, 0, 0.12, 1)"
for name, end, expr in [("hundreds", 146, "hundreds"), ("tens", 152, "10 + tens"), ("ones", 158, "30 + ones")]:
    tr(tracks_intro, f"{name}Roll", "translateY", [[0, f"{DIGIT_H} * ({expr})", "hold"], [C, f"{DIGIT_H} * ({expr})", ROLL], [end, 0]],
       f"The {name} column rolls up to its digit")
tr(tracks_intro, "count", "scale", [[0, 1, "hold"], [158, 1, "easeOut"], [164, 1.08, "easeInOut"], [176, 1]], "Pops as the last digit lands")
cues_intro.append({"at": 158, "emit": "haptic.land", "value": 0.8})
appear("caption", 150, 10)
tr(tracks_intro, "caption", "translateY", [[0, 10, "hold"], [150, 10, "easeOut"], [164, 0]])

for i, (key, *_r) in enumerate(rows):
    r = 150 + 8 * i
    appear(key + "Row", r, 12)
    tr(tracks_intro, key + "Row", "translateX", [[0, -24, "hold"], [r, -24, "easeOut"], [r + 16, 0]])
    tr(tracks_intro, key + "Coin", "scale", [[0, 0, "hold"], [r + 4, 0, "spring(0.5)"], [r + 22, 1]])
    tr(tracks_intro, key + "Fill", "translateX", [[0, "-264 * " + rows[i][5], "hold"], [r + 10, "-264 * " + rows[i][5], "cubic(0.3, 0, 0.2, 1)"], [r + 50, 0]], "The bar fills to its share")
    appear(key + "Count", r + 44, 6)
    tr(tracks_intro, key + "Count", "scale", [[0, 1.3, "hold"], [r + 44, 1.3, "easeOut"], [r + 56, 1]])
    cues_intro.append({"at": r + 44, "emit": "haptic.tick"})
for k, key in enumerate(["questions"]):
    r = 206 + 8 * k
    appear(key + "Card", r, 8)
    tr(tracks_intro, key + "Card", "translateY", [[0, 28, "hold"], [r, 28, "spring(0.6)"], [r + 26, 0]])
cues_intro.sort(key=lambda c: c["at"])

# MARK: shine
tr(tracks_shine, "bigRing", "scale", [[0, 1, "easeInOut"], [60, 1.05, "easeInOut"], [120, 1, "easeInOut"], [180, 1.05, "easeInOut"], [240, 1]], "The ring breathes")
tr(tracks_shine, "bigRing", "opacity", [[0, 1, "easeInOut"], [60, 0.85, "easeInOut"], [120, 1, "easeInOut"], [180, 0.85, "easeInOut"], [240, 1]])
for p in ["bigWideSweep", "bigThinSweep"]:
    tr(tracks_shine, p, "translateX", [[0, 0, "hold"], [20, 0, "cubic(0.42, 0, 0.58, 1)"], [44, 235.2, "hold"], [240, 235.2]], "The glint sweeps across the face")
for i, c in enumerate(["coin1", "coin2", "coin3"]):
    s = 120 + 8 * i
    tr(tracks_shine, c, "translateY", [[0, 0, "hold"], [s, 0, "easeOut"], [s + 10, -9, "easeIn"], [s + 20, 0, "hold"], [240, 0]], "A hop that waves along the trail")
for i in range(3):
    s = 144 + 4 * i
    tr(tracks_shine, f"dotLit{i}", "scale", [[0, 1, "hold"], [s, 1, "easeOut"], [s + 6, 1.5, "easeIn"], [s + 14, 1, "hold"], [240, 1]])
tr(tracks_shine, "bigFace", "translateY", [[0, 0, "hold"], [158, 0, "easeOut"], [172, -16, "easeIn"], [186, 0, "hold"], [240, 0]], "The current level hops and flips")
tr(tracks_shine, "bigFace", "tiltX", [[0, 0, "hold"], [158, 0, "cubic(0.42, 0, 0.58, 1)"], [186, "-2*pi", "hold"], [240, "-2*pi"]])
tr(tracks_shine, "bigFace", "extrude", [[0, 10, "hold"], [186, 3, "easeOut"], [195, 10, "hold"], [240, 10]])

# MARK: pace
def quicken(tracks, cues, factor):
    """Plays the intro faster: every key and cue frame scaled by factor, kept in order."""
    for t in tracks:
        last = None
        for k in t["keys"]:
            f = 0 if k[0] == 0 else max(1, round(k[0] * factor))
            if last is not None and f <= last:
                f = last + 1
            k[0] = f
            last = f
    for c in cues:
        c["at"] = round(c["at"] * factor)
    return max(k[0] for t in tracks for k in t["keys"])

INTRO_SPEED = 0.62
INTRO_END = quicken(tracks_intro, cues_intro, INTRO_SPEED)

doc = ("The paywall trust flow's path-unlocked showcase (Figma A2 4064:29737): the first three level coins drop onto "
       "the path, the trail lights up to the current level, which falls, flips and unlocks with a ring, then the level "
       "count rolls up like an odometer, the Math, Reading and Writing bars fill, and the question count rises in")
card = parts.pop("card")
card["clip"] = True
card["children"] = parts
card["doc"] += "; it clips everything, so the coins fall in from its top edge"
parts = {"card": card}
comp = {"width": W, "height": H, "states": {"idle": {}}, "machine": [{"state": "idle"}],
    "accessibility": {"role": "image", "label": "=accessibilityLabel"},
    "props": {
        "total": {"type": "text", "default": "664", "doc": "The level count on the current coin"},
        "mathCount": {"type": "text", "default": "335", "doc": "Math levels"},
        "readingCount": {"type": "text", "default": "202", "doc": "Reading levels"},
        "writingCount": {"type": "text", "default": "127", "doc": "Writing levels"},
        "mathShare": {"type": "number", "default": 1, "doc": "Math bar length, a share of the longest subject"},
        "readingShare": {"type": "number", "default": 0.603, "doc": "Reading bar length (202 / 335)"},
        "writingShare": {"type": "number", "default": 0.379, "doc": "Writing bar length (127 / 335)"},
        "questions": {"type": "text", "default": "2,816", "doc": "Questions across the path"},
        "hundreds": {"type": "number", "default": 6, "doc": "The count's hundreds digit (the odometer rests on it)"},
        "tens": {"type": "number", "default": 6, "doc": "The count's tens digit"},
        "ones": {"type": "number", "default": 4, "doc": "The count's ones digit"},
        "accessibilityLabel": {"type": "text", "default": "664 levels unlocked: Math 335, Reading 202, Writing 127", "doc": "What VoiceOver reads"}},
    "parts": parts,
    "timelines": {
        "intro": {"duration": INTRO_END + 6, "hold": True,
            "doc": "Plays once as the screen appears: coins drop, the trail lights, the current level unlocks, the count rolls up from 000 to its digits, bars fill and the question count rises. Holds its last frame.",
            "tracks": tracks_intro, "cues": cues_intro},
        "shine": {"duration": 240, "loop": True,
            "doc": "Loops after intro: the ring breathes, a glint sweeps the current coin, a hop waves along the trail and the current coin hops and flips once",
            "tracks": tracks_shine}}}
print(json.dumps({"doc": doc, "component": comp}))
