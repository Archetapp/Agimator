import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'evaluator.dart';
import 'types.dart';

/// Callback fired when a timeline cue triggers during playback.
typedef AgimCueCallback = void Function(AgimCue cue);

/// Optional builder allowing a host app to bind sampled target values to Flutter widgets.
typedef AgimFrameBuilder = Widget Function(BuildContext context, AgimFrame frame);

/// Flutter widget that plays an Agimator timeline using a [Ticker], rendering
/// scene nodes (`rect`, `ellipse`, `strokes`) and procedural emitter particles
/// via a [CustomPainter], firing [onCue] and [onComplete], and honoring
/// [MediaQuery.disableAnimationsOf] Reduce Motion policies.
class AgimatorAnimationWidget extends StatefulWidget {
  /// The loaded Agimator document.
  final AgimDocument document;

  /// Name of the timeline to play. Defaults to the first timeline in [document].
  final String? timeline;

  /// Optional numeric parameter overrides.
  final Map<String, double> params;

  /// Optional theme overriding `document.theme`.
  final AgimTheme? theme;

  /// Light or dark appearance; defaults to the ambient [MediaQuery] brightness.
  final AgimAppearance? appearance;

  /// Optional custom color token resolver.
  final AgimColorResolver? resolveColor;

  /// Whether playback starts automatically on mount. Defaults to `true`.
  final bool autoPlay;

  /// Whether playback loops upon reaching `duration`. Defaults to `false`.
  final bool loop;

  /// Optional fixed width for the scene canvas.
  final double? width;

  /// Optional fixed height for the scene canvas.
  final double? height;

  /// Callback invoked for each cue crossed during playback, in exact frame/file order.
  final AgimCueCallback? onCue;

  /// Callback invoked when a non-looping timeline finishes playback.
  final VoidCallback? onComplete;

  /// Optional override for Reduce Motion; defaults to [MediaQuery.disableAnimationsOf].
  final bool? reduceMotion;

  /// Optional builder for overlaying or driving host Flutter widgets from the sampled [AgimFrame].
  final AgimFrameBuilder? builder;

  const AgimatorAnimationWidget({
    super.key,
    required this.document,
    this.timeline,
    this.params = const {},
    this.theme,
    this.appearance,
    this.resolveColor,
    this.autoPlay = true,
    this.loop = false,
    this.width,
    this.height,
    this.onCue,
    this.onComplete,
    this.reduceMotion,
    this.builder,
  });

  @override
  State<AgimatorAnimationWidget> createState() =>
      AgimatorAnimationWidgetState();
}

