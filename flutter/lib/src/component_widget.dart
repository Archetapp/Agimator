import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

import 'color_space.dart';
import 'component_direction.dart';
import 'component_goo.dart';
import 'component_path.dart';
import 'component_trim.dart';
import 'easing.dart';
import 'evaluator.dart';
import 'expr.dart';
import 'types.dart';

/// Callback fired when an [AgimatorComponentWidget] emits a component event (e.g. `"tap"`).
typedef AgimEventCallback = void Function(String event);

/// Interactive Flutter widget that renders an Agimator component (`doc.component`),
/// complete with layout, state machine, animated transitions, 2.5D extrude depth,
/// drop shadows, gradients, strokes, SVG paths, text styles, pointer/hover/focus
/// states, and accessibility semantics.
class AgimatorComponentWidget extends StatefulWidget {
  /// The loaded Agimator document containing a `component` definition.
  final AgimDocument document;

  /// Host-supplied component prop overrides (strings, numbers, booleans, or string lists).
  final Map<String, Object?> props;

  /// Optional theme overriding `document.theme`.
  final AgimTheme? theme;

  /// Light or dark appearance; defaults to the ambient [MediaQuery] brightness.
  final AgimAppearance? appearance;

  /// Optional custom color token resolver.
  final AgimColorResolver? resolveColor;

  /// Optional callback invoked when the component emits an event such as `"tap"`.
  final AgimEventCallback? onEvent;

  /// Optional explicit width constraint.
  final double? width;

  /// Optional explicit height constraint.
  final double? height;

  /// Optional override for Reduce Motion; defaults to [MediaQuery.disableAnimationsOf].
  final bool? reduceMotion;

  /// Shows this state regardless of input, for previews, screenshots and tests
  /// (web `showState`); null hands control back to the state machine.
  final String? state;

  /// Freezes this component timeline at [timelineFrame] on top of the state
  /// (web `showTimelineFrame`), for previews, screenshots and tests.
  final String? timeline;

  /// The frame [timeline] is frozen at.
  final double timelineFrame;

  /// The params [timeline] is resolved with.
  final Map<String, double> timelineParams;

  /// The layout direction (spec components §2.2). Null reads the ambient [Directionality], so a component
  /// lays out right to left in an RTL app with nothing to pass.
  final TextDirection? layoutDirection;

  const AgimatorComponentWidget({
    super.key,
    required this.document,
    this.props = const {},
    this.theme,
    this.appearance,
    this.resolveColor,
    this.onEvent,
    this.width,
    this.height,
    this.reduceMotion,
    this.state,
    this.timeline,
    this.timelineFrame = 0,
    this.timelineParams = const {},
    this.layoutDirection,
  });

  @override
  State<AgimatorComponentWidget> createState() =>
      _AgimatorComponentWidgetState();
}

class _AgimatorComponentWidgetState extends State<AgimatorComponentWidget>
    with TickerProviderStateMixin {
  bool _pressed = false;
  bool _hovered = false;
  bool _focused = false;
  String? _pressedPart;
  String? _heldPart;

  Ticker? _ticker;
  Ticker? _timelineTicker;
  Ticker? _overlayTicker;
  String? _currentState;
  Map<String, _PartLook>? _currentLooks;
  Map<String, _PartLook>? _fromLooks;
  Map<String, _PartLook>? _toLooks;
  _ActiveTransition? _transition;

  _PreparedComponentTimeline? _activeTimeline;
  bool _activeIsStateTimeline = false;
  Object? _activeBlendOut;
  String _activeThen = 'resumeStateTimeline';
  double _timelineFrame = -1.0;
  bool _timelineHeld = false;
  Map<String, Map<String, Object>>? _timelineOverlay;
  Map<String, _PartLook>? _blendFromLooks;
  double _blendDurationMs = 0.0;
  AgimEasing? _blendEasing;
  DateTime? _blendStart;
  AgimPointerLocation _pointer = const AgimPointerLocation();
  final List<_BindingSpringState> _bindingStates = [];
  Duration? _lastOverlayElapsed;
  bool _stateTimelineSynced = false;
  Size _laidOutSize = Size.zero;
  bool _rtl = false;
  Map<String, _PartInfo> _expandedParts = const {};
  Map<String, Rect> _laidOutFrames = const {};
  Map<String, Object?> _resolvedProps = const {};

  AgimComponent get _component {
    final comp = widget.document.component;
    if (comp == null) {
      throw StateError(
        'AgimDocument "${widget.document.name}" has no component block',
      );
    }
    return comp;
  }

  AgimTheme? get _effectiveTheme => widget.theme ?? widget.document.theme;

  AgimAppearance _effectiveAppearance(BuildContext context) {
    if (widget.appearance != null) return widget.appearance!;
    final brightness = MediaQuery.maybePlatformBrightnessOf(context);
    return brightness == Brightness.dark
        ? AgimAppearance.dark
        : AgimAppearance.light;
  }

  AgimColorResolver _effectiveColorResolver(BuildContext context) {
    if (widget.resolveColor != null) return widget.resolveColor!;
    final theme = _effectiveTheme;
    if (theme != null) {
      return theme.colorResolver(_effectiveAppearance(context));
    }
    return placeholderColor;
  }

  bool _isReduceMotion(BuildContext context) {
    return widget.reduceMotion ?? MediaQuery.disableAnimationsOf(context);
  }

  Map<String, bool> get _inputs {
    final map = <String, bool>{
      'pressed': _pressed,
      'hovered': _hovered,
      'focused': _focused,
    };
    final held = _heldPart;
    if (held != null) {
      final tapEvent = _expandedParts[held]?.fields['tap'];
      if (tapEvent is String) map['${tapEvent}Pressed'] = true;
    }
    return map;
  }

  @override
  void initState() {
    super.initState();
    _ticker = createTicker(_onTick);
    _timelineTicker = createTicker(_onTimelineTick);
    _overlayTicker = createTicker(_onOverlayTick);
  }

  @override
  void dispose() {
    _ticker?.dispose();
    _timelineTicker?.dispose();
    _overlayTicker?.dispose();
    super.dispose();
  }

  void _onOverlayTick(Duration elapsed) {
    final dt = _lastOverlayElapsed == null
        ? 0.0
        : (elapsed - _lastOverlayElapsed!).inMicroseconds / 1000000.0;
    _lastOverlayElapsed = elapsed;
    var keepRunning = false;
    if (_blendFromLooks != null && _blendStart != null && _blendDurationMs > 0) {
      final elapsedMs =
          DateTime.now().difference(_blendStart!).inMicroseconds / 1000.0;
      if (elapsedMs >= _blendDurationMs) {
        _blendFromLooks = null;
        _blendStart = null;
        _blendDurationMs = 0.0;
        _blendEasing = null;
      } else {
        keepRunning = true;
      }
    }
    if (_component.hasBindings && _currentLooks != null) {
      final stepped = _stepComponentBindings(
        _component,
        _basePoseWithBlend(_currentLooks!),
        _bindingStates,
        _resolvedProps,
        _inputs,
        _currentState ?? _component.states.keys.first,
        widget.document.fps,
        _laidOutSize,
        _pointer,
        dt,
        widget.reduceMotion ?? false,
        _effectiveTheme,
      );
      if (stepped.active) keepRunning = true;
    }
    if (!keepRunning) {
      _overlayTicker?.stop();
      _lastOverlayElapsed = null;
    }
    if (mounted) setState(() {});
  }

  void _ensureOverlayTicker() {
    if (_overlayTicker != null && !_overlayTicker!.isActive) {
      _lastOverlayElapsed = null;
      _overlayTicker!.start();
    }
  }

  Map<String, _PartLook> _basePoseWithBlend(Map<String, _PartLook> baseLooks) {
    final overlay = _timelineOverlay;
    final target = overlay != null
        ? _applyComponentTimeline(baseLooks, overlay)
        : baseLooks;
    final from = _blendFromLooks;
    final start = _blendStart;
    if (from == null || start == null || _blendDurationMs <= 0.0) return target;
    final elapsedMs = DateTime.now().difference(start).inMicroseconds / 1000.0;
    final rawT = (elapsedMs / _blendDurationMs).clamp(0.0, 1.0);
    if (rawT >= 1.0) {
      _blendFromLooks = null;
      _blendStart = null;
      _blendDurationMs = 0.0;
      _blendEasing = null;
      return target;
    }
    final easing = _blendEasing ?? parseEasing('easeOut');
    final eased = easing.progress(rawT, _blendDurationMs / 1000.0);
    return _blendLooks(from, target, eased);
  }

  void _stagePoseBlend(Object? spec, bool reduceMotion) {
    if (reduceMotion) {
      _blendFromLooks = null;
      _blendStart = null;
      _blendDurationMs = 0.0;
      _blendEasing = null;
      return;
    }
    final cfg = _resolveBlendConfig(spec, _effectiveTheme);
    if (cfg != null && _currentLooks != null) {
      _blendFromLooks = _basePoseWithBlend(_currentLooks!);
      _blendStart = DateTime.now();
      _blendDurationMs = cfg.durationMs;
      _blendEasing = cfg.easing;
      _ensureOverlayTicker();
    } else {
      _blendFromLooks = null;
      _blendStart = null;
      _blendDurationMs = 0.0;
      _blendEasing = null;
    }
  }

  void _onTimelineTick(Duration elapsed) {
    final timeline = _activeTimeline;
    if (timeline == null || _timelineHeld) {
      _timelineTicker?.stop();
      return;
    }
    final elapsedSeconds = elapsed.inMicroseconds / 1000000.0;
    var frame = elapsedSeconds * timeline.fps;
    var cues = _componentTimelineCues(timeline, _timelineFrame, frame);
    if (timeline.loop && timeline.duration > 0 && frame >= timeline.duration) {
      final wrapped = frame % timeline.duration;
      cues = [
        ..._componentTimelineCues(timeline, _timelineFrame, timeline.duration),
        ..._componentTimelineCues(timeline, -1.0, wrapped),
      ];
      frame = wrapped;
    } else if (frame > timeline.duration) {
      frame = timeline.duration;
    }
    _timelineFrame = frame;
    final finished = !timeline.loop && frame >= timeline.duration;
    if (finished && !timeline.hold) {
      _timelineOverlay = _sampleComponentTimeline(timeline, timeline.duration);
      final endPose = _currentLooks != null ? _basePoseWithBlend(_currentLooks!) : null;
      final outSpec = _activeBlendOut ?? timeline.blendOut;
      final thenMode = _activeThen;
      _timelineTicker?.stop();
      _activeTimeline = null;
      _activeIsStateTimeline = false;
      for (final cue in cues) {
        widget.onEvent?.call(cue.emit);
      }
      final resumeBind = thenMode != 'stop'
          ? resolveAgimStateTimeline(
              _component,
              _resolvedProps,
              _currentState ?? _component.states.keys.first,
            )
          : null;
      if (resumeBind != null) {
        final cfg = _resolveBlendConfig(
          outSpec ?? resumeBind.blendIn,
          _effectiveTheme,
        );
        if (cfg != null && endPose != null && !(widget.reduceMotion ?? false)) {
          _blendFromLooks = endPose;
          _blendStart = DateTime.now();
          _blendDurationMs = cfg.durationMs;
          _blendEasing = cfg.easing;
        }
        _playComponentTimeline(
          resumeBind.timeline,
          const {},
          widget.reduceMotion ?? false,
          isStateTimeline: true,
          blendOut: resumeBind.blendOut,
          keepStagedBlend: true,
        );
      } else {
        final cfg = _resolveBlendConfig(outSpec, _effectiveTheme);
        setState(() {
          _timelineOverlay = null;
          if (cfg != null && endPose != null && !(widget.reduceMotion ?? false)) {
            _blendFromLooks = endPose;
            _blendStart = DateTime.now();
            _blendDurationMs = cfg.durationMs;
            _blendEasing = cfg.easing;
            _ensureOverlayTicker();
          }
        });
      }
      return;
    }
    setState(() {
      _timelineOverlay = _sampleComponentTimeline(timeline, frame);
      if (finished && timeline.hold) {
        _timelineHeld = true;
        _timelineTicker?.stop();
      }
    });
    for (final cue in cues) {
      widget.onEvent?.call(cue.emit);
    }
  }

  void _playComponentTimeline(
    String name,
    Map<String, double> params,
    bool reduceMotion, {
    Object? blendIn,
    Object? blendOut,
    String? then,
    bool isStateTimeline = false,
    bool keepStagedBlend = false,
  }) {
    final timeline = _prepareComponentTimeline(
      _component,
      _resolvedProps,
      name,
      widget.document.fps,
      params,
      _laidOutSize,
    );
    if (!keepStagedBlend) {
      final effectiveBlendIn = blendIn ?? timeline.blendIn;
      if (effectiveBlendIn != null) {
        _stagePoseBlend(effectiveBlendIn, reduceMotion);
      } else {
        _blendFromLooks = null;
        _blendStart = null;
        _blendDurationMs = 0.0;
        _blendEasing = null;
      }
    }
    _timelineTicker?.stop();
    _timelineHeld = false;
    _activeIsStateTimeline = isStateTimeline;
    _activeBlendOut = blendOut ?? timeline.blendOut;
    _activeThen = then ?? 'resumeStateTimeline';
    if (reduceMotion) {
      if (timeline.hold) {
        setState(() {
          _activeTimeline = timeline;
          _timelineHeld = true;
          _timelineFrame = timeline.duration;
          _timelineOverlay = _sampleComponentTimeline(timeline, timeline.duration);
        });
      } else {
        setState(() {
          _activeTimeline = null;
          _timelineOverlay = null;
        });
      }
      for (final cue in _componentTimelineCues(timeline, -1.0, timeline.duration)) {
        widget.onEvent?.call(cue.emit);
      }
      return;
    }
    setState(() {
      _activeTimeline = timeline;
      _timelineFrame = -1.0;
      _timelineOverlay = _sampleComponentTimeline(timeline, 0.0);
    });
    final initialCues = _componentTimelineCues(timeline, -1.0, 0.0);
    _timelineFrame = 0.0;
    if (!timeline.loop && timeline.duration <= 0) {
      setState(() {
        if (!timeline.hold) {
          _activeTimeline = null;
          _timelineOverlay = null;
        } else {
          _timelineHeld = true;
        }
      });
    } else {
      _timelineTicker?.start();
    }
    for (final cue in initialCues) {
      widget.onEvent?.call(cue.emit);
    }
  }

  void _syncStateTimeline(bool initial, bool reduceMotion, [String? previousState]) {
    if (_activeTimeline != null && !_activeIsStateTimeline) return;
    final state = _currentState;
    if (state == null) return;
    final nextBind = resolveAgimStateTimeline(_component, _resolvedProps, state);
    final prevBind = previousState != null
        ? resolveAgimStateTimeline(_component, _resolvedProps, previousState)
        : null;
    if (nextBind != null) {
      if (_activeIsStateTimeline && _activeTimeline?.name == nextBind.timeline) return;
      if (reduceMotion) return;
      final blendIn = initial ? 0 : (nextBind.blendIn ?? prevBind?.blendOut);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (_activeTimeline != null && !_activeIsStateTimeline) return;
        _playComponentTimeline(
          nextBind.timeline,
          const {},
          reduceMotion,
          blendIn: blendIn,
          blendOut: nextBind.blendOut,
          isStateTimeline: true,
        );
      });
    } else if (_activeIsStateTimeline) {
      final outSpec = prevBind?.blendOut ?? _activeBlendOut;
      _stagePoseBlend(outSpec, reduceMotion);
      _timelineTicker?.stop();
      _activeTimeline = null;
      _activeIsStateTimeline = false;
      _timelineOverlay = null;
    }
  }

  void _fireInteractionEvent(
    String event,
    bool reduceMotion, [
    AgimTapLocation tap = const AgimTapLocation(),
  ]) {
    widget.onEvent?.call(event);
    final resolved = resolveAgimComponentTrigger(
      _component,
      event,
      _resolvedProps,
      _currentState ?? _component.states.keys.first,
      widget.document.fps,
      width: _laidOutSize.width,
      height: _laidOutSize.height,
      tap: tap,
    );
    if (resolved != null) {
      _playComponentTimeline(
        resolved.timeline,
        resolved.params,
        reduceMotion,
        blendIn: resolved.blendIn,
        blendOut: resolved.blendOut,
        then: resolved.then,
      );
    }
  }

  ({String name, String event, Rect rect})? _tapPartAt(Offset local) {
    final looks = _currentLooks ?? const <String, _PartLook>{};
    final entries = _expandedParts.values.toList(growable: false);
    for (var i = entries.length - 1; i >= 0; i -= 1) {
      final part = entries[i];
      final tapEvent = part.fields['tap'];
      if (tapEvent is! String) continue;
      final opacity = looks[part.name]?['opacity'];
      if (opacity is num && opacity <= 0.01) continue;
      final frame = _laidOutFrames[part.name];
      if (frame == null || frame.width <= 0 || frame.height <= 0) continue;
      var left = frame.left;
      var top = frame.top;
      var parent = part.parent;
      while (parent != null) {
        final parentFrame = _laidOutFrames[parent];
        if (parentFrame == null) break;
        left += parentFrame.left;
        top += parentFrame.top;
        parent = _expandedParts[parent]?.parent;
      }
      final rect = Rect.fromLTWH(left, top, frame.width, frame.height);
      if (rect.contains(local)) {
        return (name: part.name, event: tapEvent, rect: rect);
      }
    }
    return null;
  }

  AgimTapLocation _tapLocation(Offset local, [Rect? partRect]) {
    double clamp(double v) => v.isFinite ? v.clamp(0.0, 1.0) : 0.5;
    final x = _laidOutSize.width > 0 ? clamp(local.dx / _laidOutSize.width) : 0.5;
    final y = _laidOutSize.height > 0 ? clamp(local.dy / _laidOutSize.height) : 0.5;
    // `pointerX`, `tapX` and `partTapX` count from the leading edge (spec §7.2, §7.3).
    double lead(double v) => _rtl ? 1 - v : v;
    if (partRect == null) return AgimTapLocation(x: lead(x), y: y, partX: lead(x), partY: y);
    final partX = partRect.width > 0 ? clamp((local.dx - partRect.left) / partRect.width) : x;
    final partY = partRect.height > 0 ? clamp((local.dy - partRect.top) / partRect.height) : y;
    return AgimTapLocation(x: lead(x), y: y, partX: lead(partX), partY: partY);
  }

  void _onTick(Duration elapsed) {
    final transition = _transition;
    final from = _fromLooks;
    final to = _toLooks;
    if (transition == null || from == null || to == null) {
      _ticker?.stop();
      return;
    }
    final elapsedSeconds = elapsed.inMicroseconds / 1000000.0;
    final frame = elapsedSeconds * widget.document.fps;
    final linear = (frame / transition.frames).clamp(0.0, 1.0);
    final eased = transition.easing.progress(
      linear,
      transition.frames / widget.document.fps,
    );
    setState(() {
      _currentLooks = _blendLooks(from, to, eased, transition);
      if (linear >= 1.0) {
        _currentLooks = to;
        _transition = null;
        _fromLooks = null;
        _toLooks = null;
        _ticker?.stop();
      }
    });
  }

  void _syncState(
    BuildContext context,
    Map<String, Object?> resolvedProps,
    AgimColorResolver colorResolver,
  ) {
    final comp = _component;
    final disabled = _componentDisabled(comp, resolvedProps);
    final effectiveInputs = disabled
        ? const <String, bool>{'pressed': false, 'hovered': false, 'focused': false}
        : _inputs;
    final forced = widget.state;
    final nextState = forced != null && comp.states.containsKey(forced)
        ? forced
        : _componentState(comp, resolvedProps, effectiveInputs);
    final targetLooks = _computeLooks(
      comp,
      resolvedProps,
      nextState,
      colorResolver,
      _effectiveTheme,
    );

    if (_currentState == null || _currentLooks == null) {
      _currentState = nextState;
      _currentLooks = targetLooks;
      if (!_stateTimelineSynced) {
        _stateTimelineSynced = true;
        _syncStateTimeline(true, _isReduceMotion(context));
      }
      return;
    }

    if (nextState != _currentState) {
      final prevState = _currentState!;
      _currentState = nextState;
      final transition = _isReduceMotion(context)
          ? null
          : _findTransition(
              comp,
              prevState,
              nextState,
              widget.document.fps,
              _effectiveTheme,
            );
      if (transition == null) {
        _ticker?.stop();
        _transition = null;
        _fromLooks = null;
        _toLooks = null;
        _currentLooks = targetLooks;
      } else {
        _fromLooks = _currentLooks;
        _toLooks = targetLooks;
        _transition = transition;
        _ticker?.stop();
        _ticker?.start();
      }
      _syncStateTimeline(false, _isReduceMotion(context), prevState);
    } else if (_transition == null) {
      // Props or theme may have updated while staying in the same state.
      _currentLooks = targetLooks;
    } else {
      _toLooks = targetLooks;
    }
  }

  void _setPressed(bool value) {
    if (_pressed == value) return;
    setState(() => _pressed = value);
  }

  void _setHovered(bool value) {
    if (_hovered == value) return;
    setState(() => _hovered = value);
  }

  void _setFocused(bool value) {
    if (_focused == value) return;
    setState(() => _focused = value);
  }

  @override
  Widget build(BuildContext context) {
    final comp = _component;
    final resolvedProps = _resolveProps(comp, widget.props);
    _resolvedProps = resolvedProps;
    final expandedParts = _expandComponentParts(comp);
    _expandedParts = expandedParts;
    final disabled = _componentDisabled(comp, resolvedProps);
    final colorResolver = _effectiveColorResolver(context);
    final theme = _effectiveTheme;
    final reduceMotion = _isReduceMotion(context);

    _syncState(context, resolvedProps, colorResolver);

    var basePose = _basePoseWithBlend(_currentLooks!);
    final frozen = widget.timeline;
    if (frozen != null && comp.timelines.containsKey(frozen)) {
      final prepared = _prepareComponentTimeline(
        comp,
        resolvedProps,
        frozen,
        widget.document.fps,
        widget.timelineParams,
        _laidOutSize,
      );
      basePose = _applyComponentTimeline(
        basePose,
        _sampleComponentTimeline(prepared, widget.timelineFrame),
      );
    }
    final Map<String, _PartLook> looks;
    if (comp.hasBindings) {
      final stepped = _stepComponentBindings(
        comp,
        basePose,
        _bindingStates,
        resolvedProps,
        _inputs,
        _currentState ?? comp.states.keys.first,
        widget.document.fps,
        _laidOutSize,
        _pointer,
        0.0,
        reduceMotion,
        theme,
      );
      looks = stepped.looks;
      if (stepped.active) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _ensureOverlayTicker();
        });
      }
    } else {
      looks = basePose;
    }
    final hasPartTaps = expandedParts.values.any((p) => p.fields['tap'] is String);
    final readsPressed = comp.machine.any((m) => m.when?.containsKey('pressed') == true);
    final handlesRootTap = !disabled &&
        (readsPressed ||
            comp.hasRootTapTrigger ||
            (!hasPartTaps && (comp.events.contains('tap') || widget.onEvent != null)));
    final interactive = !disabled && (handlesRootTap || hasPartTaps);
    final acc = comp.accessibility;
    final resolvedLabel = _resolveTextValue(acc?.label, resolvedProps);

    final rtl = (widget.layoutDirection ?? Directionality.maybeOf(context) ?? TextDirection.ltr) == TextDirection.rtl;
    _rtl = rtl;

    Widget content = LayoutBuilder(
      builder: (context, constraints) {
        final offerW = widget.width ??
            (constraints.hasBoundedWidth ? constraints.maxWidth : 320.0);
        final offerH = widget.height ??
            (constraints.hasBoundedHeight ? constraints.maxHeight : 10000.0);

        final layout = _layoutComponent(
          comp,
          resolvedProps,
          offerW,
          offerH,
          theme,
          rtl: rtl,
        );

        final paintWidth = widget.width ?? layout.width;
        final paintHeight = widget.height ?? layout.height;
        final safeW = paintWidth.isFinite ? paintWidth : 0.0;
        final safeH = paintHeight.isFinite ? paintHeight : 0.0;
        _laidOutSize = Size(safeW, safeH);
        _laidOutFrames = layout.frames;

        return SizedBox(
          width: safeW,
          height: safeH,
          child: CustomPaint(
            size: Size(safeW, safeH),
            painter: _AgimComponentPainter(
              parts: expandedParts,
              frames: layout.frames,
              // Mirrored after every source of motion is combined (spec §4.1).
              looks: rtl
                  ? {
                      for (final MapEntry(:key, :value) in looks.entries)
                        key: mirrorAgimLook(value, expandedParts[key]?.type ?? 'group', expandedParts[key]?.fields['mirrorInRTL'] == true),
                    }
                  : looks,
              theme: theme,
              rtl: rtl,
            ),
          ),
        );
      },
    );

    if (interactive || comp.events.isNotEmpty || comp.triggers.isNotEmpty || comp.hasBindings) {
      content = Focus(
        onFocusChange: _setFocused,
        child: MouseRegion(
          cursor: interactive
              ? SystemMouseCursors.click
              : SystemMouseCursors.basic,
          onEnter: (event) {
            final loc = _tapLocation(event.localPosition);
            setState(() {
              _hovered = true;
              _pointer = AgimPointerLocation(x: loc.x, y: loc.y);
            });
            if (comp.hasBindings) _ensureOverlayTicker();
          },
          onHover: (event) {
            if (!comp.hasBindings && !_hovered) return;
            final loc = _tapLocation(event.localPosition);
            setState(() {
              _hovered = true;
              _pointer = AgimPointerLocation(x: loc.x, y: loc.y);
            });
            if (comp.hasBindings) _ensureOverlayTicker();
          },
          onExit: (_) {
            _setHovered(false);
            if (_pressed) _setPressed(false);
            if (_heldPart != null) {
              setState(() {
                _pressedPart = null;
                _heldPart = null;
              });
            }
            if (comp.hasBindings) _ensureOverlayTicker();
          },
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: disabled
                ? null
                : (details) {
                    final hit = _tapPartAt(details.localPosition);
                    if (hit != null) {
                      setState(() {
                        _pressedPart = hit.name;
                        _heldPart = hit.name;
                      });
                      return;
                    }
                    if (handlesRootTap) _setPressed(true);
                  },
            onTapUp: disabled
                ? null
                : (details) {
                    final partName = _pressedPart;
                    if (partName != null) {
                      setState(() {
                        _pressedPart = null;
                        _heldPart = null;
                      });
                      final hit = _tapPartAt(details.localPosition);
                      if (hit != null && hit.name == partName) {
                        _fireInteractionEvent(
                          hit.event,
                          reduceMotion,
                          _tapLocation(details.localPosition, hit.rect),
                        );
                      }
                      return;
                    }
                    if (!_pressed && !handlesRootTap) return;
                    _setPressed(false);
                    if (handlesRootTap) {
                      _fireInteractionEvent(
                        'tap',
                        reduceMotion,
                        _tapLocation(details.localPosition),
                      );
                    }
                  },
            onTapCancel: disabled
                ? null
                : () {
                    if (_pressedPart != null || _heldPart != null) {
                      setState(() {
                        _pressedPart = null;
                        _heldPart = null;
                      });
                    }
                    _setPressed(false);
                  },
            child: content,
          ),
        ),
      );
    }

    return Semantics(
      button: acc?.role == 'button',
      label: resolvedLabel.isNotEmpty ? resolvedLabel : null,
      enabled: !disabled,
      selected: resolvedProps['selected'] == true,
      onTap: handlesRootTap ? () => _fireInteractionEvent('tap', reduceMotion) : null,
      child: content,
    );
  }
}

