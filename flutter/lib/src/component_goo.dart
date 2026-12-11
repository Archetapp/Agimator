import 'dart:math' as math;
import 'dart:typed_data';

/// One blended shape (spec components §3.10): its laid-out frame in the container,
/// its corner radius and its look's transform. Ported from `web/src/component-goo.ts`.
class GooShape {
  final bool oval;

  /// `[x, y, width, height]` in the container's coordinates.
  final List<double> frame;
  final double cornerRadius;
  final double translateX;
  final double translateY;
  final double rotate;

  /// `scale × scaleX`.
  final double scaleX;

  /// `scale × scaleY`.
  final double scaleY;
  final double anchorX;
  final double anchorY;

  const GooShape({
    required this.oval,
    required this.frame,
    this.cornerRadius = 0,
    this.translateX = 0,
    this.translateY = 0,
    this.rotate = 0,
    this.scaleX = 1,
    this.scaleY = 1,
    this.anchorX = 0.5,
    this.anchorY = 0.5,
  });

  factory GooShape.fromJson(Map<String, Object?> json) {
    double n(String key, double fallback) => (json[key] as num?)?.toDouble() ?? fallback;
    return GooShape(
      oval: json['oval'] == true,
      frame: (json['frame'] as List).map((v) => (v as num).toDouble()).toList(),
      cornerRadius: n('cornerRadius', 0),
      translateX: n('translateX', 0),
      translateY: n('translateY', 0),
      rotate: n('rotate', 0),
      scaleX: n('scaleX', 1),
      scaleY: n('scaleY', 1),
      anchorX: n('anchorX', 0.5),
      anchorY: n('anchorY', 0.5),
    );
  }

  /// A goo shape from a part's type, laid-out frame and look.
  factory GooShape.fromLook(String type, List<double> frame, Map<String, Object?> look) {
    double n(String key, double fallback) {
      final v = look[key];
      return v is num ? v.toDouble() : fallback;
    }

    final corners = look['cornerRadius'];
    var radius = 0.0;
    if (type != 'ellipse' && corners is List) {
      for (final c in corners) {
        if (c is num && c > radius) radius = c.toDouble();
      }
    }
    final scale = n('scale', 1);
    return GooShape(
      oval: type == 'ellipse',
      frame: frame,
      cornerRadius: radius,
      translateX: n('translateX', 0),
      translateY: n('translateY', 0),
      rotate: n('rotate', 0),
      scaleX: scale * n('scaleX', 1),
      scaleY: scale * n('scaleY', 1),
      anchorX: n('anchorX', 0.5),
      anchorY: n('anchorY', 0.5),
    );
  }
}

/// Liquid goo (spec components §3.10): childless rect and ellipse children merged with a
/// polynomial smooth minimum, traced with the same marching-squares grid as every runtime.
class ComponentGoo {
  ComponentGoo._();

  /// The finest grid cell, in points.
  static const double minCell = 1;

  /// The most cells along the grid's longer side.
  static const double maxCells = 128;

  static const double _far = 1e9;

  /// `sqrt(x² + y²)`, not `hypot`: correctly rounded everywhere, so fields agree bit for bit.
  static double _length(double x, double y) => math.sqrt(x * x + y * y);

  /// Polynomial smooth minimum (Quilez).
  static double smoothMin(double a, double b, double k) {
    if (k <= 0) return math.min(a, b);
    final h = math.max(k - (a - b).abs(), 0.0) / k;
    return math.min(a, b) - h * h * k * 0.25;
  }

  /// Signed distance from `(x, y)` to one shape: negative inside.
  static double shapeDistance(GooShape shape, double x, double y) {
    final fx = shape.frame[0], fy = shape.frame[1], fw = shape.frame[2], fh = shape.frame[3];
    if (fw <= 0 || fh <= 0) return _far;
    final sx = shape.scaleX;
    final sy = shape.scaleY;
    if (sx.abs() < 1e-6 || sy.abs() < 1e-6) return _far;
    final ox = fx + shape.anchorX * fw;
    final oy = fy + shape.anchorY * fh;
    final qx = x - ox - shape.translateX;
    final qy = y - oy - shape.translateY;
    final cos = math.cos(shape.rotate);
    final sin = math.sin(shape.rotate);
    final rx = (cos * qx + sin * qy) / sx;
    final ry = (-sin * qx + cos * qy) / sy;
    final px = rx + ox - (fx + fw / 2);
    final py = ry + oy - (fy + fh / 2);
    final hx = fw / 2;
    final hy = fh / 2;
    double d;
    if (shape.oval) {
      if ((hx - hy).abs() < 1e-9) {
        d = _length(px, py) - hx;
      } else {
        final k0 = _length(px / hx, py / hy);
        final k1 = _length(px / (hx * hx), py / (hy * hy));
        d = k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -math.min(hx, hy);
      }
    } else {
      final r = math.min(shape.cornerRadius, math.min(hx, hy));
      final ax = px.abs() - hx + r;
      final ay = py.abs() - hy + r;
      d = _length(math.max(ax, 0.0), math.max(ay, 0.0)) + math.min(math.max(ax, ay), 0.0) - r;
    }
    return d * math.min(sx.abs(), sy.abs());
  }

  /// The merged field at `(x, y)`: every shape's distance folded left to right with [smoothMin].
  static double field(List<GooShape> shapes, double blendRadius, double x, double y) {
    var value = _far;
    for (var i = 0; i < shapes.length; i++) {
      final d = shapeDistance(shapes[i], x, y);
      value = i == 0 ? d : smoothMin(value, d, blendRadius);
    }
    return value;
  }

