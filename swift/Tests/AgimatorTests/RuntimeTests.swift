import Agimator
import AgimatorLibrary
import Foundation
import QuartzCore
import XCTest

@MainActor
final class ManualClock: BBAClock {
  var now: TimeInterval = 100
  private var tick: (@MainActor () -> Void)?

  func start(_ tick: @escaping @MainActor () -> Void) { self.tick = tick }
  func stop() { tick = nil }

  var isRunning: Bool { tick != nil }

  func advance(_ seconds: TimeInterval) {
    now += seconds
    tick?()
  }
}

final class RuntimeTests: XCTestCase {
  func testSplitMix64MatchesThePublishedSeedZeroSequence() {
    var generator = BBASplitMix64(seed: 0)
    XCTAssertEqual(generator.nextBits(), 0xE220_A839_7B1D_CDAF)
    XCTAssertEqual(generator.nextBits(), 0x6E78_9E6A_A1B9_65F4)
    XCTAssertEqual(generator.nextBits(), 0x06C4_5D18_8009_454F)
  }

  func testQuadEasingsAreExactQuadratics() throws {
    let quadIn = try BBAEasing(parsing: "quadIn")
    let quadOut = try BBAEasing(parsing: "quadOut")
    for p in [0.2, 0.5, 0.9] {
      XCTAssertEqual(quadIn.progress(p, segmentSeconds: 1), p * p, accuracy: 1e-9)
      XCTAssertEqual(quadOut.progress(p, segmentSeconds: 1), 1 - (1 - p) * (1 - p), accuracy: 1e-9)
    }
  }

  func testBadEasingsAreRejected() {
    for source in ["bounce", "cubic(1,2,3)", "cubic(2,0,0,1)", "spring(0)", "spring(a)"] {
      XCTAssertThrowsError(try BBAEasing(parsing: source), source)
    }
  }

  func testExpressions() throws {
    XCTAssertEqual(try BBAExpression.evaluate("-170u", scope: ["unit": 2]), -340)
    XCTAssertEqual(try BBAExpression.evaluate("=2+3*4", scope: [:]), 14)
    XCTAssertEqual(try BBAExpression.evaluate("180deg", scope: [:]), .pi, accuracy: 1e-12)
    XCTAssertEqual(try BBAExpression.evaluate(".5 + 2.", scope: [:]), 2.5)
    XCTAssertThrowsError(try BBAExpression.evaluate("tilt + 1", scope: [:]))
    XCTAssertThrowsError(try BBAExpression.evaluate("min(1)", scope: [:]))
    XCTAssertThrowsError(try BBAExpression.evaluate("1/0", scope: [:]))
    XCTAssertThrowsError(try BBAExpression.evaluate("2 # 3", scope: [:]))
  }