class _ActiveTransition {
  final double frames;
  final AgimEasing easing;

  /// The space colors mix in (`null` is plain sRGB) and the hue direction.
  final String? colorSpace;
  final String? hueMode;

  const _ActiveTransition(this.frames, this.easing, [this.colorSpace, this.hueMode]);

  /// Whether colors mix in a perceptual space rather than plain sRGB.
  bool get perceptual => ColorSpaces.isColorSpace(colorSpace) && colorSpace != 'srgb';
}

class _PreparedComponentKey {
  final double frame;
  final double value;
  final AgimEasing easing;

  const _PreparedComponentKey(this.frame, this.value, this.easing);
}

class _PreparedComponentTrack {
  final String target;
  final String field;
  final List<_PreparedComponentKey> keys;

  const _PreparedComponentTrack(this.target, this.field, this.keys);
}

class _PreparedPathKey {
  final double frame;
  final String value;
  final AgimEasing easing;

  const _PreparedPathKey(this.frame, this.value, this.easing);
}

class _PreparedPathTrack {
  final String target;
  final String field;
  final List<_PreparedPathKey> keys;

  const _PreparedPathTrack(this.target, this.field, this.keys);
}

class _PreparedComponentCue {
  final double frame;
  final String emit;
  final double? value;
  final int order;

  const _PreparedComponentCue(this.frame, this.emit, this.value, this.order);
}

class _PreparedComponentTimeline {
  final String name;
  final double fps;
  final double duration;
  final bool loop;
  final bool hold;
  final Object? blendIn;
  final Object? blendOut;
  final List<_PreparedComponentTrack> tracks;
  final List<_PreparedPathTrack> pathTracks;
  final List<_PreparedComponentCue> cues;

  const _PreparedComponentTimeline({
    required this.name,
    required this.fps,
    required this.duration,
    required this.loop,
    required this.hold,
    this.blendIn,
    this.blendOut,
    required this.tracks,
    this.pathTracks = const [],
    required this.cues,
  });
}

const Set<String> _timelineAdds = {'translateX', 'translateY'};
const Set<String> _timelineMultiplies = {'scale', 'scaleX', 'scaleY'};

double _evalTimelineNumber(Object? raw, Map<String, double> scope) {
  if (raw is num) return raw.toDouble();
  if (raw is String) return evaluateExpression(raw, scope);
  return 0.0;
}

String _interpolateTrackPart(String template, Map<String, double> scope) {
  return template.replaceAllMapped(RegExp(r'\{([^}]+)\}'), (match) {
    final evaluated = evaluateExpression(match.group(1)!.trim(), scope);
    return evaluated.round().toString();
  });
}

