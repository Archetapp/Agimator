import Foundation

extension BBARawScene3D {
  /// Reads and checks scene3d's RFC-11 `toneMapping`, `dither` and `edrHeadroomMax` (messages match the web runtime).
  static func loadViewTransform(_ root: [String: JSONValue], issues: inout [BBAIssue]) -> (
    toneMapping: BBAToneMapping?, dither: Bool, edrHeadroomMax: Double
  ) {
    var toneMapping: BBAToneMapping?
    if let raw = root["toneMapping"] {
      if let mapping = raw.string.flatMap(BBAToneMapping.init(rawValue:)) {
        toneMapping = mapping
      } else {
        let names = BBAToneMapping.allCases.map { "\"\($0.rawValue)\"" }.joined(separator: ", ")
        issues.append(BBAIssue(path: "scene3d.toneMapping", message: "Must be \(names)"))
      }
    }
    var dither = false
    if let raw = root["dither"] {
      if let flag = raw.bool { dither = flag } else {
        issues.append(BBAIssue(path: "scene3d.dither", message: "Must be true or false"))
      }
    }
    var edrHeadroomMax = 1.0
    if let raw = root["edrHeadroomMax"] {
      if let value = raw.number, value >= 1, value <= 16 {
        edrHeadroomMax = value
      } else {
        issues.append(BBAIssue(path: "scene3d.edrHeadroomMax", message: "Must be a number from 1 to 16 (times SDR white)"))
      }
    }
    return (toneMapping, dither, edrHeadroomMax)
  }
}
