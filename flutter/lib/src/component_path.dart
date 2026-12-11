import 'dart:math' as math;

/// One absolute cubic Bézier segment from the previous point to `(x, y)` (spec §3.9).
class AgimCubicSegment {
  final double x1;
  final double y1;
  final double x2;
  final double y2;
  final double x;
  final double y;

  const AgimCubicSegment(this.x1, this.y1, this.x2, this.y2, this.x, this.y);
}

/// One normalized subpath consisting solely of cubic Bézier segments (spec §3.9).
class AgimCubicSubpath {
  final double startX;
  final double startY;
  final List<AgimCubicSegment> segments;
  final bool closed;

  const AgimCubicSubpath(this.startX, this.startY, this.segments, this.closed);
}

const String _commandChars = 'MmLlHhVvCcSsQqTtAaZz';

class _PathReader {
  final String text;
  int index = 0;

  _PathReader(this.text);

  String? peek() => index < text.length ? text[index] : null;

  void skipSeparators() {
    while (index < text.length) {
      final ch = text[index];
      if (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == ',') {
        index += 1;
      } else {
        break;
      }
    }
  }

  double? number() {
    skipSeparators();
    final begin = index;
    final sign = peek();
    if (sign == '+' || sign == '-') index += 1;
    var digits = false;
    var dot = false;
    while (index < text.length) {
      final code = text.codeUnitAt(index);
      if (code >= 48 && code <= 57) {
        digits = true;
      } else if (code == 46 && !dot) {
        dot = true;
      } else {
        break;
      }
      index += 1;
    }
    if (digits && (peek() == 'e' || peek() == 'E')) {
      final mark = index;
      index += 1;
      if (peek() == '+' || peek() == '-') index += 1;
      var exponent = false;
      while (index < text.length) {
        final code = text.codeUnitAt(index);
        if (code >= 48 && code <= 57) {
          exponent = true;
          index += 1;
        } else {
          break;
        }
      }
      if (!exponent) index = mark;
    }
    if (!digits) {
      index = begin;
      return null;
    }
    final parsed = double.tryParse(text.substring(begin, index));
    return parsed != null && parsed.isFinite ? parsed : null;
  }

  List<double>? numbers(int count) {
    final out = <double>[];
    for (var i = 0; i < count; i += 1) {
      final val = number();
      if (val == null) return null;
      out.add(val);
    }
    return out;
  }

  List<double>? arc() {
    final head = numbers(3);
    if (head == null) return null;
    for (var i = 0; i < 2; i += 1) {
      skipSeparators();
      final flag = peek();
      if (flag != '0' && flag != '1') return null;
      head.add(flag == '1' ? 1.0 : 0.0);
      index += 1;
    }
    final tail = numbers(2);
    if (tail == null) return null;
    return <double>[...head, ...tail];
  }
}

double _hypot(double dx, double dy) => math.sqrt(dx * dx + dy * dy);

AgimCubicSegment _lineToCubic(double x0, double y0, double x1, double y1) {
  return AgimCubicSegment(
    x0 + (x1 - x0) / 3.0,
    y0 + (y1 - y0) / 3.0,
    x0 + 2.0 * (x1 - x0) / 3.0,
    y0 + 2.0 * (y1 - y0) / 3.0,
    x1,
    y1,
  );
}