  static List<double>? _bounds(List<GooShape> shapes) {
    var minX = double.infinity, minY = double.infinity;
    var maxX = double.negativeInfinity, maxY = double.negativeInfinity;
    for (final shape in shapes) {
      final fx = shape.frame[0], fy = shape.frame[1], fw = shape.frame[2], fh = shape.frame[3];
      if (fw <= 0 || fh <= 0 || shape.scaleX.abs() < 1e-6 || shape.scaleY.abs() < 1e-6) continue;
      final ox = fx + shape.anchorX * fw;
      final oy = fy + shape.anchorY * fh;
      final cos = math.cos(shape.rotate);
      final sin = math.sin(shape.rotate);
      for (final c in [
        [fx, fy],
        [fx + fw, fy],
        [fx + fw, fy + fh],
        [fx, fy + fh],
      ]) {
        final lx = (c[0] - ox) * shape.scaleX;
        final ly = (c[1] - oy) * shape.scaleY;
        final wx = ox + shape.translateX + cos * lx - sin * ly;
        final wy = oy + shape.translateY + sin * lx + cos * ly;
        minX = math.min(minX, wx);
        minY = math.min(minY, wy);
        maxX = math.max(maxX, wx);
        maxY = math.max(maxY, wy);
      }
    }
    return minX <= maxX && minY <= maxY ? [minX, minY, maxX, maxY] : null;
  }

  static const Map<int, List<List<int>>> _segments = {
    1: [[2, 3]], 2: [[1, 2]], 3: [[1, 3]], 4: [[0, 1]], 6: [[0, 2]], 7: [[0, 3]], 8: [[0, 3]],
    9: [[0, 2]], 11: [[0, 1]], 12: [[1, 3]], 13: [[1, 2]], 14: [[2, 3]],
  };

  /// The merged silhouette's outline as closed loops `[x0, y0, x1, y1, …]` (see `gooContours` in the web reference).
  static List<List<double>> contours(List<GooShape> shapes, double blendRadius) {
    final bounds = _bounds(shapes);
    if (bounds == null) return const [];
    final k = math.max(0.0, blendRadius);
    final longer = math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    final cell = math.max(minCell, longer / maxCells);
    final pad = k / 4 + cell * 2;
    final x0 = bounds[0] - pad;
    final y0 = bounds[1] - pad;
    final nx = ((bounds[2] + pad - x0) / cell).ceil() + 1;
    final ny = ((bounds[3] + pad - y0) / cell).ceil() + 1;
    final values = Float64List(nx * ny);
    for (var j = 0; j < ny; j++) {
      for (var i = 0; i < nx; i++) {
        values[j * nx + i] = field(shapes, k, x0 + i * cell, y0 + j * cell);
      }
    }
    double value(int i, int j) => values[j * nx + i];
    int edgeId(int i, int j, int edge) {
      if (edge == 0) return 2 * (j * nx + i);
      if (edge == 2) return 2 * ((j + 1) * nx + i);
      if (edge == 3) return 2 * (j * nx + i) + 1;
      return 2 * (j * nx + i + 1) + 1;
    }

    final points = <int, List<double>>{};
    List<double> point(int id) {
      final cached = points[id];
      if (cached != null) return cached;
      final node = id >> 1;
      final i = node % nx;
      final j = node ~/ nx;
      final vertical = (id & 1) == 1;
      final v0 = value(i, j);
      final v1 = vertical ? value(i, j + 1) : value(i + 1, j);
      final t = v0 == v1 ? 0.5 : v0 / (v0 - v1);
      final p = vertical ? [x0 + i * cell, y0 + (j + t) * cell] : [x0 + (i + t) * cell, y0 + j * cell];
      points[id] = p;
      return p;
    }

    final segments = <List<int>>[];
    for (var j = 0; j < ny - 1; j++) {
      for (var i = 0; i < nx - 1; i++) {
        final a = value(i, j);
        final b = value(i + 1, j);
        final c = value(i + 1, j + 1);
        final d = value(i, j + 1);
        final index = (a < 0 ? 8 : 0) | (b < 0 ? 4 : 0) | (c < 0 ? 2 : 0) | (d < 0 ? 1 : 0);
        List<List<int>> pairs;
        if (index == 5 || index == 10) {
          final centerInside = (a + b + c + d) / 4 < 0;
          final joinsAC = index == 10 ? centerInside : !centerInside;
          pairs = joinsAC
              ? const [[0, 1], [2, 3]]
              : const [[0, 3], [1, 2]];
        } else {
          pairs = _segments[index] ?? const [];
        }
        for (final pair in pairs) {
          segments.add([edgeId(i, j, pair[0]), edgeId(i, j, pair[1])]);
        }
      }
    }
    final byEdge = <int, List<int>>{};
    for (var index = 0; index < segments.length; index++) {
      for (final edge in segments[index]) {
        (byEdge[edge] ??= <int>[]).add(index);
      }
    }
    final visited = Uint8List(segments.length);
    final loops = <List<double>>[];
    for (var start = 0; start < segments.length; start++) {
      if (visited[start] != 0) continue;
      final loop = <double>[];
      final first = segments[start][0];
      var current = start;
      var edge = segments[start][1];
      loop.addAll(point(first));
      visited[current] = 1;
      while (edge != first) {
        loop.addAll(point(edge));
        int? next;
        for (final candidate in byEdge[edge] ?? const <int>[]) {
          if (candidate != current && visited[candidate] == 0) {
            next = candidate;
            break;
          }
        }
        if (next == null) break;
        visited[next] = 1;
        final pair = segments[next];
        edge = pair[0] == edge ? pair[1] : pair[0];
        current = next;
      }
      if (loop.length >= 6) loops.add(loop);
    }
    return loops;
  }
}
