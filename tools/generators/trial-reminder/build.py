import json

T = lambda t: "token:" + t
W, H = 342, 533
BELL = ("M12 2.5 C8.4 2.5 6 5.2 6 8.6 V13 L4.2 16.2 C3.8 16.9 4.3 17.8 5.1 17.8 H18.9 C19.7 17.8 20.2 16.9 19.8 16.2 "
        "L18 13 V8.6 C18 5.2 15.6 2.5 12 2.5 Z M9.4 19.2 H14.6 C14.4 20.6 13.3 21.6 12 21.6 C10.7 21.6 9.6 20.6 9.4 19.2 Z")
CHECK = "M6 12.5 L10.2 16.6 L18 8"
CALENDAR = "M5 6.5 H19 V19.5 H5 Z M5 10.5 H19 M9 4 V8 M15 4 V8"

parts = {}
intro, cues, shine = [], [], []


def tr(lst, part, field, keys, about=None):
    t = {"part": part, "field": field, "keys": keys}
    if about:
        t["doc"] = about
    lst.append(t)


def appear(lst, part, s, d=6, ease="easeOut"):
    tr(lst, part, "opacity", [[0, 0, "hold"], [s, 0, ease], [s + d, 1]])


# MARK: phone

PH_W, PH_H = 268, 460
PH_X = (W - PH_W) / 2
INSET = 8
SCREEN_W = PH_W - 2 * INSET
WINDOW_H = 338
STACK_Y = 172
CARD_W = SCREEN_W - 20
NOTE_W, NOTE_H = 318, 86
NOTE_INSIDE = CARD_W / NOTE_W
NOTE_Y = INSET + STACK_Y - NOTE_H * (1 - NOTE_INSIDE) / 2 - 2
GHOST_SHIFT = round(NOTE_H * NOTE_INSIDE + 8)
BODY = T("shared.accents.neutral.eel brightness(-0.25)")
RIM = T("shared.accents.neutral.wolf")
ON_WALL = T("shared.text.overlay")
SKELETON = T("shared.text.tertiary alpha(0.45)")
BUBBLE = ("M12 4.5 C7.3 4.5 3.5 7.6 3.5 11.5 C3.5 13.7 4.8 15.7 6.8 16.9 C6.6 18.1 5.9 19.2 5 19.9 "
          "C6.9 19.9 8.6 19.2 9.7 18.2 C10.4 18.4 11.2 18.5 12 18.5 C16.7 18.5 20.5 15.4 20.5 11.5 C20.5 7.6 16.7 4.5 12 4.5 Z")
HEART = ("M12 20.2 C11.6 20.2 11.2 20 10.9 19.8 C6.1 16.4 3 13.4 3 9.6 C3 6.9 5.1 4.8 7.7 4.8 C9.5 4.8 11 5.8 12 7.3 "
         "C13 5.8 14.5 4.8 16.3 4.8 C18.9 4.8 21 6.9 21 9.6 C21 13.4 17.9 16.4 13.1 19.8 C12.8 20 12.4 20.2 12 20.2 Z")
SIGNAL = "M0 7 H3 V10 H0 Z M4.5 5 H7.5 V10 H4.5 Z M9 2.5 H12 V10 H9 Z M13.5 0 H16.5 V10 H13.5 Z"
WIFI = ("M7 9.8 L4.7 7.4 C6 6.2 8 6.2 9.3 7.4 Z M2.4 5.1 C5 2.7 9 2.7 11.6 5.1 L10.4 6.3 C8.5 4.6 5.5 4.6 3.6 6.3 Z "
        "M0.1 2.8 C4 -0.9 10 -0.9 13.9 2.8 L12.7 4 C9.5 1 4.5 1 1.3 4 Z")


def side_button(x, y, h):
    return {"type": "rect", "width": 3, "height": h, "cornerRadius": 1.5, "alignX": "start", "alignY": "start",
        "translateX": x, "translateY": y, "fill": RIM}