List<AgimCubicSegment> _arcToCubics(
  double fromX,
  double fromY,
  double toX,
  double toY,
  double radiusX,
  double radiusY,
  double rotation,
  bool large,
  bool sweep,
) {
  var rx = radiusX.abs();
  var ry = radiusY.abs();
  if (rx < 1e-9 || ry < 1e-9 || (fromX == toX && fromY == toY)) {
    return <AgimCubicSegment>[_lineToCubic(fromX, fromY, toX, toY)];
  }
  final phi = rotation * math.pi / 180.0;
  final cosPhi = math.cos(phi);
  final sinPhi = math.sin(phi);
  final dx = (fromX - toX) / 2.0;
  final dy = (fromY - toY) / 2.0;
  final x1 = cosPhi * dx + sinPhi * dy;
  final y1 = -sinPhi * dx + cosPhi * dy;
  final lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1.0) {
    final scale = math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }
  final numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  final denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  final root = math.sqrt(math.max(0.0, numerator) / denominator) *
      (large == sweep ? -1.0 : 1.0);
  final cx1 = root * rx * y1 / ry;
  final cy1 = -root * ry * x1 / rx;
  final cx = cosPhi * cx1 - sinPhi * cy1 + (fromX + toX) / 2.0;
  final cy = sinPhi * cx1 + cosPhi * cy1 + (fromY + toY) / 2.0;

  double angle(double ux, double uy, double vx, double vy) =>
      math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);

  final start = angle(1.0, 0.0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  var delta = angle(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && delta > 0.0) delta -= 2.0 * math.pi;
  if (sweep && delta < 0.0) delta += 2.0 * math.pi;
  final count = math.max(1, (delta.abs() / (math.pi / 2.0)).ceil());
  final step = delta / count;
  final handle = (4.0 / 3.0) * math.tan(step / 4.0);

  (double, double) point(double theta) => (
        cx + rx * math.cos(theta) * cosPhi - ry * math.sin(theta) * sinPhi,
        cy + rx * math.cos(theta) * sinPhi + ry * math.sin(theta) * cosPhi,
      );
  (double, double) tangent(double theta) => (
        -rx * math.sin(theta) * cosPhi - ry * math.cos(theta) * sinPhi,
        -rx * math.sin(theta) * sinPhi + ry * math.cos(theta) * cosPhi,
      );

  final out = <AgimCubicSegment>[];
  for (var i = 0; i < count; i += 1) {
    final a = start + i * step;
    final b = a + step;
    final p0 = point(a);
    final d0 = tangent(a);
    final p1 = point(b);
    final d1 = tangent(b);
    final end = i == count - 1 ? (toX, toY) : p1;
    out.add(
      AgimCubicSegment(
        p0.$1 + handle * d0.$1,
        p0.$2 + handle * d0.$2,
        p1.$1 - handle * d1.$1,
        p1.$2 - handle * d1.$2,
        end.$1,
        end.$2,
      ),
    );
  }
  return out;
}

class _MutableSubpath {
  final double startX;
  final double startY;
  final List<AgimCubicSegment> segments = <AgimCubicSegment>[];
  bool closed = false;

  _MutableSubpath(this.startX, this.startY);
}

