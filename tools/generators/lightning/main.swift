import Foundation

/// Bakes strikes from the iOS lightning generator (the source of truth,
/// compiled in from Brainblast-iOS by `bake.sh`) into
/// `animations/coinLightning.bba.json`: one timeline per strike at its 49
/// ticks a second, each drawing a held `strokes` key, plus a random sequence
/// over all of them.

let arguments = CommandLine.arguments
let strikeCount = arguments.count > 1 ? Int(arguments[1]) ?? 16 : 16
let output = arguments.count > 2 ? arguments[2] : "animations/coinLightning.bba.json"

func encode(_ frame: LightningBolt.Frame) -> String {
  frame.strokes.map { stroke in
    stroke.points.map { point in
      "\(Int((point.x * 1000).rounded())),\(Int((point.y * 1000).rounded())),\(Int((point.width * 1000).rounded()))"
    }.joined(separator: " ")
  }.joined(separator: "|")
}

var timelines: [String: Any] = [:]
var names: [String] = []
for index in 0..<strikeCount {
  let seed = UInt64(index + 1)
  let clip = LightningBolt.Generator.buttonCrawl.clip(seed: seed)
  var keys: [[Any]] = []
  var tick = 0
  for frame in clip.frames {
    keys.append([tick, encode(frame)])
    tick += frame.hold
  }
  keys.append([tick, ""])
  let name = "strike\(index)"
  names.append(name)
  timelines[name] = [
    "doc": "Generator seed \(seed): \(clip.activeTicks) ticks striking, \(clip.restTicks) resting.",
    "duration": clip.loopTicks,
    "tracks": [["target": "bolt", "prop": "strokes", "keys": keys]],
  ]
}

let document: [String: Any] = [
  "$schema": "../spec/bba.schema.json",
  "bba": 0,
  "name": "coinLightning",
  "doc":
    "Lightning crawling over the current level coin: \(strikeCount) strikes baked from the iOS LightningBolt.Generator.buttonCrawl (seeds 1-\(strikeCount)) by tools/generators/lightning, each drawing held for its ticks at 49 per second, then a rest. The randomStrikes sequence plays them in seeded random order forever. Source: iOS LightningBoltView(.randomStrikes), web LightningBolt.tsx.",
  "fps": 49,
  "params": [
    "boxWidth": ["default": 84, "doc": "Width of the coin's face-plus-ledge box, points"],
    "boxHeight": ["default": 74, "doc": "Height of the coin's face-plus-ledge box, points"],
    "widthScale": ["default": 1, "doc": "Multiplies every stroke width; 1 matches the reference"],
    "boltSeed": ["default": 1, "doc": "Seeds the order strikes play in"],
  ],
  "nodes": [
    "bolt": [
      "type": "strokes", "x": "boxWidth / 2", "y": "boxHeight / 2", "width": "boxWidth", "height": "boxHeight",
      "fill": "token:shared.accents.lightning", "widthScale": "widthScale",
      "doc": "Strokes in thousandths of the box; it spills past the box where the bolt crosses the ring.",
    ]
  ],
  "timelines": timelines,
  "sequences": ["randomStrikes": ["random": names, "seed": "boltSeed"]],
  "reduceMotion": "skip",
]

let data = try JSONSerialization.data(withJSONObject: document, options: [.sortedKeys, .withoutEscapingSlashes])
try data.write(to: URL(fileURLWithPath: output))
print("wrote \(output) with \(strikeCount) strikes")
