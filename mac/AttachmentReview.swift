import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct PickedAttachment: Identifiable {
  let id = UUID()
  let url: URL
  let size: Int
  let issue: String
  var name: String { url.lastPathComponent }
  init(_ url: URL) {
    self.url = url
    let info = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
    size = info?.fileSize ?? 0
    if info?.isRegularFile != true {
      issue = "Нужен файл"
    } else if size < 1 {
      issue = "Пустой файл"
    } else if size > 50 * 1024 * 1024 {
      issue = "Больше 50 МБ"
    } else {
      issue = ""
    }
  }
  static func display(_ n: Int) -> String {
    var value = Double(n)
    var unit = 0
    let labels = ["Б", "КБ", "МБ", "ГБ"]
    while value >= 1024 && unit < labels.count - 1 {
      value /= 1024
      unit += 1
    }
    return value.formatted(
      .number.locale(Locale(identifier: "ru_RU")).precision(.fractionLength(0...1))) + " "
      + labels[unit]
  }
}

struct UploadReview: Identifiable {
  let id = UUID()
  let item: UploadSelection
  var choices: [PickedAttachment]
  var caption: String
  var issue: String {
    if choices.isEmpty { return "Выберите файлы." }
    if choices.count > 10 { return "Оставьте до 10 файлов за одну отправку." }
    if choices.contains(where: { !$0.issue.isEmpty }) {
      return "Уберите папки, пустые файлы и файлы больше 50 МБ."
    }
    return caption.messageBody.unicodeScalars.count > messageLimit
      ? "Сократите подпись до 12 000 символов." : ""
  }
  mutating func move(_ index: Int, _ offset: Int) {
    guard choices.indices.contains(index), choices.indices.contains(index + offset) else { return }
    let file = choices.remove(at: index)
    choices.insert(file, at: index + offset)
  }
}

extension Model {
  func pickAttachments() {
    guard !readOnly, recording == nil, transferHere == nil else { return }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = true
    panel.canChooseDirectories = false
    panel.canChooseFiles = true
    panel.prompt = "Выбрать"
    let key = draftKey
    let device = uploadDevice
    let endpoint = base
    guard panel.runModal() == .OK, draftKey == key, device == uploadDevice, endpoint == base else {
      return
    }
    attachFiles(panel.urls)
  }
  @discardableResult func attachFiles(_ urls: [URL]) -> Bool {
    guard !readOnly, !room.isEmpty, modal.isEmpty, !current.isEmpty, let first = urls.first,
      urls.allSatisfy(\.isFileURL)
    else { return false }
    guard recording == nil, transferHere == nil, edit.seq == 0 else {
      hint("Сначала завершите запись, загрузку или правку.")
      return false
    }
    if urls.count == 1 {
      upload(first)
      return true
    }
    guard urls.count <= 100 else {
      hint("Выберите до 10 файлов за один раз.")
      return false
    }
    let review = UploadReview(
      item: UploadSelection(first, model: self), choices: urls.map(PickedAttachment.init),
      caption: drafts[draftKey] ?? "")
    uploadReview = review
    documentTickets[draftKey] = review.id.uuidString
    modal = "attachments"
    return true
  }
  func sendReviewed(_ review: UploadReview) {
    guard modal == "attachments", review.id == uploadReview?.id, review.issue.isEmpty,
      let first = review.choices.first, review.item.valid(in: self), review.item.key == draftKey,
      transferHere == nil, recording == nil, edit.seq == 0, !readOnly
    else {
      hint("Чат изменился. Выберите файлы заново.")
      return
    }
    var selected = review.item
    selected.name = first.name
    selected.source = .file(first.url, temporary: false)
    selected.context["text"] = review.caption.messageBody
    selected.remainder = review.choices.dropFirst().map(\.url)
    selected.batchSize = review.choices.count
    if documentTickets[draftKey] == review.id.uuidString {
      documentTickets[draftKey] = selected.ticket
    }
    modal = ""
    beginUpload(selected)
  }
}

private func tinyPreview(_ url: URL) -> CGImage? {
  guard let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .image),
    let input = CGImageSourceCreateWithURL(
      url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary)
  else { return nil }
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 112,
    kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true,
  ]
  return CGImageSourceCreateThumbnailAtIndex(input, 0, options as CFDictionary)
}

