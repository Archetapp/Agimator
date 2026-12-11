import 'dart:math' as math;

import 'color_space.dart';
import 'easing.dart';
import 'expr.dart';
import 'random.dart';
import 'types.dart';

/// How multiple tracks on the same property combine.
enum AgimComposition { add, multiply, replace }

/// Specification of a built-in v0 motion property.
class AgimPropertySpec {
  final AgimValueKind kind;
  final AgimComposition composition;
  final bool holdOnly;

  const AgimPropertySpec({
    required this.kind,
    required this.composition,
    this.holdOnly = false,
  });
}

/// The v0 motion properties shared across all Agimator runtimes.
const Map<String, AgimPropertySpec> agimProperties = {
  'translateX': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.add,
  ),
  'translateY': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.add,
  ),
  'scale': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.multiply,
  ),
  'scaleX': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.multiply,
  ),
  'scaleY': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.multiply,
  ),
  'rotate': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.add,
  ),
  'rotateX': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.add,
  ),
  'rotateY': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.add,
  ),
  'opacity': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.multiply,
  ),
  'anchorX': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'anchorY': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'cornerRadius': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'borderWidth': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'shadowOpacity': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'shadowRadius': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
  ),
  'backgroundColor': AgimPropertySpec(
    kind: AgimValueKind.color,
    composition: AgimComposition.replace,
  ),
  'borderColor': AgimPropertySpec(
    kind: AgimValueKind.color,
    composition: AgimComposition.replace,
  ),
  'shadowColor': AgimPropertySpec(
    kind: AgimValueKind.color,
    composition: AgimComposition.replace,
  ),
  'zIndex': AgimPropertySpec(
    kind: AgimValueKind.scalar,
    composition: AgimComposition.replace,
    holdOnly: true,
  ),
  'strokes': AgimPropertySpec(
    kind: AgimValueKind.strokes,
    composition: AgimComposition.replace,
    holdOnly: true,
  ),
};

/// Properties an emitter's `props` map may animate on each particle.
const Set<String> particleProps = {
  'translateX',
  'translateY',
  'rotate',
  'scale',
  'scaleX',
  'scaleY',
  'opacity',
  'zIndex',
};

final RegExp _customPropPattern = RegExp(r'^x-[a-z][A-Za-z0-9]*$');
final RegExp _tokenPattern =
    RegExp(r'^token:[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$');

/// True for custom host properties starting with `x-`.
bool isCustomProperty(String prop) => _customPropPattern.hasMatch(prop);

/// Error thrown when parsing a variable-width stroke encoding string fails.
class AgimStrokesError implements Exception {
  final String message;

  const AgimStrokesError(this.message);

  @override
  String toString() => 'AgimStrokesError: $message';
}

/// Parses the stroke encoding: `x,y,width` triples in thousandths of the node's
/// box separated by whitespace, with `|` between strokes.
List<List<double>> parseStrokes(String text) {
  if (text.trim().isEmpty) return <List<double>>[];
  final segments = text.split('|');
  final result = <List<double>>[];
  for (var strokeIndex = 0; strokeIndex < segments.length; strokeIndex += 1) {
    final trimmed = segments[strokeIndex].trim();
    final triples = trimmed.isEmpty
        ? const <String>[]
        : trimmed.split(RegExp(r'\s+'));
    if (triples.isEmpty) {
      throw AgimStrokesError('Stroke $strokeIndex has no points');
    }
    final flat = <double>[];
    for (final triple in triples) {
      final parts = triple.split(',');
      if (parts.length != 3) {
        throw AgimStrokesError('"$triple" is not an x,y,width triple');
      }
      for (final p in parts) {
        final value = double.tryParse(p);
        if (value == null || !value.isFinite) {
          throw AgimStrokesError('"$triple" is not an x,y,width triple');
        }
        flat.add(value / 1000.0);
      }
    }
    result.add(flat);
  }
  return result;
}

/// Options for preparing an [AgimTimeline] from an [AgimDocument].
class AgimPrepareOptions {
  final Map<String, double>? params;
  final AgimColorResolver? resolveColor;
  final AgimAppearance appearance;

  const AgimPrepareOptions({
    this.params,
    this.resolveColor,
    this.appearance = AgimAppearance.light,
  });
}

/// Exception thrown when preparing a timeline produces validation issues.
class AgimPrepareError implements Exception {
  final List<AgimIssue> issues;

  const AgimPrepareError(this.issues);

  @override
  String toString() =>
      'AgimPrepareError:\n${issues.map((i) => i.toString()).join('\n')}';
}