/// Public state allowing callers with a `GlobalKey<AgimatorAnimationWidgetState>`
/// to call [play], [pause], [stop], or [seek] imperatively.
class AgimatorAnimationWidgetState extends State<AgimatorAnimationWidget>
    with SingleTickerProviderStateMixin {
  Ticker? _ticker;
  AgimTimeline? _prepared;
  double _currentFrame = 0.0;
  double _lastCueFrame = -1.0;
  double _offsetSeconds = 0.0;
  bool _completed = false;
  bool _initialized = false;

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_onTick);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_initialized) {
      _initialized = true;
      _prepareAndMaybePlay();
    }
  }

  @override
  void didUpdateWidget(covariant AgimatorAnimationWidget oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.document != widget.document ||
        oldWidget.timeline != widget.timeline ||
        oldWidget.theme != widget.theme ||
        oldWidget.appearance != widget.appearance ||
        oldWidget.resolveColor != widget.resolveColor ||
        oldWidget.reduceMotion != widget.reduceMotion ||
        !_mapsEqual(oldWidget.params, widget.params)) {
      _prepareAndMaybePlay();
    }
  }

  @override
  void dispose() {
    _ticker?.dispose();
    super.dispose();
  }

  bool _mapsEqual(Map<String, double> a, Map<String, double> b) {
    if (a.length != b.length) return false;
    for (final entry in a.entries) {
      if (b[entry.key] != entry.value) return false;
    }
    return true;
  }

  AgimAppearance _effectiveAppearance() {
    if (widget.appearance != null) return widget.appearance!;
    final brightness = MediaQuery.maybePlatformBrightnessOf(context);
    return brightness == Brightness.dark
        ? AgimAppearance.dark
        : AgimAppearance.light;
  }

  AgimColorResolver _effectiveColorResolver() {
    if (widget.resolveColor != null) return widget.resolveColor!;
    final theme = widget.theme ?? widget.document.theme;
    if (theme != null) {
      return theme.colorResolver(_effectiveAppearance());
    }
    return placeholderColor;
  }

  bool _isReduceMotion() {
    return widget.reduceMotion ?? MediaQuery.disableAnimationsOf(context);
  }

  void _prepareAndMaybePlay() {
    _ticker?.stop();
    final requestedName = widget.timeline ??
        (widget.document.timelines.isNotEmpty
            ? widget.document.timelines.keys.first
            : null);
    if (requestedName == null) {
      _prepared = null;
      return;
    }

    final reduce = _isReduceMotion();
    final policy = widget.document.reduceMotion;
    final timelineName = (reduce && policy is AgimReduceMotionTimeline)
        ? policy.timeline
        : requestedName;

    _prepared = prepareTimeline(
      widget.document,
      timelineName,
      AgimPrepareOptions(
        params: widget.params.isEmpty ? null : widget.params,
        resolveColor: _effectiveColorResolver(),
        appearance: _effectiveAppearance(),
      ),
    );

    _currentFrame = 0.0;
    _lastCueFrame = -1.0;
    _offsetSeconds = 0.0;
    _completed = false;

    if (widget.autoPlay) {
      _startPlayback(fromLifecycle: true);
    }
  }

  /// Starts or restarts playback from the beginning of the timeline.
  void play() => _startPlayback(fromLifecycle: false);

  void _startPlayback({required bool fromLifecycle}) {
    final timeline = _prepared;
    if (timeline == null) return;
    _ticker?.stop();
    _completed = false;
    _offsetSeconds = 0.0;
    _lastCueFrame = -1.0;

    void dispatchCallback(VoidCallback fn) {
      if (fromLifecycle) {
        SchedulerBinding.instance.addPostFrameCallback((_) {
          if (mounted) fn();
        });
      } else {
        fn();
      }
    }

    final reduce = _isReduceMotion();
    if (reduce) {
      switch (timeline.reduceMotion) {
        case AgimReduceMotionSkip():
          if (fromLifecycle) {
            _currentFrame = 0.0;
          } else {
            setState(() => _currentFrame = 0.0);
          }
          _completed = true;
          final onComplete = widget.onComplete;
          if (onComplete != null) dispatchCallback(onComplete);
          return;
        case AgimReduceMotionSkipToEnd():
          final cues = cuesBetween(timeline, _lastCueFrame, timeline.duration);
          _lastCueFrame = timeline.duration;
          if (fromLifecycle) {
            _currentFrame = timeline.duration;
          } else {
            setState(() => _currentFrame = timeline.duration);
          }
          _completed = true;
          dispatchCallback(() {
            final onCue = widget.onCue;
            if (onCue != null) {
              for (final cue in cues) {
                onCue(cue);
              }
            }
            widget.onComplete?.call();
          });
          return;
        case AgimReduceMotionTimeline():
          // Alternate timeline already selected in _prepareAndMaybePlay.
          break;
      }
    }

    if (fromLifecycle) {
      _currentFrame = 0.0;
    } else {
      setState(() => _currentFrame = 0.0);
    }
    final initialCues = cuesBetween(timeline, _lastCueFrame, 0.0);
    _lastCueFrame = 0.0;
    if (initialCues.isNotEmpty) {
      dispatchCallback(() {
        final onCue = widget.onCue;
        if (onCue != null) {
          for (final cue in initialCues) {
            onCue(cue);
          }
        }
      });
    }
    _ticker?.start();
  }

  /// Pauses playback at the current frame.
  void pause() {
    final timeline = _prepared;
    if (timeline == null) return;
    _offsetSeconds = _currentFrame / timeline.fps;
    _ticker?.stop();
  }

  /// Stops playback and resets to frame 0.
  void stop() {
    _ticker?.stop();
    setState(() {
      _currentFrame = 0.0;
      _lastCueFrame = -1.0;
      _offsetSeconds = 0.0;
      _completed = false;
    });
  }

  /// Seeks directly to [frame] without firing skipped cues.
  void seek(double frame) {
    final timeline = _prepared;
    if (timeline == null) return;
    final clamped = frame.clamp(0.0, timeline.duration);
    setState(() {
      _currentFrame = clamped;
      _lastCueFrame = clamped;
      _offsetSeconds = clamped / timeline.fps;
    });
  }

  void _fireCuesUpTo(AgimTimeline timeline, double targetFrame) {
    if (targetFrame <= _lastCueFrame) return;
    final cues = cuesBetween(timeline, _lastCueFrame, targetFrame);
    _lastCueFrame = targetFrame;
    final handler = widget.onCue;
    if (handler != null) {
      for (final cue in cues) {
        handler(cue);
      }
    }
  }

  void _onTick(Duration elapsed) {
    final timeline = _prepared;
    if (timeline == null) {
      _ticker?.stop();
      return;
    }
    final seconds = _offsetSeconds + elapsed.inMicroseconds / 1000000.0;
    final rawFrame = seconds * timeline.fps;

    if (timeline.duration <= 0.0) {
      _fireCuesUpTo(timeline, 0.0);
      _ticker?.stop();
      if (!_completed) {
        _completed = true;
        widget.onComplete?.call();
      }
      return;
    }

    if (rawFrame >= timeline.duration) {
      _fireCuesUpTo(timeline, timeline.duration);
      if (widget.loop) {
        _lastCueFrame = -1.0;
        final wrapped = rawFrame % timeline.duration;
        setState(() => _currentFrame = wrapped);
        _fireCuesUpTo(timeline, wrapped);
      } else {
        setState(() => _currentFrame = timeline.duration);
        _ticker?.stop();
        if (!_completed) {
          _completed = true;
          widget.onComplete?.call();
        }
      }
      return;
    }

    _fireCuesUpTo(timeline, rawFrame);
    setState(() => _currentFrame = rawFrame);
  }

  @override
  Widget build(BuildContext context) {
    final timeline = _prepared;
    if (timeline == null) {
      return SizedBox(width: widget.width ?? 0.0, height: widget.height ?? 0.0);
    }

    final frame = sampleTimeline(timeline, _currentFrame);
    final seconds = _currentFrame / timeline.fps;

    Widget scene = CustomPaint(
      size: Size(widget.width ?? 0.0, widget.height ?? 0.0),
      painter: _AgimScenePainter(
        timeline: timeline,
        frame: frame,
        seconds: seconds,
      ),
      child: widget.builder?.call(context, frame),
    );

    if (widget.width != null || widget.height != null) {
      scene = SizedBox(
        width: widget.width,
        height: widget.height,
        child: scene,
      );
    }

    return scene;
  }
}

