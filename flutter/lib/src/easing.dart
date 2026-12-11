import 'dart:math' as math;

/// An error thrown when an easing specification string cannot be parsed.
class AgimEasingError implements Exception {
  final String message;

  const AgimEasingError(this.message);

  @override
  String toString() => 'AgimEasingError: $message';
}

/// An easing curve applied to a keyframe segment or component state transition.
class AgimEasing {
  final String name;
  final bool isHold;
  final double Function(double p, double segmentSeconds) _progress;

  const AgimEasing({
    required this.name,
    required this.isHold,
    required double Function(double p, double segmentSeconds) progress,
  }) : _progress = progress;

  /// Maps linear progress [p] (0 to 1) to eased progress, given [segmentSeconds].
  double progress(double p, double segmentSeconds) => _progress(p, segmentSeconds);
}

const Map<String, List<double>> _namedCubics = {
  'ease': [0.25, 0.1, 0.25, 1.0],
  'easeIn': [0.42, 0.0, 1.0, 1.0],
  'easeOut': [0.0, 0.0, 0.58, 1.0],
  'easeInOut': [0.42, 0.0, 0.58, 1.0],
  'quadIn': [1.0 / 3.0, 0.0, 2.0 / 3.0, 1.0 / 3.0],
  'quadOut': [1.0 / 3.0, 2.0 / 3.0, 2.0 / 3.0, 1.0],
};

/// Straight-line linear progress.
final AgimEasing linearEasing = AgimEasing(
  name: 'linear',
  isHold: false,
  progress: (p, _) => p,
);

/// Holds the segment's start value until the next keyframe.
final AgimEasing holdEasing = AgimEasing(
  name: 'hold',
  isHold: true,
  progress: (_, __) => 0.0,
);

/// A cubic Bézier timing curve from `(0, 0)` to `(1, 1)`, solved for `x` with
/// up to eight Newton-Raphson iterations followed by bisection to within `1e-7`.
AgimEasing cubicEasing(
  double x1,
  double y1,
  double x2,
  double y2, [
  String? name,
]) {
  final cx = 3.0 * x1;
  final bx = 3.0 * (x2 - x1) - cx;
  final ax = 1.0 - cx - bx;
  final cy = 3.0 * y1;
  final by = 3.0 * (y2 - y1) - cy;
  final ay = 1.0 - cy - by;

  double curveX(double t) => ((ax * t + bx) * t + cx) * t;
  double curveY(double t) => ((ay * t + by) * t + cy) * t;
  double slopeX(double t) => (3.0 * ax * t + 2.0 * bx) * t + cx;

  double solveX(double x) {
    var t = x;
    for (var step = 0; step < 8; step += 1) {
      final error = curveX(t) - x;
      if (error.abs() < 1e-7) return t;
      final slope = slopeX(t);
      if (slope.abs() < 1e-6) break;
      t -= error / slope;
    }
    var low = 0.0;
    var high = 1.0;
    t = x;
    while (low < high) {
      final value = curveX(t);
      if ((value - x).abs() < 1e-7) return t;
      if (x > value) {
        low = t;
      } else {
        high = t;
      }
      t = (high - low) / 2.0 + low;
      if (high - low < 1e-12) break;
    }
    return t;
  }

  return AgimEasing(
    name: name ?? 'cubic($x1,$y1,$x2,$y2)',
    isHold: false,
    progress: (p, _) => p <= 0.0
        ? 0.0
        : p >= 1.0
            ? 1.0
            : curveY(solveX(p)),
  );
}