/// Default placeholder resolver returning mid-grey `[0.5, 0.5, 0.5, 1.0]`.
List<double> placeholderColor(String _) => const <double>[0.5, 0.5, 0.5, 1.0];

/// Returns the default color resolver for [doc] in [appearance].
AgimColorResolver defaultColors(
  AgimDocument doc, [
  AgimAppearance appearance = AgimAppearance.light,
]) {
  final theme = doc.theme;
  return theme != null ? theme.colorResolver(appearance) : placeholderColor;
}

/// Infers the [AgimValueKind] of a raw track.
AgimValueKind? kindOfTrack(AgimRawTrack track) {
  final known = agimProperties[track.prop];
  if (known != null) return known.kind;
  if (!isCustomProperty(track.prop)) return null;
  if (track.keys.isEmpty) return AgimValueKind.scalar;
  final first = track.keys.first.value;
  if (first is List) return AgimValueKind.point;
  if (first is String && first.startsWith('token:')) return AgimValueKind.color;
  return AgimValueKind.scalar;
}

class _Preparer {
  final Map<String, double> scope;
  final AgimColorResolver resolveColor;
  final List<AgimIssue> issues = <AgimIssue>[];

  _Preparer(this.scope, this.resolveColor);

  double? evalNumber(Object raw, String path) {
    if (raw is num) {
      final value = raw.toDouble();
      if (value.isFinite) return value;
      issues.add(AgimIssue(path, 'Must be a finite number'));
      return null;
    }
    if (raw is String) {
      try {
        return evaluateExpression(raw, scope);
      } on AgimExpressionError catch (error) {
        issues.add(AgimIssue(path, '"$raw": ${error.message}'));
        return null;
      }
    }
    issues.add(AgimIssue(path, 'Expected a number or expression'));
    return null;
  }

  Object? evalValue(Object raw, AgimValueKind kind, String path) {
    switch (kind) {
      case AgimValueKind.strokes:
        if (raw is! String) {
          issues.add(
            AgimIssue(
              path,
              'Strokes are written as a string of x,y,width triples',
            ),
          );
          return null;
        }
        try {
          return parseStrokes(raw);
        } on AgimStrokesError catch (error) {
          issues.add(AgimIssue(path, error.message));
          return null;
        }
      case AgimValueKind.color:
        if (raw is! String || !_tokenPattern.hasMatch(raw)) {
          issues.add(
            AgimIssue(
              path,
              'Colors must be theme tokens like "token:shared.text.primary", got $raw',
            ),
          );
          return null;
        }
        return List<double>.of(resolveColor(raw.substring('token:'.length)));
      case AgimValueKind.point:
        if (raw is! List || raw.length < 2) {
          issues.add(
            AgimIssue(path, 'Points must be a list of at least two numbers'),
          );
          return null;
        }
        final parts = <double>[];
        var ok = true;
        for (var i = 0; i < raw.length; i += 1) {
          final n = evalNumber(raw[i] as Object, '$path[$i]');
          if (n == null) {
            ok = false;
          } else {
            parts.add(n);
          }
        }
        return ok ? parts : null;
      case AgimValueKind.scalar:
        if (raw is List) {
          issues.add(AgimIssue(path, 'Expected a single number, not a list'));
          return null;
        }
        if (raw is String && raw.startsWith('token:')) {
          issues.add(
            AgimIssue(path, "A color token can't animate a number property"),
          );
          return null;
        }
        return evalNumber(raw, path);
    }
  }

