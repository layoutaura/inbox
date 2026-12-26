// swift-tools-version: 5.7
import PackageDescription

let package = Package(
    name: "LayoutAuraInbox",
    platforms: [
        .iOS(.v15)
    ],
    products: [
        .library(
            name: "LayoutAuraInbox",
            targets: ["LayoutAuraInbox"]
        )
    ],
    targets: [
        .target(
            name: "LayoutAuraInbox",
            path: "sdk/swift",
            sources: ["LayoutAuraInbox.swift"]
        )
    ]
)