def ghost(name, tile, glyph, about):
    bar = lambda w, x, y, h=6: {"type": "rect", "width": w, "height": h, "cornerRadius": h / 2, "alignX": "start",
        "alignY": "start", "translateX": x, "translateY": y, "fill": SKELETON}
    return {"type": "rect", "width": CARD_W, "height": 56, "cornerRadius": 18, "cornerStyle": "continuous",
        "alignY": "start", "translateY": STACK_Y + GHOST_SHIFT, "fill": T("shared.surfaces.card alpha(0.5)"), "doc": about,
        "children": {
            name + "Tile": {"type": "rect", "width": 26, "height": 26, "cornerRadius": 6.5, "cornerStyle": "continuous",
                "alignX": "start", "translateX": 11, "fill": tile, "children": {name + "Glyph": glyph}},
            name + "Line1": bar(64, 46, 14), name + "Line2": bar(134, 46, 26), name + "Line3": bar(94, 46, 37),
            name + "Time": {**bar(18, 0, 14, 5), "alignX": "end", "translateX": -12}}}


screen = {"type": "rect", "width": SCREEN_W, "height": PH_H - 2 * INSET, "alignX": "start", "alignY": "start",
    "translateX": INSET, "translateY": INSET, "cornerRadius": 38, "cornerStyle": "continuous", "clip": True,
    "fill": T("shared.accents.blue.deep"),
    "gradient": {"colors": [T("shared.accents.blue.deep"), T("shared.accents.purple.base"), T("shared.accents.orange.base")],
                 "locations": [0, 0.5, 0.85]},
    "doc": "The lock screen on the reminder day, with a blue to purple to orange wallpaper", "children": {
        "sheen": {"type": "ellipse", "width": 300, "height": 260, "alignX": "start", "alignY": "start",
            "translateX": -110, "translateY": -90,
            "gradient": {"colors": [T("shared.text.overlay alpha(0.22)"), T("shared.text.overlay alpha(0)")],
                         "radial": True, "start": [0.5, 0.5], "end": [1, 1]}, "doc": "Light across the wallpaper"},
        "island": {"type": "rect", "width": 78, "height": 23, "cornerRadius": 11.5, "alignY": "start", "translateY": 9,
            "fill": BODY, "doc": "The Dynamic Island"},
        "statusIcons": {"type": "group", "width": "hug", "height": 10, "stack": "row", "gap": 4, "alignX": "end",
            "alignY": "start", "translateX": -18, "translateY": 15, "doc": "Signal, Wi-Fi and battery", "children": {
                "signal": {"type": "path", "width": 15, "height": 9, "viewBox": [0, 0, 16.5, 10], "d": SIGNAL, "fill": ON_WALL},
                "wifi": {"type": "path", "width": 13, "height": 9, "viewBox": [0, -0.2, 14, 10], "d": WIFI, "fill": ON_WALL},
                "battery": {"type": "rect", "width": 21, "height": 10, "cornerRadius": 3, "stroke": T("shared.text.overlay alpha(0.5)"),
                    "strokeWidth": 1, "children": {
                        "batteryLevel": {"type": "rect", "width": 17, "height": 6, "cornerRadius": 1.5, "fill": ON_WALL}}}}},
        "lockDate": {"type": "text", "text": "=lockDate", "style": T("type.toastMessage"), "color": ON_WALL,
            "alignY": "start", "translateY": 38, "opacity": 0.85, "maxLines": 1, "doc": "The reminder day, as the lock screen writes it"},
        "lockTime": {"type": "text", "text": "9:41", "style": T("type.unlockCount"), "color": ON_WALL,
            "alignY": "start", "translateY": 54, "opacity": 0.95, "maxLines": 1, "doc": "The clock"},
        "ncLabel": {"type": "text", "text": "Notification Center", "style": T("type.body"), "color": ON_WALL,
            "alignX": "start", "alignY": "start", "translateX": 14, "translateY": 130, "maxLines": 1, "doc": "The list's heading"},
        "ncClear": {"type": "ellipse", "width": 18, "height": 18, "alignX": "end", "alignY": "start", "translateX": -12,
            "translateY": 131, "fill": T("shared.text.overlay alpha(0.22)"), "doc": "Clear all", "children": {
                "ncClearCross": {"type": "path", "width": 8, "height": 8, "viewBox": [0, 0, 10, 10], "d": "M2 2 L8 8 M8 2 L2 8",
                    "stroke": ON_WALL, "strokeWidth": 1.4}}},
        "ghostA": ghost("ghostA", T("shared.accents.green.base"),
            {"type": "path", "width": 18, "height": 18, "viewBox": [0, 0, 24, 24], "d": BUBBLE, "fill": ON_WALL},
            "A message already waiting, blurred to lines"),
        "ghostB": {**ghost("ghostB", T("shared.accents.neutral.polar"),
            {"type": "path", "width": 15, "height": 15, "viewBox": [0, 0, 24, 24], "d": HEART, "fill": T("shared.accents.red.base")},
            "A health reminder under it"), "translateY": STACK_Y + GHOST_SHIFT + 64}}}

