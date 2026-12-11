// swift-tools-version: 6.0

import PackageDescription

let package = Package(
  name: "Agimator",
  platforms: [
    .iOS(.v17),
    .macOS(.v14),
  ],
  products: [
    .library(name: "Agimator", targets: ["Agimator"]),
    .library(name: "AgimatorLibrary", targets: ["AgimatorLibrary"]),
  ],
  targets: [
    .target(
      name: "Agimator",
      path: "swift/Sources/Agimator"
    ),
    .target(
      name: "AgimatorLibrary",
      dependencies: ["Agimator"],
      path: "swift/Sources/AgimatorLibrary",
      resources: [.copy("Images")]
    ),
    // `agimator codegen-file --lang swift` output (fixtures/standalone/swift, written by `npm run bba -- codegen`),
    // compiled against the Agimator runtime alone: a generated file that needs AgimatorLibrary fails `swift build`.
    // Not a product, so apps that depend on this package never build it.
    .target(
      name: "AgimatorStandaloneCheck",
      dependencies: ["Agimator"],
      path: "fixtures/standalone/swift"
    ),
    .testTarget(
      name: "AgimatorStandaloneTests",
      dependencies: ["Agimator", "AgimatorStandaloneCheck"],
      path: "swift/Tests/AgimatorStandaloneTests"
    ),
    .testTarget(
      name: "AgimatorTests",
      dependencies: ["Agimator", "AgimatorLibrary"],
      path: "swift/Tests/AgimatorTests"
    ),
  ]
)