  AgimTrack? prepareTrack(AgimRawTrack raw, String path, double duration) {
    final kind = kindOfTrack(raw);
    if (kind == null) {
      issues.add(
        AgimIssue(
          '$path.prop',
          'Unknown property "${raw.prop}"; custom ones start with "x-"',
        ),
      );
      return null;
    }
    final spec = agimProperties[raw.prop];
    final keys = <AgimKey>[];
    for (var i = 0; i < raw.keys.length; i += 1) {
      final rawKey = raw.keys[i];
      final keyPath = '$path.keys[$i]';
      final frame = evalNumber(rawKey.time, '$keyPath[0]');
      final value = evalValue(rawKey.value, kind, '$keyPath[1]');
      var easing = linearEasing;
      try {
        easing = parseEasing(rawKey.easing);
      } on AgimEasingError catch (error) {
        issues.add(AgimIssue('$keyPath[2]', error.message));
      }
      if (frame == null || value == null) continue;
      if (keys.isNotEmpty && frame < keys.last.frame) {
        issues.add(
          AgimIssue(
            '$keyPath[0]',
            'Key at frame $frame comes before the previous key at ${keys.last.frame}',
          ),
        );
      }
      if (frame < 0.0 || frame > duration) {
        issues.add(
          AgimIssue(
            '$keyPath[0]',
            'Frame $frame is outside the timeline (0 to $duration)',
          ),
        );
      }
      if (spec?.holdOnly == true &&
          rawKey.easing != null &&
          rawKey.easing != 'hold' &&
          i < raw.keys.length - 1) {
        issues.add(
          AgimIssue('$keyPath[2]', '"${raw.prop}" only supports "hold"'),
        );
      }
      if (kind == AgimValueKind.point &&
          value is List<double> &&
          keys.isNotEmpty &&
          keys.last.value is List<double> &&
          (keys.last.value as List<double>).length != value.length) {
        issues.add(
          AgimIssue(
            '$keyPath[1]',
            'Every point in a track needs the same number of parts',
          ),
        );
      }
      keys.add(
        AgimKey(
          frame: frame,
          value: value,
          easing: spec?.holdOnly == true ? holdEasing : easing,
        ),
      );
    }
    final colorSpace = raw.colorSpace;
    final hueMode = raw.hueMode;
    if (colorSpace != null && !ColorSpaces.isColorSpace(colorSpace)) {
      issues.add(
        AgimIssue(
          '$path.colorSpace',
          'Must be one of ${ColorSpaces.spaces.map((name) => '"$name"').join(', ')}',
        ),
      );
    }
    if (hueMode != null && !ColorSpaces.isHueMode(hueMode)) {
      issues.add(AgimIssue('$path.hueMode', 'Must be "shorter" or "longer"'));
    }
    if ((colorSpace != null || hueMode != null) && kind != AgimValueKind.color) {
      issues.add(
        AgimIssue(
          '$path.${colorSpace != null ? 'colorSpace' : 'hueMode'}',
          'Only color tracks mix in a color space; "${raw.prop}" isn\'t a color',
        ),
      );
    }
    if (hueMode != null && colorSpace != 'oklch') {
      issues.add(
        AgimIssue('$path.hueMode', 'hueMode only applies to colorSpace "oklch"'),
      );
    }
    return AgimTrack(
      target: raw.target,
      prop: raw.prop,
      kind: kind,
      keys: keys,
      colorSpace: ColorSpaces.isColorSpace(colorSpace) ? colorSpace as String : null,
      hueMode: ColorSpaces.isHueMode(hueMode) ? hueMode as String : null,
    );
  }
}

class _SceneWork {
  final List<AgimIssue> issues;
  final AgimColorResolver resolveColor;

  _SceneWork(this.issues, this.resolveColor);

  ExprNode? parseExpr(Object raw, String path) {
    if (raw is num) return NumberExprNode(raw.toDouble());
    if (raw is String) {
      try {
        return parseExpression(raw);
      } on AgimExpressionError catch (error) {
        issues.add(AgimIssue(path, '"$raw": ${error.message}'));
        return null;
      }
    }
    issues.add(AgimIssue(path, 'Expected a number or expression'));
    return null;
  }

  double number(
    Object? raw,
    double fallback,
    Map<String, double> scope,
    String path,
  ) {
    if (raw == null) return fallback;
    final node = parseExpr(raw, path);
    if (node == null) return fallback;
    try {
      final value = evaluateNode(node, scope);
      if (value.isFinite) return value;
      issues.add(AgimIssue(path, '"$raw" is not a finite number'));
    } on AgimExpressionError catch (error) {
      issues.add(AgimIssue(path, '"$raw": ${error.message}'));
    }
    return fallback;
  }

  List<double> color(String? token, String path) {
    if (token == null || parseColorRef(token) == null) {
      issues.add(
        AgimIssue(
          path,
          'Fills must be theme tokens like "token:shared.text.primary", got $token',
        ),
      );
      return <double>[0.0, 0.0, 0.0, 0.0];
    }
    return resolveColorRef(token, resolveColor, path);
  }