/// UIKit-style damped spring whose envelope reaches ~1% (`e^-4.6`) at the
/// segment's end. [damping] is clamped to `[0.001, 0.999]`; [velocity] is in
/// segment lengths per second. Lands on exactly `1` at `p >= 1`.
AgimEasing springEasing(double damping, [double velocity = 0.0]) {
  final zeta = math.min(math.max(damping, 0.001), 0.999);
  return AgimEasing(
    name: 'spring($damping,$velocity)',
    isHold: false,
    progress: (p, segmentSeconds) {
      if (p <= 0.0) return 0.0;
      if (p >= 1.0 || segmentSeconds <= 0.0) return 1.0;
      final omega = 4.6 / (zeta * segmentSeconds);
      final omegaD = omega * math.sqrt(1.0 - zeta * zeta);
      final t = p * segmentSeconds;
      final envelope = math.exp(-zeta * omega * t);
      return 1.0 -
          envelope *
              (math.cos(omegaD * t) +
                  ((zeta * omega - velocity) / omegaD) * math.sin(omegaD * t));
    },
  );
}

AgimEasing _springWithVelocity(
  double response,
  double dampingFraction,
  double velocity,
  String name,
) {
  final omega = (2.0 * math.pi) / response;
  final zeta = dampingFraction;

  double solve(double t) {
    if (zeta < 1.0) {
      final omegaD = omega * math.sqrt(1.0 - zeta * zeta);
      final envelope = math.exp(-zeta * omega * t);
      return 1.0 -
          envelope *
              (math.cos(omegaD * t) +
                  ((zeta * omega - velocity) / omegaD) * math.sin(omegaD * t));
    }
    if (zeta == 1.0) {
      return 1.0 - math.exp(-omega * t) * (1.0 + (omega - velocity) * t);
    }
    final omegaD = omega * math.sqrt(zeta * zeta - 1.0);
    final r1 = -zeta * omega + omegaD;
    final r2 = -zeta * omega - omegaD;
    final c1 = (r2 + velocity) / (r2 - r1);
    final c2 = 1.0 - c1;
    return 1.0 - (c1 * math.exp(r1 * t) + c2 * math.exp(r2 * t));
  }

  return AgimEasing(
    name: name,
    isHold: false,
    progress: (p, segmentSeconds) {
      if (p <= 0.0) return 0.0;
      if (p >= 1.0) return 1.0;
      return solve(p * segmentSeconds);
    },
  );
}

/// SwiftUI-style real-time spring with natural period [response] (seconds) and
/// damping ratio [dampingFraction]. Supports underdamped, critically damped,
/// and overdamped regimes. Lands on exactly `1` at `p >= 1`.
AgimEasing springResponseEasing(double response, double dampingFraction) {
  return _springWithVelocity(
    response,
    dampingFraction,
    0.0,
    'springResponse($response,$dampingFraction)',
  );
}

/// SwiftUI iOS 17+ perceptual spring with [duration] (seconds > 0), [bounce]
/// in `[-1, 1)`, and optional initial [velocity] in segment lengths/sec.
AgimEasing springBounceEasing(
  double duration,
  double bounce, [
  double velocity = 0.0,
]) {
  final label = velocity == 0.0
      ? 'springBounce($duration,$bounce)'
      : 'springBounce($duration,$bounce,$velocity)';
  return _springWithVelocity(duration, 1.0 - bounce, velocity, label);
}

/// Discrete stepped easing ("on twos/fours" cadence): quantizes progress into
/// [count] uniform steps. [jumpStart] false matches CSS `steps(count, end)`.
AgimEasing stepsEasing(int count, [bool jumpStart = false]) {
  return AgimEasing(
    name: jumpStart ? 'steps($count,start)' : 'steps($count)',
    isHold: false,
    progress: (p, _) {
      if (p <= 0.0) return 0.0;
      if (p >= 1.0) return 1.0;
      final bucket = (p * count).floorToDouble();
      return jumpStart ? math.min(1.0, (bucket + 1.0) / count) : bucket / count;
    },
  );
}

List<double> _parseArguments(String text, String source) {
  if (text.trim().isEmpty) return const <double>[];
  return text.split(',').map((part) {
    final trimmed = part.trim();
    final value = double.tryParse(trimmed);
    if (trimmed.isEmpty || value == null || !value.isFinite) {
      throw AgimEasingError('"$source" has a bad argument "$trimmed"');
    }
    return value;
  }).toList(growable: false);
}

