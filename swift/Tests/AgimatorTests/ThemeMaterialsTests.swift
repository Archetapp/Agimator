import Agimator
import Foundation
import XCTest

/// Checks Swift's theme `materials` and scene3d `use` against `fixtures/scene3d/themeMaterials.expected.json`.
final class ThemeMaterialsTests: XCTestCase {
  static let root = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent()

  private func read(_ path: String) throws -> String {
    try String(contentsOf: Self.root.appendingPathComponent(path), encoding: .utf8)
  }

  func testThemeMaterialsFixtureMatchesReference() throws {
    let theme = try BBATheme(json: read("fixtures/scene3d/themeMaterials.theme.json"))
    let doc = try BBADocument(json: read("fixtures/scene3d/themeMaterials.bba.json")).themed(theme)
    let expected = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(read("fixtures/scene3d/themeMaterials.expected.json").utf8)) as? [String: Any])
    let expectedMaterials = try XCTUnwrap(expected["materials"] as? [String: [String: Any]])
    let scene = try BBAScene3DEvaluator.prepare(doc, resolveColor: theme.colorResolver(.light))
    XCTAssertEqual(Set(scene.materials.keys), Set(expectedMaterials.keys))
    func close(_ actual: Double, _ value: Any?, _ label: String) {
      guard let number = value as? Double else { return XCTFail("\(label): expected a number") }
      XCTAssertEqual(actual, number, accuracy: 1e-5, label)
    }
    func closeRGBA(_ actual: BBARGBA, _ value: Any?, _ label: String) {
      guard let parts = value as? [Double], parts.count == 4 else { return XCTFail("\(label): expected RGBA") }
      close(actual.red, parts[0], "\(label).r")
      close(actual.green, parts[1], "\(label).g")
      close(actual.blue, parts[2], "\(label).b")
      close(actual.alpha, parts[3], "\(label).a")
    }
    for (name, fields) in expectedMaterials {
      let m = try XCTUnwrap(scene.materials[name], name)
      closeRGBA(m.color, fields["color"], "\(name).color")
      closeRGBA(m.emissive, fields["emissive"], "\(name).emissive")
      closeRGBA(m.attenuationColor, fields["attenuationColor"], "\(name).attenuationColor")
      close(m.roughness, fields["roughness"], "\(name).roughness")
      close(m.metalness, fields["metalness"], "\(name).metalness")
      close(m.emissiveIntensity, fields["emissiveIntensity"], "\(name).emissiveIntensity")
      close(m.opacity, fields["opacity"], "\(name).opacity")
      close(m.clearcoat, fields["clearcoat"], "\(name).clearcoat")
      close(m.iridescence, fields["iridescence"], "\(name).iridescence")
      close(m.sheen, fields["sheen"], "\(name).sheen")
      closeRGBA(m.sheenColor, fields["sheenColor"], "\(name).sheenColor")
      close(m.sheenRoughness, fields["sheenRoughness"], "\(name).sheenRoughness")
      close(m.anisotropy, fields["anisotropy"], "\(name).anisotropy")
      close(m.anisotropyRotation, fields["anisotropyRotation"], "\(name).anisotropyRotation")
      close(m.transmission, fields["transmission"], "\(name).transmission")
      close(m.ior, fields["ior"], "\(name).ior")
      close(m.thickness, fields["thickness"], "\(name).thickness")
      close(m.dispersion, fields["dispersion"], "\(name).dispersion")
      close(m.attenuationDistance, fields["attenuationDistance"], "\(name).attenuationDistance")
      XCTAssertEqual(m.wrap, fields["wrap"] as? String, "\(name).wrap")
      XCTAssertEqual(m.doubleSided, fields["doubleSided"] as? Bool, "\(name).doubleSided")
      XCTAssertEqual(m.proceduralTexture, fields["proceduralTexture"] as? String, "\(name).proceduralTexture")
    }
  }

  func testWorkspaceThemeLoadsItsMaterialLibrary() throws {
    let theme = try BBATheme(json: read("theme/agimator.theme.json"))
    XCTAssertGreaterThanOrEqual(theme.materials.count, 25)
    let frosted = try XCTUnwrap(theme.materials["material.glass.frosted"])
    XCTAssertNil(frosted.use)
    XCTAssertEqual(frosted.transmission, .number(1))
  }
}
