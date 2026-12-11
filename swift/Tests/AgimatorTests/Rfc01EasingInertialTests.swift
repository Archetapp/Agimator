import XCTest
@testable import Agimator

final class Rfc01EasingInertialTests: XCTestCase {
  func testSpringBounceAndStepsMatchReferenceEvaluator() throws {
    let under = try BBAEasing(parsing: "springBounce(0.5, 0.25)")
    XCTAssertEqual(under.progress(0.2, segmentSeconds: 1.0), 0.8424412483829118, accuracy: 1e-6)

    let underVel = try BBAEasing(parsing: "springBounce(0.5, 0.25, 4)")
    XCTAssertEqual(underVel.progress(0.15, segmentSeconds: 1.0), 0.7720697197021651, accuracy: 1e-6)

    let crit = try BBAEasing(parsing: "springBounce(0.4, 0)")
    XCTAssertEqual(crit.progress(0.25, segmentSeconds: 1.0), 0.9029241257266715, accuracy: 1e-6)

    let over = try BBAEasing(parsing: "springBounce(0.4, -0.4, 3)")
    XCTAssertEqual(over.progress(0.2, segmentSeconds: 1.0), 0.7017163392908374, accuracy: 1e-6)
    XCTAssertTrue(over.progress(0.5, segmentSeconds: 200.0).isFinite)

    let stepsEnd = try BBAEasing(parsing: "steps(4)")
    XCTAssertEqual(stepsEnd.progress(0.6, segmentSeconds: 1.0), 0.5, accuracy: 1e-9)
    XCTAssertEqual(stepsEnd.progress(0.0, segmentSeconds: 1.0), 0.0, accuracy: 1e-9)
    XCTAssertEqual(stepsEnd.progress(1.0, segmentSeconds: 1.0), 1.0, accuracy: 1e-9)

    let stepsStart = try BBAEasing(parsing: "steps(4, start)")
    XCTAssertEqual(stepsStart.progress(0.6, segmentSeconds: 1.0), 0.75, accuracy: 1e-9)

    XCTAssertThrowsError(try BBAEasing(parsing: "springBounce(0.4, 1)"))
    XCTAssertThrowsError(try BBAEasing(parsing: "steps(0)"))
  }

  func testInertialDecayAndBindingSpringBounceMatchReference() {
    let decayed = BBAComponent.inertialDecay(x0: 100, v0: -40, t: 0.06, durationSec: 0.2)
    XCTAssertEqual(decayed.offset, 55.24702765275122, accuracy: 1e-6)
    XCTAssertEqual(decayed.velocity, -832.2754973536432, accuracy: 1e-4)
    XCTAssertFalse(decayed.settled)

    let end = BBAComponent.inertialDecay(x0: 100, v0: -40, t: 0.2, durationSec: 0.2)
    XCTAssertEqual(end.offset, 0, accuracy: 1e-9)
    XCTAssertTrue(end.settled)

    let spring = BBAComponent.resolveBindingSpring(.string("springBounce(0.4, 0.2)"))
    XCTAssertNotNil(spring)
    XCTAssertEqual(spring!.omega, (2.0 * Double.pi) / 0.4, accuracy: 1e-6)
    XCTAssertEqual(spring!.zeta, 0.8, accuracy: 1e-6)
  }
}