parts["phoneWindow"] = {"type": "rect", "width": W, "height": WINDOW_H, "alignX": "start", "alignY": "start", "clip": True,
    "doc": "The top of an iPhone, cut off where the page fades it out", "children": {
        "actionButton": side_button(PH_X - 2, 78, 20),
        "volumeUp": side_button(PH_X - 2, 112, 36),
        "volumeDown": side_button(PH_X - 2, 156, 36),
        "sideButton": side_button(PH_X + PH_W - 1, 132, 58),
        "phone": {"type": "rect", "width": PH_W, "height": PH_H, "alignX": "start", "alignY": "start", "translateX": PH_X,
            "cornerRadius": 46, "cornerStyle": "continuous", "fill": BODY, "stroke": RIM, "strokeWidth": 1.5,
            "doc": "The phone: black bezel, titanium rim", "children": {"screen": screen}},
        "fade": {"type": "rect", "width": W, "height": 76, "alignY": "end",
            "gradient": {"colors": [T("shared.surfaces.page alpha(0)"), T("shared.surfaces.page")], "locations": [0, 0.85]},
            "doc": "The page fades the phone out"}}}

parts["note"] = {"type": "rect", "width": NOTE_W, "height": NOTE_H, "alignY": "start", "translateY": NOTE_Y,
    "cornerRadius": 24, "cornerStyle": "continuous", "fill": T("shared.surfaces.card"),
    "shadowColor": T("shared.shadow.default"), "shadowOpacity": 1, "shadowRadius": 20, "shadowOffsetY": 10,
    "doc": "The trial reminder push, as iOS draws it, with the copy the server sends (renewal-reminder deliver.ts). "
           "It lands on top of the stack, then lifts out of the phone", "children": {
        "appIconTile": {"type": "rect", "width": 38, "height": 38, "cornerRadius": 9, "cornerStyle": "continuous",
            "clip": True, "alignX": "start", "translateX": 14, "children": {
                "appIcon": {"type": "image", "src": "brainblastAppIcon", "width": 38, "height": 38, "fit": "cover"}}},
        "noteTitle": {"type": "text", "text": "=pushTitle", "style": T("type.toastMessage"), "color": T("shared.text.primary"),
            "alignX": "start", "alignY": "start", "translateX": 62, "translateY": 14, "width": NOTE_W - 62 - 50,
            "maxLines": 1, "minScale": 0.85},
        "noteNow": {"type": "text", "text": "now", "style": T("type.toastSubtitle"), "color": T("shared.text.secondary"),
            "alignX": "end", "alignY": "start", "translateX": -14, "translateY": 15, "doc": "When it arrived"},
        "noteMessage": {"type": "text", "text": "=pushMessage", "style": T("type.body"), "color": T("shared.text.primary"),
            "alignX": "start", "alignY": "start", "translateX": 62, "translateY": 34, "width": NOTE_W - 62 - 14, "maxLines": 2}}}

# MARK: timeline

ROW_Y = [WINDOW_H + 14, WINDOW_H + 70, WINDOW_H + 126]
ICON = 34
ICON_X = 20
rows = [
    ("full", "=todayLabel", "Full access", T("shared.status.feedback.success"), CHECK, True),
    ("remind", "=remindDay", "We remind you", T("shared.button.primaryBackground"), BELL, False),
    ("ends", "=endDay", "Trial ends", T("shared.accents.purple.base"), CALENDAR, True),
]
parts["track"] = {"type": "rect", "width": 4, "height": ROW_Y[2] - ROW_Y[0], "cornerRadius": 2,
    "alignX": "start", "alignY": "start", "translateX": ICON_X + ICON / 2 - 2, "translateY": ROW_Y[0] + ICON / 2,
    "fill": T("shared.progress.track"), "doc": "The line from today to the end of the trial"}
parts["trackFill"] = {"type": "rect", "width": 4, "height": ROW_Y[1] - ROW_Y[0], "cornerRadius": 2,
    "alignX": "start", "alignY": "start", "translateX": ICON_X + ICON / 2 - 2, "translateY": ROW_Y[0] + ICON / 2,
    "anchorY": 0, "fill": T("shared.button.primaryBackground"), "doc": "The days run from today to the reminder"}
