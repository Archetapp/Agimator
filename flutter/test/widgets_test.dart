import 'dart:io';

import 'package:agimator_flutter/agimator.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('AgimatorComponentWidget renders depthButton and fires tap event', (tester) async {
    final docText = File('../components/depthButton.bba.json').readAsStringSync();
    final themeText = File('../theme/brainblast.theme.json').readAsStringSync();
    final doc = loadAgimDocument(docText);
    final theme = parseAgimTheme(themeText);

    final events = <String>[];
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorComponentWidget(
            document: doc,
            props: const {'title': 'CONTINUE'},
            theme: theme,
            appearance: AgimAppearance.light,
            onEvent: events.add,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byType(AgimatorComponentWidget), findsOneWidget);
    await tester.tap(find.byType(AgimatorComponentWidget));
    await tester.pumpAndSettle();
    expect(events, contains('tap'));
  });

  testWidgets('AgimatorAnimationWidget plays confettiBurst and emits cues', (tester) async {
    final docText = File('../animations/confettiBurst.bba.json').readAsStringSync();
    final themeText = File('../theme/brainblast.theme.json').readAsStringSync();
    final doc = loadAgimDocument(docText);
    final theme = parseAgimTheme(themeText);

    var completed = false;
    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: AgimatorAnimationWidget(
            document: doc,
            theme: theme,
            appearance: AgimAppearance.dark,
            width: 320,
            height: 240,
            onComplete: () => completed = true,
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(seconds: 3));

    expect(find.byType(AgimatorAnimationWidget), findsOneWidget);
    expect(completed, isTrue);
  });
}
