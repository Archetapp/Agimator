import json
T = lambda t: "token:" + t
W, H = 342, 533
X0, INNER = 16, 310

parts = {}
tracks_intro, cues_intro, tracks_shine = [], [], []

def tr(lst, part, field, keys, about=None):
    t = {"part": part, "field": field, "keys": keys}
    if about: t["doc"] = about
    lst.append(t)

def box(x, y, w, h, **kw):
    return dict(width=w, height=h, alignX="start", alignY="start", translateX=x, translateY=y, **kw)

def text(t, style, color, **kw):
    return {"type": "text", "text": t, "style": T(style), "color": T(color), "maxLines": 1, **kw}

CHECK = "M0.27 0.52 L0.44 0.68 L0.74 0.34"

def section(name, label, y):
    parts[name] = box(X0, y, 200, 16, type="group", doc=f"The {label} section label",
        children={name + "Text": text(label, "type.practiceSection", "shared.text.slate", alignX="start")})

SEG_W = INNER / 4
segments = ["All", "Math", "Reading", "Writing"]
seg = box(X0, 24, INNER, 40, type="rect", cornerRadius=12, cornerStyle="continuous",
    fill=T("shared.surfaces.grouped"),
    doc="The subject switch (All, Math, Reading, Writing) as on the Practice setup page")
seg_children = {"segPill": box(SEG_W + 4, 4, SEG_W - 8, 32, type="rect", cornerRadius=9, cornerStyle="continuous",
    fill=T("shared.surfaces.card"), stroke=T("shared.border.default"), strokeWidth=1,
    doc="The selected segment; it slides from All to Math")}
for i, name in enumerate(segments):
    key = name.lower()
    seg_children[f"seg{name}"] = box(i * SEG_W, 0, SEG_W, 40, type="group", children={
        f"seg{name}Off": text(name, "type.practiceSegment", "shared.text.slate",
            opacity=0 if name == "Math" else 1),
        f"seg{name}On": text(name, "type.practiceSegment", "shared.text.primary",
            opacity=1 if name == "Math" else 0)})
seg["children"] = seg_children
parts["segments"] = seg

def chip(name, label, x, y, w, selected):
    g = box(x, y, w, 38, type="group", doc=f"The {label} chip" + (", tapped on" if selected else ", left off"))
    ch = {
        name + "Base": {"type": "rect", "width": "fill", "height": "fill", "cornerRadius": 12,
            "cornerStyle": "continuous", "fill": T("shared.surfaces.card"),
            "stroke": T("shared.border.default"), "strokeWidth": 1.5},
        name + "Selected": {"type": "rect", "width": "fill", "height": "fill", "cornerRadius": 12,
            "cornerStyle": "continuous", "fill": T("shared.selection.fill"),
            "stroke": T("shared.button.primaryBackground"), "strokeWidth": 2, "opacity": 1 if selected else 0,
            "doc": "The selected look: selection fill with a 2pt blue border"},
        name + "Ring": box(10, 10, 18, 18, type="ellipse", stroke=T("shared.border.default"), strokeWidth=2),
        name + "Dot": box(10, 10, 18, 18, type="ellipse", fill=T("shared.button.primaryBackground"),
            scale=1 if selected else 0, children={
                name + "Check": {"type": "path", "d": CHECK, "viewBox": [0, 0, 1, 1], "width": 18, "height": 18,
                    "stroke": T("shared.button.primaryForeground"), "strokeWidth": 2.4}}),
        name + "Label": text(label, "type.practiceChip", "shared.text.primary", alignX="start",
            translateX=35),
    }
    g["children"] = ch
    parts[name] = g

section("topicsLabel", "TOPICS", 96)
topics = [("chipAlgebra", "Algebra", X0, 120, 118, True),
          ("chipAdvanced", "Advanced Math", X0 + 126, 120, 184, True),
          ("chipGeometry", "Geometry & Trig", X0, 166, 160, True),
          ("chipData", "Data Analysis", X0 + 168, 166, 142, False)]
for t in topics: chip(*t)
section("difficultyLabel", "DIFFICULTY", 232)
levels = [("chipEasy", "Easy", X0, 256, 88, False),
          ("chipMedium", "Medium", X0 + 96, 256, 114, True),
          ("chipHard", "Hard", X0 + 218, 256, 92, True)]
for t in levels: chip(*t)

section("questionsLabel", "QUESTIONS", 326)
counts = ["5", "10", "15", "20"]
parts["questionsValue"] = box(X0 + INNER - 80, 314, 80, 30, type="group",
    doc="The question count; it ticks up as the slider moves", children={
        f"value{c}": text(c, "type.practiceValue", "shared.text.primary", alignX="end",
            opacity=1 if c == "20" else 0) for c in counts})