/// Parses an SVG path `d` string into normalized absolute cubic Bézier subpaths.
List<AgimCubicSubpath> parseAgimCubicSubpaths(String source) {
  final reader = _PathReader(source);
  final subpaths = <_MutableSubpath>[];
  _MutableSubpath? active;
  var cx = 0.0;
  var cy = 0.0;
  var sx = 0.0;
  var sy = 0.0;
  (double, double)? lastControl;
  (double, double)? lastQuad;
  var command = '';

  _MutableSubpath ensureSubpath() {
    if (active == null) {
      active = _MutableSubpath(cx, cy);
      subpaths.add(active!);
    }
    return active!;
  }

  while (true) {
    reader.skipSeparators();
    final next = reader.peek();
    if (next == null) break;
    if (_commandChars.contains(next)) {
      command = next;
      reader.index += 1;
    } else if (command.isEmpty) {
      break;
    }
    final code = command.codeUnitAt(0);
    final relative = code >= 97 && code <= 122;
    final baseX = relative ? cx : 0.0;
    final baseY = relative ? cy : 0.0;
    final upper = command.toUpperCase();
    (double, double)? control;
    (double, double)? quad;

    if (upper == 'Z') {
      if (active != null) {
        if (_hypot(cx - sx, cy - sy) > 1e-6) {
          active!.segments.add(_lineToCubic(cx, cy, sx, sy));
        }
        active!.closed = true;
      }
      cx = sx;
      cy = sy;
      command = '';
    } else if (upper == 'M' || upper == 'L') {
      final vals = reader.numbers(2);
      if (vals == null) break;
      final nx = baseX + vals[0];
      final ny = baseY + vals[1];
      if (upper == 'M') {
        active = _MutableSubpath(nx, ny);
        subpaths.add(active!);
        sx = nx;
        sy = ny;
        cx = nx;
        cy = ny;
        command = relative ? 'l' : 'L';
      } else {
        ensureSubpath().segments.add(_lineToCubic(cx, cy, nx, ny));
        cx = nx;
        cy = ny;
      }
    } else if (upper == 'H') {
      final vals = reader.numbers(1);
      if (vals == null) break;
      final nx = (relative ? cx : 0.0) + vals[0];
      ensureSubpath().segments.add(_lineToCubic(cx, cy, nx, cy));
      cx = nx;
    } else if (upper == 'V') {
      final vals = reader.numbers(1);
      if (vals == null) break;
      final ny = (relative ? cy : 0.0) + vals[0];
      ensureSubpath().segments.add(_lineToCubic(cx, cy, cx, ny));
      cy = ny;
    } else if (upper == 'C' || upper == 'S') {
      final smooth = upper == 'S';
      final vals = reader.numbers(smooth ? 4 : 6);
      if (vals == null) break;
      final x1 = smooth
          ? (lastControl != null ? 2.0 * cx - lastControl.$1 : cx)
          : baseX + vals[0];
      final y1 = smooth
          ? (lastControl != null ? 2.0 * cy - lastControl.$2 : cy)
          : baseY + vals[1];
      final offset = smooth ? 0 : 2;
      final x2 = baseX + vals[offset];
      final y2 = baseY + vals[offset + 1];
      final nx = baseX + vals[offset + 2];
      final ny = baseY + vals[offset + 3];
      ensureSubpath().segments.add(AgimCubicSegment(x1, y1, x2, y2, nx, ny));
      control = (x2, y2);
      cx = nx;
      cy = ny;
    } else if (upper == 'Q' || upper == 'T') {
      final smooth = upper == 'T';
      final vals = reader.numbers(smooth ? 2 : 4);
      if (vals == null) break;
      final qx = smooth
          ? (lastQuad != null ? 2.0 * cx - lastQuad.$1 : cx)
          : baseX + vals[0];
      final qy = smooth
          ? (lastQuad != null ? 2.0 * cy - lastQuad.$2 : cy)
          : baseY + vals[1];
      final offset = smooth ? 0 : 2;
      final nx = baseX + vals[offset];
      final ny = baseY + vals[offset + 1];
      ensureSubpath().segments.add(
        AgimCubicSegment(
          cx + (2.0 / 3.0) * (qx - cx),
          cy + (2.0 / 3.0) * (qy - cy),
          nx + (2.0 / 3.0) * (qx - nx),
          ny + (2.0 / 3.0) * (qy - ny),
          nx,
          ny,
        ),
      );
      quad = (qx, qy);
      cx = nx;
      cy = ny;
    } else if (upper == 'A') {
      final vals = reader.arc();
      if (vals == null) break;
      final nx = baseX + vals[5];
      final ny = baseY + vals[6];
      ensureSubpath().segments.addAll(
        _arcToCubics(
          cx,
          cy,
          nx,
          ny,
          vals[0],
          vals[1],
          vals[2],
          vals[3] != 0.0,
          vals[4] != 0.0,
        ),
      );
      cx = nx;
      cy = ny;
    } else {
      break;
    }
    lastControl = control;
    lastQuad = quad;
  }

  return subpaths.map((sub) {
    if (sub.segments.isEmpty) {
      sub.segments.add(
        AgimCubicSegment(
          sub.startX,
          sub.startY,
          sub.startX,
          sub.startY,
          sub.startX,
          sub.startY,
        ),
      );
    }
    return AgimCubicSubpath(sub.startX, sub.startY, sub.segments, sub.closed);
  }).toList(growable: false);
}

(double, double) _segmentStart(AgimCubicSubpath sub, int index) {
  if (index == 0) return (sub.startX, sub.startY);
  final prev = sub.segments[index - 1];
  return (prev.x, prev.y);
}

double _controlPolygonLength(double x0, double y0, AgimCubicSegment seg) {
  return _hypot(seg.x1 - x0, seg.y1 - y0) +
      _hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) +
      _hypot(seg.x - seg.x2, seg.y - seg.y2);
}

(AgimCubicSegment, AgimCubicSegment) _splitCubicHalf(
  double x0,
  double y0,
  AgimCubicSegment seg,
) {
  final x01 = (x0 + seg.x1) * 0.5;
  final y01 = (y0 + seg.y1) * 0.5;
  final x12 = (seg.x1 + seg.x2) * 0.5;
  final y12 = (seg.y1 + seg.y2) * 0.5;
  final x23 = (seg.x2 + seg.x) * 0.5;
  final y23 = (seg.y2 + seg.y) * 0.5;
  final x012 = (x01 + x12) * 0.5;
  final y012 = (y01 + y12) * 0.5;
  final x123 = (x12 + x23) * 0.5;
  final y123 = (y12 + y23) * 0.5;
  final mx = (x012 + x123) * 0.5;
  final my = (y012 + y123) * 0.5;
  return (
    AgimCubicSegment(x01, y01, x012, y012, mx, my),
    AgimCubicSegment(x123, y123, x23, y23, seg.x, seg.y),
  );
}

