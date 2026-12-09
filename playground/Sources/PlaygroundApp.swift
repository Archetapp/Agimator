import UIKit

/// A blank app for trying BrainblastAnimator files away from Brainblast:
/// it plays every bundled animation and replays edits streamed from the
/// editor (`npm run editor`) as they arrive.
@main
final class PlaygroundApp: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
    configuration.delegateClass = PlaygroundSceneDelegate.self
    return configuration
  }
}

/// Shows the playground's Animations and Components tabs in each window scene. Launch with `-tab components` to open on components, `-slowAnimations YES` to run Core Animation at a tenth of its speed for checking transitions, and `-measureBakes YES` to time every timeline's and state change's bake (BakeBenchmark).
final class PlaygroundSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: windowScene)
    let animations = PlaygroundViewController()
    animations.tabBarItem = UITabBarItem(title: "Animations", image: UIImage(systemName: "play.circle"), tag: 0)
    let components = ComponentsViewController()
    components.tabBarItem = UITabBarItem(title: "Components", image: UIImage(systemName: "square.on.square"), tag: 1)
    let tabs = UITabBarController()
    tabs.viewControllers = [animations, components]
    tabs.selectedIndex = UserDefaults.standard.string(forKey: "tab") == "components" ? 1 : 0
    window.rootViewController = tabs
    if UserDefaults.standard.bool(forKey: "slowAnimations") { window.layer.speed = 0.1 }
    window.makeKeyAndVisible()
    self.window = window
    BakeBenchmark.runIfAsked(in: window)
  }
}
