import 'dart:math' as math;

/// Perceptual color interpolation (RFC-11, spec format §5.1): a line-for-line
/// port of `web/src/color-space.ts`. Colors are straight-alpha sRGB
/// `[r, g, b, a]` in 0…1. `fixtures/color/color.expected.json` checks it.
class ColorSpaces {
  ColorSpaces._();

  static const List<String> spaces = ['srgb', 'linearSrgb', 'oklab', 'oklch'];
  static const List<String> hueModes = ['shorter', 'longer'];

  /// Chroma under which an OKLCH color has no meaningful hue.
  static const double achromatic = 1e-4;

  /// Steps `gamutMapOklch` halves the chroma interval in.
  static const int gamutSteps = 20;
  static const double _gamutEpsilon = 1e-6;

  static bool isColorSpace(Object? value) => value is String && spaces.contains(value);
  static bool isHueMode(Object? value) => value is String && hueModes.contains(value);

  static double _cbrt(double x) => x < 0 ? -math.pow(-x, 1 / 3).toDouble() : math.pow(x, 1 / 3).toDouble();

  static double srgbToLinear(double value) {
    final magnitude = value.abs();
    final linear = magnitude <= 0.04045
        ? magnitude / 12.92
        : math.pow((magnitude + 0.055) / 1.055, 2.4).toDouble();
    return value < 0 ? -linear : linear;
  }

  static double linearToSrgb(double value) {
    final magnitude = value.abs();
    final encoded = magnitude <= 0.0031308
        ? magnitude * 12.92
        : 1.055 * math.pow(magnitude, 1 / 2.4).toDouble() - 0.055;
    return value < 0 ? -encoded : encoded;
  }