_PreparedComponentTimeline _prepareComponentTimeline(
  AgimComponent component,
  Map<String, Object?> props,
  String name,
  double fps,
  Map<String, double> params,
  Size size,
) {
  final raw = component.timelines[name];
  if (raw == null) {
    throw StateError('No timeline named "$name"');
  }
  final scope = <String, double>{
    ..._propScope(props),
    'fps': fps,
    'width': size.width,
    'height': size.height,
  };
  for (final entry in raw.params.entries) {
    scope[entry.key] = params[entry.key] ?? entry.value;
  }
  final partNames = _expandComponentParts(component).keys.toSet();
  final tracks = <_PreparedComponentTrack>[];
  final pathTracks = <_PreparedPathTrack>[];
  for (final track in raw.tracks) {
    void emitTrack(Map<String, double> iterScope) {
      final dynamicPart = track.part.contains('{');
      final target = dynamicPart
          ? _interpolateTrackPart(track.part, iterScope)
          : track.part;
      if (dynamicPart && !partNames.contains(target)) return;
      if (track.field == 'd') {
        final keys = <_PreparedPathKey>[];
        for (final rawKey in track.keys) {
          if (rawKey.length < 2) continue;
          final pathValue = rawKey[1];
          if (pathValue is! String) continue;
          keys.add(
            _PreparedPathKey(
              _evalTimelineNumber(rawKey[0], iterScope),
              pathValue,
              parseEasing(rawKey.length > 2 ? rawKey[2] as String? : null),
            ),
          );
        }
        keys.sort((a, b) => a.frame.compareTo(b.frame));
        if (keys.isNotEmpty) {
          pathTracks.add(_PreparedPathTrack(target, 'd', keys));
        }
        return;
      }
      final keys = <_PreparedComponentKey>[];
      for (final rawKey in track.keys) {
        if (rawKey.length < 2) continue;
        keys.add(
          _PreparedComponentKey(
            _evalTimelineNumber(rawKey[0], iterScope),
            _evalTimelineNumber(rawKey[1], iterScope),
            parseEasing(rawKey.length > 2 ? rawKey[2] as String? : null),
          ),
        );
      }
      keys.sort((a, b) => a.frame.compareTo(b.frame));
      tracks.add(_PreparedComponentTrack(target, track.field, keys));
    }

    final rep = track.repeat;
    if (rep != null) {
      final from = rep.from == null
          ? 1
          : _evalTimelineNumber(rep.from, scope).round();
      final to = rep.to != null
          ? _evalTimelineNumber(rep.to, scope).round()
          : (rep.count != null
              ? from + _evalTimelineNumber(rep.count, scope).round() - 1
              : from - 1);
      final limit = math.min(to, from + 199);
      for (var v = from; v <= limit; v += 1) {
        emitTrack(<String, double>{...scope, rep.as: v.toDouble()});
      }
    } else {
      emitTrack(scope);
    }
  }
  final cues = <_PreparedComponentCue>[];
  for (var i = 0; i < raw.cues.length; i += 1) {
    final cue = raw.cues[i];
    cues.add(
      _PreparedComponentCue(
        _evalTimelineNumber(cue.at, scope),
        cue.emit,
        cue.value,
        i,
      ),
    );
  }
  cues.sort((a, b) {
    final cmp = a.frame.compareTo(b.frame);
    return cmp != 0 ? cmp : a.order.compareTo(b.order);
  });
  return _PreparedComponentTimeline(
    name: name,
    fps: fps,
    duration: _evalTimelineNumber(raw.duration, scope),
    loop: raw.loop,
    hold: raw.hold,
    blendIn: raw.blendIn,
    blendOut: raw.blendOut,
    tracks: tracks,
    pathTracks: pathTracks,
    cues: cues,
  );
}

String _sampleComponentPathTrack(_PreparedPathTrack track, double frame, double fps) {
  final keys = track.keys;
  if (keys.isEmpty) return '';
  if (frame <= keys.first.frame) return keys.first.value;
  var leftIndex = 0;
  for (var i = 0; i < keys.length; i += 1) {
    if (keys[i].frame <= frame) {
      leftIndex = i;
    } else {
      break;
    }
  }
  if (leftIndex >= keys.length - 1) return keys.last.value;
  final a = keys[leftIndex];
  final b = keys[leftIndex + 1];
  if (a.easing.isHold) return a.value;
  final span = b.frame - a.frame;
  if (span <= 0) return b.value;
  final t = ((frame - a.frame) / span).clamp(0.0, 1.0);
  final eased = a.easing.progress(t, span / fps);
  return interpolateAgimPathData(a.value, b.value, eased);
}

double _sampleComponentTrack(_PreparedComponentTrack track, double frame, double fps) {
  final keys = track.keys;
  if (keys.isEmpty) return 0.0;
  if (frame <= keys.first.frame) return keys.first.value;
  var leftIndex = 0;
  for (var i = 0; i < keys.length; i += 1) {
    if (keys[i].frame <= frame) {
      leftIndex = i;
    } else {
      break;
    }
  }
  if (leftIndex >= keys.length - 1) return keys.last.value;
  final a = keys[leftIndex];
  final b = keys[leftIndex + 1];
  final span = b.frame - a.frame;
  if (span <= 0) return b.value;
  final t = ((frame - a.frame) / span).clamp(0.0, 1.0);
  final eased = a.easing.progress(t, span / fps);
  return a.value + (b.value - a.value) * eased;
}

Map<String, Map<String, Object>> _sampleComponentTimeline(
  _PreparedComponentTimeline timeline,
  double frame,
) {
  final values = <String, Map<String, Object>>{};
  for (final track in timeline.tracks) {
    final part = values.putIfAbsent(track.target, () => <String, Object>{});
    final next = _sampleComponentTrack(track, frame, timeline.fps);
    final prev = part[track.field];
    if (prev is! double) {
      part[track.field] = next;
    } else if (_timelineAdds.contains(track.field)) {
      part[track.field] = prev + next;
    } else if (_timelineMultiplies.contains(track.field)) {
      part[track.field] = prev * next;
    } else {
      part[track.field] = next;
    }
  }
  for (final track in timeline.pathTracks) {
    final part = values.putIfAbsent(track.target, () => <String, Object>{});
    part[track.field] = _sampleComponentPathTrack(track, frame, timeline.fps);
  }
  return values;
}

Map<String, _PartLook> _applyComponentTimeline(
  Map<String, _PartLook> looks,
  Map<String, Map<String, Object>> frame,
) {
  final result = <String, _PartLook>{};
  for (final entry in looks.entries) {
    final values = frame[entry.key];
    if (values == null) {
      result[entry.key] = entry.value;
      continue;
    }
    final next = _PartLook.from(entry.value);
    for (final change in values.entries) {
      final val = change.value;
      if (val is String) {
        next[change.key] = val;
        continue;
      }
      final numVal = (val as num).toDouble();
      final base = entry.value[change.key];
      final baseNum = base is num ? base.toDouble() : null;
      if (_timelineAdds.contains(change.key)) {
        next[change.key] = (baseNum ?? 0.0) + numVal;
      } else if (_timelineMultiplies.contains(change.key)) {
        next[change.key] = (baseNum ?? 1.0) * numVal;
      } else {
        next[change.key] = numVal;
      }
    }
    result[entry.key] = next;
  }
  return result;
}

List<_PreparedComponentCue> _componentTimelineCues(
  _PreparedComponentTimeline timeline,
  double from,
  double to,
) {
  return timeline.cues
      .where((c) => c.frame > from && c.frame <= to)
      .toList(growable: false);
}

