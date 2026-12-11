import 'dart:convert';
import 'dart:math' as math;

import 'easing.dart';
import 'expr.dart';

/// A straight-alpha sRGB color with channels in `[0.0, 1.0]`.
class AgimRgba {
  final double r;
  final double g;
  final double b;
  final double a;

  const AgimRgba(this.r, this.g, this.b, [this.a = 1.0]);

  static const AgimRgba clear = AgimRgba(0, 0, 0, 0);
  static const AgimRgba placeholder = AgimRgba(0.5, 0.5, 0.5, 1.0);

  factory AgimRgba.fromList(List<num> channels) {
    if (channels.length < 3) {
      return AgimRgba.clear;
    }
    return AgimRgba(
      channels[0].toDouble(),
      channels[1].toDouble(),
      channels[2].toDouble(),
      channels.length >= 4 ? channels[3].toDouble() : 1.0,
    );
  }

  /// Parses `#rrggbb` or `#rrggbbaa` into straight-alpha sRGB `[0, 1]`.
  factory AgimRgba.fromHex(String hex) {
    final list = parseHexColor(hex);
    return AgimRgba(list[0], list[1], list[2], list[3]);
  }

  /// Converts to a 4-element `[r, g, b, a]` list.
  List<double> toList() => <double>[r, g, b, a];

  /// Packs into an `0xAARRGGBB` 32-bit integer suitable for Flutter's `Color(...)`.
  int toArgb32() {
    int ch(double v) => (v.clamp(0.0, 1.0) * 255.0).round() & 0xff;
    return (ch(a) << 24) | (ch(r) << 16) | (ch(g) << 8) | ch(b);
  }

  /// Linearly interpolates each RGBA channel toward [other] by [t].
  AgimRgba lerp(AgimRgba other, double t) => AgimRgba(
        r + (other.r - r) * t,
        g + (other.g - g) * t,
        b + (other.b - b) * t,
        a + (other.a - a) * t,
      );

  /// Applies HSB brightness/saturation offsets and alpha multiplier.
  AgimRgba withAdjustments({
    double brightness = 0.0,
    double saturation = 0.0,
    double alpha = 1.0,
  }) {
    if (brightness == 0.0 && saturation == 0.0) {
      return AgimRgba(r, g, b, math.min(1.0, a * alpha));
    }
    final hsb = rgbToHsb(r, g, b);
    final rgb = hsbToRgb(
      hsb[0],
      (hsb[1] + saturation).clamp(0.0, 1.0),
      (hsb[2] + brightness).clamp(0.0, 1.0),
    );
    return AgimRgba(rgb[0], rgb[1], rgb[2], math.min(1.0, a * alpha));
  }

  @override
  String toString() => 'AgimRgba($r, $g, $b, $a)';
}

/// Resolves a theme token path (without leading `token:`) to `[r, g, b, a]` in `[0, 1]`.
typedef AgimColorResolver = List<double> Function(String token);

/// HSB adjustments attached to a color reference string.
class AgimColorAdjust {
  final double brightness;
  final double saturation;
  final double alpha;

  const AgimColorAdjust({
    this.brightness = 0.0,
    this.saturation = 0.0,
    this.alpha = 1.0,
  });
}

/// Parsed color token reference (`token:path [brightness(x)] [saturation(x)] [alpha(x)]`).
class AgimColorRef {
  final String token;
  final AgimColorAdjust adjust;

  const AgimColorRef(this.token, this.adjust);
}

final RegExp _hexColorPattern = RegExp(r'^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$');
final RegExp _colorAdjustPattern =
    RegExp(r'^(brightness|saturation|alpha)\((-?\d+(?:\.\d+)?)\)$');
final RegExp _tokenRefPattern =
    RegExp(r'^token:([a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+)$');

/// Parses `#rrggbb` or `#rrggbbaa` into `[r, g, b, a]` with components in `0..1`.
List<double> parseHexColor(String hex) {
  final value = hex.startsWith('#') ? hex.substring(1) : hex;
  double channel(int index) =>
      int.parse(value.substring(index * 2, index * 2 + 2), radix: 16) / 255.0;
  return <double>[
    channel(0),
    channel(1),
    channel(2),
    value.length == 8 ? channel(3) : 1.0,
  ];
}

/// Parses a color reference string into its token path and optional HSB/alpha adjustments.
AgimColorRef? parseColorRef(Object? raw) {
  if (raw is! String) return null;
  final parts = raw.trim().split(RegExp(r'\s+'));
  if (parts.isEmpty) return null;
  final match = _tokenRefPattern.firstMatch(parts[0]);
  if (match == null) return null;
  var brightness = 0.0;
  var saturation = 0.0;
  var alpha = 1.0;
  for (var i = 1; i < parts.length; i += 1) {
    final adj = _colorAdjustPattern.firstMatch(parts[i]);
    if (adj == null) return null;
    final amount = double.parse(adj.group(2)!);
    switch (adj.group(1)) {
      case 'alpha':
        alpha *= amount;
      case 'brightness':
        brightness += amount;
      case 'saturation':
        saturation += amount;
    }
  }
  return AgimColorRef(
    match.group(1)!,
    AgimColorAdjust(
      brightness: brightness,
      saturation: saturation,
      alpha: alpha,
    ),
  );
}

/// Converts sRGB `(0..1)` to `[hue, saturation, brightness]` `(0..1)`.
List<double> rgbToHsb(double r, double g, double b) {
  final maxC = math.max(r, math.max(g, b));
  final minC = math.min(r, math.min(g, b));
  final delta = maxC - minC;
  var hue = 0.0;
  if (delta > 0.0) {
    if (maxC == r) {
      hue = ((g - b) / delta).remainder(6.0);
    } else if (maxC == g) {
      hue = (b - r) / delta + 2.0;
    } else {
      hue = (r - g) / delta + 4.0;
    }
    hue /= 6.0;
    if (hue < 0.0) hue += 1.0;
  }
  return <double>[hue, maxC == 0.0 ? 0.0 : delta / maxC, maxC];
}

