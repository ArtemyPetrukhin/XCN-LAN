import SwiftUI

// Use the last displayed instant as our timebase. A suspended timeline
// advances by zero on its first frame back, including after system sleep.
final class MotionTime {
  private var previous: TimeInterval?
  private(set) var elapsed: TimeInterval = 0
  func pause() { previous = nil }
  @discardableResult
  func step(_ now: TimeInterval, paused: Bool) -> TimeInterval {
    if paused {
      pause()
      return 0
    }
    let dt = min(0.08, max(0, now - (previous ?? now)))
    previous = now
    elapsed += dt
    return dt
  }
}

struct MotionWindow: Equatable {
  var visible = false
  var focused = false
  var lowPower = false

  var running: Bool { visible && focused }
}

// A separate photo/document panel can take focus without completely
// occluding the main window. Observe the panel change as well as visibility.
struct WindowExposure: NSViewRepresentable {
  @Binding var state: MotionWindow
  final class Probe: NSView {
    var callback: ((MotionWindow) -> Void)?
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      let center = NotificationCenter.default
      center.removeObserver(self)
      if let window {
        for event in [
          NSWindow.didChangeOcclusionStateNotification, NSWindow.didBecomeKeyNotification,
          NSWindow.didResignKeyNotification,
        ] {
          center.addObserver(self, selector: #selector(update), name: event, object: window)
        }
        for event in [
          NSApplication.didResignActiveNotification, NSApplication.didBecomeActiveNotification,
          .NSProcessInfoPowerStateDidChange,
        ] {
          center.addObserver(self, selector: #selector(update), name: event, object: nil)
        }
      }
      update()
    }

    @objc private func update() {
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        let snapshot = MotionWindow(
          visible: self.window?.occlusionState.contains(.visible) == true,
          focused: NSApp.isActive && self.window?.isKeyWindow == true,
          lowPower: ProcessInfo.processInfo.isLowPowerModeEnabled)
        self.callback?(snapshot)
      }
    }
  }
  func makeNSView(context: Context) -> Probe {
    let view = Probe()
    view.callback = { if state != $0 { state = $0 } }
    return view
  }
  func updateNSView(_ view: Probe, context: Context) {}
  static func dismantleNSView(_ view: Probe, coordinator: ()) {
    NotificationCenter.default.removeObserver(view)
    view.callback = nil
  }
}