/// Resolves the first matching declarative trigger for [event] (spec §7.2).
AgimResolvedTrigger? resolveAgimComponentTrigger(
  AgimComponent component,
  String event,
  Map<String, Object?> props,
  String state,
  double fps, {
  double width = 0.0,
  double height = 0.0,
  AgimTapLocation tap = const AgimTapLocation(),
}) {
  if (component.triggers.isEmpty) return null;
  double clampUnit(double value) => value.isFinite ? value.clamp(0.0, 1.0) : 0.5;
  final compX = clampUnit(tap.x);
  final compY = clampUnit(tap.y);
  final partX = clampUnit(tap.partX);
  final partY = clampUnit(tap.partY);

  for (final trigger in component.triggers) {
    if (trigger.on != event) continue;
    final condition = trigger.when;
    if (condition != null) {
      var matched = true;
      for (final entry in condition.entries) {
        if (entry.key == 'state') {
          if (state != entry.value) {
            matched = false;
            break;
          }
        } else if (!_propValuesEqual(props[entry.key], entry.value)) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
    }
    final rawTimeline = component.timelines[trigger.play];
    if (rawTimeline == null) continue;
    final tapX = trigger.space == 'part' ? partX : compX;
    final tapY = trigger.space == 'part' ? partY : compY;
    final scope = <String, double>{
      ..._propScope(props),
      'fps': fps,
      'width': width,
      'height': height,
      'tapX': tapX,
      'tapY': tapY,
      'partTapX': partX,
      'partTapY': partY,
    };
    final resolvedParams = <String, double>{};
    for (final key in const ['tapX', 'tapY', 'partTapX', 'partTapY']) {
      if (rawTimeline.params.containsKey(key)) {
        resolvedParams[key] = scope[key]!;
      }
    }
    for (final entry in trigger.params.entries) {
      resolvedParams[entry.key] = _evalTimelineNumber(entry.value, scope);
    }
    return AgimResolvedTrigger(
      timeline: trigger.play,
      params: resolvedParams,
      blendIn: trigger.blendIn,
      blendOut: trigger.blendOut,
      then: trigger.then,
    );
  }
  return null;
}

/// Resolves any state-bound timeline metadata (`timeline`, `blendIn`, `blendOut`) from `states[state]` and variants (spec §5).
AgimStateTimelineBinding? resolveAgimStateTimeline(
  AgimComponent component,
  Map<String, Object?> props,
  String state,
) {
  String? timelineName;
  Object? blendIn;
  Object? blendOut;

  void apply(Map<String, Object?>? entry) {
    if (entry == null) return;
    if (entry.containsKey('timeline')) {
      final v = entry['timeline'];
      timelineName = v is String ? v : null;
    }
    if (entry.containsKey('blendIn') && entry['blendIn'] != null) {
      blendIn = entry['blendIn'];
    }
    if (entry.containsKey('blendOut') && entry['blendOut'] != null) {
      blendOut = entry['blendOut'];
    }
  }

  apply(component.states[state]);
  for (final v in _variantEntries(component, props)) {
    final statesRaw = v.entry['states'];
    if (statesRaw is Map) {
      final st = statesRaw[state];
      if (st is Map) apply(Map<String, Object?>.from(st));
    }
  }
  if (timelineName == null || !component.timelines.containsKey(timelineName)) {
    return null;
  }
  return AgimStateTimelineBinding(
    timeline: timelineName!,
    blendIn: blendIn,
    blendOut: blendOut,
  );
}

class _ResolvedBlend {
  final double durationMs;
  final AgimEasing easing;
  const _ResolvedBlend(this.durationMs, this.easing);
}

_ResolvedBlend? _resolveBlendConfig(Object? spec, AgimTheme? theme) {
  if (spec == null) return null;
  final defaultEasing = parseEasing('easeOut');
  if (spec is num) {
    final ms = spec.toDouble();
    return ms.isFinite && ms > 0 ? _ResolvedBlend(ms, defaultEasing) : null;
  }
  if (spec is String && spec.startsWith('token:')) {
    final token = spec.substring('token:'.length);
    final preset = theme?.motion[token];
    if (preset != null && preset.duration > 0) {
      var easing = defaultEasing;
      try {
        easing = parseEasing(preset.easing);
      } catch (_) {}
      return _ResolvedBlend(preset.duration * 1000.0, easing);
    }
    return _ResolvedBlend(180.0, defaultEasing);
  }
  return null;
}

class _SpringParams {
  final double omega;
  final double zeta;
  const _SpringParams(this.omega, this.zeta);
}

class _BindingSpringState {
  double value;
  double velocity = 0.0;
  bool engaging = false;
  _BindingSpringState({this.value = 0.0});
}

_SpringParams? _resolveBindingSpring(Object? spec, AgimTheme? theme) {
  if (spec == null) return null;
  const fallback = _SpringParams((2.0 * math.pi) / 0.28, 0.85);
  if (spec is Map) {
    if (spec.containsKey('duration') || spec.containsKey('bounce')) {
      final durRaw = spec['duration'];
      final bounceRaw = spec['bounce'];
      final duration = math.max(0.02, durRaw is num ? durRaw.toDouble() : 0.28);
      final bounce = (bounceRaw is num ? bounceRaw.toDouble() : 0.0).clamp(-1.0, 0.95);
      return _SpringParams((2.0 * math.pi) / duration, math.max(0.05, 1.0 - bounce));
    }
    final respRaw = spec['response'];
    final dampRaw = spec['damping'];
    final response = math.max(0.02, respRaw is num ? respRaw.toDouble() : 0.28);
    final zeta = math.max(0.05, dampRaw is num ? dampRaw.toDouble() : 0.85);
    return _SpringParams((2.0 * math.pi) / response, zeta);
  }
  if (spec is! String) return null;

  _SpringParams? parseEasingSpring(String raw, double? durationSec) {
    final compact = raw.replaceAll(RegExp(r'\s+'), '');
    final sr = RegExp(r'^springResponse\(([^,]+),([^)]+)\)$').firstMatch(compact);
    if (sr != null) {
      final response = double.tryParse(sr.group(1)!);
      final damping = double.tryParse(sr.group(2)!);
      if (response != null && response > 0 && damping != null && damping > 0) {
        return _SpringParams((2.0 * math.pi) / math.max(0.02, response), math.max(0.05, damping));
      }
    }
    final sb = RegExp(r'^springBounce\(([^,]+),([^,)]+)(?:,([^)]+))?\)$').firstMatch(compact);
    if (sb != null) {
      final duration = double.tryParse(sb.group(1)!);
      final bounce = double.tryParse(sb.group(2)!);
      if (duration != null && duration > 0 && bounce != null && bounce >= -1.0 && bounce < 1.0) {
        return _SpringParams((2.0 * math.pi) / math.max(0.02, duration), math.max(0.05, 1.0 - bounce));
      }
    }
    final sp = RegExp(r'^spring\(([^,)]+)(?:,([^)]+))?\)$').firstMatch(compact);
    if (sp != null) {
      final damping = double.tryParse(sp.group(1)!);
      if (damping != null && damping > 0) {
        final zeta = damping.clamp(0.05, 1.5);
        final dur = math.max(0.05, (durationSec ?? 0.0) > 0 ? durationSec! : 0.35);
        return _SpringParams(4.6 / (math.min(zeta, 0.999) * dur), zeta);
      }
    }
    return null;
  }

  if (spec.startsWith('token:')) {
    final preset = theme?.motion[spec.substring('token:'.length)];
    if (preset == null) return fallback;
    final parsed = parseEasingSpring(preset.easing, preset.duration);
    if (parsed != null) return parsed;
    final response = math.max(0.05, preset.duration > 0 ? preset.duration : 0.28);
    return _SpringParams((2.0 * math.pi) / response, 1.0);
  }
  return parseEasingSpring(spec, null) ?? fallback;
}

/// Exact closed-form critically-damped O(1) inertial offset decay (RFC-01).
({double offset, double velocity, bool settled}) inertialDecay(
  double x0,
  double v0,
  double t,
  double durationSec,
) {
  if (durationSec <= 0.0 || t >= durationSec) {
    return (offset: 0.0, velocity: 0.0, settled: true);
  }
  if (t <= 0.0) {
    final settled = x0.abs() < 1e-4 && v0.abs() < 1e-3;
    return settled
        ? (offset: 0.0, velocity: 0.0, settled: true)
        : (offset: x0, velocity: v0, settled: false);
  }
  final omega = 5.0 / durationSec;
  final e = math.exp(-omega * t);
  final k = v0 + omega * x0;
  final offset = e * (x0 + k * t);
  final velocity = e * (v0 - omega * k * t);
  if (offset.abs() < 1e-4 && velocity.abs() < 1e-3) {
    return (offset: 0.0, velocity: 0.0, settled: true);
  }
  return (offset: offset, velocity: velocity, settled: false);
}

({double value, double velocity, bool settled}) _stepSpring(
  double value,
  double velocity,
  double target,
  _SpringParams spring,
  double dt,
) {
  final step = dt.clamp(0.0, 0.05);
  final x0 = value - target;
  final v0 = velocity;
  if (x0.abs() < 1e-4 && v0.abs() < 1e-3) {
    return (value: target, velocity: 0.0, settled: true);
  }
  if (step <= 0.0) {
    return (value: value, velocity: velocity, settled: false);
  }
  final omega = spring.omega;
  final zeta = spring.zeta;
  double x;
  double v;
  if (zeta < 1.0 - 1e-4) {
    final wd = omega * math.sqrt(1.0 - zeta * zeta);
    final e = math.exp(-zeta * omega * step);
    final c = math.cos(wd * step);
    final s = math.sin(wd * step);
    final c1 = x0;
    final c2 = (v0 + zeta * omega * x0) / wd;
    x = e * (c1 * c + c2 * s);
    v = e * ((-zeta * omega * c1 + wd * c2) * c + (-zeta * omega * c2 - wd * c1) * s);
  } else if ((zeta - 1.0).abs() <= 1e-4) {
    final e = math.exp(-omega * step);
    final k = v0 + omega * x0;
    x = e * (x0 + k * step);
    v = e * (v0 - k * omega * step);
  } else {
    final wd = omega * math.sqrt(zeta * zeta - 1.0);
    final r1 = -omega * zeta + wd;
    final r2 = -omega * zeta - wd;
    final c1 = (v0 - r2 * x0) / (r1 - r2);
    final c2 = x0 - c1;
    final e1 = math.exp(r1 * step);
    final e2 = math.exp(r2 * step);
    x = c1 * e1 + c2 * e2;
    v = c1 * r1 * e1 + c2 * r2 * e2;
  }
  if (x.abs() < 1e-3 && v.abs() < 1e-2) {
    return (value: target, velocity: 0.0, settled: true);
  }
  return (value: target + x, velocity: v, settled: false);
}

const Set<String> _bindingDefaultAdd = {'translateX', 'translateY', 'rotate', 'tiltX', 'tiltY'};
const Set<String> _bindingDefaultMul = {'scale', 'scaleX', 'scaleY'};

String _bindingMode(AgimComponentBinding binding) {
  if (binding.additive == true) return 'add';
  if (binding.additive == false) return 'replace';
  if (_bindingDefaultAdd.contains(binding.field)) return 'add';
  if (_bindingDefaultMul.contains(binding.field)) return 'multiply';
  return 'replace';
}

bool _bindingMatchesWhen(
  Map<String, Object?>? when,
  Map<String, Object?> props,
  Map<String, bool> inputs,
  String state,
) {
  if (when == null) return true;
  for (final entry in when.entries) {
    if (entry.key == 'state') {
      if (state != entry.value) return false;
      continue;
    }
    final actual = props.containsKey(entry.key) ? props[entry.key] : (inputs[entry.key] ?? false);
    if (!_propValuesEqual(actual, entry.value)) return false;
  }
  return true;
}

Map<String, double> _bindingScope(
  Map<String, Object?> props,
  Map<String, bool> inputs,
  double fps,
  Size size,
  AgimPointerLocation pointer,
) {
  double clampUnit(double v) => v.isFinite ? v.clamp(0.0, 1.0) : 0.5;
  final scope = <String, double>{
    ..._propScope(props),
    'fps': fps,
    'width': size.width,
    'height': size.height,
    'pointerX': clampUnit(pointer.x),
    'pointerY': clampUnit(pointer.y),
    'hovered': inputs['hovered'] == true ? 1.0 : 0.0,
    'pressed': inputs['pressed'] == true ? 1.0 : 0.0,
    'focused': inputs['focused'] == true ? 1.0 : 0.0,
  };
  for (final entry in inputs.entries) {
    scope.putIfAbsent(entry.key, () => entry.value ? 1.0 : 0.0);
  }
  return scope;
}

/// Evaluates `component.bindings` synchronously (settled / Reduce Motion) on top of [looks] (spec §7.3).
Map<String, Map<String, Object>> evaluateAgimComponentBindings(
  AgimComponent component,
  Map<String, Map<String, Object>> looks,
  Map<String, Object?> props,
  Map<String, bool> inputs,
  String state,
  double fps, {
  Size size = Size.zero,
  AgimPointerLocation pointer = const AgimPointerLocation(),
}) {
  if (component.bindings.isEmpty) return looks;
  final scope = _bindingScope(props, inputs, fps, size, pointer);
  final result = Map<String, Map<String, Object>>.from(looks);
  for (final binding in component.bindings) {
    final baseLook = result[binding.part];
    if (baseLook == null) continue;
    if (!_bindingMatchesWhen(binding.when, props, inputs, state)) continue;
    final val = _evalTimelineNumber(binding.expr, scope);
    if (!val.isFinite) continue;
    final next = Map<String, Object>.from(baseLook);
    final cur = baseLook[binding.field];
    final curNum = cur is num ? cur.toDouble() : null;
    final mode = _bindingMode(binding);
    if (mode == 'add') {
      next[binding.field] = (curNum ?? 0.0) + val;
    } else if (mode == 'multiply') {
      next[binding.field] = (curNum ?? 1.0) * val;
    } else {
      next[binding.field] = val;
    }
    result[binding.part] = next;
  }
  return result;
}

({Map<String, _PartLook> looks, bool active}) _stepComponentBindings(
  AgimComponent component,
  Map<String, _PartLook> looks,
  List<_BindingSpringState> states,
  Map<String, Object?> props,
  Map<String, bool> inputs,
  String state,
  double fps,
  Size size,
  AgimPointerLocation pointer,
  double dt,
  bool reduceMotion,
  AgimTheme? theme,
) {
  if (component.bindings.isEmpty) return (looks: looks, active: false);
  final scope = _bindingScope(props, inputs, fps, size, pointer);
  final result = Map<String, _PartLook>.from(looks);
  var anyActive = false;

  for (var i = 0; i < component.bindings.length; i += 1) {
    final binding = component.bindings[i];
    final baseLook = result[binding.part];
    if (baseLook == null) continue;
    final mode = _bindingMode(binding);
    final baseVal = baseLook[binding.field];
    final restVal = mode == 'add'
        ? 0.0
        : mode == 'multiply'
            ? 1.0
            : (baseVal is num ? baseVal.toDouble() : 0.0);
    while (states.length <= i) {
      states.add(_BindingSpringState(value: restVal));
    }
    final st = states[i];
    final matched = _bindingMatchesWhen(binding.when, props, inputs, state);
    var target = restVal;
    if (matched) {
      final evaluated = _evalTimelineNumber(binding.expr, scope);
      if (evaluated.isFinite) target = evaluated;
      st.engaging = true;
    }
    final spring = reduceMotion ? null : _resolveBindingSpring(binding.spring, theme);
    if (spring != null) {
      if (mode == 'replace' && !matched && !st.engaging) {
        st.value = restVal;
        st.velocity = 0.0;
      } else {
        final stepped = _stepSpring(st.value, st.velocity, target, spring, dt);
        st.value = stepped.value;
        st.velocity = stepped.velocity;
        if (!stepped.settled) {
          anyActive = true;
        } else if (!matched && mode == 'replace') {
          st.engaging = false;
        }
      }
    } else {
      st.value = target;
      st.velocity = 0.0;
      if (!matched) st.engaging = false;
    }

    if (mode == 'add') {
      if (st.value.abs() > 1e-6) {
        final next = _PartLook.from(baseLook);
        final cur = baseLook[binding.field];
        next[binding.field] = (cur is num ? cur.toDouble() : 0.0) + st.value;
        result[binding.part] = next;
      }
    } else if (mode == 'multiply') {
      if ((st.value - 1.0).abs() > 1e-6) {
        final next = _PartLook.from(baseLook);
        final cur = baseLook[binding.field];
        next[binding.field] = (cur is num ? cur.toDouble() : 1.0) * st.value;
        result[binding.part] = next;
      }
    } else if (st.engaging) {
      final next = _PartLook.from(baseLook);
      next[binding.field] = st.value;
      result[binding.part] = next;
    }
  }
  return (looks: result, active: anyActive);
}

/// Synthesizes a smooth closed C1-continuous Hermite cubic Bézier SVG path for a procedural wave contour (spec §3.8).
String agimWavePathData({
  required double lobes,
  required double baseRadius,
  required double amplitude,
  required double phase,
  double secondaryLobes = 0.0,
  double secondaryAmplitude = 0.0,
  double secondaryPhase = 0.0,
  required double centerX,
  required double centerY,
  int samples = 0,
}) {
  final defaultN = (math.max(lobes.abs(), math.max(secondaryLobes.abs(), 3.0)) * 8.0)
      .round()
      .clamp(24, 128);
  final n = (samples > 0 ? samples : defaultN).clamp(8, 256);
  final dt = (2.0 * math.pi) / n;
  final scale = dt / 3.0;

  String fmt(double value) {
    final rounded = (value * 1000.0).round() / 1000.0;
    final clean = rounded == 0.0 ? 0.0 : rounded;
    if (clean == clean.roundToDouble() && clean.abs() < 1e12) {
      return clean.round().toString();
    }
    var s = clean.toStringAsFixed(3);
    while (s.contains('.') && (s.endsWith('0') || s.endsWith('.'))) {
      s = s.substring(0, s.length - 1);
    }
    return s;
  }

  final px = List<double>.filled(n, 0.0);
  final py = List<double>.filled(n, 0.0);
  final dx = List<double>.filled(n, 0.0);
  final dy = List<double>.filled(n, 0.0);

  for (var i = 0; i < n; i += 1) {
    final theta = i * dt;
    final rawR = baseRadius +
        amplitude * math.cos(lobes * theta + phase) +
        secondaryAmplitude * math.cos(secondaryLobes * theta + secondaryPhase);
    final r = math.max(0.001, rawR);
    final dr = rawR > 0.001
        ? -amplitude * lobes * math.sin(lobes * theta + phase) -
            secondaryAmplitude *
                secondaryLobes *
                math.sin(secondaryLobes * theta + secondaryPhase)
        : 0.0;
    final c = math.cos(theta);
    final s = math.sin(theta);
    px[i] = centerX + r * c;
    py[i] = centerY + r * s;
    dx[i] = dr * c - r * s;
    dy[i] = dr * s + r * c;
  }

  final sb = StringBuffer('M${fmt(px[0])} ${fmt(py[0])}');
  for (var i = 0; i < n; i += 1) {
    final j = (i + 1) % n;
    final c1x = px[i] + dx[i] * scale;
    final c1y = py[i] + dy[i] * scale;
    final c2x = px[j] - dx[j] * scale;
    final c2y = py[j] - dy[j] * scale;
    sb.write(
      ' C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(px[j])} ${fmt(py[j])}',
    );
  }
  sb.write(' Z');
  return sb.toString();
}

List<double> _waveDefaultViewBox(
  double baseRadius,
  double amplitude,
  double secondaryAmplitude, [
  double? centerX,
  double? centerY,
]) {
  final extent = math.max(
    0.001,
    baseRadius.abs() + amplitude.abs() + secondaryAmplitude.abs(),
  );
  final cx = centerX ?? extent;
  final cy = centerY ?? extent;
  return <double>[cx - extent, cy - extent, extent * 2.0, extent * 2.0];
}

List<double> _resolvePathViewBox(
  Map<String, Object?>? fields,
  Map<String, double> scope,
  AgimTheme? theme,
) {
  final vb = fields?['viewBox'];
  if (vb is List && vb.length == 4) {
    return vb.map((v) => (v as num).toDouble()).toList(growable: false);
  }
  final wave = fields?['wave'];
  if (wave is Map) {
    final baseRadius = wave['baseRadius'] != null
        ? _evalCompNumber(wave['baseRadius'], scope, theme)
        : 0.0;
    final amplitude = wave['amplitude'] != null
        ? _evalCompNumber(wave['amplitude'], scope, theme)
        : 0.0;
    final secondaryAmplitude = wave['secondaryAmplitude'] != null
        ? _evalCompNumber(wave['secondaryAmplitude'], scope, theme)
        : 0.0;
    final centerX = wave['centerX'] != null
        ? _evalCompNumber(wave['centerX'], scope, theme)
        : null;
    final centerY = wave['centerY'] != null
        ? _evalCompNumber(wave['centerY'], scope, theme)
        : null;
    return _waveDefaultViewBox(
      baseRadius,
      amplitude,
      secondaryAmplitude,
      centerX,
      centerY,
    );
  }
  return const <double>[0.0, 0.0, 0.0, 0.0];
}

String _resolvedPathData(_PartLook look) {
  final baseRadius = _lookDouble(look, 'wave.baseRadius');
  if (baseRadius <= 0.0) return look['d'] as String? ?? '';
  final vb = _lookList(look, 'viewBox');
  final vx = vb.isNotEmpty ? vb[0] : 0.0;
  final vy = vb.length > 1 ? vb[1] : 0.0;
  final vw = vb.length > 2 ? vb[2] : 0.0;
  final vh = vb.length > 3 ? vb[3] : 0.0;
  final lobes = _lookDouble(look, 'wave.lobes', 6.0);
  final amplitude = _lookDouble(look, 'wave.amplitude');
  final phase = _lookDouble(look, 'wave.phase');
  final secondaryLobes = _lookDouble(look, 'wave.secondaryLobes');
  final secondaryAmplitude = _lookDouble(look, 'wave.secondaryAmplitude');
  final secondaryPhase = _lookDouble(look, 'wave.secondaryPhase');
  final cx = look.containsKey('wave.centerX')
      ? _lookDouble(look, 'wave.centerX')
      : vx + vw / 2.0;
  final cy = look.containsKey('wave.centerY')
      ? _lookDouble(look, 'wave.centerY')
      : vy + vh / 2.0;
  final samples = _lookDouble(look, 'wave.samples').round();
  return agimWavePathData(
    lobes: lobes,
    baseRadius: baseRadius,
    amplitude: amplitude,
    phase: phase,
    secondaryLobes: secondaryLobes,
    secondaryAmplitude: secondaryAmplitude,
    secondaryPhase: secondaryPhase,
    centerX: cx,
    centerY: cy,
    samples: samples,
  );
}

class _PartInfo {
  final String name;
  final String type;
  final String? parent;
  final Map<String, Object?> fields;
  final List<String> children;

  const _PartInfo({
    required this.name,
    required this.type,
    required this.parent,
    required this.fields,
    required this.children,
  });
}

typedef _PartLook = Map<String, Object>;

const Set<String> _numberFields = {
  'translateX',
  'translateY',
  'scale',
  'scaleX',
  'scaleY',
  'rotate',
  'opacity',
  'strokeWidth',
  'shadowOpacity',
  'shadowRadius',
  'shadowOffsetX',
  'shadowOffsetY',
  'anchorX',
  'anchorY',
  'extrude',
  'tiltX',
  'tiltY',
  'viewAngle',
  'perspective',
  'trim',
  'trimStart',
  'trimEnd',
  'trimOffset',
  'blendRadius',
  'wave.lobes',
  'wave.baseRadius',
  'wave.amplitude',
  'wave.phase',
  'wave.secondaryLobes',
  'wave.secondaryAmplitude',
  'wave.secondaryPhase',
  'wave.centerX',
  'wave.centerY',
  'wave.samples',
};

const Set<String> _colorFields = {
  'fill',
  'stroke',
  'shadowColor',
  'color',
  'extrudeFill',
  'backFill',
};

const Set<String> _exprFields = {
  ..._numberFields,
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'padding',
  'gap',
  'present',
  'cornerRadius',
  'outset',
  'maxLines',
  'minScale',
};

bool _isSolid(String type) => type == 'rect' || type == 'ellipse';

String _interpolateName(String template, Map<String, int> bindings) {
  var result = template;
  for (final entry in bindings.entries) {
    result = result.replaceAll('{${entry.key}}', entry.value.toString());
  }
  return result;
}

String _substituteIndexExpr(String expr, String variable, int value) {
  if (expr == 'fill' || expr == 'hug' || expr.startsWith('token:')) return expr;
  final textVal = value.toString();
  final replacedBraces = expr.replaceAll('{$variable}', textVal);
  return replacedBraces.replaceAll(
    RegExp('(?<![A-Za-z0-9_])$variable(?![A-Za-z0-9_])'),
    textVal,
  );
}

AgimPart _substitutePartTemplate(AgimPart part, Map<String, int> bindings) {
  final outFields = <String, Object?>{'type': part.type};
  for (final entry in part.fields.entries) {
    final field = entry.key;
    final value = entry.value;
    if (_exprFields.contains(field)) {
      if (value is String) {
        var next = value;
        for (final b in bindings.entries) {
          next = _substituteIndexExpr(next, b.key, b.value);
        }
        outFields[field] = next;
      } else if (value is List) {
        outFields[field] = value.map((item) {
          if (item is! String) return item;
          var next = item;
          for (final b in bindings.entries) {
            next = _substituteIndexExpr(next, b.key, b.value);
          }
          return next;
        }).toList(growable: false);
      } else {
        outFields[field] = value;
      }
    } else if ((field == 'text' || field == 'src') && value is String) {
      outFields[field] = _interpolateName(value, bindings);
    } else {
      outFields[field] = value;
    }
  }
  return AgimPart(
    type: part.type,
    fields: outFields,
    children: _expandPartsMap(part.children, bindings),
  );
}

Map<String, AgimPart> _expandPartsMap(
  Map<String, AgimPart> children, [
  Map<String, int> bindings = const {},
]) {
  final expanded = <String, AgimPart>{};
  for (final entry in children.entries) {
    final rawName = entry.key;
    final part = entry.value;
    final repeat = part.repeat;
    if (repeat != null && repeat.count > 0) {
      for (var k = 0; k < repeat.count; k += 1) {
        final nextBindings = <String, int>{
          ...bindings,
          repeat.asVar: repeat.from + k,
        };
        final name = _interpolateName(rawName, nextBindings);
        expanded[name] = _substitutePartTemplate(part, nextBindings);
      }
    } else {
      final name = _interpolateName(rawName, bindings);
      if (bindings.isNotEmpty) {
        expanded[name] = _substitutePartTemplate(part, bindings);
      } else if (part.children.isNotEmpty) {
        expanded[name] = AgimPart(
          type: part.type,
          fields: part.fields,
          children: _expandPartsMap(part.children, bindings),
        );
      } else {
        expanded[name] = part;
      }
    }
  }
  return expanded;
}

Map<String, _PartInfo> _expandComponentParts(AgimComponent component) {
  final parts = <String, _PartInfo>{};
  void visit(Map<String, AgimPart> children, String? parent) {
    for (final entry in children.entries) {
      final name = entry.key;
      final raw = entry.value;
      parts[name] = _PartInfo(
        name: name,
        type: raw.type,
        parent: parent,
        fields: raw.fields,
        children: raw.children.keys.toList(growable: false),
      );
      if (raw.children.isNotEmpty) {
        visit(raw.children, name);
      }
    }
  }

  visit(_expandPartsMap(component.parts), null);
  return parts;
}

Map<String, Object?> _resolveProps(
  AgimComponent component,
  Map<String, Object?> given,
) {
  final props = <String, Object?>{};
  for (final entry in component.props.entries) {
    final def = entry.value;
    if (def.type == 'list') {
      props[entry.key] = def.defaultValue is List
          ? List<String>.from(
              (def.defaultValue as List).map((e) => e.toString()),
            )
          : <String>[];
    } else if (def.defaultValue != null) {
      props[entry.key] = def.type == 'number' && def.defaultValue is num
          ? (def.defaultValue as num).toDouble()
          : def.defaultValue;
    } else {
      props[entry.key] = switch (def.type) {
        'text' => '',
        'number' => 0.0,
        'bool' => false,
        'enum' => (def.values != null && def.values!.isNotEmpty)
            ? def.values!.first
            : '',
        _ => '',
      };
    }
  }
  for (final entry in given.entries) {
    if (!component.props.containsKey(entry.key)) continue;
    final val = entry.value;
    if (val is num) {
      props[entry.key] = val.toDouble();
    } else if (val is List) {
      props[entry.key] = val.map((e) => e.toString()).toList(growable: false);
    } else if (val != null) {
      props[entry.key] = val;
    }
  }
  return props;
}

Map<String, double> _propScope(Map<String, Object?> props) {
  final scope = <String, double>{'unit': 1.0};
  for (final entry in props.entries) {
    final value = entry.value;
    if (value is num) {
      scope[entry.key] = value.toDouble();
    } else if (value is bool) {
      scope[entry.key] = value ? 1.0 : 0.0;
    }
  }
  return scope;
}

bool _propValuesEqual(Object? a, Object? b) {
  if (a == b) return true;
  if (a is num && b is num) return a.toDouble() == b.toDouble();
  if (a is List && b is List) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i += 1) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }
  return false;
}