for key, date, label, color, icon, stroked in rows:
    y = ROW_Y[[r[0] for r in rows].index(key)]
    glyph = ({"type": "path", "width": 20, "height": 20, "viewBox": [0, 0, 24, 24], "d": icon,
              "stroke": T("shared.text.overlay"), "strokeWidth": 2.6} if stroked else
             {"type": "path", "width": 19, "height": 19, "viewBox": [0, 0, 24, 24], "d": icon,
              "fill": T("shared.text.overlay"), "anchorY": 0.15})
    parts[key + "Row"] = {"type": "group", "width": W, "height": ICON, "alignX": "start", "alignY": "start",
        "translateY": y, "doc": f"{label}, and its day", "children": {
            key + "Pulse": {"type": "ellipse", "width": ICON, "height": ICON, "alignX": "start",
                "translateX": ICON_X, "stroke": color, "strokeWidth": 3, "strokeAlign": "center", "opacity": 0,
                "doc": "A ring that rings out from the icon"},
            key + "Icon": {"type": "ellipse", "width": ICON, "height": ICON, "alignX": "start", "translateX": ICON_X,
                "fill": color, "children": {key + "Glyph": glyph}},
            key + "Label": {"type": "text", "text": label, "style": T("type.title"), "color": T("shared.text.primary"),
                "alignX": "start", "translateX": ICON_X + ICON + 14, "maxLines": 1},
            key + "Date": {"type": "text", "text": date, "style": T("type.upNextMeta"), "color": T("shared.text.slate"),
                "alignX": "end", "translateX": -20, "maxLines": 1}}}

# MARK: intro

appear(intro, "phoneWindow", 0, 8)
tr(intro, "phone", "translateY", [[0, 40, "hold"], [0, 40, "spring(0.75)"], [26, 0]], "The phone rises in")
for part in ("actionButton", "volumeUp", "volumeDown", "sideButton"):
    tr(intro, part, "translateY", [[0, 40, "hold"], [0, 40, "spring(0.75)"], [26, 0]])
appear(intro, "lockDate", 8, 8)
appear(intro, "lockTime", 10, 10)
tr(intro, "lockTime", "scale", [[0, 0.9, "hold"], [10, 0.9, "easeOut"], [22, 1]])
appear(intro, "ncLabel", 14, 8)
appear(intro, "ncClear", 14, 8)
for k, g in enumerate(("ghostA", "ghostB")):
    appear(intro, g, 16 + 4 * k, 8)
for i, (key, *_r) in enumerate(rows):
    s = 14 + 6 * i
    appear(intro, key + "Row", s, 8)
    tr(intro, key + "Row", "translateX", [[0, -20, "hold"], [s, -20, "easeOut"], [s + 14, 0]])
    tr(intro, key + "Icon", "scale", [[0, 0, "hold"], [s + 2, 0, "spring(0.5)"], [s + 20, 1]])
appear(intro, "track", 14, 10)
tr(intro, "fullGlyph", "trim", [[0, 0, "hold"], [26, 0, "easeOut"], [38, 1]], "Today's check draws itself")
tr(intro, "endsGlyph", "trim", [[0, 0, "hold"], [34, 0, "easeOut"], [50, 1]])
F0, F1 = 40, 72
tr(intro, "trackFill", "scaleY", [[0, 0, "hold"], [F0, 0, "cubic(0.4, 0, 0.2, 1)"], [F1, 1]],
   "The days run down to the reminder")
appear(intro, "trackFill", F0, 2)
for n in range(3):
    cues.append({"at": F0 + 10 * n + 4, "emit": "haptic.tick"})

R = F1
tr(intro, "remindPulse", "scale", [[0, 1, "hold"], [R, 1, "easeOut"], [R + 26, 1.9]], "The reminder row rings")
tr(intro, "remindPulse", "opacity", [[0, 0, "hold"], [R, 0.9, "easeIn"], [R + 26, 0]])
tr(intro, "remindIcon", "scale", [[0, 0, "hold"], [22, 0, "spring(0.5)"], [40, 1, "hold"], [R, 1, "easeOut"],
    [R + 5, 1.2, "spring(0.45)"], [R + 26, 1]])
intro.pop(next(i for i, t in enumerate(intro) if t["part"] == "remindIcon" and t["field"] == "scale"))


def ring(lst, part, start, amp=0.42, about=None):
    keys = [[0, 0, "hold"], [start, 0, "easeOut"]]
    for k, a in enumerate([amp, -amp, amp * 0.75, -amp * 0.75, amp * 0.4, -amp * 0.4]):
        keys.append([start + 3 + 4 * k, round(a, 3), "easeInOut"])
    keys.append([start + 3 + 4 * 6, 0])
    tr(lst, part, "rotate", keys, about)


