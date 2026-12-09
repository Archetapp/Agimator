// Prints UIKit's own rounded-rect outlines for the continuousPath cases in
// fixtures/corners/corners.expected.json, as fixtures/corners/uikit-reference.json.
// Build for Mac Catalyst so UIKit is available: see tools/generators/corners/bake.sh.
import UIKit

struct Case: Decodable {
  let style: String
  let size: [Double]
  let corners: [Double]
}
struct File: Decodable { let cases: [Case] }

func number(_ value: CGFloat) -> Double { (Double(value) * 1e6).rounded() / 1e6 }

func segments(_ path: CGPath) -> [[Any]] {
  var out: [[Any]] = []
  path.applyWithBlock { element in
    let e = element.pointee
    let p = e.points
    switch e.type {
    case .moveToPoint: out.append(["M", number(p[0].x), number(p[0].y)])
    case .addLineToPoint: out.append(["L", number(p[0].x), number(p[0].y)])
    case .addCurveToPoint:
      out.append(["C", number(p[0].x), number(p[0].y), number(p[1].x), number(p[1].y), number(p[2].x), number(p[2].y)])
    case .closeSubpath: out.append(["Z"])
    default: break
    }
  }
  return out
}

let input = try JSONDecoder().decode(File.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
var cases: [[String: Any]] = []
for item in input.cases where item.style == "continuousPath" && Set(item.corners).count == 1 {
  let width = item.size[0], height = item.size[1]
  let radius = min(item.corners[0], width / 2, height / 2)
  let path = UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: width, height: height), cornerRadius: radius).cgPath
  cases.append(["size": item.size, "radius": radius, "outline": segments(path)])
}
let doc: [String: Any] = [
  "doc": "UIBezierPath(roundedRect:cornerRadius:) outlines for the continuousPath cases, radius clamped to half the shorter side as the format does. Written by tools/generators/corners/bake.sh on Mac Catalyst.",
  "cases": cases,
]
let data = try JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys])
FileHandle.standardOutput.write(data)