  static List<double> linearSrgbToOklab(double r, double g, double b) {
    final l = _cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    final m = _cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    final s = _cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  static List<double> oklabToLinearSrgb(double lightness, double a, double b) {
    final l = lightness + 0.3963377774 * a + 0.2158037573 * b;
    final m = lightness - 0.1055613458 * a - 0.0638541728 * b;
    final s = lightness - 0.0894841775 * a - 1.291485548 * b;
    final l3 = l * l * l;
    final m3 = m * m * m;
    final s3 = s * s * s;
    return [
      4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
      -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
      -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
    ];
  }

  static List<double> srgbToOklab(double r, double g, double b) =>
      linearSrgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));

  static List<double> oklabToSrgb(double lightness, double a, double b) {
    final rgb = oklabToLinearSrgb(lightness, a, b);
    return [linearToSrgb(rgb[0]), linearToSrgb(rgb[1]), linearToSrgb(rgb[2])];
  }

  /// OKLab to OKLCH `[L, C, h]`, h in degrees 0…360 (0 when achromatic).
  static List<double> oklabToOklch(double lightness, double a, double b) {
    final c = math.sqrt(a * a + b * b);
    if (c < achromatic) return [lightness, c, 0];
    var h = math.atan2(b, a) * 180 / math.pi;
    if (h < 0) h += 360;
    return [lightness, c, h];
  }

  static List<double> oklchToOklab(double lightness, double c, double h) {
    final radians = h * math.pi / 180;
    return [lightness, c * math.cos(radians), c * math.sin(radians)];
  }

  /// A hue mix from [h0] to [h1] at [t] the `shorter` or `longer` way round.
  static double mixHue(double h0, double h1, double t, String mode) {
    var delta = h1 - h0;
    if (mode == 'shorter') {
      if (delta > 180) {
        delta -= 360;
      } else if (delta < -180) {
        delta += 360;
      }
    } else if (delta > 0 && delta < 180) {
      delta -= 360;
    } else if (delta > -180 && delta <= 0) {
      delta += 360;
    }
    final h = h0 + delta * t;
    return ((h % 360) + 360) % 360;
  }

  static bool _inSrgbGamut(List<double> rgb) =>
      rgb.every((v) => v >= -_gamutEpsilon && v <= 1 + _gamutEpsilon);

  /// An OKLCH color as sRGB, brought into the sRGB gamut keeping lightness and
  /// hue (largest chroma that fits, by bisection), then clipped.
  static List<double> gamutMapOklch(double lightness, double c, double h) {
    List<double> toSrgb(double chroma) {
      final lab = oklchToOklab(lightness, chroma, h);
      return oklabToSrgb(lab[0], lab[1], lab[2]);
    }

    var rgb = toSrgb(c);
    if (!_inSrgbGamut(rgb)) {
      var low = 0.0;
      var high = c;
      for (var step = 0; step < gamutSteps; step++) {
        final middle = (low + high) / 2;
        if (_inSrgbGamut(toSrgb(middle))) {
          low = middle;
        } else {
          high = middle;
        }
      }
      rgb = toSrgb(low);
    }
    return rgb.map((v) => math.min(1.0, math.max(0.0, v))).toList();
  }

  static double _at(List<double> color, int index) =>
      index < color.length ? color[index] : (index == 3 ? 1.0 : 0.0);

  /// Mixes two straight-alpha sRGB colors at [t] (which may run past 0…1) in
  /// [space]. `srgb` is the plain per-component mix every file used before.
  static List<double> mixColor(
    List<double> from,
    List<double> to,
    double t, [
    String space = 'srgb',
    String hueMode = 'shorter',
  ]) {
    final a0 = _at(from, 3);
    final a1 = _at(to, 3);
    if (space != 'srgb' &&
        _at(from, 0) == _at(to, 0) &&
        _at(from, 1) == _at(to, 1) &&
        _at(from, 2) == _at(to, 2) &&
        a0 == a1) {
      return [_at(from, 0), _at(from, 1), _at(from, 2), a0];
    }
    if (space != 'srgb' && t == 0) return [_at(from, 0), _at(from, 1), _at(from, 2), a0];
    if (space != 'srgb' && t == 1) return [_at(to, 0), _at(to, 1), _at(to, 2), a1];
    if (space == 'srgb') {
      return List<double>.generate(4, (i) => _at(from, i) + (_at(to, i) - _at(from, i)) * t);
    }
    final alpha = a0 + (a1 - a0) * t;
    double unpremultiply(double value) => alpha.abs() < 1e-9 ? value : value / alpha;
    if (space == 'linearSrgb') {
      final out = List<double>.generate(3, (i) {
        final p = srgbToLinear(_at(from, i)) * a0;
        final q = srgbToLinear(_at(to, i)) * a1;
        return linearToSrgb(unpremultiply(p + (q - p) * t));
      });
      return [...out, alpha];
    }
    final lab0 = srgbToOklab(_at(from, 0), _at(from, 1), _at(from, 2));
    final lab1 = srgbToOklab(_at(to, 0), _at(to, 1), _at(to, 2));
    if (space == 'oklab') {
      final mixed = List<double>.generate(
        3,
        (i) => unpremultiply(lab0[i] * a0 + (lab1[i] * a1 - lab0[i] * a0) * t),
      );
      final lch = oklabToOklch(mixed[0], mixed[1], mixed[2]);
      return [...gamutMapOklch(lch[0], lch[1], lch[2]), alpha];
    }
    final lch0 = oklabToOklch(lab0[0], lab0[1], lab0[2]);
    final lch1 = oklabToOklch(lab1[0], lab1[1], lab1[2]);
    var h0 = lch0[2];
    var h1 = lch1[2];
    if (lch0[1] < achromatic) h0 = h1;
    if (lch1[1] < achromatic) h1 = h0;
    final l = unpremultiply(lch0[0] * a0 + (lch1[0] * a1 - lch0[0] * a0) * t);
    final c = unpremultiply(lch0[1] * a0 + (lch1[1] * a1 - lch0[1] * a0) * t);
    final h = mixHue(h0, h1, t, hueMode);
    return [...gamutMapOklch(l, math.max(0.0, c), h), alpha];
  }
}