bool _matchesWhen(
  Map<String, Object?>? when,
  Map<String, Object?> props,
  Map<String, bool> inputs,
) {
  if (when == null) return true;
  for (final entry in when.entries) {
    final current = props.containsKey(entry.key)
        ? props[entry.key]
        : (inputs[entry.key] ?? false);
    if (!_propValuesEqual(current, entry.value)) return false;
  }
  return true;
}

String _componentState(
  AgimComponent component,
  Map<String, Object?> props,
  Map<String, bool> inputs,
) {
  for (final candidate in component.machine) {
    if (_matchesWhen(candidate.when, props, inputs)) {
      return candidate.state;
    }
  }
  return component.states.keys.isNotEmpty ? component.states.keys.first : 'idle';
}

bool _componentDisabled(AgimComponent component, Map<String, Object?> props) {
  final when = component.accessibility?.disabledWhen;
  if (when == null) return false;
  return _matchesWhen(when, props, const {});
}

class _VariantMatch {
  final Map<String, Object?> entry;
  final int? index;

  const _VariantMatch(this.entry, [this.index]);
}

List<_VariantMatch> _variantEntries(
  AgimComponent component,
  Map<String, Object?> props,
) {
  final entries = <_VariantMatch>[];
  for (final propEntry in component.props.entries) {
    final table = component.variants[propEntry.key];
    if (table == null) continue;
    final value = props[propEntry.key];
    if (propEntry.value.type == 'list' && value is List) {
      for (var idx = 0; idx < value.length; idx += 1) {
        final match = table[value[idx].toString()];
        if (match != null) entries.add(_VariantMatch(match, idx + 1));
      }
    } else {
      final match = table[value.toString()];
      if (match != null) entries.add(_VariantMatch(match));
    }
  }
  return entries;
}

void _applyOverrides(
  Map<String, Map<String, Object?>> fields,
  Map<String, Object?>? overrides, [
  int? index,
]) {
  if (overrides == null) return;
  for (final entry in overrides.entries) {
    if (entry.key == 'states') continue;
    final dot = entry.key.indexOf('.');
    if (dot < 0) continue;
    final rawPart = entry.key.substring(0, dot);
    final partName =
        index != null ? rawPart.replaceAll('{i}', index.toString()) : rawPart;
    final target = fields[partName];
    if (target == null) continue;
    target[entry.key.substring(dot + 1)] = entry.value;
  }
}

Map<String, Map<String, Object?>> _componentFields(
  AgimComponent component,
  Map<String, Object?> props,
  String? state,
) {
  final fields = <String, Map<String, Object?>>{};
  for (final entry in _expandComponentParts(component).entries) {
    fields[entry.key] = Map<String, Object?>.from(entry.value.fields);
  }
  final variants = _variantEntries(component, props);
  for (final v in variants) {
    _applyOverrides(fields, v.entry, v.index);
  }
  if (state != null) {
    _applyOverrides(fields, component.states[state]);
    for (final v in variants) {
      final vStates = v.entry['states'];
      if (vStates is Map && vStates[state] is Map) {
        _applyOverrides(
          fields,
          Map<String, Object?>.from(vStates[state] as Map),
          v.index,
        );
      }
    }
  }
  return fields;
}

double _evalCompNumber(
  Object? raw,
  Map<String, double> scope,
  AgimTheme? theme, [
  double fallback = 0.0,
]) {
  if (raw is num) return raw.toDouble();
  if (raw is String) {
    if (raw.startsWith('token:')) {
      return theme?.scalarFor(raw.substring('token:'.length)) ?? fallback;
    }
    try {
      return evaluateExpression(raw, scope);
    } catch (_) {
      return fallback;
    }
  }
  return fallback;
}

String _resolveTextValue(Object? raw, Map<String, Object?> props) {
  if (raw is! String) return '';
  if (raw.startsWith('=')) {
    final key = raw.substring(1);
    return (props[key] ?? '').toString();
  }
  return raw;
}

Map<String, _PartLook> _computeLooks(
  AgimComponent component,
  Map<String, Object?> props,
  String state,
  AgimColorResolver resolveColor,
  AgimTheme? theme,
) {
  final scope = _propScope(props);
  final parts = _expandComponentParts(component);
  final resting = _componentFields(component, props, null);
  final activeFields = _componentFields(component, props, state);
  final looks = <String, _PartLook>{};

  for (final entry in activeFields.entries) {
    final name = entry.key;
    final fields = entry.value;
    final type = parts[name]!.type;
    final look = <String, Object>{
      'translateX': 0.0,
      'translateY': 0.0,
      'scale': 1.0,
      'scaleX': 1.0,
      'scaleY': 1.0,
      'rotate': 0.0,
      'opacity': 1.0,
      'anchorX': 0.5,
      'anchorY': 0.5,
    };
    if (_isSolid(type)) {
      final restExtrudeRaw = resting[name]?['extrude'];
      final restExtrude = restExtrudeRaw == null
          ? 0.0
          : math.max(0.0, _evalCompNumber(restExtrudeRaw, scope, theme));
      look.addAll(<String, Object>{
        'fill': <double>[0.0, 0.0, 0.0, 0.0],
        'stroke': <double>[0.0, 0.0, 0.0, 0.0],
        'strokeWidth': 0.0,
        'cornerRadius': <double>[0.0, 0.0, 0.0, 0.0],
        'shadowColor': <double>[0.0, 0.0, 0.0, 0.0],
        'shadowOpacity': 0.0,
        'shadowRadius': 0.0,
        'shadowOffsetX': 0.0,
        'shadowOffsetY': 0.0,
        'extrude': 0.0,
        'extrudeFill': <double>[0.0, 0.0, 0.0, 0.0],
        'extrudeRest': restExtrude,
        'clip': 0.0,
        'trim': 1.0,
        'trimStart': 0.0,
        'trimEnd': 1.0,
        'trimOffset': 0.0,
        'gradient': <double>[],
        'strokeAlign': 'inside',
      });
    } else if (type == 'path') {
      look.addAll(<String, Object>{
        'fill': <double>[0.0, 0.0, 0.0, 0.0],
        'd': '',
        'viewBox': <double>[0.0, 0.0, 0.0, 0.0],
        'stroke': <double>[0.0, 0.0, 0.0, 0.0],
        'strokeWidth': 0.0,
        'trim': 1.0,
        'trimStart': 0.0,
        'trimEnd': 1.0,
        'trimOffset': 0.0,
        'gradient': <double>[],
      });
    } else if (type == 'text') {
      look.addAll(<String, Object>{
        'text': '',
        'style': '',
        'color': <double>[0.0, 0.0, 0.0, 1.0],
        'textAlign': 'center',
        'maxLines': 0.0,
        'minScale': 1.0,
      });
    }
    if (type == 'group' || type == 'rect') {
      // Containers that merge their solid children into liquid goo (spec §3.10).
      look['blendRadius'] = 0.0;
    }

    final shadowRaw = fields['shadow'];
    if (shadowRaw is String && shadowRaw.startsWith('token:') && theme != null) {
      final preset = theme.shadows[shadowRaw.substring('token:'.length)];
      if (preset != null) {
        look['shadowColor'] = preset.color.startsWith('#')
            ? parseHexColor(preset.color)
            : resolveColorRef(preset.color, resolveColor, '$name.shadow');
        look['shadowOpacity'] = preset.opacity;
        look['shadowRadius'] = preset.radius;
        look['shadowOffsetX'] = preset.offsetX;
        look['shadowOffsetY'] = preset.offsetY;
      }
    }

    if (type == 'path' && fields['wave'] is Map) {
      final w = fields['wave'] as Map;
      final lobes = w['lobes'] != null ? _evalCompNumber(w['lobes'], scope, theme, 6.0) : 6.0;
      final secondaryLobes = w['secondaryLobes'] != null ? _evalCompNumber(w['secondaryLobes'], scope, theme) : 0.0;
      look['wave.lobes'] = lobes;
      look['wave.baseRadius'] = w['baseRadius'] != null ? _evalCompNumber(w['baseRadius'], scope, theme) : 0.0;
      look['wave.amplitude'] = w['amplitude'] != null ? _evalCompNumber(w['amplitude'], scope, theme) : 0.0;
      look['wave.phase'] = w['phase'] != null ? _evalCompNumber(w['phase'], scope, theme) : 0.0;
      look['wave.secondaryLobes'] = secondaryLobes;
      look['wave.secondaryAmplitude'] = w['secondaryAmplitude'] != null ? _evalCompNumber(w['secondaryAmplitude'], scope, theme) : 0.0;
      look['wave.secondaryPhase'] = w['secondaryPhase'] != null ? _evalCompNumber(w['secondaryPhase'], scope, theme) : 0.0;
      if (w['centerX'] != null) look['wave.centerX'] = _evalCompNumber(w['centerX'], scope, theme);
      if (w['centerY'] != null) look['wave.centerY'] = _evalCompNumber(w['centerY'], scope, theme);
      look['wave.samples'] = w['samples'] != null
          ? _evalCompNumber(w['samples'], scope, theme)
          : (math.max(lobes.abs(), math.max(secondaryLobes.abs(), 3.0)) * 8.0).round().clamp(24, 128).toDouble();
      if (!fields.containsKey('viewBox')) {
        look['viewBox'] = _resolvePathViewBox(resting[name], scope, theme);
      }
    }

    for (final fieldEntry in fields.entries) {
      final field = fieldEntry.key;
      final raw = fieldEntry.value;
      if (field == 'shadow' || field == 'wave' || raw == null) continue;
      if (_numberFields.contains(field)) {
        look[field] = _evalCompNumber(raw, scope, theme);
      } else if (_colorFields.contains(field)) {
        try {
          look[field] = resolveColorRef(raw, resolveColor, '$name.$field');
        } catch (_) {
          look[field] = <double>[0.0, 0.0, 0.0, 0.0];
        }
      } else if (field == 'cornerRadius') {
        if (raw is List) {
          look['cornerRadius'] = raw
              .map((c) => _evalCompNumber(c, scope, theme))
              .toList(growable: false);
        } else {
          final r = _evalCompNumber(raw, scope, theme);
          look['cornerRadius'] = <double>[r, r, r, r];
        }
      } else if (field == 'text') {
        look['text'] = _resolveTextValue(raw, props);
      } else if (field == 'style' && raw is String) {
        look['style'] = raw.startsWith('token:')
            ? raw.substring('token:'.length)
            : raw;
      } else if (field == 'clip') {
        look['clip'] = raw == true ? 1.0 : 0.0;
      } else if (field == 'd') {
        look['d'] = raw.toString();
      } else if (field == 'viewBox' && raw is List && raw.length == 4) {
        look['viewBox'] = raw
            .map((v) => (v as num).toDouble())
            .toList(growable: false);
      } else if (field == 'gradient') {
        try {
          look['gradient'] = resolveGradient(raw, resolveColor, '$name.gradient');
        } catch (_) {
          look['gradient'] = <double>[];
        }
      } else if (field == 'textAlign') {
        look['textAlign'] = raw.toString();
      } else if (field == 'maxLines') {
        look['maxLines'] = _evalCompNumber(raw, scope, theme);
      } else if (field == 'strokeAlign') {
        look['strokeAlign'] = raw.toString();
      } else if (field == 'minScale') {
        look['minScale'] = _evalCompNumber(raw, scope, theme, 1.0);
      }
    }

    if (fields.containsKey('present') &&
        _evalCompNumber(fields['present'], scope, theme, 1.0) <= 0.0) {
      look['opacity'] = 0.0;
    }
    looks[name] = look;
  }
  return looks;
}

_ActiveTransition? _findTransition(
  AgimComponent component,
  String from,
  String to,
  double fps,
  AgimTheme? theme,
) {
  if (from == to) return null;
  for (final candidate in component.transitions) {
    final fromMatch = candidate.from == null ||
        candidate.from == '*' ||
        candidate.from == from;
    final toMatch =
        candidate.to == null || candidate.to == '*' || candidate.to == to;
    if (!fromMatch || !toMatch) continue;
    AgimThemeMotionToken? preset;
    if (candidate.motion != null &&
        candidate.motion!.startsWith('token:') &&
        theme != null) {
      preset = theme.motion[candidate.motion!.substring('token:'.length)];
    }
    final frames = candidate.duration != null
        ? _evalCompNumber(
            candidate.duration,
            <String, double>{'unit': 1.0, 'fps': fps},
            theme,
          )
        : preset != null
            ? preset.duration * fps
            : 0.0;
    if (frames > 0.0) {
      return _ActiveTransition(
        frames,
        parseEasing(candidate.easing ?? preset?.easing),
        candidate.colorSpace,
        candidate.hueMode,
      );
    }
    return null;
  }
  return null;
}