  AgimShape shapeFromRaw(
    AgimRawShape raw,
    Map<String, double> scope,
    String path, {
    int index = 0,
  }) {
    final fills = raw.fill is List<String>
        ? raw.fill as List<String>
        : <String>[raw.fill.toString()];
    if (fills.isEmpty) {
      issues.add(AgimIssue('$path.fill', 'Needs at least one fill'));
    }
    final fillToken =
        fills.isEmpty ? null : fills[index % math.max(fills.length, 1)];
    return AgimShape(
      type: raw.type,
      widthScale: 1.0,
      width: number(raw.width, 0.0, scope, '$path.width'),
      height: number(raw.height, 0.0, scope, '$path.height'),
      cornerRadius: number(raw.cornerRadius, 0.0, scope, '$path.cornerRadius'),
      fill: color(fillToken, '$path.fill'),
    );
  }

  AgimShape shapeFromStrokes(
    AgimRawStrokesNode raw,
    Map<String, double> scope,
    String path,
  ) {
    return AgimShape(
      type: 'strokes',
      widthScale: number(raw.widthScale, 1.0, scope, '$path.widthScale'),
      width: number(raw.width, 0.0, scope, '$path.width'),
      height: number(raw.height, 0.0, scope, '$path.height'),
      cornerRadius: 0.0,
      fill: color(raw.fill, '$path.fill'),
    );
  }
}

({List<AgimSceneNode> nodes, List<AgimParticle> particles}) _prepareScene(
  AgimDocument doc,
  Map<String, double> scope,
  AgimColorResolver resolveColor,
  List<AgimIssue> issues,
) {
  final work = _SceneWork(issues, resolveColor);
  final nodes = <AgimSceneNode>[];
  final particles = <AgimParticle>[];

  for (final entry in doc.nodes.entries) {
    final name = entry.key;
    final raw = entry.value;
    final path = 'nodes.$name';

    switch (raw) {
      case AgimRawShapeNode():
        nodes.add(
          AgimSceneNode(
            name: name,
            x: work.number(raw.x, 0.0, scope, '$path.x'),
            y: work.number(raw.y, 0.0, scope, '$path.y'),
            shape: work.shapeFromRaw(raw.shape, scope, path),
          ),
        );
      case AgimRawStrokesNode():
        nodes.add(
          AgimSceneNode(
            name: name,
            x: work.number(raw.x, 0.0, scope, '$path.x'),
            y: work.number(raw.y, 0.0, scope, '$path.y'),
            shape: work.shapeFromStrokes(raw, scope, path),
          ),
        );
      case AgimRawEmitterNode():
        final count = math.max(
          0,
          work.number(raw.count, 0.0, scope, '$path.count').floor(),
        );
        final seed = work.number(raw.seed, 0.0, scope, '$path.seed');
        final props = <AgimParticleProp>[];
        for (final propEntry in raw.props.entries) {
          if (!particleProps.contains(propEntry.key)) {
            issues.add(
              AgimIssue(
                '$path.props.${propEntry.key}',
                'Particles can\'t animate "${propEntry.key}"',
              ),
            );
            continue;
          }
          final expr = work.parseExpr(
            propEntry.value,
            '$path.props.${propEntry.key}',
          );
          if (expr != null) {
            props.add(AgimParticleProp(prop: propEntry.key, expression: expr));
          }
        }
        final issuesBefore = issues.length;
        for (var index = 0; index < count; index += 1) {
          final particleScope = <String, double>{
            ...scope,
            'seed': seed,
            'i': index.toDouble(),
          };
          for (final letEntry in raw.letVars.entries) {
            particleScope[letEntry.key] = work.number(
              letEntry.value,
              0.0,
              particleScope,
              '$path.let.${letEntry.key}',
            );
          }
          final particle = AgimParticle(
            emitter: name,
            index: index,
            start: work.number(raw.start, 0.0, particleScope, '$path.start'),
            life: work.number(raw.life, 0.0, particleScope, '$path.life'),
            shape: work.shapeFromRaw(
              raw.shape,
              particleScope,
              '$path.shape',
              index: index,
            ),
            scope: particleScope,
            props: props,
          );
          particles.add(particle);
          if (index == 0) {
            try {
              sampleParticle(particle, particle.start);
            } catch (error) {
              issues.add(AgimIssue('$path.props', error.toString()));
            }
          }
          if (issues.length > issuesBefore) break;
        }
    }
  }

  return (nodes: nodes, particles: particles);
}

/// Evaluates every expression in one timeline for the given params and theme.
/// Throws [AgimPrepareError] if any validation or expression error occurs.
AgimTimeline prepareTimeline(
  AgimDocument doc,
  String timelineName, [
  AgimPrepareOptions options = const AgimPrepareOptions(),
]) {
  final result = tryPrepareTimeline(doc, timelineName, options);
  if (result.timeline == null || result.issues.isNotEmpty) {
    throw AgimPrepareError(result.issues);
  }
  return result.timeline!;
}