class _DrawItem {
  final double zIndex;
  final int order;
  final void Function(Canvas canvas) draw;

  const _DrawItem({
    required this.zIndex,
    required this.order,
    required this.draw,
  });
}

ui.Color _colorFromRgba(List<double> rgba, [double opacityScale = 1.0]) {
  if (rgba.length < 3) return const ui.Color(0x00000000);
  int ch(double v) => (v.clamp(0.0, 1.0) * 255.0).round() & 0xff;
  final a = (rgba.length >= 4 ? rgba[3] : 1.0) * opacityScale;
  return ui.Color.fromARGB(ch(a), ch(rgba[0]), ch(rgba[1]), ch(rgba[2]));
}

double _frameScalar(
  Map<String, Object>? props,
  String key,
  double fallback,
) {
  final v = props?[key];
  return v is double ? v : fallback;
}

class _AgimScenePainter extends CustomPainter {
  final AgimTimeline timeline;
  final AgimFrame frame;
  final double seconds;

  const _AgimScenePainter({
    required this.timeline,
    required this.frame,
    required this.seconds,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final items = <_DrawItem>[];
    var order = 0;

    for (final node in timeline.nodes) {
      final props = frame[node.name];
      final zIndex = _frameScalar(props, 'zIndex', 0.0);
      final currentOrder = order++;
      items.add(
        _DrawItem(
          zIndex: zIndex,
          order: currentOrder,
          draw: (c) => _drawSceneNode(c, node, props),
        ),
      );
    }

    for (final particle in timeline.particles) {
      final props = sampleParticle(particle, seconds);
      if (props == null) continue;
      final zIndex = props['zIndex'] ?? 0.0;
      final currentOrder = order++;
      items.add(
        _DrawItem(
          zIndex: zIndex,
          order: currentOrder,
          draw: (c) => _drawParticle(c, particle, props),
        ),
      );
    }

    items.sort((a, b) {
      final cmp = a.zIndex.compareTo(b.zIndex);
      return cmp != 0 ? cmp : a.order.compareTo(b.order);
    });

    for (final item in items) {
      item.draw(canvas);
    }
  }

  void _drawSceneNode(
    Canvas canvas,
    AgimSceneNode node,
    Map<String, Object>? props,
  ) {
    final opacity = _frameScalar(props, 'opacity', 1.0).clamp(0.0, 1.0);
    if (opacity <= 0.001) return;

    final tx = _frameScalar(props, 'translateX', 0.0);
    final ty = _frameScalar(props, 'translateY', 0.0);
    final scale = _frameScalar(props, 'scale', 1.0);
    final sx = scale * _frameScalar(props, 'scaleX', 1.0);
    final sy = scale * _frameScalar(props, 'scaleY', 1.0);
    final rotate = _frameScalar(props, 'rotate', 0.0);
    final cornerRadius =
        _frameScalar(props, 'cornerRadius', node.shape.cornerRadius);
    final fillObj = props?['backgroundColor'];
    final fillRgba =
        fillObj is List<double> ? fillObj : node.shape.fill;
    final borderObj = props?['borderColor'];
    final borderWidth = _frameScalar(props, 'borderWidth', 0.0);

    canvas.save();
    canvas.translate(node.x + tx, node.y + ty);
    if (rotate != 0.0) canvas.rotate(rotate);
    if (sx != 1.0 || sy != 1.0) canvas.scale(sx, sy);

    final w = node.shape.width;
    final h = node.shape.height;
    final rect = Rect.fromCenter(center: Offset.zero, width: w, height: h);

    if (node.shape.type == 'strokes') {
      final strokesVal = props?['strokes'];
      if (strokesVal is List<List<double>> && strokesVal.isNotEmpty) {
        canvas.translate(-w / 2.0, -h / 2.0);
        _drawStrokes(
          canvas,
          strokesVal,
          w,
          h,
          node.shape.widthScale,
          _colorFromRgba(fillRgba, opacity),
        );
      }
    } else if (node.shape.type == 'ellipse') {
      canvas.drawOval(rect, Paint()..color = _colorFromRgba(fillRgba, opacity));
      if (borderWidth > 0.0 && borderObj is List<double>) {
        canvas.drawOval(
          rect,
          Paint()
            ..color = _colorFromRgba(borderObj, opacity)
            ..style = PaintingStyle.stroke
            ..strokeWidth = borderWidth,
        );
      }
    } else {
      final rrect = RRect.fromRectAndRadius(
        rect,
        Radius.circular(math.max(0.0, cornerRadius)),
      );
      canvas.drawRRect(
        rrect,
        Paint()..color = _colorFromRgba(fillRgba, opacity),
      );
      if (borderWidth > 0.0 && borderObj is List<double>) {
        canvas.drawRRect(
          rrect,
          Paint()
            ..color = _colorFromRgba(borderObj, opacity)
            ..style = PaintingStyle.stroke
            ..strokeWidth = borderWidth,
        );
      }
    }

    canvas.restore();
  }

  void _drawParticle(
    Canvas canvas,
    AgimParticle particle,
    Map<String, double> props,
  ) {
    final opacity = (props['opacity'] ?? 1.0).clamp(0.0, 1.0);
    if (opacity <= 0.001) return;

    final tx = props['translateX'] ?? 0.0;
    final ty = props['translateY'] ?? 0.0;
    final scale = props['scale'] ?? 1.0;
    final sx = scale * (props['scaleX'] ?? 1.0);
    final sy = scale * (props['scaleY'] ?? 1.0);
    final rotate = props['rotate'] ?? 0.0;

    canvas.save();
    canvas.translate(tx, ty);
    if (rotate != 0.0) canvas.rotate(rotate);
    if (sx != 1.0 || sy != 1.0) canvas.scale(sx, sy);

    final rect = Rect.fromCenter(
      center: Offset.zero,
      width: particle.shape.width,
      height: particle.shape.height,
    );
    final paint = Paint()..color = _colorFromRgba(particle.shape.fill, opacity);

    if (particle.shape.type == 'ellipse') {
      canvas.drawOval(rect, paint);
    } else {
      final cr = math.max(0.0, particle.shape.cornerRadius);
      if (cr > 0.0) {
        canvas.drawRRect(RRect.fromRectAndRadius(rect, Radius.circular(cr)), paint);
      } else {
        canvas.drawRect(rect, paint);
      }
    }
    canvas.restore();
  }

  void _drawStrokes(
    Canvas canvas,
    List<List<double>> strokes,
    double width,
    double height,
    double widthScale,
    ui.Color color,
  ) {
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill;

    for (final stroke in strokes) {
      final discs = <({double x, double y, double r})>[];
      for (var i = 0; i + 2 < stroke.length; i += 3) {
        discs.add((
          x: stroke[i] * width,
          y: stroke[i + 1] * height,
          r: math.max(0.25, (stroke[i + 2] * width * widthScale) / 2.0),
        ));
      }
      for (final d in discs) {
        canvas.drawCircle(Offset(d.x, d.y), d.r, paint);
      }
      for (var i = 1; i < discs.length; i += 1) {
        final start = discs[i - 1];
        final end = discs[i];
        final dx = end.x - start.x;
        final dy = end.y - start.y;
        final length = math.sqrt(dx * dx + dy * dy);
        if (length <= 0.0) continue;
        final nx = -dy / length;
        final ny = dx / length;
        final quad = Path()
          ..moveTo(start.x + nx * start.r, start.y + ny * start.r)
          ..lineTo(end.x + nx * end.r, end.y + ny * end.r)
          ..lineTo(end.x - nx * end.r, end.y - ny * end.r)
          ..lineTo(start.x - nx * start.r, start.y - ny * start.r)
          ..close();
        canvas.drawPath(quad, paint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _AgimScenePainter oldDelegate) => true;
}
