import 'dart:math' as math;

/// HDR tone mapping for 3D scenes (RFC-11, spec format §8.12): a line-for-line
/// port of `web/src/tone-mapping.ts`. Inputs are linear scene-referred RGB;
/// outputs are linear display RGB in 0…headroom.
class ToneMapping {
  ToneMapping._();

  static const List<String> mappings = ['pbrNeutral', 'agx', 'aces2', 'none'];

  static bool isToneMapping(Object? value) => value is String && mappings.contains(value);

  static double _log2(double x) => math.log(x) / math.ln2;
  static double _clamp(double v, double lo, double hi) => math.min(hi, math.max(lo, v));

  /// Khronos PBR Neutral, with its white raised to [headroom] on HDR displays.
  static List<double> pbrNeutral(double r, double g, double b, [double headroom = 1]) {
    const startCompression = 0.8 - 0.04;
    const desaturation = 0.15;
    final x = math.min(r, math.min(g, b));
    final offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    var cr = r - offset;
    var cg = g - offset;
    var cb = b - offset;
    final peak = math.max(cr, math.max(cg, cb));
    final white = math.max(1.0, headroom);
    final start = startCompression * white;
    if (peak < start) return [cr, cg, cb];
    final d = white - start;
    final newPeak = white - (d * d) / (peak + d - start);
    final scale = newPeak / peak;
    cr *= scale;
    cg *= scale;
    cb *= scale;
    final blend = 1 - 1 / (desaturation * (peak - newPeak) + 1);
    return [
      cr * (1 - blend) + newPeak * blend,
      cg * (1 - blend) + newPeak * blend,
      cb * (1 - blend) + newPeak * blend,
    ];
  }

  static const List<List<double>> _srgbToRec2020 = [
    [0.6274, 0.0691, 0.0164],
    [0.3293, 0.9195, 0.088],
    [0.0433, 0.0113, 0.8956],
  ];
  static const List<List<double>> _rec2020ToSrgb = [
    [1.6605, -0.1246, -0.0182],
    [-0.5876, 1.1329, -0.1006],
    [-0.0728, -0.0083, 1.1187],
  ];
  static const List<List<double>> _agxInset = [
    [0.856627153315983, 0.137318972929847, 0.11189821299995],
    [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
    [0.0482516061458583, 0.101439036467562, 0.811302368396859],
  ];
  static const List<List<double>> _agxOutset = [
    [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
    [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
    [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
  ];
  static const double _agxMinEv = -12.47393;
  static const double _agxMaxEv = 4.026069;

  static List<double> _mulColumns(List<List<double>> m, double r, double g, double b) => [
        m[0][0] * r + m[1][0] * g + m[2][0] * b,
        m[0][1] * r + m[1][1] * g + m[2][1] * b,
        m[0][2] * r + m[1][2] * g + m[2][2] * b,
      ];

  static double _agxContrast(double x) {
    final x2 = x * x;
    final x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  }

  /// AgX base (Blender/Three.js), SDR only: output 0…1.
  static List<double> agx(double r, double g, double b) {
    final wide = _mulColumns(_srgbToRec2020, r, g, b);
    final inset = _mulColumns(_agxInset, wide[0], wide[1], wide[2]);
    final curved = inset.map((value) {
      final ev = _log2(math.max(value, 1e-10));
      return _agxContrast(_clamp((ev - _agxMinEv) / (_agxMaxEv - _agxMinEv), 0, 1));
    }).toList();
    final outset = _mulColumns(_agxOutset, curved[0], curved[1], curved[2])
        .map((value) => math.pow(math.max(0.0, value), 2.2).toDouble())
        .toList();
    return _mulColumns(_rec2020ToSrgb, outset[0], outset[1], outset[2]).map((value) => _clamp(value, 0, 1)).toList();
  }

  /// The ACES 2.0 tonescale (Daniele curve) for a display peaking at
  /// `100 · headroom` nits, in units where 1 is 100 nits.
  static double aces2Tonescale(double x, [double headroom = 1]) {
    final peak = 100 * math.max(1.0, headroom);
    const nr = 100.0;
    const g = 1.15;
    const c = 0.18;
    const cd = 10.013;
    const wg = 0.14;
    const t1 = 0.04;
    final rHit = 128 + (896 - 128) * (math.log(peak / nr) / math.log(10000 / 100));
    final m0 = peak / nr;
    final m1 = 0.5 * (m0 + math.sqrt(m0 * (m0 + 4 * t1)));
    final u = math.pow(rHit / m1 / (rHit / m1 + 1), g).toDouble();
    final m = m1 / u;
    final wi = _log2(peak / 100);
    final ct = (cd / nr) * (1 + wi * wg);
    final gip = 0.5 * (ct + math.sqrt(ct * (ct + 4 * t1)));
    final ratio = math.pow(gip / m, 1 / g).toDouble();
    final gipp2 = -(m1 * ratio) / (ratio - 1);
    final w2 = c / gipp2;
    final s2 = w2 * m1;
    final u2 = math.pow(rHit / m1 / (rHit / m1 + w2), g).toDouble();
    final m2 = m1 / u2;
    final xs = math.max(0.0, x);
    final f = m2 * math.pow(xs / (xs + s2), g).toDouble();
    return math.max(0.0, (f * f) / (f + t1));
  }

  /// ACES 2.0 tonescale on luminance, hue kept, with highlights pulled
  /// toward the mapped luminance until they fit under the peak.
  static List<double> aces2(double r, double g, double b, [double headroom = 1]) {
    final peak = math.max(1.0, headroom);
    final cr = math.max(0.0, r);
    final cg = math.max(0.0, g);
    final cb = math.max(0.0, b);
    final y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
    if (y <= 0) return [0, 0, 0];
    final yt = math.min(peak, aces2Tonescale(y, headroom));
    final scale = yt / y;
    var out = [cr * scale, cg * scale, cb * scale];
    final top = math.max(out[0], math.max(out[1], out[2]));
    if (top > peak && top > yt) {
      final t = (top - peak) / (top - yt);
      out = out.map((value) => value + (yt - value) * t).toList();
    }
    return out.map((value) => _clamp(value, 0, peak)).toList();
  }

  /// Tone maps linear [r], [g], [b] with [mapping] for a display whose white
  /// is [headroom] (1 on SDR).
  static List<double> toneMap(String mapping, double r, double g, double b, [double headroom = 1]) {
    final white = math.max(1.0, headroom);
    if (mapping == 'pbrNeutral') {
      return pbrNeutral(math.max(0.0, r), math.max(0.0, g), math.max(0.0, b), white)
          .map((value) => _clamp(value, 0, white))
          .toList();
    }
    if (mapping == 'agx') return agx(r, g, b);
    if (mapping == 'aces2') return aces2(r, g, b, white);
    return [r, g, b].map((value) => _clamp(value, 0, white)).toList();
  }

  /// A ±1/255 blue-noise offset (two interleaved-gradient-noise taps) for
  /// pixel ([x], [y]), added before 8-bit quantization to hide banding.
  static double ditherOffset(double x, double y) {
    double ign(double px, double py) {
      final v = 52.9829189 * (0.06711056 * px + 0.00583715 * py).remainder(1);
      return v - v.floorToDouble();
    }

    return (ign(x, y) + ign(x + 5.588238, y + 5.588238) - 1) / 255;
  }
}