AgimCubicSubpath _subdivide(AgimCubicSubpath sub, int targetCount) {
  if (sub.segments.length >= targetCount) return sub;
  final segments = List<AgimCubicSegment>.from(sub.segments);
  while (segments.length < targetCount) {
    var bestIdx = 0;
    var bestLen = -1.0;
    var px = sub.startX;
    var py = sub.startY;
    for (var i = 0; i < segments.length; i += 1) {
      final seg = segments[i];
      final len = _controlPolygonLength(px, py, seg);
      if (len > bestLen + 1e-9) {
        bestLen = len;
        bestIdx = i;
      }
      px = seg.x;
      py = seg.y;
    }
    final start = bestIdx == 0
        ? (sub.startX, sub.startY)
        : (segments[bestIdx - 1].x, segments[bestIdx - 1].y);
    final split = _splitCubicHalf(start.$1, start.$2, segments[bestIdx]);
    segments.replaceRange(bestIdx, bestIdx + 1, [split.$1, split.$2]);
  }
  return AgimCubicSubpath(sub.startX, sub.startY, segments, sub.closed);
}

AgimCubicSubpath _reverseClosed(AgimCubicSubpath sub) {
  final n = sub.segments.length;
  final reversed = List<AgimCubicSegment>.generate(n, (i) {
    final srcIdx = n - 1 - i;
    final seg = sub.segments[srcIdx];
    final prev = _segmentStart(sub, srcIdx);
    return AgimCubicSegment(seg.x2, seg.y2, seg.x1, seg.y1, prev.$1, prev.$2);
  }, growable: false);
  final last = sub.segments[n - 1];
  return AgimCubicSubpath(last.x, last.y, reversed, sub.closed);
}

AgimCubicSubpath _rotateClosed(AgimCubicSubpath sub, int shift) {
  final n = sub.segments.length;
  final r = ((shift % n) + n) % n;
  if (r == 0) return sub;
  final start = _segmentStart(sub, r);
  final rotated = List<AgimCubicSegment>.generate(
    n,
    (i) => sub.segments[(r + i) % n],
    growable: false,
  );
  return AgimCubicSubpath(start.$1, start.$2, rotated, sub.closed);
}

double _alignmentCost(AgimCubicSubpath a, AgimCubicSubpath b) {
  var cost = 0.0;
  for (var i = 0; i < a.segments.length; i += 1) {
    final sa = a.segments[i];
    final sb = b.segments[i];
    final dx1 = sa.x1 - sb.x1;
    final dy1 = sa.y1 - sb.y1;
    final dx2 = sa.x2 - sb.x2;
    final dy2 = sa.y2 - sb.y2;
    final dx = sa.x - sb.x;
    final dy = sa.y - sb.y;
    cost += dx1 * dx1 + dy1 * dy1 + dx2 * dx2 + dy2 * dy2 + dx * dx + dy * dy;
  }
  return cost;
}

AgimCubicSubpath _alignClosed(AgimCubicSubpath a, AgimCubicSubpath b) {
  final n = a.segments.length;
  var best = b;
  var bestCost = _alignmentCost(a, b);
  for (var shift = 1; shift < n; shift += 1) {
    final candidate = _rotateClosed(b, shift);
    final cost = _alignmentCost(a, candidate);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = candidate;
    }
  }
  final rev = _reverseClosed(b);
  for (var shift = 0; shift < n; shift += 1) {
    final candidate = _rotateClosed(rev, shift);
    final cost = _alignmentCost(a, candidate);
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = candidate;
    }
  }
  return best;
}