/// Looks part way through a transition: numbers, colors and SVG paths (`d`)
/// eased from [from] to [to]; everything else takes [to]. Colors and gradient
/// stops mix in [colors]' color space (plain sRGB when it names none).
Map<String, _PartLook> _blendLooks(
  Map<String, _PartLook> from,
  Map<String, _PartLook> to,
  double progress, [
  _ActiveTransition? colors,
]) {
  final perceptual = colors != null && colors.perceptual;
  final blended = <String, _PartLook>{};
  for (final entry in to.entries) {
    final target = entry.value;
    final start = from[entry.key] ?? target;
    final look = <String, Object>{};
    for (final f in target.entries) {
      final value = f.value;
      final was = start[f.key];
      if (value is double && was is double) {
        look[f.key] = was + (value - was) * progress;
      } else if (perceptual &&
          _colorFields.contains(f.key) &&
          value is List<double> &&
          was is List<double> &&
          was.length == 4 &&
          value.length == 4) {
        look[f.key] = ColorSpaces.mixColor(
          was,
          value,
          progress,
          colors.colorSpace!,
          colors.hueMode ?? 'shorter',
        );
      } else if (perceptual &&
          f.key == 'gradient' &&
          value is List<double> &&
          was is List<double> &&
          was.length == value.length &&
          value.length > 5) {
        look[f.key] = _blendGradient(was, value, progress, colors);
      } else if (value is List<double> &&
          was is List<double> &&
          was.length == value.length) {
        look[f.key] = List<double>.generate(
          value.length,
          (i) => was[i] + (value[i] - was[i]) * progress,
          growable: false,
        );
      } else if (f.key == 'd' && value is String && was is String) {
        look[f.key] = interpolateAgimPathData(was, value, progress);
      } else {
        look[f.key] = value;
      }
    }
    blended[entry.key] = look;
  }
  return blended;
}

/// A resolved gradient (`[radial, sx, sy, ex, ey, (location, r, g, b, a)…]`)
/// part way to another with as many stops, each stop's color mixed in
/// [colors]' color space.
List<double> _blendGradient(
  List<double> from,
  List<double> to,
  double progress,
  _ActiveTransition colors,
) {
  final out = List<double>.generate(
    from.length,
    (i) => from[i] + (to[i] - from[i]) * progress,
  );
  for (var stop = 5; stop + 4 < to.length; stop += 5) {
    final mixed = ColorSpaces.mixColor(
      from.sublist(stop + 1, stop + 5),
      to.sublist(stop + 1, stop + 5),
      progress,
      colors.colorSpace!,
      colors.hueMode ?? 'shorter',
    );
    for (var channel = 0; channel < 4; channel += 1) {
      out[stop + 1 + channel] = mixed[channel];
    }
  }
  return out;
}

/// The result of [sampleAgimComponentTransition].
class AgimTransitionSample {
  /// The machine states before and after the change of props.
  final String fromState;
  final String toState;

  /// The transition's length in frames (0 when none applies).
  final double frames;

  /// The resolved looks of every part at the sampled frame.
  final Map<String, Map<String, Object>> looks;

  const AgimTransitionSample({
    required this.fromState,
    required this.toState,
    required this.frames,
    required this.looks,
  });
}

/// Samples the state transition [component] runs when its props change from
/// [fromProps] to [toProps], [frame] frames in, through the same transition
/// lookup and look blending the widget animates with. Without a matching
/// transition the sample is the destination looks.
AgimTransitionSample sampleAgimComponentTransition(
  AgimComponent component, {
  required Map<String, Object?> fromProps,
  required Map<String, Object?> toProps,
  required double frame,
  required double fps,
  required AgimColorResolver resolveColor,
  Map<String, bool> fromInputs = const {},
  Map<String, bool> toInputs = const {},
  AgimTheme? theme,
}) {
  final before = _resolveProps(component, fromProps);
  final after = _resolveProps(component, toProps);
  final fromState = _componentState(component, before, fromInputs);
  final toState = _componentState(component, after, toInputs);
  final fromLooks = _computeLooks(component, before, fromState, resolveColor, theme);
  final toLooks = _computeLooks(component, after, toState, resolveColor, theme);
  final transition = _findTransition(component, fromState, toState, fps, theme);
  if (transition == null) {
    return AgimTransitionSample(fromState: fromState, toState: toState, frames: 0, looks: toLooks);
  }
  final linear = (frame / transition.frames).clamp(0.0, 1.0);
  final eased = transition.easing.progress(linear, transition.frames / fps);
  return AgimTransitionSample(
    fromState: fromState,
    toState: toState,
    frames: transition.frames,
    looks: _blendLooks(fromLooks, toLooks, eased, transition),
  );
}

// ---------------------------------------------------------------------------
// Component Layout Engine (matches web/src/component.ts §4)
// ---------------------------------------------------------------------------

class _LayoutNode {
  final String name;
  final String type;
  final Object width; // double | 'fill' | 'hug'
  final Object height; // double | 'fill' | 'hug'
  final double minWidth;
  final double minHeight;
  final Object? maxWidth;
  final String alignX;
  final String alignY;
  final List<double> padding; // [top, right, bottom, left]
  final String stack; // overlay | row | column
  final double gap;
  final double extrude;
  final double outset;
  final Size pathBox;
  final String text;
  final String style;
  final int maxLines;
  final bool hugLines;
  final double minScale;
  final bool present;
  final List<_LayoutNode> children;

  const _LayoutNode({
    required this.name,
    required this.type,
    required this.width,
    required this.height,
    required this.minWidth,
    required this.minHeight,
    required this.maxWidth,
    required this.alignX,
    required this.alignY,
    required this.padding,
    required this.stack,
    required this.gap,
    required this.extrude,
    required this.outset,
    required this.pathBox,
    required this.text,
    required this.style,
    required this.maxLines,
    required this.hugLines,
    required this.minScale,
    required this.present,
    required this.children,
  });
}

Object _parseSizing(
  Object? raw,
  Object fallback,
  Map<String, double> scope,
  AgimTheme? theme,
) {
  if (raw == null) return fallback;
  if (raw == 'fill' || raw == 'hug') return raw;
  return _evalCompNumber(raw, scope, theme);
}

List<double> _parsePadding(
  Object? raw,
  Map<String, double> scope,
  AgimTheme? theme,
) {
  if (raw == null) return const <double>[0.0, 0.0, 0.0, 0.0];
  if (raw is List && raw.length == 4) {
    return raw
        .map((s) => _evalCompNumber(s, scope, theme))
        .toList(growable: false);
  }
  final all = _evalCompNumber(raw, scope, theme);
  return <double>[all, all, all, all];
}

double _alignOffset(String mode, double space, double size) {
  if (mode == 'start') return 0.0;
  if (mode == 'end') return space - size;
  return (space - size) / 2.0;
}

class _LayoutResult {
  final double width;
  final double height;
  final Map<String, Rect> frames;

  const _LayoutResult(this.width, this.height, this.frames);
}

FontWeight _fontWeightFromInt(int weight) {
  if (weight <= 150) return FontWeight.w100;
  if (weight <= 250) return FontWeight.w200;
  if (weight <= 350) return FontWeight.w300;
  if (weight <= 450) return FontWeight.w400;
  if (weight <= 550) return FontWeight.w500;
  if (weight <= 650) return FontWeight.w600;
  if (weight <= 750) return FontWeight.w700;
  if (weight <= 850) return FontWeight.w800;
  return FontWeight.w900;
}

TextStyle _resolveTextStyle(
  String styleToken,
  AgimTheme? theme,
  ui.Color color, {
  double scale = 1.0,
}) {
  final style = theme?.textStyles[styleToken];
  if (style == null) {
    return TextStyle(
      color: color,
      fontSize: 16.0 * scale,
      fontWeight: FontWeight.w600,
    );
  }
  final family = theme?.fontFamilyFor(style.font);
  return TextStyle(
    color: color,
    fontFamily: (family != null && family.isNotEmpty) ? family : null,
    fontSize: style.size * scale,
    fontWeight: _fontWeightFromInt(style.weight),
    height: style.size > 0 ? style.lineHeight / style.size : null,
    letterSpacing: style.tracking,
  );
}

Size _measureText(
  String text,
  String styleToken,
  double maxWidth,
  AgimTheme? theme, {
  bool hugLines = false,
}) {
  final tp = TextPainter(
    text: TextSpan(
      text: text,
      style: _resolveTextStyle(styleToken, theme, const ui.Color(0xff000000)),
    ),
    textDirection: TextDirection.ltr,
  )..layout(maxWidth: maxWidth.isFinite && maxWidth > 0 ? maxWidth : double.infinity);

  if (hugLines) {
    var widest = 0.0;
    for (final line in tp.computeLineMetrics()) {
      if (line.width > widest) widest = line.width;
    }
    return Size(widest, tp.height);
  }
  return tp.size;
}

_LayoutResult _layoutComponent(
  AgimComponent component,
  Map<String, Object?> props,
  double offerW,
  double offerH,
  AgimTheme? theme, {
  bool rtl = false,
}) {
  final scope = _propScope(props);
  final fields = _componentFields(component, props, null);
  final parts = _expandComponentParts(component);

  _LayoutNode build(String name) {
    final info = parts[name]!;
    final own = fields[name]!;
    final fallback =
        (info.type == 'text' || info.type == 'path') ? 'hug' : 'fill';
    final vb = info.type == 'path'
        ? _resolvePathViewBox(own, scope, theme)
        : const <double>[0.0, 0.0, 0.0, 0.0];
    final pathBox = (info.type == 'path' && vb.length == 4)
        ? Size(vb[2], vb[3])
        : Size.zero;

    return _LayoutNode(
      name: name,
      type: info.type,
      width: _parseSizing(own['width'], fallback, scope, theme),
      height: _parseSizing(own['height'], fallback, scope, theme),
      minWidth: own['minWidth'] == null
          ? 0.0
          : _evalCompNumber(own['minWidth'], scope, theme),
      minHeight: own['minHeight'] == null
          ? 0.0
          : _evalCompNumber(own['minHeight'], scope, theme),
      maxWidth: own['maxWidth'] == null
          ? null
          : _parseSizing(own['maxWidth'], 'fill', scope, theme),
      alignX: own['alignX'] as String? ?? 'center',
      alignY: own['alignY'] as String? ?? 'center',
      padding: _parsePadding(own['padding'], scope, theme),
      stack: own['stack'] as String? ?? 'overlay',
      gap: own['gap'] == null ? 0.0 : _evalCompNumber(own['gap'], scope, theme),
      extrude: _isSolid(info.type) && own['extrude'] != null
          ? math.max(0.0, _evalCompNumber(own['extrude'], scope, theme))
          : 0.0,
      outset: _isSolid(info.type) && own['outset'] != null
          ? _evalCompNumber(own['outset'], scope, theme)
          : 0.0,
      pathBox: pathBox,
      text: _resolveTextValue(own['text'], props),
      style: own['style'] is String
          ? (own['style'] as String).replaceFirst('token:', '')
          : '',
      maxLines: own['maxLines'] == null
          ? 0
          : _evalCompNumber(own['maxLines'], scope, theme).round(),
      hugLines: own['hugLines'] == true,
      minScale: own['minScale'] == null
          ? 1.0
          : _evalCompNumber(own['minScale'], scope, theme, 1.0),
      present: own['present'] == null
          ? true
          : _evalCompNumber(own['present'], scope, theme, 1.0) > 0.0,
      children: info.children.map(build).toList(growable: false),
    );
  }

  Object? rootW = component.width;
  Object? rootH = component.height;
  for (final v in _variantEntries(component, props)) {
    if (v.entry.containsKey('width')) rootW = v.entry['width'];
    if (v.entry.containsKey('height')) rootH = v.entry['height'];
  }

  final expandedRoots = _expandPartsMap(component.parts);
  final root = _LayoutNode(
    name: '',
    type: 'root',
    width: _parseSizing(rootW, 'fill', scope, theme),
    height: _parseSizing(rootH, 'hug', scope, theme),
    minWidth: 0.0,
    minHeight: 0.0,
    maxWidth: null,
    alignX: 'center',
    alignY: 'center',
    padding: const <double>[0.0, 0.0, 0.0, 0.0],
    stack: 'overlay',
    gap: 0.0,
    extrude: 0.0,
    outset: 0.0,
    pathBox: Size.zero,
    text: '',
    style: '',
    maxLines: 0,
    hugLines: false,
    minScale: 1.0,
    present: true,
    children: expandedRoots.keys.map(build).toList(growable: false),
  );

  final frames = <String, Rect>{};

  late Size Function(_LayoutNode node, double oW, double oH) sizeOf;

  List<Size?> nonFillSizes(
    _LayoutNode node,
    List<_LayoutNode> active,
    double innerW,
    double innerH,
    bool Function(_LayoutNode) fills,
  ) {
    final row = node.stack == 'row';
    var used = 0.0;
    final out = <Size?>[];
    for (var i = 0; i < active.length; i += 1) {
      final child = active[i];
      if (fills(child)) {
        out.add(null);
      } else {
        final offer = row ? math.max(0.0, innerW - used - node.gap * i) : innerW;
        final sz = sizeOf(child, offer, innerH);
        used += sz.width;
        out.add(sz);
      }
    }
    return out;
  }

  List<Size> stackSizes(
    _LayoutNode node,
    List<_LayoutNode> active,
    double innerW,
    double innerH,
    double gaps,
  ) {
    final row = node.stack == 'row';
    bool fills(_LayoutNode c) =>
        (node.stack == 'row' || node.stack == 'column') &&
        (row ? c.width : c.height) == 'fill';
    final fixed = nonFillSizes(node, active, innerW, innerH, fills);
    final fillCount = active.where(fills).length;
    if (fillCount == 0) {
      return fixed.map((s) => s!).toList(growable: false);
    }
    var used = 0.0;
    for (final s in fixed) {
      if (s != null) used += row ? s.width : s.height;
    }
    final share =
        math.max(0.0, (row ? innerW : innerH) - used - gaps) / fillCount;
    return List<Size>.generate(active.length, (i) {
      return fixed[i] ??
          (row
              ? sizeOf(active[i], share, innerH)
              : sizeOf(active[i], innerW, share));
    }, growable: false);
  }

  Size contentOf(_LayoutNode node, double innerW, double innerH) {
    if (node.type == 'text') {
      if (node.minScale < 1.0) {
        final sz = _measureText(node.text, node.style, 100000.0, theme);
        return Size(math.min(sz.width, innerW), sz.height);
      }
      final sz = _measureText(
        node.text,
        node.style,
        innerW,
        theme,
        hugLines: node.hugLines,
      );
      if (node.maxLines <= 0) return sz;
      final singleLine = _measureText(node.text, node.style, 100000.0, theme);
      return Size(sz.width, math.min(sz.height, node.maxLines * singleLine.height));
    }
    if (node.type == 'path') return node.pathBox;
    final active = node.children.where((c) => c.present).toList(growable: false);
    if (active.isEmpty) return Size.zero;
    final gaps = node.gap * (active.length - 1);
    final sizes = stackSizes(node, active, innerW, innerH, gaps);
    double sumMain(bool isWidth) {
      var total = 0.0;
      for (var i = 0; i < sizes.length; i += 1) {
        if ((isWidth ? active[i].width : active[i].height) != 'fill') {
          total += isWidth ? sizes[i].width : sizes[i].height;
        }
      }
      return total;
    }

    double maxAxis(bool isWidth) {
      var largest = 0.0;
      for (var i = 0; i < sizes.length; i += 1) {
        if ((isWidth ? active[i].width : active[i].height) != 'fill') {
          largest = math.max(largest, isWidth ? sizes[i].width : sizes[i].height);
        }
      }
      return largest;
    }

    if (node.stack == 'row') return Size(sumMain(true) + gaps, maxAxis(false));
    if (node.stack == 'column') return Size(maxAxis(true), sumMain(false) + gaps);
    return Size(maxAxis(true), maxAxis(false));
  }

  Size naturalSize(_LayoutNode node, double oW, double oH) {
    final double? fixedW = node.width is double
        ? node.width as double
        : node.width == 'fill'
            ? oW
            : null;
    final double? fixedH = node.height is double
        ? node.height as double
        : node.height == 'fill'
            ? oH
            : null;
    if (fixedW != null && fixedH != null) return Size(fixedW, fixedH);
    final top = node.padding[0];
    final right = node.padding[1];
    final bottom = node.padding[2];
    final left = node.padding[3];
    final content = contentOf(
      node,
      math.max(0.0, (fixedW ?? oW) - left - right),
      math.max(0.0, (fixedH ?? oH) - top - bottom),
    );
    return Size(
      fixedW ?? content.width + left + right,
      fixedH ?? content.height + top + bottom,
    );
  }

  sizeOf = (_LayoutNode node, double oW, double oH) {
    if (!node.present) return Size.zero;
    final natural = naturalSize(node, oW, math.max(0.0, oH - node.extrude));
    final limit = node.maxWidth == null
        ? double.infinity
        : node.maxWidth == 'fill'
            ? oW
            : node.maxWidth == 'hug'
                ? double.infinity
                : node.maxWidth as double;
    return Size(
      math.max(math.min(natural.width, limit), node.minWidth),
      math.max(natural.height, node.minHeight) + node.extrude,
    );
  };

  void zeroTree(_LayoutNode node) {
    frames[node.name] = Rect.zero;
    for (final child in node.children) {
      zeroTree(child);
    }
  }

  void place(_LayoutNode node, double width, double height) {
    for (final child in node.children) {
      if (!child.present) zeroTree(child);
    }
    final active = node.children.where((c) => c.present).toList(growable: false);
    final top = node.padding[0];
    final right = node.padding[1];
    final bottom = node.padding[2];
    final left = node.padding[3];
    final innerW = math.max(0.0, width - left - right);
    final innerH = math.max(0.0, height - top - bottom);

    void put(_LayoutNode child, double ltrX, double y, Size sz) {
      final faceHeight = math.max(0.0, sz.height - child.extrude);
      final o = child.outset;
      // Right to left, every frame mirrors in its parent (spec §4.1).
      final x = rtl ? width - ltrX - sz.width : ltrX;
      frames[child.name] = Rect.fromLTWH(
        x - o,
        y - o,
        sz.width + 2.0 * o,
        faceHeight + 2.0 * o,
      );
      place(child, sz.width, faceHeight);
    }

    if (node.stack == 'row' || node.stack == 'column') {
      final row = node.stack == 'row';
      final main = row ? innerW : innerH;
      final gaps = node.gap * math.max(0, active.length - 1);
      bool fills(_LayoutNode c) => (row ? c.width : c.height) == 'fill';
      final sizes = nonFillSizes(node, active, innerW, innerH, fills);
      var fixedTotal = 0.0;
      for (final s in sizes) {
        if (s != null) fixedTotal += row ? s.width : s.height;
      }
      final fillCount = active.where(fills).length;
      final share = fillCount > 0
          ? math.max(0.0, main - fixedTotal - gaps) / fillCount
          : 0.0;
      var cursor = 0.0;
      for (var i = 0; i < active.length; i += 1) {
        final child = active[i];
        final sz = sizes[i] ??
            (row ? sizeOf(child, share, innerH) : sizeOf(child, innerW, share));
        if (row) {
          put(child, left + cursor, top + _alignOffset(child.alignY, innerH, sz.height), sz);
          cursor += sz.width + node.gap;
        } else {
          put(child, left + _alignOffset(child.alignX, innerW, sz.width), top + cursor, sz);
          cursor += sz.height + node.gap;
        }
      }
      return;
    }

    for (final child in active) {
      final sz = sizeOf(child, innerW, innerH);
      put(
        child,
        left + _alignOffset(child.alignX, innerW, sz.width),
        top + _alignOffset(child.alignY, innerH, sz.height),
        sz,
      );
    }
  }

  final rootSize = sizeOf(root, offerW, offerH);
  place(root, rootSize.width, rootSize.height);
  return _LayoutResult(rootSize.width, rootSize.height, frames);
}

