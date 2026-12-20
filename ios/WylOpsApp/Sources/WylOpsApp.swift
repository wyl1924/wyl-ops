#if canImport(UIKit) && canImport(SwiftUI)
import SwiftUI
import WylOpsCore

@main
struct WylOpsApp: App {
    var body: some Scene {
        WindowGroup {
            WylWebViewContainer()
                .ignoresSafeArea(.container, edges: .bottom)
                .background(Color(red: 14 / 255, green: 19 / 255, blue: 27 / 255))
                .preferredColorScheme(.dark)
        }
    }
}
#endif