/// Like [prepareTimeline], returning any issues instead of throwing.
({AgimTimeline? timeline, List<AgimIssue> issues}) tryPrepareTimeline(
  AgimDocument doc,
  String timelineName, [
  AgimPrepareOptions options = const AgimPrepareOptions(),
]) {
  final raw = doc.timelines[timelineName];
  if (raw == null) {
    return (
      timeline: null,
      issues: [AgimIssue('timelines', 'No timeline named "$timelineName"')],
    );
  }
  final scope = <String, double>{'unit': 1.0};
  for (final entry in doc.params.entries) {
    scope[entry.key] = entry.value.defaultValue;
  }
  final paramIssues = <AgimIssue>[];
  if (options.params != null) {
    for (final entry in options.params!.entries) {
      if (!scope.containsKey(entry.key)) {
        paramIssues.add(
          AgimIssue(
            'params.${entry.key}',
            'The file declares no param "${entry.key}"',
          ),
        );
      } else {
        scope[entry.key] = entry.value;
      }
    }
  }
  final colorResolver =
      options.resolveColor ?? defaultColors(doc, options.appearance);
  final preparer = _Preparer(scope, colorResolver);
  preparer.issues.addAll(paramIssues);

  final path = 'timelines.$timelineName';
  final duration = preparer.evalNumber(raw.duration, '$path.duration') ?? 0.0;
  if (duration < 0.0) {
    preparer.issues.add(
      AgimIssue('$path.duration', "Duration can't be negative"),
    );
  }

  final seen = <String>{};
  final tracks = <AgimTrack>[];
  for (var i = 0; i < raw.tracks.length; i += 1) {
    final rawTrack = raw.tracks[i];
    final trackPath = '$path.tracks[$i]';
    final node = doc.nodes[rawTrack.target];
    if (node is AgimRawEmitterNode) {
      preparer.issues.add(
        AgimIssue(
          '$trackPath.target',
          '"${rawTrack.target}" is an emitter; animate its particles with props',
        ),
      );
    } else if (!doc.targets.contains(rawTrack.target) &&
        node == null &&
        !doc.scene3dNodes.contains(rawTrack.target)) {
      preparer.issues.add(
        AgimIssue(
          '$trackPath.target',
          'No target or node named "${rawTrack.target}"',
        ),
      );
    }
    final isStrokesProp = rawTrack.prop == 'strokes';
    final isStrokesNode = node is AgimRawStrokesNode;
    if (isStrokesProp != isStrokesNode && (isStrokesProp || isStrokesNode)) {
      preparer.issues.add(
        AgimIssue(
          '$trackPath.prop',
          'Only strokes nodes take "strokes", and they take nothing else',
        ),
      );
    }
    final id = '${rawTrack.target}.${rawTrack.prop}';
    final comp = agimProperties[rawTrack.prop]?.composition;
    final stacks = comp != null && comp != AgimComposition.replace;
    if (seen.contains(id) && !stacks) {
      preparer.issues.add(
        AgimIssue(
          trackPath,
          '"$id" replaces its value, so only one track may animate it',
        ),
      );
    }
    seen.add(id);
    final track = preparer.prepareTrack(rawTrack, trackPath, duration);
    if (track != null) tracks.add(track);
  }

  final cues = <AgimCue>[];
  for (var order = 0; order < raw.cues.length; order += 1) {
    final rawCue = raw.cues[order];
    final cuePath = '$path.cues[$order]';
    final frame = preparer.evalNumber(rawCue.at, '$cuePath.at');
    final value = rawCue.value == null
        ? null
        : preparer.evalNumber(rawCue.value!, '$cuePath.value');
    if (frame == null) continue;
    if (frame < 0.0 || frame > duration) {
      preparer.issues.add(
        AgimIssue(
          '$cuePath.at',
          'Frame $frame is outside the timeline (0 to $duration)',
        ),
      );
    }
    cues.add(
      AgimCue(frame: frame, emit: rawCue.emit, value: value, order: order),
    );
  }
  cues.sort((a, b) {
    final cmp = a.frame.compareTo(b.frame);
    return cmp != 0 ? cmp : a.order.compareTo(b.order);
  });

  final scene = _prepareScene(doc, scope, colorResolver, preparer.issues);
  return (
    timeline: AgimTimeline(
      animation: doc.name,
      name: timelineName,
      fps: doc.fps,
      duration: duration,
      tracks: tracks,
      cues: cues,
      nodes: scene.nodes,
      particles: scene.particles,
      reduceMotion: doc.reduceMotion,
    ),
    issues: preparer.issues,
  );
}