private struct AttachmentThumbnail: View {
  let file: PickedAttachment
  @State private var preview: CGImage?
  @EnvironmentObject var m: Model
  var body: some View {
    ZStack {
      if let preview {
        Image(decorative: preview, scale: 1).resizable().scaledToFill()
      } else {
        Image(systemName: "doc.text").font(.system(size: 17)).foregroundStyle(m.accent)
      }
    }.frame(width: 38, height: 38).background(m.accent.opacity(0.10)).clipShape(
      RoundedRectangle(cornerRadius: 11)
    )
    .accessibilityHidden(true)
    .task {
      guard file.issue.isEmpty, preview == nil else { return }
      let url = file.url
      let image = await Task.detached(priority: .utility) { tinyPreview(url) }.value
      if !Task.isCancelled { preview = image }
    }
  }
}

struct AttachmentReview: View {
  @EnvironmentObject var m: Model
  @State private var draft: UploadReview
  init(_ review: UploadReview) { _draft = State(initialValue: review) }
  var body: some View {
    VStack(alignment: .leading, spacing: 11) {
      HStack(spacing: 5) {
        Image(systemName: "paperclip").foregroundStyle(m.accent)
        Text(m.title(m.chat(draft.item.room))).lineLimit(1).truncationMode(.tail)
        if draft.item.context.i("thread") > 0 { Text("· Ветка") }
        if !draft.item.collection.isEmpty { Text("· " + draft.item.collection).lineLimit(1) }
        Spacer()
        Text("\(draft.choices.count) из 10").monospacedDigit().fixedSize()
      }.font(.system(size: 13)).foregroundStyle(Color.muted)
      Divider()
      ScrollViewReader { scroll in
        ScrollView {
          LazyVStack(spacing: 0) {
            ForEach(Array(draft.choices.enumerated()), id: \.element.id) { i, file in
              HStack(spacing: 3) {
                AttachmentThumbnail(file: file).padding(.trailing, 6)
                VStack(alignment: .leading, spacing: 2) {
                  Text(file.name).font(.system(size: 14, weight: .medium)).lineLimit(1)
                    .truncationMode(.middle).help(file.name)
                  Text(file.issue.isEmpty ? PickedAttachment.display(file.size) : file.issue).font(
                    .system(size: 12)
                  ).foregroundStyle(file.issue.isEmpty ? Color.muted : Color.danger)
                }.frame(maxWidth: .infinity, alignment: .leading)
                Icon("arrow.up", "Выше · " + file.name) {
                  draft.move(i, -1)
                  scroll.scrollTo(file.id)
                }.disabled(i == 0)
                Icon("arrow.down", "Ниже · " + file.name) {
                  draft.move(i, 1)
                  scroll.scrollTo(file.id)
                }.disabled(i + 1 == draft.choices.count)
                Icon("trash", "Убрать · " + file.name) {
                  draft.choices.removeAll { $0.id == file.id }
                  if draft.choices.isEmpty { m.modal = "" }
                }.foregroundStyle(Color.danger)
              }.frame(height: 53).id(file.id)
            }
          }
        }.frame(height: CGFloat(min(5, draft.choices.count)) * 53)
      }
      TextField("Подпись к первому файлу", text: $draft.caption, axis: .vertical).lineLimit(1...3)
        .textFieldStyle(.plain).font(.system(size: 14)).padding(12).background(
          Color.surface, in: RoundedRectangle(cornerRadius: 13))
      let help =
        draft.item.context.i("reply") > 0
        ? "Цитата и подпись будут у первого файла." : "Файлы придут по очереди."
      Text(draft.issue.isEmpty ? help : draft.issue).font(.system(size: 13)).foregroundStyle(
        draft.issue.isEmpty ? Color.muted : Color.danger
      ).fixedSize(horizontal: false, vertical: true)
      let size = draft.choices.filter { $0.issue.isEmpty }.reduce(0) { $0 + $1.size }
      Big("Отправить · " + PickedAttachment.display(size)) { m.sendReviewed(draft) }.disabled(
        !draft.issue.isEmpty
      ).opacity(draft.issue.isEmpty ? 1 : 0.46).keyboardShortcut(.return, modifiers: .command)
    }.buttonStyle(.plain)
  }
}