// ---------------------------------------------------------------------------
// Component CustomPainter
// ---------------------------------------------------------------------------

ui.Color _rgbaToColor(List<double> rgba, [double alphaScale = 1.0]) {
  if (rgba.length < 3) return const ui.Color(0x00000000);
  int ch(double v) => (v.clamp(0.0, 1.0) * 255.0).round() & 0xff;
  final a = (rgba.length >= 4 ? rgba[3] : 1.0) * alphaScale;
  return ui.Color.fromARGB(ch(a), ch(rgba[0]), ch(rgba[1]), ch(rgba[2]));
}

double _lookDouble(_PartLook look, String key, [double fallback = 0.0]) {
  final v = look[key];
  return v is double ? v : fallback;
}

List<double> _lookList(_PartLook look, String key) {
  final v = look[key];
  return v is List<double> ? v : const <double>[];
}

class _AgimComponentPainter extends CustomPainter {
  final Map<String, _PartInfo> parts;
  final Map<String, Rect> frames;
  final Map<String, _PartLook> looks;
  final AgimTheme? theme;
  final bool rtl;

  const _AgimComponentPainter({
    required this.parts,
    required this.frames,
    required this.looks,
    required this.theme,
    this.rtl = false,
  });

  @override
  void paint(Canvas canvas, Size size) {
    for (final entry in parts.entries) {
      if (entry.value.parent == null) {
        _paintPart(canvas, entry.value);
      }
    }
  }

  void _paintPart(Canvas canvas, _PartInfo info) {
    final frame = frames[info.name] ?? Rect.zero;
    final look = looks[info.name];
    if (look == null) return;

    final opacity = _lookDouble(look, 'opacity', 1.0).clamp(0.0, 1.0);
    if (opacity <= 0.001) return;

    final tx = _lookDouble(look, 'translateX');
    final ty = _lookDouble(look, 'translateY');
    final scale = _lookDouble(look, 'scale', 1.0);
    final sx = scale * _lookDouble(look, 'scaleX', 1.0);
    final sy = scale * _lookDouble(look, 'scaleY', 1.0);
    final rotate = _lookDouble(look, 'rotate');
    final anchorX = _lookDouble(look, 'anchorX', 0.5);
    final anchorY = _lookDouble(look, 'anchorY', 0.5);

    final extrude = _lookDouble(look, 'extrude');
    final extrudeRest = _lookDouble(look, 'extrudeRest');
    final extrudeShiftY = math.max(0.0, extrudeRest - extrude);

    final useLayer = opacity < 0.999;
    if (useLayer) {
      canvas.saveLayer(
        null,
        Paint()
          ..color = ui.Color.fromARGB((opacity * 255.0).round(), 255, 255, 255),
      );
    } else {
      canvas.save();
    }

    canvas.translate(frame.left + tx, frame.top + ty + extrudeShiftY);

    final pivotX = frame.width * anchorX;
    final pivotY = frame.height * anchorY;
    if (rotate != 0.0 || sx != 1.0 || sy != 1.0) {
      canvas.translate(pivotX, pivotY);
      if (rotate != 0.0) canvas.rotate(rotate);
      if (sx != 1.0 || sy != 1.0) canvas.scale(sx, sy);
      canvas.translate(-pivotX, -pivotY);
    }

    final localRect = Rect.fromLTWH(0, 0, frame.width, frame.height);
    final clip = _lookDouble(look, 'clip') > 0.5;

    switch (info.type) {
      case 'rect':
        _paintRect(canvas, localRect, look, extrude);
      case 'ellipse':
        _paintEllipse(canvas, localRect, look, extrude);
      case 'path':
        _paintPath(canvas, localRect, look);
      case 'text':
        _paintText(canvas, localRect, look);
      case 'group':
      case 'image':
        break;
    }

    if (info.children.isNotEmpty) {
      if (clip) {
        canvas.save();
        if (info.type == 'ellipse') {
          canvas.clipPath(Path()..addOval(localRect));
        } else {
          canvas.clipRRect(_rrectFromLook(localRect, look));
        }
      }
      final blended = _paintGoo(canvas, info, look);
      for (final childName in info.children) {
        if (blended.contains(childName)) continue;
        final child = parts[childName];
        if (child != null) _paintPart(canvas, child);
      }
      if (clip) {
        canvas.restore();
      }
    }

    canvas.restore();
  }

  /// Liquid goo (spec §3.10): a group or rect with `blendRadius` > 0 draws its childless rect and ellipse
  /// children as one smooth-min merged silhouette, filled with the first one's fill, under its other
  /// children. Returns the blended children, which are not drawn themselves while it does.
  Set<String> _paintGoo(Canvas canvas, _PartInfo info, _PartLook look) {
    if (info.type != 'group' && info.type != 'rect') return const {};
    final radius = _lookDouble(look, 'blendRadius');
    if (radius <= 0) return const {};
    final blended = <String>{};
    final shapes = <GooShape>[];
    List<double>? fill;
    for (final childName in info.children) {
      final child = parts[childName];
      if (child == null || !_isSolid(child.type) || child.children.isNotEmpty) continue;
      blended.add(childName);
      final childLook = looks[childName];
      final frame = frames[childName];
      if (childLook == null || frame == null || frame.width <= 0 || frame.height <= 0) continue;
      if (_lookDouble(childLook, 'opacity', 1.0) <= 0) continue;
      shapes.add(GooShape.fromLook(
        child.type,
        [frame.left, frame.top, frame.width, frame.height],
        childLook,
      ));
      fill ??= _lookList(childLook, 'fill');
    }
    if (shapes.isEmpty || fill == null || fill.length < 4 || fill[3] <= 0) return blended;
    final path = Path()..fillType = PathFillType.evenOdd;
    for (final loop in ComponentGoo.contours(shapes, radius)) {
      path.moveTo(loop[0], loop[1]);
      for (var i = 2; i < loop.length; i += 2) {
        path.lineTo(loop[i], loop[i + 1]);
      }
      path.close();
    }
    canvas.drawPath(path, Paint()..color = _rgbaToColor(fill));
    return blended;
  }

  /// How far inside the edge a solid's stroke runs: half its width, none when centered, outside when `outside`.
  double _strokeInset(_PartLook look, double width) {
    final align = look['strokeAlign'] as String? ?? 'inside';
    if (align == 'center') return 0.0;
    if (align == 'outside') return -width / 2.0;
    return width / 2.0;
  }

  /// The outline a solid's stroke follows (web `strokeOutline`): from 12 o'clock, clockwise.
  Path _strokeOutline(Rect rect, _PartLook look, bool oval, double inset) {
    final box = rect.deflate(inset);
    final cx = box.center.dx;
    final path = Path()..moveTo(cx, box.top);
    if (oval) {
      path.arcTo(box, -math.pi / 2, math.pi, false);
      path.arcTo(box, math.pi / 2, math.pi, false);
      return path;
    }
    final corners = _lookList(look, 'cornerRadius');
    var largest = 0.0;
    for (final c in corners) {
      if (c > largest) largest = c;
    }
    final r = math.max(0.0, math.min(largest - inset, math.min(box.width / 2, box.height / 2)));
    path.lineTo(box.right - r, box.top);
    if (r > 0) path.arcTo(Rect.fromLTWH(box.right - 2 * r, box.top, 2 * r, 2 * r), -math.pi / 2, math.pi / 2, false);
    path.lineTo(box.right, box.bottom - r);
    if (r > 0) path.arcTo(Rect.fromLTWH(box.right - 2 * r, box.bottom - 2 * r, 2 * r, 2 * r), 0, math.pi / 2, false);
    path.lineTo(box.left + r, box.bottom);
    if (r > 0) path.arcTo(Rect.fromLTWH(box.left, box.bottom - 2 * r, 2 * r, 2 * r), math.pi / 2, math.pi / 2, false);
    path.lineTo(box.left, box.top + r);
    if (r > 0) path.arcTo(Rect.fromLTWH(box.left, box.top, 2 * r, 2 * r), math.pi, math.pi / 2, false);
    path.lineTo(cx, box.top);
    return path;
  }

  /// Draws a trimmed solid stroke (spec §3.1): from `trimStart + trimOffset` for its window's length,
  /// clockwise from 12 o'clock, running on past it as one stroke, with round caps and joins.
  void _paintTrimmedSolidStroke(Canvas canvas, Rect rect, _PartLook look, bool oval, Paint paint) {
    final window = ComponentTrim.solidTrim(look);
    if (window.length <= 0) return;
    final width = paint.strokeWidth;
    final outline = _strokeOutline(rect, look, oval, _strokeInset(look, width));
    paint
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    if (window.length >= 1) {
      canvas.drawPath(outline..close(), paint);
      return;
    }
    final metrics = outline.computeMetrics().toList(growable: false);
    if (metrics.isEmpty) return;
    final metric = metrics.first;
    final total = metric.length;
    final a = window.start * total;
    final b = (window.start + window.length) * total;
    if (b <= total) {
      canvas.drawPath(metric.extractPath(a, b), paint);
      return;
    }
    // Runs on past 12 o'clock: one stroke, so no caps meet at the seam.
    final joined = metric.extractPath(a, total)
      ..extendWithPath(metric.extractPath(0, b - total), Offset.zero);
    canvas.drawPath(joined, paint);
  }

  RRect _rrectFromLook(Rect rect, _PartLook look) {
    final cr = _lookList(look, 'cornerRadius');
    final tl = cr.isNotEmpty ? cr[0] : 0.0;
    final tr = cr.length > 1 ? cr[1] : tl;
    final br = cr.length > 2 ? cr[2] : tl;
    final bl = cr.length > 3 ? cr[3] : tr;
    return RRect.fromRectAndCorners(
      rect,
      topLeft: Radius.circular(math.max(0.0, tl)),
      topRight: Radius.circular(math.max(0.0, tr)),
      bottomRight: Radius.circular(math.max(0.0, br)),
      bottomLeft: Radius.circular(math.max(0.0, bl)),
    );
  }

  ui.Shader? _shaderFromGradient(List<double> gradient, Rect rect) {
    if (gradient.length < 15) return null; // 5 header + >=2 stops (5 each)
    final isRadial = gradient[0] > 0.5;
    final start = Offset(
      rect.left + gradient[1] * rect.width,
      rect.top + gradient[2] * rect.height,
    );
    final end = Offset(
      rect.left + gradient[3] * rect.width,
      rect.top + gradient[4] * rect.height,
    );
    final colors = <ui.Color>[];
    final stops = <double>[];
    for (var i = 5; i + 4 < gradient.length; i += 5) {
      stops.add(gradient[i].clamp(0.0, 1.0));
      colors.add(_rgbaToColor(gradient.sublist(i + 1, i + 5)));
    }
    if (colors.length < 2) return null;
    if (isRadial) {
      final radius = math.max(1.0, (end - start).distance);
      return ui.Gradient.radial(start, radius, colors, stops);
    }
    return ui.Gradient.linear(start, end, colors, stops);
  }

  void _paintShadow(Canvas canvas, Path shapePath, _PartLook look, double extrude) {
    final shadowOpacity = _lookDouble(look, 'shadowOpacity');
    if (shadowOpacity <= 0.001) return;
    final shadowRgba = _lookList(look, 'shadowColor');
    final radius = _lookDouble(look, 'shadowRadius');
    final ox = _lookDouble(look, 'shadowOffsetX');
    final oy = _lookDouble(look, 'shadowOffsetY') + extrude;
    final paint = Paint()
      ..color = _rgbaToColor(shadowRgba, shadowOpacity)
      ..style = PaintingStyle.fill;
    if (radius > 0.0) {
      paint.maskFilter = MaskFilter.blur(BlurStyle.normal, radius * 0.5);
    }
    canvas.save();
    canvas.translate(ox, oy);
    canvas.drawPath(shapePath, paint);
    canvas.restore();
  }