Object _lerpValue(Object from, Object to, double amount) {
  if (from is double && to is double) {
    return from + (to - from) * amount;
  }
  final a = from as List<double>;
  final b = to as List<double>;
  return List<double>.generate(
    a.length,
    (index) => a[index] + (b[index] - a[index]) * amount,
    growable: false,
  );
}

int _lastKeyAtOrBefore(List<AgimKey> keys, double frame) {
  var low = 0;
  var high = keys.length - 1;
  var found = -1;
  while (low <= high) {
    final middle = (low + high) >> 1;
    if (keys[middle].frame <= frame) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/// Samples a single track at [frame].
Object sampleTrack(AgimTrack track, double frame, double fps) {
  final keys = track.keys;
  final index = _lastKeyAtOrBefore(keys, frame);
  if (index < 0) return keys.first.value;
  if (index == keys.length - 1) return keys[index].value;
  final start = keys[index];
  final end = keys[index + 1];
  if (start.easing.isHold) return start.value;
  final length = end.frame - start.frame;
  final progress =
      start.easing.progress((frame - start.frame) / length, length / fps);
  final colorSpace = track.colorSpace;
  if (track.kind == AgimValueKind.color &&
      colorSpace != null &&
      colorSpace != 'srgb' &&
      start.value is List<double> &&
      end.value is List<double>) {
    return ColorSpaces.mixColor(
      start.value as List<double>,
      end.value as List<double>,
      progress,
      colorSpace,
      track.hueMode ?? 'shorter',
    );
  }
  return _lerpValue(start.value, end.value, progress);
}

/// Samples every animated property in [timeline] at [frame].
/// Multiple tracks on an additive or multiplicative property stack accordingly.
AgimFrame sampleTimeline(AgimTimeline timeline, double frame) {
  final values = <String, Map<String, Object>>{};
  for (final track in timeline.tracks) {
    final target = values.putIfAbsent(track.target, () => <String, Object>{});
    final value = sampleTrack(track, frame, timeline.fps);
    final previous = target[track.prop];
    if (previous is double && value is double) {
      target[track.prop] =
          agimProperties[track.prop]?.composition == AgimComposition.multiply
              ? previous * value
              : previous + value;
    } else {
      target[track.prop] = value;
    }
  }
  return values;
}

/// Returns cues whose frame lies in `(from, to]`, ordered by frame then file order.
/// Pass `from = -1` at playback start so cues on frame `0` fire.
List<AgimCue> cuesBetween(AgimTimeline timeline, double from, double to) {
  return timeline.cues
      .where((cue) => cue.frame > from && cue.frame <= to)
      .toList(growable: false);
}

/// Samples a particle's animated properties at [seconds] after timeline start.
/// Returns `null` before `particle.start` and after `particle.start + particle.life`.
Map<String, double>? sampleParticle(AgimParticle particle, double seconds) {
  final age = seconds - particle.start;
  if (age < 0.0 || age > particle.life) return null;
  final scope = <String, double>{...particle.scope, 't': age};
  final values = <String, double>{};
  for (final prop in particle.props) {
    final value = evaluateNode(prop.expression, scope);
    if (!value.isFinite) {
      throw AgimExpressionError(
        '${particle.emitter}[${particle.index}].${prop.prop} is not finite at t=$age',
        0,
      );
    }
    values[prop.prop] = value;
  }
  return values;
}

/// Resolves a sequence's numeric seed expression for [params].
double sequenceSeed(
  AgimDocument doc,
  String sequence, [
  Map<String, double> params = const {},
]) {
  final raw = doc.sequences[sequence];
  if (raw == null) {
    throw StateError('${doc.name} has no sequence named "$sequence"');
  }
  final scope = <String, double>{'unit': 1.0};
  for (final entry in doc.params.entries) {
    scope[entry.key] = entry.value.defaultValue;
  }
  scope.addAll(params);
  final seed = raw.seed;
  if (seed is num) return seed.toDouble();
  return evaluateExpression(seed.toString(), scope);
}

/// Returns the [index]-th timeline index a sequence plays, avoiding repeating [previous].
int sequenceTimeline(
  AgimDocument doc,
  String sequence,
  num seed,
  int index,
  int? previous,
) {
  final timelines = doc.sequences[sequence]?.random ?? const <String>[];
  return sequencePick(seed, index, timelines.length, previous);
}
