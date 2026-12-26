import SwiftUI

// Measure what AppKit actually clips inside the live scroll view. A SwiftUI
// transition can deliver disappear / preference changes for a previous copy
// of a row after the replacement is already on screen.
struct VisibleMessage: NSViewRepresentable {
  @EnvironmentObject var model: Model
  let seq: Int
  var main = false

  final class Probe: NSView {
    weak var model: Model?
    var session: UUID?
    var seq = 0
    var main = false
    private weak var clip: NSClipView?
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      observe()
      changed()
    }
    override func layout() {
      super.layout()
      observe()
      changed()
    }
    func observe() {
      let next = enclosingScrollView?.contentView
      guard clip !== next else { return }
      let center = NotificationCenter.default
      center.removeObserver(self)
      clip = next
      if let next {
        postsFrameChangedNotifications = true
        center.addObserver(
          self, selector: #selector(changed),
          name: NSView.frameDidChangeNotification, object: self)
        next.postsBoundsChangedNotifications = true
        center.addObserver(
          self, selector: #selector(changed),
          name: NSView.boundsDidChangeNotification, object: next)
        center.addObserver(
          self, selector: #selector(changed),
          name: NSView.frameDidChangeNotification, object: next)
      }
    }
    var onScreen: Bool {
      guard window != nil, let clip = enclosingScrollView?.contentView,
        !isHiddenOrHasHiddenAncestor, !bounds.isEmpty
      else { return false }
      let part = convert(bounds, to: clip).intersection(clip.bounds)
      return !part.isEmpty && part.height >= min(12, bounds.height)
    }
    @objc func changed() { model?.measureAfterLayout() }
  }
  func makeNSView(context: Context) -> Probe { Probe() }
  func updateNSView(_ probe: Probe, context: Context) {
    probe.model = model
    probe.session = model.discussion.session
    probe.seq = seq
    probe.main = main
    model.visibilityProbes.add(probe)
    probe.changed()
  }
  static func dismantleNSView(_ probe: Probe, coordinator: ()) {
    let model = probe.model
    model?.visibilityProbes.remove(probe)
    probe.model = nil
    NotificationCenter.default.removeObserver(probe)
    model?.measureAfterLayout()
  }
}

extension Model {
  // A visibility event only schedules a check. Always sample the current
  // scroll position again before sending a receipt or using a search hit.
  private func onScreen(main: Bool) -> Set<Int> {
    var ids = Set<Int>()
    for row in visibilityProbes.allObjects
    where row.main == main && row.session == discussion.session && row.onScreen {
      ids.insert(row.seq)
    }
    return ids
  }
  var visibleRows: Set<Int> { onScreen(main: false) }
  var visibleMain: Set<Int> { onScreen(main: true) }
  func measureAfterLayout() {
    guard !visibilityUpdatePending else { return }
    visibilityUpdatePending = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.visibilityUpdatePending = false
      let main = self.visibleMain
      let targets = self.visibleRows
      guard main != self.observedMain || targets != self.observedTargets else { return }
      self.observedMain = main
      self.observedTargets = targets
      if self.jump?.source == .pending {
        self.read(self.visibleResult)
      } else if self.inDiscussion, self.jump == nil, let last = self.timeline.last?.seq,
        targets.contains(last) {
        self.read(last)
      } else {
        self.checkReadRange()
      }
    }
  }
}