SLIDER_Y, START_V, END_V, MAX_V = 366, 5, 20, 30
fill_at = lambda v: INNER * v / MAX_V
parts["slider"] = box(X0, SLIDER_Y, INNER, 8, type="rect", cornerRadius=4, fill=T("shared.progress.track"),
    doc="The question slider, 1 to 30", children={
        "sliderBar": box(0, 0, INNER, 8, type="rect", cornerRadius=4, clip=True, children={
            "sliderFill": box(round(fill_at(END_V) - INNER, 2), 0, INNER, 8, type="rect", cornerRadius=4,
                fill=T("shared.button.primaryBackground"))})})
parts["thumb"] = box(round(X0 + fill_at(END_V) - 14, 2), SLIDER_Y - 10, 28, 28, type="ellipse",
    fill=T("shared.surfaces.card"), stroke=T("shared.border.default"), strokeWidth=2,
    doc="The slider thumb, dragged from 5 to 20")

FY = 424
parts["footer"] = box(X0, FY, INNER, 64, type="group",
    doc="Where the setup lives: a rule and a line, no button, so the card reads as a preview and not a form to submit", children={
        "footerRule": box(0, 0, INNER, 1.5, type="rect", fill=T("shared.border.default")),
        "footerText": text("Any mix, anytime, in Practice", "type.practiceChip", "shared.text.slate", translateY=8)})

parts["tap"] = box(0, 0, 44, 44, type="ellipse", stroke=T("shared.button.primaryBackground"), strokeWidth=3,
    opacity=0, doc="A tap ripple that moves to each control as it is picked")

# MARK: intro
def appear(part, s, d=8, dy=14):
    tr(tracks_intro, part, "opacity", [[0, 0, "hold"], [s, 0, "easeOut"], [s + d, 1]])
    tr(tracks_intro, part, "translateY", [[0, dy, "hold"], [s, dy, "easeOut"], [s + d + 6, 0]])

order = ["segments", "topicsLabel", "chipAlgebra", "chipAdvanced", "chipGeometry", "chipData",
    "difficultyLabel", "chipEasy", "chipMedium", "chipHard", "questionsLabel", "questionsValue",
    "slider", "thumb"]
for i, p in enumerate(order):
    appear(p, 2 + 3 * i)

taps = []
def tap(at, cx, cy):
    taps.append((at, cx, cy))
    cues_intro.append({"at": at, "emit": "haptic.tick"})

def flip_segment(at):
    pill_from, pill_to = -SEG_W, 0
    tr(tracks_intro, "segPill", "translateX", [[0, pill_from, "hold"], [at, pill_from, "spring(0.7)"], [at + 16, pill_to]],
       "The pill slides from All to Math")
    for name, on_at_start in [("All", True), ("Math", False)]:
        tr(tracks_intro, f"seg{name}On", "opacity", [[0, 1 if on_at_start else 0, "hold"], [at, 1 if on_at_start else 0, "easeOut"], [at + 8, 0 if on_at_start else 1]])
        tr(tracks_intro, f"seg{name}Off", "opacity", [[0, 0 if on_at_start else 1, "hold"], [at, 0 if on_at_start else 1, "easeOut"], [at + 8, 1 if on_at_start else 0]])

SEG_AT = 52
flip_segment(SEG_AT)
tap(SEG_AT, X0 + SEG_W * 1.5, 44)

def pick(name, at):
    p = parts[name]
    tr(tracks_intro, name + "Selected", "opacity", [[0, 0, "hold"], [at, 0, "easeOut"], [at + 6, 1]])
    tr(tracks_intro, name + "Dot", "scale", [[0, 0, "hold"], [at, 0, "spring(0.5)"], [at + 18, 1]])
    tr(tracks_intro, name + "Check", "trim", [[0, 0, "hold"], [at + 4, 0, "easeOut"], [at + 14, 1]], "The check draws on")
    tr(tracks_intro, name, "scale", [[0, 1, "hold"], [at, 0.94, "spring(0.5)"], [at + 16, 1]], "Presses in and springs back")
    tap(at, p["translateX"] + p["width"] / 2, p["translateY"] + 19)

for name, at in [("chipAlgebra", 76), ("chipAdvanced", 92), ("chipGeometry", 108), ("chipMedium", 130), ("chipHard", 144)]:
    pick(name, at)

D0, D1 = 166, 206
thumb_x = lambda v: round(X0 + fill_at(v) - 14, 2)
drag = round(fill_at(START_V) - fill_at(END_V), 2)
tr(tracks_intro, "thumb", "translateX", [[0, drag, "hold"], [D0, drag, "easeInOut"], [D1, 0]],
   "The thumb drags from 5 to 20")