  func testValidationPointsAtTheField() {
    func issues(_ json: String) -> [String] {
      do {
        _ = try BBADocument(json: json)
        return []
      } catch let error as BBALoadError {
        return error.issues.map(\.path)
      } catch {
        return ["unexpected \(error)"]
      }
    }
    let good =
      #"{"bba":0,"name":"sample","fps":60,"targets":{"box":{}},"timelines":{"main":{"duration":10,"tracks":[{"target":"box","prop":"opacity","keys":[[0,0],[10,1]]}]}}}"#
    XCTAssertEqual(issues(good), [])
    XCTAssertEqual(
      issues(good.replacingOccurrences(of: #""fps":60"#, with: #""fps":60,"colour":"red""#)),
      ["colour"])
    XCTAssertEqual(
      issues(good.replacingOccurrences(of: #""prop":"opacity""#, with: #""prop":"wobble""#)),
      ["timelines.main.tracks[0].prop"])
    XCTAssertEqual(
      issues(good.replacingOccurrences(of: "[10,1]", with: "[12,1]")),
      ["timelines.main.tracks[0].keys[1][0]"])
    XCTAssertEqual(
      issues(good.replacingOccurrences(of: "[0,0]", with: #"[0,0,"wobbly"]"#)),
      ["timelines.main.tracks[0].keys[0][2]"])
    XCTAssertEqual(
      issues(
        good.replacingOccurrences(
          of: #""prop":"opacity","keys":[[0,0],[10,1]]"#,
          with: ##""prop":"backgroundColor","keys":[[0,"#ff0000"]]"##)),
      ["timelines.main.tracks[0].keys[0][1]"])
  }

  func testThrowTracesTheIOSQuadraticArc() throws {
    for (fromX, fromY) in [(-120.0, 80.0), (40.0, -260.0), (0.0, 0.0)] {
      let timeline = try PathCoinDropIn.prepared(
        .throw, params: .init(unit: 1.5, fromX: fromX, fromY: fromY))
      let peakY = min(fromY, 0) - 110 * 1.5
      for step in 0...16 {
        let t = Double(step) / 16
        let coin = try XCTUnwrap(timeline.sample(atFrame: t * 44)["coin"])
        let x = (1 - t) * (1 - t) * fromX + 2 * (1 - t) * t * (fromX / 2)
        let y = (1 - t) * (1 - t) * fromY + 2 * (1 - t) * t * peakY
        XCTAssertEqual(coin["translateX"]?.scalar ?? .nan, x, accuracy: 1e-6)
        XCTAssertEqual(coin["translateY"]?.scalar ?? .nan, y, accuracy: 1e-6)
      }
    }
  }

  func testTransformOrderIsTranslateRotateScale() {
    let values: [String: BBAValue] = [
      "translateX": .scalar(10), "rotate": .scalar(.pi / 2), "scale": .scalar(2),
    ]
    let matrix = BBALayerDriver.transform(values, layer: nil)
    let x = 1 * matrix.m11 + 0 * matrix.m21 + matrix.m41
    let y = 1 * matrix.m12 + 0 * matrix.m22 + matrix.m42
    XCTAssertEqual(
      Double(x), 10, accuracy: 1e-9, "(1,0) scales to (2,0), turns to (0,2), then moves right by 10"
    )
    XCTAssertEqual(Double(y), 2, accuracy: 1e-9)
  }
}

@MainActor
final class PlayerTests: XCTestCase {
  private func layers() -> PathCoinDropIn.Layers {
    PathCoinDropIn.Layers(coin: CALayer(), spin: CATransformLayer(), shadow: CALayer())
  }

  func testPlaysToTheEndFiringEveryCueOnceInOrder() throws {
    let clock = ManualClock()
    let rig = layers()
    let player = try BBAPlayer(
      document: PathCoinDropIn.document.get(), timeline: "fall", layers: rig.values,
      reduceMotion: false, clock: clock)
    var fired: [String] = []
    var ended = 0
    player.on("*") { fired.append($0.emit) }
    player.onEnd { ended += 1 }
    player.play(after: 0.1)
    XCTAssertNotNil(rig.coin.animation(forKey: "bba.transform"))
    XCTAssertNotNil(rig.coin.animation(forKey: "bba.opacity"))
    XCTAssertNotNil(rig.spin.animation(forKey: "bba.transform"))
    clock.advance(0.05)
    XCTAssertEqual(fired, [], "nothing fires during the delay")
    for _ in 0..<120 where clock.isRunning { clock.advance(1.0 / 60) }
    XCTAssertEqual(ended, 1)
    XCTAssertEqual(
      fired,
      [
        "haptic.start", "haptic.tick", "haptic.tick", "haptic.tick", "haptic.tick", "landed",
        "haptic.land", "haptic.land",
        "haptic.land", "settled",
      ])
    XCTAssertFalse(player.isPlaying)
    player.stop()
    XCTAssertNil(rig.coin.animation(forKey: "bba.transform"))
  }

  func testTypedCuesReachTheirHandlers() throws {
    let generated = try PathCoinDropIn.player(
      .throw, layers: layers(), params: .init(fromX: -80, fromY: 120), reduceMotion: false)
    XCTAssertEqual(generated.timeline.name, "throw")
    XCTAssertEqual(generated.timeline.lastFrame(of: PathCoinDropIn.Cue.hapticLand.rawValue), 53)

    let clock = ManualClock()
    let player = try BBAPlayer(
      document: PathCoinDropIn.document.get(), timeline: "throw", layers: [:], reduceMotion: false,
      clock: clock)
    var landed = false
    player.on(PathCoinDropIn.Cue.landed) { _ in landed = true }
    player.play()
    for _ in 0..<60 where clock.isRunning { clock.advance(1.0 / 60) }
    XCTAssertTrue(landed)
  }

  func testReduceMotionJumpsToTheEndAndDropsHaptics() throws {
    let rig = layers()
    let player = try BBAPlayer(
      document: PathCoinDropIn.document.get(), timeline: "fall", layers: rig.values,
      reduceMotion: true, clock: ManualClock())
    var fired: [String] = []
    var ended = false
    player.on("*") { fired.append($0.emit) }
    player.onEnd { ended = true }
    player.play()
    XCTAssertEqual(fired, ["landed", "settled"])
    XCTAssertTrue(ended)
    XCTAssertNotNil(rig.coin.animation(forKey: "bba.opacity"))
  }

  func testBakedTransformsFollowTheTimeline() throws {
    let clock = ManualClock()
    let rig = layers()
    let player = try BBAPlayer(
      document: PathCoinDropIn.document.get(), timeline: "fall", layers: rig.values,
      reduceMotion: false, clock: clock)
    player.play()
    let animation = try XCTUnwrap(
      rig.coin.animation(forKey: "bba.transform") as? CAKeyframeAnimation)
    XCTAssertTrue(animation.isAdditive)
    XCTAssertEqual(animation.duration, 54.0 / 60, accuracy: 1e-9)
    let values = try XCTUnwrap(animation.values as? [NSValue])
    XCTAssertEqual(values.count, 109, "0.9 s baked at 120 Hz, both ends included")
    let first = values[0].caTransform3DValue
    XCTAssertEqual(Double(first.m42), -170, accuracy: 1e-9)
    XCTAssertEqual(Double(first.m11), 0.7, accuracy: 1e-9)
    let last = values[values.count - 1].caTransform3DValue
    XCTAssertTrue(CATransform3DIsIdentity(last))
  }

  func testConfettiDrawsItsLeafletsAndClearsThemAtTheEnd() throws {
    let clock = ManualClock()
    let scene = CALayer()
    let player = try BBAPlayer(
      document: CardConfetti.document.get(), timeline: "burst", params: ["burstSeed": 7], scene: scene,
      reduceMotion: false, clock: clock)
    player.play()
    let leaflets = try XCTUnwrap(scene.sublayers)
    XCTAssertEqual(leaflets.count, 72)
    let first = try XCTUnwrap(leaflets[0].animation(forKey: "bba.transform") as? CAKeyframeAnimation)
    XCTAssertEqual(first.values?.count, 165, "2.72 s baked at 60 Hz is 163.2 steps, rounded up to 164, plus both ends")
    XCTAssertNotNil(leaflets[0].animation(forKey: "bba.zPosition"))
    for _ in 0..<400 where clock.isRunning { clock.advance(1.0 / 60) }
    XCTAssertEqual(scene.sublayers?.count ?? 0, 0)
  }

  func testAScenePlayerNeedsASceneLayer() {
    XCTAssertEqual(try CardConfetti.prepared(.burst).particles.count, 72)
    XCTAssertThrowsError(try BBAPlayer(document: CardConfetti.document.get(), timeline: "burst", reduceMotion: false))
  }

  func testLightningHoldsEachDrawingOnTheRenderServerAndSequencesStrikes() throws {
    let scene = CALayer()
    let clock = ManualClock()
    let sequence = try BBASequencePlayer(
      document: CoinLightning.document.get(), sequence: "randomStrikes", scene: scene, reduceMotion: false,
      clock: { clock })
    sequence.play()
    let first = try XCTUnwrap(sequence.current)
    let bolt = try XCTUnwrap(scene.sublayers?.first as? CAShapeLayer)
    let animation = try XCTUnwrap(bolt.animation(forKey: "bba.strokes") as? CAKeyframeAnimation)
    XCTAssertEqual(animation.calculationMode, .discrete)
    XCTAssertEqual(animation.keyTimes?.count, (animation.values?.count ?? 0) + 1, "discrete needs one more key time than values")
    XCTAssertEqual(animation.keyTimes?.first, 0)
    XCTAssertEqual(animation.keyTimes?.last, 1)
    let lastDrawing = try XCTUnwrap(animation.values?.last.map { $0 as! CGPath })
    XCTAssertTrue(lastDrawing.isEmpty, "the strike clears for its rest instead of leaving its last piece")
    XCTAssertEqual(animation.values?.count, try CoinLightning.prepared(CoinLightning.Timeline(rawValue: first)!).tracks[0].keys.count)
    for _ in 0..<200 where sequence.current == first { clock.advance(1.0 / 49) }
    XCTAssertNotEqual(sequence.current, first, "the next strike starts when the first ends")
    XCTAssertEqual(scene.sublayers?.count, 1, "the bolt layer is rebuilt for each strike, never doubled")
    sequence.stop()
    XCTAssertEqual(scene.sublayers?.count ?? 0, 0)
  }

  func testDiscreteKeysHoldEachValueUntilTheNextAndTheLastToTheEnd() {
    let (values, times) = BBALayerDriver.discreteKeys([(0.25, "a"), (0.5, "b"), (0.5, "c"), (0.8, "")])
    XCTAssertEqual(values as? [String], ["a", "a", "c", ""])
    XCTAssertEqual(times.map { $0.doubleValue }, [0, 0.25, 0.5, 0.8, 1])
  }
}
