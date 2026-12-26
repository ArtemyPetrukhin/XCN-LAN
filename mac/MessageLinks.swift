import SwiftUI

extension Model {
  func addressForMessage(_ item: Obj) -> String? {
    guard state.i("messageLinkAPI") > 0, canJump, item.seq > 0, item.s("room") != me,
      !item.b("deleted"), !chat(item.s("room")).isEmpty, !base.isEmpty, !workspaceID.isEmpty
    else { return nil }
    return base + "/#m/" + workspaceID + "/" + String(item.seq)
  }

  func localMessageAddress(_ url: URL) -> Bool {
    guard let origin = URL(string: base), let proto = url.scheme?.lowercased(),
      ["https", "http"].contains(proto), proto == origin.scheme?.lowercased(),
      let host = url.host?.lowercased(), host == origin.host?.lowercased(),
      url.user == nil, url.password == nil, url.query == nil,
      url.path == "/", url.fragment?.hasPrefix("m/") == true
    else { return false }
    let fallback = proto == "https" ? 443 : 80
    return (url.port ?? fallback) == (origin.port ?? fallback)
  }

  func referenceIn(_ item: Obj) -> URL? {
    let raw = item.s("text")
    guard raw.utf8.count <= 250, raw.contains("#m/") else { return nil }
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.contains(where: \.isWhitespace),
      let url = URL(string: text),
      localMessageAddress(url), let hash = url.fragment, parsedReference(hash) != nil
    else { return nil }
    return url
  }

  func copyMessageAddress(_ item: Obj) {
    menuSeq = 0
    guard let link = addressForMessage(item) else { return }
    copyText(link)
    hint("Ссылка скопирована · Только для участников чата")
  }

  func parsedReference(_ hash: String) -> (String, Int)? {
    JoinAddress.messageReference(hash)
  }

  func followMessageAddress(_ link: URL) {
    guard localMessageAddress(link), let hash = link.fragment else { return }
    messageLinkRequest?.cancel()
    guard let (spaceID, seq) = parsedReference(hash) else {
      hint("Проверьте ссылку на сообщение")
      return
    }
    guard spaceID == workspaceID else {
      hint("Это ссылка на другое пространство ХСН")
      return
    }
    guard state.i("messageLinkAPI") > 0, canJump else {
      hint("Обновите ХСН на Mac организатора, чтобы открывать ссылки на сообщения")
      return
    }
    guard connected else {
      hint("Нет связи. Попробуйте после подключения")
      return
    }
    guard recording == nil else {
      hint("Сначала завершите запись")
      return
    }
    let session = discussion.session
    let source = room
    let oldSearch = searchThread
    // Use only the already authenticated server, even if the link came from
    // an untrusted message. Locating the number never grants membership.
    messageLinkRequest = Task { [weak self] in
      guard let self else { return }
      do {
        let target = try await self.api("locate", ["seq": seq])
        guard !Task.isCancelled, session == self.discussion.session, source == self.room,
          self.modal.isEmpty, oldSearch == self.searchThread, self.recording == nil
        else { return }
        let id = target.s("room")
        guard !self.chat(id).isEmpty, id != self.me, seq == target.seq else {
          self.sync()
          self.hint("Обновляем список чатов. Откройте ссылку ещё раз.")
          return
        }
        self.messageLinkRequest = nil
        if id != self.room || self.searchThread
          || (self.inDiscussion && self.discussion.seq != target.i("thread"))
        {
          self.openChat(id)
        }
        self.notice = ""
        self.openMessage(seq, source: .link)
      } catch is CancellationError {} catch {
        if !Task.isCancelled && session == self.discussion.session && source == self.room {
          self.hint(self.describe(error))
        }
      }
    }
  }
}

struct MessageReference: View {
  @EnvironmentObject var m: Model
  let url: URL
  let solid: Bool
  var body: some View {
    Button {
      m.followMessageAddress(url)
    } label: {
      HStack(spacing: 9) {
        Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 15))
          .foregroundStyle(solid ? Color.onAccent : m.accent)
          .frame(width: 32, height: 32).background(
            (solid ? Color.onAccent : m.accent).opacity(0.13),
            in: RoundedRectangle(cornerRadius: 10))
        VStack(alignment: .leading, spacing: 3) {
          Text("К сообщению").font(.system(size: 14, weight: .semibold))
          Text("Для участников чата").font(.system(size: 12)).opacity(0.8)
        }
        Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .medium))
      }.padding(.vertical, 4).contentShape(Rectangle())
    }.help(url.absoluteString).accessibilityLabel("Перейти к сообщению")
  }
}
