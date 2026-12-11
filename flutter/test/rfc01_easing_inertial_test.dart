import 'package:agimator_flutter/agimator.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('springBounce and steps match reference TypeScript evaluator within 1e-6', () {
    final under = parseEasing('springBounce(0.5, 0.25)');
    expect(under.progress(0.2, 1.0), closeTo(0.8424412483829118, 1e-6));

    final underVel = parseEasing('springBounce(0.5, 0.25, 4)');
    expect(underVel.progress(0.15, 1.0), closeTo(0.7720697197021651, 1e-6));

    final crit = parseEasing('springBounce(0.4, 0)');
    expect(crit.progress(0.25, 1.0), closeTo(0.9029241257266715, 1e-6));

    final over = parseEasing('springBounce(0.4, -0.4, 3)');
    expect(over.progress(0.2, 1.0), closeTo(0.7017163392908374, 1e-6));
    expect(over.progress(0.5, 200.0).isFinite, isTrue);

    final stepsEnd = parseEasing('steps(4)');
    expect(stepsEnd.progress(0.6, 1.0), closeTo(0.5, 1e-9));
    expect(stepsEnd.progress(0.0, 1.0), closeTo(0.0, 1e-9));
    expect(stepsEnd.progress(1.0, 1.0), closeTo(1.0, 1e-9));

    final stepsStart = parseEasing('steps(4, start)');
    expect(stepsStart.progress(0.6, 1.0), closeTo(0.75, 1e-9));

    expect(() => parseEasing('springBounce(0.4, 1)'), throwsA(isA<AgimEasingError>()));
    expect(() => parseEasing('steps(0)'), throwsA(isA<AgimEasingError>()));
  });

  test('inertialDecay matches reference evaluator within 1e-6', () {
    final decayed = inertialDecay(100.0, -40.0, 0.06, 0.2);
    expect(decayed.offset, closeTo(55.24702765275122, 1e-6));
    expect(decayed.velocity, closeTo(-832.2754973536432, 1e-4));
    expect(decayed.settled, isFalse);

    final end = inertialDecay(100.0, -40.0, 0.2, 0.2);
    expect(end.offset, closeTo(0.0, 1e-9));
    expect(end.settled, isTrue);
  });
}