ring(intro, "remindGlyph", R + 2, about="The bell rings")
N = R + 2
P = N + 22
appear(intro, "note", N, 8)
tr(intro, "note", "translateY", [[0, -28, "hold"], [N, -28, "spring(0.7)"], [N + 20, 2, "hold"],
    [P, 2, "spring(0.6)"], [P + 26, 0]], "The reminder lands on top of the stack")
tr(intro, "note", "scale", [[0, NOTE_INSIDE * 0.9, "hold"], [N, NOTE_INSIDE * 0.9, "spring(0.7)"], [N + 20, NOTE_INSIDE, "hold"],
    [P, NOTE_INSIDE, "spring(0.6)"], [P + 26, 1]], "then lifts out of the phone, wider than it")
tr(intro, "note", "shadowOpacity", [[0, 0, "hold"], [P, 0, "easeOut"], [P + 14, 1]])
for k, g in enumerate(("ghostA", "ghostB")):
    tr(intro, g, "translateY", [[0, 12 - GHOST_SHIFT, "hold"], [16 + 4 * k, 12 - GHOST_SHIFT, "easeOut"],
        [30 + 4 * k, -GHOST_SHIFT, "hold"], [N, -GHOST_SHIFT, "spring(0.7)"], [N + 20, 0]], "The stack slides down to make room" if k == 0 else None)
cues += [{"at": N + 6, "emit": "haptic.tick"}, {"at": P + 4, "emit": "haptic.land", "value": 0.8},
    {"at": R, "emit": "reminded"}]
cues.sort(key=lambda c: c["at"])
INTRO_END = P + 44

# MARK: shine

SH = 240
ring(shine, "remindGlyph", 90, about="The bell rings again")
tr(shine, "remindPulse", "scale", [[0, 1, "hold"], [88, 1, "easeOut"], [114, 1.9, "hold"], [SH, 1.9]])
tr(shine, "remindPulse", "opacity", [[0, 0, "hold"], [88, 0.9, "easeIn"], [114, 0, "hold"], [SH, 0]])
tr(shine, "note", "scale", [[0, 1, "hold"], [88, 1, "easeOut"], [96, 1.03, "spring(0.5)"], [118, 1, "hold"], [SH, 1]],
   "The reminder nudges")

# MARK: document

doc = ("The paywall trust flow's trial reminder (screen after checkout): an iPhone's lock screen on the day they picked, "
       "where the trial reminder push lands on the stack and lifts out of the phone with the server's copy, over the trial's three days: full access "
       "today, the reminder, the end. intro: the days run down to the reminder, its bell rings and the push lands. "
       "shine loops after it. Generator: tools/generators/trial-reminder/build.py")
comp = {"width": W, "height": H, "states": {"idle": {}}, "machine": [{"state": "idle"}],
    "accessibility": {"role": "image", "label": "=accessibilityLabel"},
    "props": {
        "lockDate": {"type": "text", "default": "Tuesday, December 8", "doc": "The reminder day on the lock screen"},
        "pushTitle": {"type": "text", "default": "Your free trial ends Dec 10", "doc": "The push title (renewal-reminder)"},
        "pushMessage": {"type": "text", "default": "$119.99 after that. Tap to see how to cancel.",
            "doc": "The push body (renewal-reminder)"},
        "todayLabel": {"type": "text", "default": "Today", "doc": "When full access starts"},
        "remindDay": {"type": "text", "default": "Dec 8", "doc": "The reminder day they picked"},
        "endDay": {"type": "text", "default": "Dec 10", "doc": "When the trial ends"},
        "accessibilityLabel": {"type": "text",
            "default": "We'll remind you on December 8. Your free trial ends December 10.", "doc": "What VoiceOver reads"}},
    "parts": parts,
    "timelines": {
        "intro": {"duration": INTRO_END, "hold": True,
            "doc": "Plays once as the screen appears: the lock screen and the trial's days come in, the days run down to "
                   "the reminder, its bell rings and the push drops onto the lock screen. Holds its last frame.",
            "tracks": intro, "cues": cues},
        "shine": {"duration": SH, "loop": True,
            "doc": "Loops after intro: the reminder's bell rings again and the push nudges", "tracks": shine}}}
print(json.dumps({"doc": doc, "component": comp}))