tr(tracks_intro, "thumb", "scale", [[0, 1, "hold"], [D0 - 4, 1, "easeOut"], [D0 + 2, 1.15, "hold"], [D1, 1.15, "easeOut"], [D1 + 8, 1]])
tr(tracks_intro, "sliderFill", "translateX", [[0, drag, "hold"], [D0, drag, "easeInOut"], [D1, 0]])
tap(D0 - 4, X0 + fill_at(START_V), SLIDER_Y + 4)
steps = [(36, "5"), (176, "10"), (189, "15"), (D1 - 2, "20")]
for i, (at, c) in enumerate(steps):
    keys = [[0, 0, "hold"]]
    if i == 0:
        keys = [[0, 0, "hold"], [at, 0, "easeOut"], [at + 6, 1, "hold"], [steps[1][0], 1, "easeOut"], [steps[1][0] + 4, 0]]
    else:
        keys += [[at, 0, "easeOut"], [at + 4, 1]]
        if i < len(steps) - 1:
            keys[-1].append("hold")
            keys += [[steps[i + 1][0], 1, "easeOut"], [steps[i + 1][0] + 4, 0]]
        cues_intro.append({"at": at, "emit": "haptic.tick"})
    tr(tracks_intro, f"value{c}", "opacity", keys)
    if i > 0:
        tr(tracks_intro, f"value{c}", "scale", [[0, 1.25, "hold"], [at, 1.25, "easeOut"], [at + 10, 1]])

S = 214
tr(tracks_intro, "footer", "opacity", [[0, 0, "hold"], [S, 0, "easeOut"], [S + 14, 1]], "The Practice line fades in once the setup is done")
tr(tracks_intro, "footer", "translateY", [[0, 10, "hold"], [S, 10, "easeOut"], [S + 18, 0]])
cues_intro += [{"at": S + 8, "emit": "landed"}, {"at": S + 8, "emit": "haptic.land", "value": 0.8}]

tx, ty, to, ts = [[0, 0, "hold"]], [[0, 0, "hold"]], [[0, 0, "hold"]], [[0, 0.4, "hold"]]
for at, cx, cy in taps:
    tx.append([at, round(cx - 22, 2), "hold"]); ty.append([at, round(cy - 22, 2), "hold"])
    to += [[at, 0.7, "easeOut"], [at + 14, 0, "hold"]]
    ts += [[at, 0.4, "easeOut"], [at + 14, 1.4, "hold"]]
for k in (tx, ty, to, ts):
    k.sort(key=lambda key: key[0])
tr(tracks_intro, "tap", "translateX", tx, "The ripple jumps to each control")
tr(tracks_intro, "tap", "translateY", ty)
tr(tracks_intro, "tap", "opacity", to)
tr(tracks_intro, "tap", "scale", ts)
cues_intro.sort(key=lambda c: c["at"])

# MARK: shine
for i, name in enumerate(["chipAlgebra", "chipAdvanced", "chipGeometry", "chipMedium", "chipHard"]):
    s = 120 + 6 * i
    tr(tracks_shine, name + "Dot", "scale", [[0, 1, "hold"], [s, 1, "easeOut"], [s + 8, 1.25, "easeIn"], [s + 18, 1, "hold"], [240, 1]],
       "The checks pop in a wave")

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

doc = ("The paywall trust flow's practice-unlocked showcase (Figma A4): a Custom Practice setup builds itself. "
       "The subject switch slides to Math, Algebra, Advanced Math and Geometry & Trig are tapped on, Medium and Hard "
       "picked, the question slider drags from 5 to 20, and a line says it lives in Practice. No START button, so it reads as a preview")
card = {"type": "rect", "width": "fill", "height": "fill", "cornerRadius": 28, "cornerStyle": "continuous",
    "fill": T("shared.surfaces.page"), "clip": True,
    "doc": "The showcase box: the page color with no border (Jared 12-07), so the setup sits on the page", "children": parts}
comp = {"width": W, "height": H, "states": {"idle": {}}, "machine": [{"state": "idle"}],
    "accessibility": {"role": "image", "label": "=accessibilityLabel"},
    "props": {"accessibilityLabel": {"type": "text",
        "default": "Practice setup: pick a subject, topics, difficulty and how many questions",
        "doc": "What VoiceOver reads"}},
    "parts": {"card": card},
    "timelines": {
        "intro": {"duration": INTRO_END + 6, "hold": True,
            "doc": "Plays once as the screen appears: the setup slides in, then each control is tapped: Math, three topics, Medium and Hard, the slider to 20, and the Practice line fades in. Holds its last frame.",
            "tracks": tracks_intro, "cues": cues_intro},
        "shine": {"duration": 240, "loop": True,
            "doc": "Loops after intro: the checks pop in a wave",
            "tracks": tracks_shine}}}
print(json.dumps({"doc": doc, "component": comp}))
