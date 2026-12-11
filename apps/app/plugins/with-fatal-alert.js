/**
 * Config plugin: in release builds, a fatal React Native error shows its
 * message in an alert (with Copy) instead of aborting the app (T-0595).
 *
 * TestFlight builds 2 and 3 aborted ~0.8 s after launch on expo-updates'
 * error-recovery queue, which re-raises the fatal error as an NSException;
 * the crash log carries no message, and the JS-side handler in index.js
 * never saw it (bridgeless reports startup errors natively). Our handlers are
 * installed first thing in didFinishLaunching, so expo-updates keeps them as
 * its "previous" handlers and calls them just before it would crash: we show
 * the message and park that background queue, so the app stays up to read it.
 * The message is also kept in UserDefaults (madeof.lastFatal).
 */
const { withAppDelegate } = require('expo/config-plugins');

const MARK = '// madeof: fatal alert (T-0595)';

const CALL = `
    ${MARK}
    madeofInstallFatalAlert()
`;

const HELPERS = `

${MARK}
fileprivate func madeofShowFatal(_ message: String) {
  UserDefaults.standard.set(message, forKey: "madeof.lastFatal")
  let show = {
    let alert = UIAlertController(
      title: "Made Of hit a problem starting",
      message: String(message.prefix(1500)),
      preferredStyle: .alert
    )
    alert.addAction(UIAlertAction(title: "Copy", style: .default) { _ in
      UIPasteboard.general.string = message
    })
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    var top = scene?.keyWindow?.rootViewController ?? scene?.windows.first?.rootViewController
    if top == nil, let scene = scene {
      let window = UIWindow(windowScene: scene)
      window.rootViewController = UIViewController()
      window.makeKeyAndVisible()
      madeofFatalWindow = window
      top = window.rootViewController
    }
    while let presented = top?.presentedViewController { top = presented }
    top?.present(alert, animated: true)
  }
  if Thread.isMainThread {
    show()
  } else {
    DispatchQueue.main.async(execute: show)
    // Park this queue (expo-updates' error recovery) so it never raises.
    DispatchSemaphore(value: 0).wait()
  }
}

fileprivate var madeofFatalWindow: UIWindow?

fileprivate func madeofInstallFatalAlert() {
#if !DEBUG
  RCTSetFatalHandler { error in
    guard let error = error else { return }
    let nsError = error as NSError
    let stack = nsError.userInfo[RCTJSStackTraceKey] as? [[String: Any]]
    madeofShowFatal(RCTFormatError(nsError.localizedDescription, stack, 0))
  }
  RCTSetFatalExceptionHandler { exception in
    guard let exception = exception else { return }
    madeofShowFatal("\\(exception.name.rawValue): \\(exception.reason ?? "")")
  }
#endif
}
`;

module.exports = function withFatalAlert(config) {
  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') throw new Error('with-fatal-alert: expected a Swift AppDelegate');
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    const anchor = /didFinishLaunchingWithOptions launchOptions:[^)]*\)\s*->\s*Bool\s*\{/;
    if (!anchor.test(src)) throw new Error('with-fatal-alert: didFinishLaunching not found in AppDelegate.swift');
    src = src.replace(anchor, (m) => m + CALL);
    cfg.modResults.contents = src + HELPERS;
    return cfg;
  });
};