/// Converts HSB `(0..1)` back to sRGB `[r, g, b]` `(0..1)`.
List<double> hsbToRgb(double h, double s, double v) {
  final sector = (h * 6.0) % 6.0;
  final chroma = v * s;
  final x = chroma * (1.0 - ((sector % 2.0) - 1.0).abs());
  final m = v - chroma;
  final double r;
  final double g;
  final double b;
  if (sector < 1.0) {
    r = chroma;
    g = x;
    b = 0.0;
  } else if (sector < 2.0) {
    r = x;
    g = chroma;
    b = 0.0;
  } else if (sector < 3.0) {
    r = 0.0;
    g = chroma;
    b = x;
  } else if (sector < 4.0) {
    r = 0.0;
    g = x;
    b = chroma;
  } else if (sector < 5.0) {
    r = x;
    g = 0.0;
    b = chroma;
  } else {
    r = chroma;
    g = 0.0;
    b = x;
  }
  return <double>[r + m, g + m, b + m];
}

/// Resolves a color token reference (or hex string when allowed) to `[r, g, b, a]`.
List<double> resolveColorRef(
  Object? raw,
  AgimColorResolver resolveColor,
  String where,
) {
  if (raw is String && _hexColorPattern.hasMatch(raw)) {
    return parseHexColor(raw);
  }
  final ref = parseColorRef(raw);
  if (ref == null) {
    throw FormatException(
      '$where needs a color token like "token:shared.text.primary", got $raw',
    );
  }
  final base = resolveColor(ref.token);
  final r = base[0];
  final g = base[1];
  final b = base[2];
  final a = base.length > 3 ? base[3] : 1.0;
  final adj = ref.adjust;
  if (adj.brightness == 0.0 && adj.saturation == 0.0) {
    return <double>[r, g, b, math.min(1.0, a * adj.alpha)];
  }
  final hsb = rgbToHsb(r, g, b);
  final rgb = hsbToRgb(
    hsb[0],
    (hsb[1] + adj.saturation).clamp(0.0, 1.0),
    (hsb[2] + adj.brightness).clamp(0.0, 1.0),
  );
  return <double>[rgb[0], rgb[1], rgb[2], math.min(1.0, a * adj.alpha)];
}

/// Resolves a component gradient object into the shared flat representation:
/// `[radial, startX, startY, endX, endY, loc0, r0, g0, b0, a0, ...]`.
List<double> resolveGradient(
  Object? raw,
  AgimColorResolver resolveColor,
  String where,
) {
  if (raw is! Map) {
    throw FormatException('$where: gradient must be an object');
  }
  final colorsRaw = raw['colors'];
  if (colorsRaw is! List || colorsRaw.length < 2) {
    throw FormatException('$where: gradient needs at least two colors');
  }
  final locationsRaw = raw['locations'];
  final locations = locationsRaw is List
      ? locationsRaw.map((e) => (e as num).toDouble()).toList(growable: false)
      : null;
  final startRaw = raw['start'];
  final start = startRaw is List && startRaw.length == 2
      ? <double>[
          (startRaw[0] as num).toDouble(),
          (startRaw[1] as num).toDouble(),
        ]
      : const <double>[0.5, 0.0];
  final endRaw = raw['end'];
  final end = endRaw is List && endRaw.length == 2
      ? <double>[
          (endRaw[0] as num).toDouble(),
          (endRaw[1] as num).toDouble(),
        ]
      : const <double>[0.5, 1.0];
  final radial = raw['radial'] == true ? 1.0 : 0.0;
  final out = <double>[radial, start[0], start[1], end[0], end[1]];
  final count = colorsRaw.length;
  for (var i = 0; i < count; i += 1) {
    final loc = locations != null ? locations[i] : i / (count - 1);
    final rgba = resolveColorRef(colorsRaw[i], resolveColor, '$where.colors[$i]');
    out
      ..add(loc)
      ..addAll(rgba);
  }
  return out;
}

/// Light or dark theme appearance.
enum AgimAppearance { light, dark }

/// A text style definition in an [AgimTheme].
class AgimThemeTextStyle {
  final String font;
  final double size;
  final int weight;
  final double lineHeight;
  final String? scalesWith;
  final double? tracking;
  final String? doc;

  const AgimThemeTextStyle({
    required this.font,
    required this.size,
    required this.weight,
    required this.lineHeight,
    this.scalesWith,
    this.tracking,
    this.doc,
  });

  factory AgimThemeTextStyle.fromJson(Map<String, dynamic> json) {
    return AgimThemeTextStyle(
      font: json['font'] as String? ?? '',
      size: (json['size'] as num).toDouble(),
      weight: (json['weight'] as num).round(),
      lineHeight: (json['lineHeight'] as num).toDouble(),
      scalesWith: json['scalesWith'] as String?,
      tracking: (json['tracking'] as num?)?.toDouble(),
      doc: json['doc'] as String?,
    );
  }
}

/// A color token with light and dark hex values.
class AgimThemeColorToken {
  final String? light;
  final String? dark;
  final String? doc;

  const AgimThemeColorToken({this.light, this.dark, this.doc});

  factory AgimThemeColorToken.fromJson(Map<String, dynamic> json) {
    return AgimThemeColorToken(
      light: json['light'] as String?,
      dark: json['dark'] as String?,
      doc: json['doc'] as String?,
    );
  }
}

/// A shadow preset token in an [AgimTheme].
class AgimThemeShadowToken {
  final String color;
  final double opacity;
  final double radius;
  final double offsetX;
  final double offsetY;
  final String? doc;

  const AgimThemeShadowToken({
    required this.color,
    required this.opacity,
    required this.radius,
    required this.offsetX,
    required this.offsetY,
    this.doc,
  });

  factory AgimThemeShadowToken.fromJson(Map<String, dynamic> json) {
    return AgimThemeShadowToken(
      color: json['color'] as String,
      opacity: (json['opacity'] as num).toDouble(),
      radius: (json['radius'] as num).toDouble(),
      offsetX: (json['offsetX'] as num).toDouble(),
      offsetY: (json['offsetY'] as num).toDouble(),
      doc: json['doc'] as String?,
    );
  }
}

/// A motion preset token in an [AgimTheme].
class AgimThemeMotionToken {
  final double duration;
  final String easing;
  final String? doc;

  const AgimThemeMotionToken({
    required this.duration,
    required this.easing,
    this.doc,
  });

  factory AgimThemeMotionToken.fromJson(Map<String, dynamic> json) {
    return AgimThemeMotionToken(
      duration: (json['duration'] as num).toDouble(),
      easing: json['easing'] as String,
      doc: json['doc'] as String?,
    );
  }
}

/// Design system theme defining colors, fonts, text styles, radii, spacing,
/// shadows, and motion presets.
class AgimTheme {
  final String name;
  final String? doc;
  final List<AgimAppearance> appearances;
  final Map<String, Map<String, String>> fonts;
  final Map<String, AgimThemeTextStyle> textStyles;
  final Map<String, AgimThemeColorToken> colors;
  final Map<String, double> radii;
  final Map<String, double> spacing;
  final Map<String, AgimThemeShadowToken> shadows;
  final Map<String, AgimThemeMotionToken> motion;

