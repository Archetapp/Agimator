import Foundation

/// Idiomatic `Agimator` typealiases over the core cross-platform runtime types.
public typealias AgimatorDocument = BBADocument
public typealias AgimatorPlayer = BBAPlayer
public typealias AgimatorColorResolver = BBAColorResolver
public typealias AgimatorRGBA = BBARGBA
public typealias AgimatorScene3D = BBAScene3D
public typealias AgimatorScene3DEvaluator = BBAScene3DEvaluator
public typealias AgimatorScene3DEvaluatedPose = BBAScene3DEvaluatedPose
public typealias AgimatorComponentTexture = BBAComponentTexture

#if canImport(SceneKit)
public typealias AgimatorPlatformImage = BBAPlatformImage
public typealias AgimatorScene3DController = BBAScene3DController
public typealias AgimatorScene3DView = BBAScene3DView
public typealias AgimatorScene3DViewContainer = BBAScene3DViewContainer
public typealias AgimatorScene3DSnapshotRenderer = BBAScene3DSnapshotRenderer
public typealias AgimatorFlightStageController = BBAFlightStageController
public typealias AgimatorFlightStageOverlay = BBAFlightStageOverlay
public typealias AgimatorFlightDestinationAnchor = BBAFlightDestinationAnchor
#endif
