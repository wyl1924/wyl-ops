// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "WylOpsCore",
    platforms: [
        .iOS(.v16),
        .macOS(.v13),
    ],
    products: [
        .library(name: "WylOpsCore", targets: ["WylOpsCore"]),
        .executable(name: "WylOpsCoreSelfTest", targets: ["WylOpsCoreSelfTest"]),
    ],
    targets: [
        .target(
            name: "WylOpsCore",
            path: "Sources/WylOpsCore"
        ),
        .executableTarget(
            name: "WylOpsCoreSelfTest",
            dependencies: ["WylOpsCore"],
            path: "Sources/WylOpsCoreSelfTest"
        ),
        .testTarget(
            name: "WylOpsCoreTests",
            dependencies: ["WylOpsCore"],
            path: "Tests/WylOpsCoreTests"
        ),
    ]
)