AgimCubicSubpath _collapsedSubpathFor(AgimCubicSubpath reference) {
  var minX = reference.startX;
  var maxX = reference.startX;
  var minY = reference.startY;
  var maxY = reference.startY;
  for (final seg in reference.segments) {
    if (seg.x < minX) minX = seg.x;
    if (seg.x > maxX) maxX = seg.x;
    if (seg.y < minY) minY = seg.y;
    if (seg.y > maxY) maxY = seg.y;
  }
  final cx = (minX + maxX) * 0.5;
  final cy = (minY + maxY) * 0.5;
  return AgimCubicSubpath(
    cx,
    cy,
    <AgimCubicSegment>[AgimCubicSegment(cx, cy, cx, cy, cx, cy)],
    reference.closed,
  );
}

String _formatNumber(double value) {
  final rounded = (value * 10000.0 + 0.5).floorToDouble() / 10000.0;
  final normalized = rounded == 0.0 ? 0.0 : rounded;
  if (normalized.roundToDouble() == normalized && normalized.abs() < 1e15) {
    return normalized.toInt().toString();
  }
  var s = normalized.toStringAsFixed(4);
  while (s.endsWith('0')) {
    s = s.substring(0, s.length - 1);
  }
  if (s.endsWith('.')) {
    s = s.substring(0, s.length - 1);
  }
  return s == '-0' ? '0' : s;
}

/// Serializes normalized cubic subpaths back to a canonical SVG path `d` string.
String serializeAgimCubicSubpaths(List<AgimCubicSubpath> subpaths) {
  final parts = <String>[];
  for (final sub in subpaths) {
    final buf = StringBuffer()
      ..write('M')
      ..write(_formatNumber(sub.startX))
      ..write(' ')
      ..write(_formatNumber(sub.startY));
    for (final seg in sub.segments) {
      buf
        ..write(' C')
        ..write(_formatNumber(seg.x1))
        ..write(' ')
        ..write(_formatNumber(seg.y1))
        ..write(' ')
        ..write(_formatNumber(seg.x2))
        ..write(' ')
        ..write(_formatNumber(seg.y2))
        ..write(' ')
        ..write(_formatNumber(seg.x))
        ..write(' ')
        ..write(_formatNumber(seg.y));
    }
    if (sub.closed) buf.write(' Z');
    parts.add(buf.toString());
  }
  return parts.join(' ');
}

/// Smoothly morphs between two SVG path `d` strings at normalized [progress]
/// (matching `web/src/component-path.ts`, Swift `BBAPathData.interpolate`, and Android `PathData.interpolate`).
String interpolateAgimPathData(String fromD, String toD, double progress) {
  if (fromD == toD) return toD;
  if (progress == 0.0) return fromD;
  if (progress == 1.0) return toD;
  if (fromD.isEmpty || toD.isEmpty) return progress < 0.5 ? fromD : toD;

  final rawFrom = parseAgimCubicSubpaths(fromD);
  final rawTo = parseAgimCubicSubpaths(toD);
  if (rawFrom.isEmpty || rawTo.isEmpty) return progress < 0.5 ? fromD : toD;

  final count = math.max(rawFrom.length, rawTo.length);
  final out = <AgimCubicSubpath>[];
  for (var i = 0; i < count; i += 1) {
    final aRaw =
        i < rawFrom.length ? rawFrom[i] : _collapsedSubpathFor(rawTo[i]);
    final bRaw =
        i < rawTo.length ? rawTo[i] : _collapsedSubpathFor(rawFrom[i]);
    final segCount = math.max(aRaw.segments.length, bRaw.segments.length);
    final a = _subdivide(aRaw, segCount);
    var b = _subdivide(bRaw, segCount);
    if (a.closed && b.closed) {
      b = _alignClosed(a, b);
    }
    final segments = List<AgimCubicSegment>.generate(segCount, (j) {
      final sa = a.segments[j];
      final sb = b.segments[j];
      return AgimCubicSegment(
        sa.x1 + (sb.x1 - sa.x1) * progress,
        sa.y1 + (sb.y1 - sa.y1) * progress,
        sa.x2 + (sb.x2 - sa.x2) * progress,
        sa.y2 + (sb.y2 - sa.y2) * progress,
        sa.x + (sb.x - sa.x) * progress,
        sa.y + (sb.y - sa.y) * progress,
      );
    }, growable: false);
    out.add(
      AgimCubicSubpath(
        a.startX + (b.startX - a.startX) * progress,
        a.startY + (b.startY - a.startY) * progress,
        segments,
        a.closed || b.closed,
      ),
    );
  }
  return serializeAgimCubicSubpaths(out);
}
