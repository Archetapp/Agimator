#if canImport(UIKit)
  import Agimator
  import AgimatorLibrary
  import UIKit
  import XCTest

  /// A hugging component keeps its whole label when it is asked its size before layout, and host
  /// content in a part takes touches; ported from `web/test/dom-mount.test.ts`.
  @MainActor
  final class HostContentTests: XCTestCase {
    private func document(_ name: String) throws -> BBADocument {
      let url = ConformanceTests.root.appendingPathComponent("components/\(name).bba.json")
      let themeURL = ConformanceTests.root.appendingPathComponent("theme/agimator.theme.json")
      let theme = try BBATheme(json: String(contentsOf: themeURL, encoding: .utf8))
      return try BBADocument(json: String(contentsOf: url, encoding: .utf8)).themed(theme)
    }

    func testAHuggingChipAskedWithNoWidthTakesItsNaturalWidth() throws {
      let chip = try BBAComponentView(
        document: document("depthButton"),
        props: ["size": .text("chip"), "title": .text("Why not therefore?")], reduceMotion: true)
      let natural = chip.sizeThatFits(CGSize(width: 100_000, height: 100_000))
      XCTAssertEqual(chip.sizeThatFits(.zero).width, natural.width, accuracy: 0.01)
      XCTAssertEqual(chip.intrinsicContentSize.width, natural.width, accuracy: 0.01)
      XCTAssertEqual(chip.sizeThatFits(CGSize(width: 90, height: 100)).width, 90, "truncates only past the width offered")
    }

    func testHostContentInAPartTakesTouches() throws {
      let card = try BBAComponentView(
        document: document("widgetCard"), props: ["bodyHeight": .number(60)], reduceMotion: true)
      card.frame = CGRect(
        x: 0, y: 0, width: 343, height: card.sizeThatFits(CGSize(width: 343, height: 1000)).height)
      card.layoutIfNeeded()
      let body = try XCTUnwrap(card.view(forPart: "body"))
      let button = UIButton(type: .system)
      button.frame = body.bounds
      body.addSubview(button)
      let center = body.convert(CGPoint(x: body.bounds.midX, y: body.bounds.midY), to: card)
      XCTAssertTrue(card.hitTest(center, with: nil) === button)
      XCTAssertTrue(card.hitTest(CGPoint(x: 2, y: 2), with: nil) === card, "the card's own face")
      body.alpha = 0
      XCTAssertTrue(card.hitTest(center, with: nil) === card, "hidden host content takes no touches")
    }

    func testTheHostsContentSizesTheChatBubble() throws {
      let bubble = try BBAComponentView(
        document: document("chatBubble"),
        props: ["hostContent": .bool(true), "contentWidth": .number(150), "contentHeight": .number(44)],
        reduceMotion: true)
      XCTAssertEqual(bubble.sizeThatFits(CGSize(width: 343, height: 1000)), CGSize(width: 183, height: 64))
    }

    func testOrbiTransitionsAndTimelinesStayLiveWithoutBlockingCAAnimations() throws {
      let doc = try Orbi.bundled.get()
      let theme = try XCTUnwrap(doc.theme)
      let orbi = try BBAComponentView(document: doc, props: ["body": .text("blob")], reduceMotion: false)
      let size = orbi.sizeThatFits(CGSize(width: 10_000, height: 10_000))
      orbi.frame = CGRect(origin: .zero, size: size)
      orbi.layoutIfNeeded()

      // Live-clock components with wave timelines and bindings should never bake CAKeyframeAnimations.
      let bodyRig = try XCTUnwrap(orbi.view(forPart: "bodyRig"))
      let bodyBlob = try XCTUnwrap(orbi.view(forPart: "bodyBlob"))
      let leftEye = try XCTUnwrap(orbi.view(forPart: "leftEye"))
      XCTAssertNil(bodyRig.layer.animationKeys())
      XCTAssertNil(bodyBlob.layer.animationKeys())
      XCTAssertNil(leftEye.layer.animationKeys())

      // Mood state changes should run smoothly via live clock without blocking bba.* CA animations.
      try orbi.setProps(["mood": .text("happy")])
      XCTAssertEqual(orbi.componentState, "happy")
      XCTAssertNil(bodyRig.layer.animationKeys())
      XCTAssertNil(leftEye.layer.animationKeys())

      // Triggering a reaction after a state change (like patHead -> idle -> play("pat")) must not leave bba.* animations overriding the timeline.
      orbi.showState("headPat")
      XCTAssertEqual(orbi.componentState, "headPat")
      orbi.showState(nil)
      try orbi.play("pat")
      XCTAssertNil(bodyRig.layer.animationKeys())
      XCTAssertNil(leftEye.layer.animationKeys())

      // Direct wave CGPath synthesis matches SVG path parsing bounds.
      let look = try doc.component!.looks(
        props: doc.component!.resolveProps(["body": .text("blob")]),
        state: "idle",
        resolveColor: theme.colorResolver(.light),
        theme: theme)["bodyBlob"]!
      let direct = try XCTUnwrap(BBAWaveContour.cgPath(for: look, bounds: CGRect(x: 0, y: 0, width: 120, height: 120)))
      let parsed = BBAPathData(BBAWaveContour.resolvedPathData(look))
      XCTAssertEqual(parsed.commands.count, 66)
      XCTAssertEqual(direct.boundingBoxOfPath.width, 100, accuracy: 20)
      XCTAssertEqual(direct.boundingBoxOfPath.height, 100, accuracy: 20)

      orbi.stopTimeline()
    }
  }
#endif
