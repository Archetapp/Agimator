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
    .testTarget(
      name: "AgimatorTests",
      dependencies: ["Agimator", "AgimatorLibrary"],
      path: "swift/Tests/AgimatorTests"
    ),
  ]
)