  const AgimTheme({
    required this.name,
    this.doc,
    required this.appearances,
    required this.fonts,
    required this.textStyles,
    required this.colors,
    this.radii = const {},
    this.spacing = const {},
    this.shadows = const {},
    this.motion = const {},
  });

  factory AgimTheme.fromJson(Map<String, dynamic> json) {
    final appearancesRaw = json['appearances'];
    final appearances = <AgimAppearance>[];
    if (appearancesRaw is List) {
      for (final item in appearancesRaw) {
        if (item == 'light') appearances.add(AgimAppearance.light);
        if (item == 'dark') appearances.add(AgimAppearance.dark);
      }
    }
    if (appearances.isEmpty) {
      appearances.add(AgimAppearance.light);
    }

    final fonts = <String, Map<String, String>>{};
    final fontsRaw = json['fonts'];
    if (fontsRaw is Map) {
      for (final entry in fontsRaw.entries) {
        if (entry.value is Map) {
          fonts[entry.key.toString()] = (entry.value as Map).map(
            (k, v) => MapEntry(k.toString(), v.toString()),
          );
        }
      }
    }

    final textStyles = <String, AgimThemeTextStyle>{};
    final textStylesRaw = json['textStyles'];
    if (textStylesRaw is Map) {
      for (final entry in textStylesRaw.entries) {
        if (entry.value is Map) {
          textStyles[entry.key.toString()] = AgimThemeTextStyle.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final colors = <String, AgimThemeColorToken>{};
    final colorsRaw = json['colors'];
    if (colorsRaw is Map) {
      for (final entry in colorsRaw.entries) {
        if (entry.value is Map) {
          colors[entry.key.toString()] = AgimThemeColorToken.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    Map<String, double> parseScalars(Object? raw) {
      final result = <String, double>{};
      if (raw is Map) {
        for (final entry in raw.entries) {
          final v = entry.value;
          if (v is Map && v['value'] is num) {
            result[entry.key.toString()] = (v['value'] as num).toDouble();
          } else if (v is num) {
            result[entry.key.toString()] = v.toDouble();
          }
        }
      }
      return result;
    }

    final shadows = <String, AgimThemeShadowToken>{};
    final shadowsRaw = json['shadows'];
    if (shadowsRaw is Map) {
      for (final entry in shadowsRaw.entries) {
        if (entry.value is Map) {
          shadows[entry.key.toString()] = AgimThemeShadowToken.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final motion = <String, AgimThemeMotionToken>{};
    final motionRaw = json['motion'];
    if (motionRaw is Map) {
      for (final entry in motionRaw.entries) {
        if (entry.value is Map) {
          motion[entry.key.toString()] = AgimThemeMotionToken.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    return AgimTheme(
      name: json['name'] as String? ?? 'theme',
      doc: json['doc'] as String?,
      appearances: appearances,
      fonts: fonts,
      textStyles: textStyles,
      colors: colors,
      radii: parseScalars(json['radii']),
      spacing: parseScalars(json['spacing']),
      shadows: shadows,
      motion: motion,
    );
  }

  /// Resolves a color token path (without leading `token:`) for [appearance].
  List<double>? colorFor(String token, AgimAppearance appearance) {
    final entry = colors[token];
    if (entry == null) return null;
    final preferred =
        appearance == AgimAppearance.dark ? entry.dark : entry.light;
    final fallback =
        appearances.first == AgimAppearance.dark ? entry.dark : entry.light;
    final hex = preferred ?? fallback ?? entry.light ?? entry.dark;
    return hex != null ? parseHexColor(hex) : null;
  }

  /// Creates an [AgimColorResolver] bound to [appearance].
  AgimColorResolver colorResolver(AgimAppearance appearance) {
    return (token) => colorFor(token, appearance) ?? const [0.0, 0.0, 0.0, 0.0];
  }

  /// Resolves a numeric token from `radii` or `spacing`.
  double? scalarFor(String token) => radii[token] ?? spacing[token];

  /// Resolves a font family name for a [AgimThemeTextStyle] font key.
  String? fontFamilyFor(String fontKey, {String platform = 'ios'}) {
    final entry = fonts[fontKey];
    if (entry == null) return null;
    return entry[platform] ?? entry['ios'] ?? entry['android'] ?? entry['web'];
  }
}

/// Parses an [AgimTheme] from a JSON string or decoded `Map<String, dynamic>`.
AgimTheme parseAgimTheme(Object source) {
  final Object? decoded = source is String ? jsonDecode(source) : source;
  if (decoded is! Map) {
    throw const FormatException('Theme source must be a JSON object');
  }
  return AgimTheme.fromJson(Map<String, dynamic>.from(decoded));
}

/// A validation or preparation issue with its JSON path.
class AgimIssue {
  final String path;
  final String message;

  const AgimIssue(this.path, this.message);

  @override
  String toString() => '$path: $message';
}

/// Exception thrown when loading a `.bba.json` document fails.
class AgimLoadError implements Exception {
  final List<AgimIssue> issues;

  const AgimLoadError(this.issues);

  @override
  String toString() =>
      'AgimLoadError:\n${issues.map((i) => i.toString()).join('\n')}';
}

/// How an animation behaves when the platform has Reduce Motion enabled.
sealed class AgimReduceMotionPolicy {
  const AgimReduceMotionPolicy();
}

final class AgimReduceMotionSkip extends AgimReduceMotionPolicy {
  const AgimReduceMotionSkip();
}

final class AgimReduceMotionSkipToEnd extends AgimReduceMotionPolicy {
  const AgimReduceMotionSkipToEnd();
}

final class AgimReduceMotionTimeline extends AgimReduceMotionPolicy {
  final String timeline;

  const AgimReduceMotionTimeline(this.timeline);
}

/// A host-supplied numeric parameter declared in a document.
class AgimParam {
  final double defaultValue;
  final double? min;
  final double? max;
  final String? doc;

  const AgimParam({
    required this.defaultValue,
    this.min,
    this.max,
    this.doc,
  });

  factory AgimParam.fromJson(Map<String, dynamic> json) {
    return AgimParam(
      defaultValue: (json['default'] as num).toDouble(),
      min: (json['min'] as num?)?.toDouble(),
      max: (json['max'] as num?)?.toDouble(),
      doc: json['doc'] as String?,
    );
  }
}

/// A raw keyframe entry `[time, value, easing?]`.
class AgimRawKey {
  final Object time;
  final Object value;
  final String? easing;

  const AgimRawKey({
    required this.time,
    required this.value,
    this.easing,
  });

  factory AgimRawKey.fromJson(List<dynamic> list) {
    return AgimRawKey(
      time: list[0] as Object,
      value: list[1] as Object,
      easing: list.length >= 3 ? list[2] as String? : null,
    );
  }
}

/// A raw track inside a timeline.
class AgimRawTrack {
  final String target;
  final String prop;
  final List<AgimRawKey> keys;
  final String? doc;

  /// The space a color track mixes in between keys, as written (validated when
  /// the scene is prepared): `srgb`, `linearSrgb`, `oklab` or `oklch`.
  final Object? colorSpace;

  /// `shorter` or `longer`, the way round the hue wheel an `oklch` track turns.
  final Object? hueMode;

  const AgimRawTrack({
    required this.target,
    required this.prop,
    required this.keys,
    this.doc,
    this.colorSpace,
    this.hueMode,
  });

  factory AgimRawTrack.fromJson(Map<String, dynamic> json) {
    final keysRaw = json['keys'] as List<dynamic>? ?? const [];
    return AgimRawTrack(
      target: json['target'] as String,
      prop: json['prop'] as String,
      keys: keysRaw
          .map((k) => AgimRawKey.fromJson(k as List<dynamic>))
          .toList(growable: false),
      doc: json['doc'] as String?,
      colorSpace: json['colorSpace'],
      hueMode: json['hueMode'],
    );
  }
}

/// A raw cue inside a timeline.
class AgimRawCue {
  final Object at;
  final String emit;
  final Object? value;
  final String? doc;

  const AgimRawCue({
    required this.at,
    required this.emit,
    this.value,
    this.doc,
  });

  factory AgimRawCue.fromJson(Map<String, dynamic> json) {
    return AgimRawCue(
      at: json['at'] as Object,
      emit: json['emit'] as String,
      value: json['value'],
      doc: json['doc'] as String?,
    );
  }
}

/// A raw timeline definition inside a document.
class AgimRawTimeline {
  final Object duration;
  final List<AgimRawTrack> tracks;
  final List<AgimRawCue> cues;
  final String? doc;

  const AgimRawTimeline({
    required this.duration,
    this.tracks = const [],
    this.cues = const [],
    this.doc,
  });

  factory AgimRawTimeline.fromJson(Map<String, dynamic> json) {
    final tracksRaw = json['tracks'] as List<dynamic>? ?? const [];
    final cuesRaw = json['cues'] as List<dynamic>? ?? const [];
    return AgimRawTimeline(
      duration: json['duration'] as Object,
      tracks: tracksRaw
          .map((t) => AgimRawTrack.fromJson(Map<String, dynamic>.from(t as Map)))
          .toList(growable: false),
      cues: cuesRaw
          .map((c) => AgimRawCue.fromJson(Map<String, dynamic>.from(c as Map)))
          .toList(growable: false),
      doc: json['doc'] as String?,
    );
  }
}

/// A raw shape definition used by shape nodes and emitter particles.
class AgimRawShape {
  final String type;
  final Object width;
  final Object height;
  final Object? cornerRadius;
  final Object fill; // String or List<String>

  const AgimRawShape({
    required this.type,
    required this.width,
    required this.height,
    this.cornerRadius,
    required this.fill,
  });

  factory AgimRawShape.fromJson(Map<String, dynamic> json) {
    final rawFill = json['fill'];
    final Object fill = rawFill is List
        ? rawFill.map((e) => e.toString()).toList(growable: false)
        : rawFill.toString();
    return AgimRawShape(
      type: json['type'] as String,
      width: json['width'] as Object,
      height: json['height'] as Object,
      cornerRadius: json['cornerRadius'],
      fill: fill,
    );
  }
}

/// Base class for raw scene nodes (`rect`, `ellipse`, `strokes`, `emitter`).
sealed class AgimRawNode {
  final String type;
  final String? doc;

  const AgimRawNode({required this.type, this.doc});

  factory AgimRawNode.fromJson(Map<String, dynamic> json) {
    final type = json['type'] as String;
    if (type == 'emitter') {
      return AgimRawEmitterNode.fromJson(json);
    }
    if (type == 'strokes') {
      return AgimRawStrokesNode.fromJson(json);
    }
    return AgimRawShapeNode.fromJson(json);
  }
}

/// A raw `rect` or `ellipse` scene node.
final class AgimRawShapeNode extends AgimRawNode {
  final Object? x;
  final Object? y;
  final AgimRawShape shape;

  const AgimRawShapeNode({
    required super.type,
    required this.shape,
    this.x,
    this.y,
    super.doc,
  });

  factory AgimRawShapeNode.fromJson(Map<String, dynamic> json) {
    return AgimRawShapeNode(
      type: json['type'] as String,
      x: json['x'],
      y: json['y'],
      shape: AgimRawShape.fromJson(json),
      doc: json['doc'] as String?,
    );
  }
}

/// A raw `strokes` scene node (variable-width stroke paths).
final class AgimRawStrokesNode extends AgimRawNode {
  final Object? x;
  final Object? y;
  final Object width;
  final Object height;
  final String fill;
  final Object? widthScale;

  const AgimRawStrokesNode({
    required this.width,
    required this.height,
    required this.fill,
    this.x,
    this.y,
    this.widthScale,
    super.doc,
  }) : super(type: 'strokes');

  factory AgimRawStrokesNode.fromJson(Map<String, dynamic> json) {
    return AgimRawStrokesNode(
      x: json['x'],
      y: json['y'],
      width: json['width'] as Object,
      height: json['height'] as Object,
      fill: json['fill'] as String,
      widthScale: json['widthScale'],
      doc: json['doc'] as String?,
    );
  }
}

/// A raw `emitter` scene node spawning procedural particles.
final class AgimRawEmitterNode extends AgimRawNode {
  final Object count;
  final Object seed;
  final Object? start;
  final Object life;
  final Map<String, Object> letVars;
  final AgimRawShape shape;
  final Map<String, Object> props;

  const AgimRawEmitterNode({
    required this.count,
    required this.seed,
    this.start,
    required this.life,
    required this.letVars,
    required this.shape,
    required this.props,
    super.doc,
  }) : super(type: 'emitter');

  factory AgimRawEmitterNode.fromJson(Map<String, dynamic> json) {
    final letRaw = json['let'];
    final letVars = <String, Object>{};
    if (letRaw is Map) {
      for (final entry in letRaw.entries) {
        letVars[entry.key.toString()] = entry.value as Object;
      }
    }
    final propsRaw = json['props'] as Map? ?? const {};
    final props = <String, Object>{};
    for (final entry in propsRaw.entries) {
      props[entry.key.toString()] = entry.value as Object;
    }
    return AgimRawEmitterNode(
      count: json['count'] as Object,
      seed: json['seed'] as Object,
      start: json['start'],
      life: json['life'] as Object,
      letVars: letVars,
      shape: AgimRawShape.fromJson(
        Map<String, dynamic>.from(json['shape'] as Map),
      ),
      props: props,
      doc: json['doc'] as String?,
    );
  }
}

/// A raw random sequence of timelines.
class AgimRawSequence {
  final List<String> random;
  final Object seed;
  final String? doc;

  const AgimRawSequence({
    required this.random,
    required this.seed,
    this.doc,
  });

  factory AgimRawSequence.fromJson(Map<String, dynamic> json) {
    final list = (json['random'] as List<dynamic>? ?? const [])
        .map((e) => e.toString())
        .toList(growable: false);
    return AgimRawSequence(
      random: list,
      seed: json['seed'] as Object,
      doc: json['doc'] as String?,
    );
  }
}

/// Repeat metadata on a component part.
class AgimPartRepeat {
  final int count;
  final int from;
  final String asVar;

  const AgimPartRepeat({
    required this.count,
    this.from = 1,
    this.asVar = 'i',
  });

  factory AgimPartRepeat.fromJson(Map<String, dynamic> json) {
    return AgimPartRepeat(
      count: (json['count'] as num).toInt(),
      from: (json['from'] as num?)?.toInt() ?? 1,
      asVar: json['as'] as String? ?? 'i',
    );
  }
}

/// A component prop declaration.
class AgimPropDef {
  final String type; // text | number | bool | enum | list
  final Object? defaultValue;
  final List<String>? values;
  final String? doc;

  const AgimPropDef({
    required this.type,
    this.defaultValue,
    this.values,
    this.doc,
  });

  factory AgimPropDef.fromJson(Map<String, dynamic> json) {
    final vals = json['values'];
    return AgimPropDef(
      type: json['type'] as String,
      defaultValue: json['default'],
      values: vals is List
          ? vals.map((e) => e.toString()).toList(growable: false)
          : null,
      doc: json['doc'] as String?,
    );
  }
}

/// A single part in an [AgimComponent] hierarchy.
class AgimPart {
  final String type; // group | rect | ellipse | path | text | image
  final AgimPartRepeat? repeat;
  final Map<String, AgimPart> children;
  final Map<String, Object?> fields;

  const AgimPart({
    required this.type,
    this.repeat,
    this.children = const {},
    this.fields = const {},
  });

  factory AgimPart.fromJson(Map<String, dynamic> json) {
    final type = json['type'] as String;
    final repeatRaw = json['repeat'];
    final repeat = repeatRaw is Map
        ? AgimPartRepeat.fromJson(Map<String, dynamic>.from(repeatRaw))
        : null;
    final children = <String, AgimPart>{};
    final childrenRaw = json['children'];
    if (childrenRaw is Map) {
      for (final entry in childrenRaw.entries) {
        if (entry.value is Map) {
          children[entry.key.toString()] = AgimPart.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }
    final fields = <String, Object?>{};
    for (final entry in json.entries) {
      if (entry.key == 'children' || entry.key == 'repeat') continue;
      fields[entry.key] = entry.value;
    }
    return AgimPart(
      type: type,
      repeat: repeat,
      children: children,
      fields: fields,
    );
  }
}

/// One conditional state rule in an [AgimComponent] state machine.
class AgimMachineEntry {
  final Map<String, Object?>? when;
  final String state;

  const AgimMachineEntry({this.when, required this.state});

  factory AgimMachineEntry.fromJson(Map<String, dynamic> json) {
    final whenRaw = json['when'];
    return AgimMachineEntry(
      when: whenRaw is Map
          ? Map<String, Object?>.from(whenRaw)
          : null,
      state: json['state'] as String,
    );
  }
}

/// A state transition rule in an [AgimComponent].
class AgimTransition {
  final String? from;
  final String? to;
  final Object? duration;
  final String? easing;
  final String? motion;

  /// The space colors and gradient stops mix in during the transition:
  /// `srgb` (the default), `linearSrgb`, `oklab` or `oklch`.
  final String? colorSpace;

  /// `shorter` (the default) or `longer`, the way round the hue wheel an
  /// `oklch` transition turns.
  final String? hueMode;

  const AgimTransition({
    this.from,
    this.to,
    this.duration,
    this.easing,
    this.motion,
    this.colorSpace,
    this.hueMode,
  });

  factory AgimTransition.fromJson(Map<String, dynamic> json) {
    final colorSpace = json['colorSpace'];
    final hueMode = json['hueMode'];
    return AgimTransition(
      from: json['from'] as String?,
      to: json['to'] as String?,
      duration: json['duration'],
      easing: json['easing'] as String?,
      motion: json['motion'] as String?,
      colorSpace: colorSpace is String ? colorSpace : null,
      hueMode: hueMode is String ? hueMode : null,
    );
  }
}

/// Accessibility metadata on an [AgimComponent].
class AgimComponentAccessibility {
  final String? role;
  final String? label;
  final Map<String, Object?>? disabledWhen;

  const AgimComponentAccessibility({
    this.role,
    this.label,
    this.disabledWhen,
  });

  factory AgimComponentAccessibility.fromJson(Map<String, dynamic> json) {
    final disabledRaw = json['disabledWhen'];
    return AgimComponentAccessibility(
      role: json['role'] as String?,
      label: json['label'] as String?,
      disabledWhen: disabledRaw is Map
          ? Map<String, Object?>.from(disabledRaw)
          : null,
    );
  }
}

/// Repeat configuration for a component timeline track.
class AgimComponentTrackRepeat {
  final Object? from;
  final Object? to;
  final Object? count;
  final String as;

  const AgimComponentTrackRepeat({
    this.from,
    this.to,
    this.count,
    this.as = 'i',
  });

  factory AgimComponentTrackRepeat.fromJson(Map<String, dynamic> json) {
    return AgimComponentTrackRepeat(
      from: json['from'],
      to: json['to'],
      count: json['count'],
      as: json['as'] as String? ?? 'i',
    );
  }
}

/// One keyframed track on a component timeline.
class AgimComponentTrack {
  final String part;
  final String field;
  final List<List<Object?>> keys;
  final AgimComponentTrackRepeat? repeat;
  final String? doc;

  const AgimComponentTrack({
    required this.part,
    required this.field,
    required this.keys,
    this.repeat,
    this.doc,
  });

  factory AgimComponentTrack.fromJson(Map<String, dynamic> json) {
    final rawKeys = json['keys'];
    final keys = <List<Object?>>[];
    if (rawKeys is List) {
      for (final item in rawKeys) {
        if (item is List) {
          keys.add(List<Object?>.from(item));
        }
      }
    }
    final repeatRaw = json['repeat'];
    return AgimComponentTrack(
      part: json['part'] as String,
      field: json['field'] as String,
      keys: keys,
      repeat: repeatRaw is Map
          ? AgimComponentTrackRepeat.fromJson(
              Map<String, dynamic>.from(repeatRaw),
            )
          : null,
      doc: json['doc'] as String?,
    );
  }
}

/// One cue on a component timeline.
class AgimComponentCue {
  final Object at;
  final String emit;
  final double? value;
  final String? doc;

  const AgimComponentCue({
    required this.at,
    required this.emit,
    this.value,
    this.doc,
  });

  factory AgimComponentCue.fromJson(Map<String, dynamic> json) {
    return AgimComponentCue(
      at: json['at'] ?? 0,
      emit: json['emit'] as String,
      value: (json['value'] as num?)?.toDouble(),
      doc: json['doc'] as String?,
    );
  }
}

/// One named timeline on an [AgimComponent] (spec §7.1).
class AgimComponentTimeline {
  final Object duration;
  final bool loop;
  final bool hold;
  final Object? blendIn;
  final Object? blendOut;
  final Map<String, double> params;
  final List<AgimComponentTrack> tracks;
  final List<AgimComponentCue> cues;
  final String? doc;

  const AgimComponentTimeline({
    required this.duration,
    this.loop = false,
    this.hold = false,
    this.blendIn,
    this.blendOut,
    this.params = const {},
    this.tracks = const [],
    this.cues = const [],
    this.doc,
  });

  factory AgimComponentTimeline.fromJson(Map<String, dynamic> json) {
    final params = <String, double>{};
    if (json['params'] is Map) {
      for (final entry in (json['params'] as Map).entries) {
        if (entry.value is Map) {
          final def = (entry.value as Map)['default'];
          if (def is num) params[entry.key.toString()] = def.toDouble();
        }
      }
    }
    final tracks = <AgimComponentTrack>[];
    if (json['tracks'] is List) {
      for (final item in json['tracks'] as List) {
        if (item is Map) {
          tracks.add(
            AgimComponentTrack.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }
    final cues = <AgimComponentCue>[];
    if (json['cues'] is List) {
      for (final item in json['cues'] as List) {
        if (item is Map) {
          cues.add(
            AgimComponentCue.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }
    return AgimComponentTimeline(
      duration: json['duration'] ?? 0,
      loop: json['loop'] == true,
      hold: json['hold'] == true,
      blendIn: json['blendIn'],
      blendOut: json['blendOut'],
      params: params,
      tracks: tracks,
      cues: cues,
      doc: json['doc'] as String?,
    );
  }
}

/// Declarative event-to-timeline trigger on an [AgimComponent] (spec §7.2).
class AgimComponentTrigger {
  final String on;
  final String play;
  final Map<String, Object?>? when;
  final String space;
  final Map<String, Object?> params;
  final Object? blendIn;
  final Object? blendOut;
  final String? then;
  final String? doc;

  const AgimComponentTrigger({
    required this.on,
    required this.play,
    this.when,
    this.space = 'component',
    this.params = const {},
    this.blendIn,
    this.blendOut,
    this.then,
    this.doc,
  });

  factory AgimComponentTrigger.fromJson(Map<String, dynamic> json) {
    final whenRaw = json['when'];
    final paramsRaw = json['params'];
    return AgimComponentTrigger(
      on: json['on'] as String,
      play: json['play'] as String,
      when: whenRaw is Map ? Map<String, Object?>.from(whenRaw) : null,
      space: json['space'] as String? ?? 'component',
      params: paramsRaw is Map ? Map<String, Object?>.from(paramsRaw) : const {},
      blendIn: json['blendIn'],
      blendOut: json['blendOut'],
      then: json['then'] as String?,
      doc: json['doc'] as String?,
    );
  }
}

/// Continuous reactive field binding on an [AgimComponent] (spec §7.3).
class AgimComponentBinding {
  final String part;
  final String field;
  final Object expr;
  final Map<String, Object?>? when;
  final Object? spring;
  final bool? additive;
  final String? doc;

  const AgimComponentBinding({
    required this.part,
    required this.field,
    required this.expr,
    this.when,
    this.spring,
    this.additive,
    this.doc,
  });

  factory AgimComponentBinding.fromJson(Map<String, dynamic> json) {
    final whenRaw = json['when'];
    return AgimComponentBinding(
      part: json['part'] as String,
      field: json['field'] as String,
      expr: json['expr'] ?? 0,
      when: whenRaw is Map ? Map<String, Object?>.from(whenRaw) : null,
      spring: json['spring'],
      additive: json['additive'] as bool?,
      doc: json['doc'] as String?,
    );
  }
}

/// Normalized pointer location `[0, 1]` within component bounds (spec §7.3).
class AgimPointerLocation {
  final double x;
  final double y;

  const AgimPointerLocation({this.x = 0.5, this.y = 0.5});
}

/// Resolved state-bound timeline metadata from `states.<name>` (spec §5).
class AgimStateTimelineBinding {
  final String timeline;
  final Object? blendIn;
  final Object? blendOut;

  const AgimStateTimelineBinding({
    required this.timeline,
    this.blendIn,
    this.blendOut,
  });
}

/// Normalized tap location passed to component trigger resolution (spec §7.2).
class AgimTapLocation {
  final double x;
  final double y;
  final double partX;
  final double partY;

  const AgimTapLocation({
    this.x = 0.5,
    this.y = 0.5,
    double? partX,
    double? partY,
  })  : partX = partX ?? x,
        partY = partY ?? y;
}

/// Resolved trigger result ready to play a component timeline (spec §7.2).
class AgimResolvedTrigger {
  final String timeline;
  final Map<String, double> params;
  final Object? blendIn;
  final Object? blendOut;
  final String? then;

  const AgimResolvedTrigger({
    required this.timeline,
    required this.params,
    this.blendIn,
    this.blendOut,
    this.then,
  });
}

/// Interactive UI component specification embedded inside an [AgimDocument].
class AgimComponent {
  final Object? width;
  final Object? height;
  final Map<String, AgimPropDef> props;
  final Map<String, AgimPart> parts;
  final Map<String, Map<String, Map<String, Object?>>> variants;
  final Map<String, Map<String, Object?>> states;
  final List<AgimMachineEntry> machine;
  final List<AgimTransition> transitions;
  final Map<String, AgimComponentTimeline> timelines;
  final List<AgimComponentTrigger> triggers;
  final List<AgimComponentBinding> bindings;
  final Set<String> events;
  final AgimComponentAccessibility? accessibility;
  final String? doc;

  bool get hasRootTapTrigger => triggers.any((t) => t.on == 'tap');
  bool get hasBindings => bindings.isNotEmpty;

  const AgimComponent({
    this.width,
    this.height,
    this.props = const {},
    required this.parts,
    this.variants = const {},
    required this.states,
    required this.machine,
    this.transitions = const [],
    this.timelines = const {},
    this.triggers = const [],
    this.bindings = const [],
    this.events = const {},
    this.accessibility,
    this.doc,
  });

  factory AgimComponent.fromJson(Map<String, dynamic> json) {
    final props = <String, AgimPropDef>{};
    if (json['props'] is Map) {
      for (final entry in (json['props'] as Map).entries) {
        if (entry.value is Map) {
          props[entry.key.toString()] = AgimPropDef.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final parts = <String, AgimPart>{};
    if (json['parts'] is Map) {
      for (final entry in (json['parts'] as Map).entries) {
        if (entry.value is Map) {
          parts[entry.key.toString()] = AgimPart.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final variants = <String, Map<String, Map<String, Object?>>>{};
    if (json['variants'] is Map) {
      for (final propEntry in (json['variants'] as Map).entries) {
        if (propEntry.value is Map) {
          final table = <String, Map<String, Object?>>{};
          for (final valEntry in (propEntry.value as Map).entries) {
            if (valEntry.value is Map) {
              table[valEntry.key.toString()] =
                  Map<String, Object?>.from(valEntry.value as Map);
            }
          }
          variants[propEntry.key.toString()] = table;
        }
      }
    }

    final states = <String, Map<String, Object?>>{};
    if (json['states'] is Map) {
      for (final entry in (json['states'] as Map).entries) {
        if (entry.value is Map) {
          states[entry.key.toString()] =
              Map<String, Object?>.from(entry.value as Map);
        }
      }
    }

    final machine = <AgimMachineEntry>[];
    if (json['machine'] is List) {
      for (final item in json['machine'] as List) {
        if (item is Map) {
          machine.add(
            AgimMachineEntry.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }

    final transitions = <AgimTransition>[];
    if (json['transitions'] is List) {
      for (final item in json['transitions'] as List) {
        if (item is Map) {
          transitions.add(
            AgimTransition.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }

    final timelines = <String, AgimComponentTimeline>{};
    if (json['timelines'] is Map) {
      for (final entry in (json['timelines'] as Map).entries) {
        if (entry.value is Map) {
          timelines[entry.key.toString()] = AgimComponentTimeline.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final triggers = <AgimComponentTrigger>[];
    if (json['triggers'] is List) {
      for (final item in json['triggers'] as List) {
        if (item is Map) {
          triggers.add(
            AgimComponentTrigger.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }

    final bindings = <AgimComponentBinding>[];
    if (json['bindings'] is List) {
      for (final item in json['bindings'] as List) {
        if (item is Map) {
          bindings.add(
            AgimComponentBinding.fromJson(Map<String, dynamic>.from(item)),
          );
        }
      }
    }

    final events = <String>{};
    if (json['events'] is Map) {
      for (final key in (json['events'] as Map).keys) {
        events.add(key.toString());
      }
    }

    final accRaw = json['accessibility'];
    final accessibility = accRaw is Map
        ? AgimComponentAccessibility.fromJson(
            Map<String, dynamic>.from(accRaw),
          )
        : null;

    return AgimComponent(
      width: json['width'],
      height: json['height'],
      props: props,
      parts: parts,
      variants: variants,
      states: states,
      machine: machine,
      transitions: transitions,
      timelines: timelines,
      triggers: triggers,
      bindings: bindings,
      events: events,
      accessibility: accessibility,
      doc: json['doc'] as String?,
    );
  }
}

/// A parsed `.bba.json` / `.agim.json` Agimator document.
class AgimDocument {
  final String name;
  final String? doc;
  final double fps;
  final Map<String, AgimParam> params;
  final Set<String> targets;
  final Map<String, AgimRawNode> nodes;
  final Map<String, AgimRawTimeline> timelines;
  final Map<String, AgimRawSequence> sequences;
  final AgimReduceMotionPolicy reduceMotion;
  final AgimComponent? component;
  final AgimTheme? theme;
  final Set<String> scene3dNodes;

  const AgimDocument({
    required this.name,
    this.doc,
    required this.fps,
    this.params = const {},
    this.targets = const {},
    this.nodes = const {},
    this.timelines = const {},
    this.sequences = const {},
    this.reduceMotion = const AgimReduceMotionSkipToEnd(),
    this.component,
    this.theme,
    this.scene3dNodes = const {},
  });

  factory AgimDocument.fromJson(Map<String, dynamic> json) {
    final issues = <AgimIssue>[];
    final version = json.containsKey('agim') ? json['agim'] : json['bba'];
    if (version != 0) {
      issues.add(
        AgimIssue(
          json.containsKey('agim') ? 'agim' : 'bba',
          'This runtime reads format version 0',
        ),
      );
    }
    final name = json['name'];
    if (name is! String || name.isEmpty) {
      issues.add(const AgimIssue('name', 'Needs a valid name'));
    }
    final fpsRaw = json['fps'];
    if (fpsRaw is! num || fpsRaw <= 0) {
      issues.add(const AgimIssue('fps', 'Needs a frame rate above 0'));
    }
    if (issues.isNotEmpty) {
      throw AgimLoadError(issues);
    }

    final params = <String, AgimParam>{};
    if (json['params'] is Map) {
      for (final entry in (json['params'] as Map).entries) {
        if (entry.value is Map) {
          params[entry.key.toString()] = AgimParam.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final targets = <String>{};
    if (json['targets'] is Map) {
      for (final key in (json['targets'] as Map).keys) {
        targets.add(key.toString());
      }
    }

    final nodes = <String, AgimRawNode>{};
    if (json['nodes'] is Map) {
      for (final entry in (json['nodes'] as Map).entries) {
        if (entry.value is Map) {
          nodes[entry.key.toString()] = AgimRawNode.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final timelines = <String, AgimRawTimeline>{};
    if (json['timelines'] is Map) {
      for (final entry in (json['timelines'] as Map).entries) {
        if (entry.value is Map) {
          timelines[entry.key.toString()] = AgimRawTimeline.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final sequences = <String, AgimRawSequence>{};
    if (json['sequences'] is Map) {
      for (final entry in (json['sequences'] as Map).entries) {
        if (entry.value is Map) {
          sequences[entry.key.toString()] = AgimRawSequence.fromJson(
            Map<String, dynamic>.from(entry.value as Map),
          );
        }
      }
    }

    final rawReduce = json['reduceMotion'];
    AgimReduceMotionPolicy reduceMotion = const AgimReduceMotionSkipToEnd();
    if (rawReduce == 'skip') {
      reduceMotion = const AgimReduceMotionSkip();
    } else if (rawReduce == 'skipToEnd') {
      reduceMotion = const AgimReduceMotionSkipToEnd();
    } else if (rawReduce is Map && rawReduce['timeline'] is String) {
      reduceMotion = AgimReduceMotionTimeline(rawReduce['timeline'] as String);
    }

    final componentRaw = json['component'];
    final component = componentRaw is Map
        ? AgimComponent.fromJson(Map<String, dynamic>.from(componentRaw))
        : null;

    final themeRaw = json['theme'];
    final theme = themeRaw is Map
        ? AgimTheme.fromJson(Map<String, dynamic>.from(themeRaw))
        : null;

    final scene3dNodes = <String>{};
    void collect3d(Object? list) {
      if (list is! List) return;
      for (final item in list) {
        if (item is Map) {
          final n = item['name'];
          if (n is String) scene3dNodes.add(n);
          collect3d(item['children']);
        }
      }
    }

    if (json['scene3d'] is Map) {
      collect3d((json['scene3d'] as Map)['nodes']);
    }

    return AgimDocument(
      name: name as String,
      doc: json['doc'] as String?,
      fps: (fpsRaw as num).toDouble(),
      params: params,
      targets: targets,
      nodes: nodes,
      timelines: timelines,
      sequences: sequences,
      reduceMotion: reduceMotion,
      component: component,
      theme: theme,
      scene3dNodes: scene3dNodes,
    );
  }
}

/// Parses an [AgimDocument] from a `.bba.json` string or decoded `Map`.
AgimDocument loadAgimDocument(Object source) {
  final Object? decoded;
  try {
    decoded = source is String ? jsonDecode(source) : source;
  } catch (error) {
    throw AgimLoadError([AgimIssue('', 'Not valid JSON: $error')]);
  }
  if (decoded is! Map) {
    throw const AgimLoadError([AgimIssue('', 'A file must be a JSON object')]);
  }
  return AgimDocument.fromJson(Map<String, dynamic>.from(decoded));
}

/// How a track's resolved values are typed and interpolated.
enum AgimValueKind { scalar, color, point, strokes }

/// A resolved keyframe on an [AgimTrack].
class AgimKey {
  final double frame;

  /// Resolved value: `double` for scalar, `List<double>` for color/point,
  /// `List<List<double>>` for strokes.
  final Object value;
  final AgimEasing easing;

  const AgimKey({
    required this.frame,
    required this.value,
    required this.easing,
  });
}

/// A prepared animation track ready for sampling.
class AgimTrack {
  final String target;
  final String prop;
  final AgimValueKind kind;
  final List<AgimKey> keys;

  /// The color space a color track mixes in (`null` is plain sRGB).
  final String? colorSpace;

  /// The hue direction for an `oklch` track (`null` is `shorter`).
  final String? hueMode;

  const AgimTrack({
    required this.target,
    required this.prop,
    required this.kind,
    required this.keys,
    this.colorSpace,
    this.hueMode,
  });
}

/// A resolved cue event ready to fire during playback.
class AgimCue {
  final double frame;
  final String emit;
  final double? value;
  final int order;

  const AgimCue({
    required this.frame,
    required this.emit,
    this.value,
    required this.order,
  });
}

/// A resolved shape (`rect`, `ellipse`, or `strokes`) with evaluated dimensions and fill.
class AgimShape {
  final String type;
  final double width;
  final double height;
  final double cornerRadius;
  final List<double> fill;
  final double widthScale;

  const AgimShape({
    required this.type,
    required this.width,
    required this.height,
    required this.cornerRadius,
    required this.fill,
    this.widthScale = 1.0,
  });

  /// Convenience [AgimRgba] wrapper around [fill].
  AgimRgba get fillRgba => AgimRgba.fromList(fill);
}

/// A resolved static or track-animated scene node.
class AgimSceneNode {
  final String name;
  final double x;
  final double y;
  final AgimShape shape;

  const AgimSceneNode({
    required this.name,
    required this.x,
    required this.y,
    required this.shape,
  });
}

/// One evaluated prop expression on an [AgimParticle].
class AgimParticleProp {
  final String prop;
  final ExprNode expression;

  const AgimParticleProp({required this.prop, required this.expression});
}

/// One resolved particle emitted by an emitter node.
class AgimParticle {
  final String emitter;
  final int index;
  final double start;
  final double life;
  final AgimShape shape;
  final Map<String, double> scope;
  final List<AgimParticleProp> props;

  const AgimParticle({
    required this.emitter,
    required this.index,
    required this.start,
    required this.life,
    required this.shape,
    required this.scope,
    required this.props,
  });
}

/// A prepared timeline with every expression, scene node, and particle resolved.
class AgimTimeline {
  final String animation;
  final String name;
  final double fps;
  final double duration;
  final List<AgimTrack> tracks;
  final List<AgimCue> cues;
  final List<AgimSceneNode> nodes;
  final List<AgimParticle> particles;
  final AgimReduceMotionPolicy reduceMotion;

  const AgimTimeline({
    required this.animation,
    required this.name,
    required this.fps,
    required this.duration,
    required this.tracks,
    required this.cues,
    required this.nodes,
    required this.particles,
    required this.reduceMotion,
  });
}

/// Sampled property values at a single frame, keyed by target name then property name.
typedef AgimFrame = Map<String, Map<String, Object>>;