void _requireCount(List<double> args, List<int> allowed, String source) {
  if (!allowed.contains(args.length)) {
    throw AgimEasingError(
      '"$source" needs ${allowed.join(" or ")} argument(s), got ${args.length}',
    );
  }
}

final RegExp _callPattern = RegExp(r'^([A-Za-z]+)\((.*)\)$');

/// Parses an easing specification string such as `linear`, `hold`, `easeOut`,
/// `cubic(.55,0,.9,.6)`, `spring(0.68, 0.4)`, or `springResponse(0.55, 0.72)`.
AgimEasing parseEasing(String? source) {
  if (source == null || source == 'linear') return linearEasing;
  if (source == 'hold') return holdEasing;
  final named = _namedCubics[source];
  if (named != null) {
    return cubicEasing(named[0], named[1], named[2], named[3], source);
  }
  final compact = source.replaceAll(RegExp(r'\s+'), '');
  final match = _callPattern.firstMatch(compact);
  if (match == null) {
    throw AgimEasingError('Unknown easing "$source"');
  }
  final fn = match.group(1)!;
  final body = match.group(2)!;
  if (fn == 'steps') {
    final rawParts = body.trim().isEmpty
        ? const <String>[]
        : body.split(',').map((part) => part.trim()).toList(growable: false);
    if (rawParts.length < 1 || rawParts.length > 2) {
      throw AgimEasingError(
        '"$source" needs 1 or 2 argument(s), got ${rawParts.length}',
      );
    }
    final countDouble = double.tryParse(rawParts[0]);
    if (countDouble == null ||
        !countDouble.isFinite ||
        countDouble < 1.0 ||
        countDouble.floorToDouble() != countDouble) {
      throw AgimEasingError('"$source": step count must be a positive integer');
    }
    var jumpStart = false;
    if (rawParts.length == 2) {
      final pos = rawParts[1].replaceAll(RegExp('^["\']|["\']\$'), '');
      if (pos == 'start') {
        jumpStart = true;
      } else if (pos != 'end') {
        throw AgimEasingError(
          '"$source": step position must be "start" or "end"',
        );
      }
    }
    return stepsEasing(countDouble.toInt(), jumpStart);
  }
  final args = _parseArguments(body, source);
  switch (fn) {
    case 'cubic':
      _requireCount(args, const [4], source);
      final x1 = args[0];
      final y1 = args[1];
      final x2 = args[2];
      final y2 = args[3];
      if (x1 < 0.0 || x1 > 1.0 || x2 < 0.0 || x2 > 1.0) {
        throw AgimEasingError('"$source": x1 and x2 must be between 0 and 1');
      }
      return cubicEasing(x1, y1, x2, y2, source);
    case 'spring':
      _requireCount(args, const [1, 2], source);
      if (args[0] <= 0.0) {
        throw AgimEasingError('"$source": damping must be above 0');
      }
      return springEasing(args[0], args.length > 1 ? args[1] : 0.0);
    case 'springResponse':
      _requireCount(args, const [2], source);
      if (args[0] <= 0.0 || args[1] <= 0.0) {
        throw AgimEasingError(
          '"$source": response and dampingFraction must be above 0',
        );
      }
      return springResponseEasing(args[0], args[1]);
    case 'springBounce':
      _requireCount(args, const [2, 3], source);
      if (args[0] <= 0.0) {
        throw AgimEasingError('"$source": duration must be above 0');
      }
      if (args[1] < -1.0 || args[1] >= 1.0) {
        throw AgimEasingError('"$source": bounce must be in [-1, 1)');
      }
      return springBounceEasing(
        args[0],
        args[1],
        args.length > 2 ? args[2] : 0.0,
      );
    default:
      throw AgimEasingError('Unknown easing "$fn"');
  }
}