  void _paintRect(Canvas canvas, Rect rect, _PartLook look, double extrude) {
    final rrect = _rrectFromLook(rect, look);
    final basePath = Path()..addRRect(rrect);

    _paintShadow(canvas, basePath, look, extrude);

    // 2.5D Extrude side wall beneath the face
    if (extrude > 0.001) {
      final extrudeRgba = _lookList(look, 'extrudeFill');
      final fillRgba = _lookList(look, 'fill');
      final sideColor = (extrudeRgba.length >= 4 && extrudeRgba[3] > 0.0)
          ? _rgbaToColor(extrudeRgba)
          : (fillRgba.length >= 4 && fillRgba[3] > 0.0)
              ? _rgbaToColor(
                  AgimRgba.fromList(fillRgba)
                      .withAdjustments(brightness: -0.18)
                      .toList(),
                )
              : const ui.Color(0x00000000);
      if (sideColor != const ui.Color(0x00000000)) {
        final sideRect = Rect.fromLTWH(
          rect.left,
          rect.top,
          rect.width,
          rect.height + extrude,
        );
        final sideRRect = _rrectFromLook(sideRect, look);
        canvas.drawRRect(sideRRect, Paint()..color = sideColor);
      }
    }

    // Face fill or gradient
    final gradient = _lookList(look, 'gradient');
    final shader = _shaderFromGradient(gradient, rect);
    final fillRgba = _lookList(look, 'fill');
    if (shader != null) {
      canvas.drawRRect(rrect, Paint()..shader = shader);
    } else if (fillRgba.length >= 4 && fillRgba[3] > 0.001) {
      canvas.drawRRect(rrect, Paint()..color = _rgbaToColor(fillRgba));
    }

    // Stroke
    final strokeWidth = _lookDouble(look, 'strokeWidth');
    final strokeRgba = _lookList(look, 'stroke');
    if (strokeWidth > 0.0 && strokeRgba.length >= 4 && strokeRgba[3] > 0.001) {
      final inset = _strokeInset(look, strokeWidth);
      final strokeRect = rect.deflate(inset);
      final cr = _lookList(look, 'cornerRadius');
      final tl = math.max(0.0, (cr.isNotEmpty ? cr[0] : 0.0) - inset);
      final tr = math.max(0.0, (cr.length > 1 ? cr[1] : tl) - inset);
      final br = math.max(0.0, (cr.length > 2 ? cr[2] : tl) - inset);
      final bl = math.max(0.0, (cr.length > 3 ? cr[3] : tr) - inset);
      final strokeRRect = RRect.fromRectAndCorners(
        strokeRect,
        topLeft: Radius.circular(tl),
        topRight: Radius.circular(tr),
        bottomRight: Radius.circular(br),
        bottomLeft: Radius.circular(bl),
      );
      final strokePaint = Paint()
        ..color = _rgbaToColor(strokeRgba)
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth;
      final window = ComponentTrim.solidTrim(look);
      if (window.length < 1 || window.start > 0) {
        _paintTrimmedSolidStroke(canvas, rect, look, false, strokePaint);
      } else {
        canvas.drawRRect(strokeRRect, strokePaint);
      }
    }
  }

  void _paintEllipse(Canvas canvas, Rect rect, _PartLook look, double extrude) {
    final ovalPath = Path()..addOval(rect);
    _paintShadow(canvas, ovalPath, look, extrude);

    if (extrude > 0.001) {
      final extrudeRgba = _lookList(look, 'extrudeFill');
      final fillRgba = _lookList(look, 'fill');
      final sideColor = (extrudeRgba.length >= 4 && extrudeRgba[3] > 0.0)
          ? _rgbaToColor(extrudeRgba)
          : (fillRgba.length >= 4 && fillRgba[3] > 0.0)
              ? _rgbaToColor(
                  AgimRgba.fromList(fillRgba)
                      .withAdjustments(brightness: -0.18)
                      .toList(),
                )
              : const ui.Color(0x00000000);
      if (sideColor != const ui.Color(0x00000000)) {
        canvas.drawOval(rect.shift(Offset(0, extrude)), Paint()..color = sideColor);
        canvas.drawRect(
          Rect.fromLTWH(rect.left, rect.center.dy, rect.width, extrude),
          Paint()..color = sideColor,
        );
      }
    }

    final gradient = _lookList(look, 'gradient');
    final shader = _shaderFromGradient(gradient, rect);
    final fillRgba = _lookList(look, 'fill');
    if (shader != null) {
      canvas.drawOval(rect, Paint()..shader = shader);
    } else if (fillRgba.length >= 4 && fillRgba[3] > 0.001) {
      canvas.drawOval(rect, Paint()..color = _rgbaToColor(fillRgba));
    }

    final strokeWidth = _lookDouble(look, 'strokeWidth');
    final strokeRgba = _lookList(look, 'stroke');
    if (strokeWidth > 0.0 && strokeRgba.length >= 4 && strokeRgba[3] > 0.001) {
      final strokeRect = rect.deflate(_strokeInset(look, strokeWidth));
      final strokePaint = Paint()
        ..color = _rgbaToColor(strokeRgba)
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth;
      final window = ComponentTrim.solidTrim(look);
      if (window.length < 1 || window.start > 0) {
        _paintTrimmedSolidStroke(canvas, rect, look, true, strokePaint);
      } else {
        canvas.drawOval(strokeRect, strokePaint);
      }
    }
  }

  void _paintPath(Canvas canvas, Rect rect, _PartLook look) {
    final d = _resolvedPathData(look);
    if (d.isEmpty) return;
    final rawPath = _parseSvgPath(d);
    final vb = _lookList(look, 'viewBox');

    canvas.save();
    // Fitted into its box and centered, like `xMidYMid meet` (spec §3.1).
    var fit = 1.0;
    if (vb.length == 4 && vb[2] > 0.0 && vb[3] > 0.0) {
      fit = math.min(rect.width / vb[2], rect.height / vb[3]);
      if (fit <= 0.0 || !fit.isFinite) fit = 1.0;
      canvas.translate(
        rect.left + (rect.width - vb[2] * fit) / 2.0,
        rect.top + (rect.height - vb[3] * fit) / 2.0,
      );
      canvas.scale(fit, fit);
      canvas.translate(-vb[0], -vb[1]);
    }

    final gradient = _lookList(look, 'gradient');
    final shaderRect = (vb.length == 4 && vb[2] > 0.0 && vb[3] > 0.0)
        ? Rect.fromLTWH(vb[0], vb[1], vb[2], vb[3])
        : rect;
    final shader = _shaderFromGradient(gradient, shaderRect);
    final fillRgba = _lookList(look, 'fill');
    if (shader != null) {
      canvas.drawPath(rawPath, Paint()..shader = shader);
    } else if (fillRgba.length >= 4 && fillRgba[3] > 0.001) {
      canvas.drawPath(rawPath, Paint()..color = _rgbaToColor(fillRgba));
    }

    final strokeWidth = _lookDouble(look, 'strokeWidth');
    final strokeRgba = _lookList(look, 'stroke');
    if (strokeWidth > 0.0 && strokeRgba.length >= 4 && strokeRgba[3] > 0.001) {
      // strokeWidth is points on screen, whatever the view box's fit.
      final strokePaint = Paint()
        ..color = _rgbaToColor(strokeRgba)
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth / fit
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round;
      final pieces = ComponentTrim.pathTrimSegments(look);
      if (pieces.length == 1 && pieces.first.$1 <= 0.0 && pieces.first.$2 >= 1.0) {
        canvas.drawPath(rawPath, strokePaint);
      } else {
        for (final (start, end) in pieces) {
          canvas.drawPath(_trimPath(rawPath, start, end), strokePaint);
        }
      }
    }
    canvas.restore();
  }

  void _paintText(Canvas canvas, Rect rect, _PartLook look) {
    final text = look['text'] as String? ?? '';
    if (text.isEmpty) return;
    final styleToken = look['style'] as String? ?? '';
    final colorRgba = _lookList(look, 'color');
    final color = colorRgba.length >= 3
        ? _rgbaToColor(colorRgba)
        : const ui.Color(0xff000000);
    final alignStr = look['textAlign'] as String? ?? 'center';
    // Lines sit on the layout's leading or trailing edge; the paragraph's own direction comes from its text.
    final textAlign = switch (alignStr) {
      'start' => rtl ? TextAlign.right : TextAlign.left,
      'end' => rtl ? TextAlign.left : TextAlign.right,
      'left' => TextAlign.left,
      'right' => TextAlign.right,
      _ => TextAlign.center,
    };
    final paragraph = agimParagraphIsRtl(text, rtl) ? TextDirection.rtl : TextDirection.ltr;
    final maxLines = _lookDouble(look, 'maxLines').round();
    final minScale = _lookDouble(look, 'minScale', 1.0).clamp(0.1, 1.0);

    var scale = 1.0;
    if (minScale < 1.0 && rect.width > 0.0) {
      final full = TextPainter(
        text: TextSpan(
          text: text,
          style: _resolveTextStyle(styleToken, theme, color),
        ),
        textDirection: paragraph,
        maxLines: 1,
      )..layout();
      if (full.width > rect.width && full.width > 0.0) {
        scale = math.max(minScale, rect.width / full.width);
      }
    }

    final tp = TextPainter(
      text: TextSpan(
        text: text,
        style: _resolveTextStyle(styleToken, theme, color, scale: scale),
      ),
      textAlign: textAlign,
      textDirection: paragraph,
      maxLines: maxLines > 0 ? maxLines : (minScale < 1.0 ? 1 : null),
      ellipsis: maxLines > 0 ? '\u2026' : null,
    )..layout(minWidth: rect.width, maxWidth: math.max(rect.width, 0.0));

    final dy = (rect.height - tp.height) / 2.0;
    tp.paint(canvas, Offset(0.0, dy));
  }

  @override
  bool shouldRepaint(covariant _AgimComponentPainter oldDelegate) => true;
}

Path _trimPath(Path source, double startFraction, double endFraction) {
  final startF = startFraction.clamp(0.0, 1.0);
  final endF = endFraction.clamp(0.0, 1.0);
  if (endF <= startF) return Path();
  final out = Path();
  final metrics = source.computeMetrics().toList(growable: false);
  var totalLength = 0.0;
  for (final m in metrics) {
    totalLength += m.length;
  }
  final targetStart = totalLength * startF;
  final targetEnd = totalLength * endF;
  var cursor = 0.0;
  for (final m in metrics) {
    final segStart = cursor;
    final segEnd = cursor + m.length;
    if (segEnd > targetStart && segStart < targetEnd) {
      final localStart = math.max(0.0, targetStart - segStart);
      final localEnd = math.min(m.length, targetEnd - segStart);
      out.addPath(m.extractPath(localStart, localEnd), Offset.zero);
    }
    cursor = segEnd;
  }
  return out;
}

final RegExp _svgTokenPattern = RegExp(
  r'([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)',
);

/// Minimal SVG path `d` parser supporting M/m, L/l, H/h, V/v, C/c, S/s, Q/q, T/t, A/a, Z/z.
Path _parseSvgPath(String d) {
  final path = Path();
  final tokens = _svgTokenPattern
      .allMatches(d)
      .map((m) => m.group(0)!)
      .toList(growable: false);
  var index = 0;
  var cmd = '';
  var cx = 0.0;
  var cy = 0.0;
  var sx = 0.0;
  var sy = 0.0;
  double? lastCtrlX;
  double? lastCtrlY;
  String lastCmd = '';

  bool isCommand(String token) =>
      token.length == 1 && 'MmLlHhVvCcSsQqTtAaZz'.contains(token);

  double nextNum() {
    if (index >= tokens.length) return 0.0;
    return double.tryParse(tokens[index++]) ?? 0.0;
  }

  while (index < tokens.length) {
    if (isCommand(tokens[index])) {
      cmd = tokens[index++];
    } else if (cmd.isEmpty) {
      index += 1;
      continue;
    }

    switch (cmd) {
      case 'M':
      case 'm':
        final x = nextNum() + (cmd == 'm' ? cx : 0.0);
        final y = nextNum() + (cmd == 'm' ? cy : 0.0);
        path.moveTo(x, y);
        cx = sx = x;
        cy = sy = y;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
        cmd = cmd == 'M' ? 'L' : 'l';
      case 'L':
      case 'l':
        final x = nextNum() + (cmd == 'l' ? cx : 0.0);
        final y = nextNum() + (cmd == 'l' ? cy : 0.0);
        path.lineTo(x, y);
        cx = x;
        cy = y;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
      case 'H':
      case 'h':
        final x = nextNum() + (cmd == 'h' ? cx : 0.0);
        path.lineTo(x, cy);
        cx = x;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
      case 'V':
      case 'v':
        final y = nextNum() + (cmd == 'v' ? cy : 0.0);
        path.lineTo(cx, y);
        cy = y;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
      case 'C':
      case 'c':
        final rel = cmd == 'c';
        final x1 = nextNum() + (rel ? cx : 0.0);
        final y1 = nextNum() + (rel ? cy : 0.0);
        final x2 = nextNum() + (rel ? cx : 0.0);
        final y2 = nextNum() + (rel ? cy : 0.0);
        final x = nextNum() + (rel ? cx : 0.0);
        final y = nextNum() + (rel ? cy : 0.0);
        path.cubicTo(x1, y1, x2, y2, x, y);
        lastCtrlX = x2;
        lastCtrlY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
      case 'S':
      case 's':
        final rel = cmd == 's';
        final hasCubic = 'CcSs'.contains(lastCmd) && lastCtrlX != null;
        final x1 = hasCubic ? 2.0 * cx - lastCtrlX : cx;
        final y1 = hasCubic ? 2.0 * cy - lastCtrlY! : cy;
        final x2 = nextNum() + (rel ? cx : 0.0);
        final y2 = nextNum() + (rel ? cy : 0.0);
        final x = nextNum() + (rel ? cx : 0.0);
        final y = nextNum() + (rel ? cy : 0.0);
        path.cubicTo(x1, y1, x2, y2, x, y);
        lastCtrlX = x2;
        lastCtrlY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
      case 'Q':
      case 'q':
        final rel = cmd == 'q';
        final x1 = nextNum() + (rel ? cx : 0.0);
        final y1 = nextNum() + (rel ? cy : 0.0);
        final x = nextNum() + (rel ? cx : 0.0);
        final y = nextNum() + (rel ? cy : 0.0);
        path.quadraticBezierTo(x1, y1, x, y);
        lastCtrlX = x1;
        lastCtrlY = y1;
        cx = x;
        cy = y;
        lastCmd = cmd;
      case 'T':
      case 't':
        final rel = cmd == 't';
        final hasQuad = 'QqTt'.contains(lastCmd) && lastCtrlX != null;
        final x1 = hasQuad ? 2.0 * cx - lastCtrlX : cx;
        final y1 = hasQuad ? 2.0 * cy - lastCtrlY! : cy;
        final x = nextNum() + (rel ? cx : 0.0);
        final y = nextNum() + (rel ? cy : 0.0);
        path.quadraticBezierTo(x1, y1, x, y);
        lastCtrlX = x1;
        lastCtrlY = y1;
        cx = x;
        cy = y;
        lastCmd = cmd;
      case 'A':
      case 'a':
        final rel = cmd == 'a';
        final rx = nextNum();
        final ry = nextNum();
        final rot = nextNum();
        final largeArc = nextNum() != 0.0;
        final sweep = nextNum() != 0.0;
        final x = nextNum() + (rel ? cx : 0.0);
        final y = nextNum() + (rel ? cy : 0.0);
        path.arcToPoint(
          Offset(x, y),
          radius: Radius.elliptical(rx, ry),
          rotation: rot,
          largeArc: largeArc,
          clockwise: sweep,
        );
        cx = x;
        cy = y;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
      case 'Z':
      case 'z':
        path.close();
        cx = sx;
        cy = sy;
        lastCtrlX = lastCtrlY = null;
        lastCmd = cmd;
        cmd = '';
      default:
        index += 1;
    }
  }
  return path;
}
