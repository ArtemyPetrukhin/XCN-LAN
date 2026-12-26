import SwiftUI

struct PersonRow: View {
  @EnvironmentObject var m: Model
  let user: Obj
  var showStatus = true
  var body: some View {
    HStack(spacing: 10) {
      Avatar(uid: user.id, size: 38).overlay(alignment: .bottomTrailing) {
        if m.isOnline(user) { OnlineDot() }
      }
      VStack(alignment: .leading, spacing: 3) {
        Text(user.s("name")).font(.system(size: 14, weight: .semibold))
        Text("@" + user.s("nick") + (showStatus && m.isOnline(user) ? " · в сети" : ""))
          .font(.system(size: 12)).foregroundStyle(Color.muted)
      }.lineLimit(1)
      Spacer(minLength: 0)
    }.frame(minHeight: 50).contentShape(Rectangle())
  }
}
struct OnlineDot: View {
  var body: some View {
    Circle().fill(Color.accent).frame(width: 11, height: 11).overlay {
      Circle().strokeBorder(Color.sidebar, lineWidth: 2)
    }
  }
}
struct UserButton: View {
  @EnvironmentObject var m: Model
  @State var hover = false
  let user: Obj
  var selected: Bool? = nil
  var action: (() -> Void)? = nil
  var body: some View {
    Button {
      if let action { action() } else { m.startChat([user.id]) }
    } label: {
      HStack {
        PersonRow(user: user)
        if let selected {
          Image(systemName: selected ? "checkmark.circle.fill" : "circle").font(.system(size: 19))
            .foregroundStyle(selected ? m.accent : Color.muted.opacity(0.6))
        } else {
          Image(systemName: "bubble.left").foregroundStyle(hover ? m.accent : Color.muted)
        }
      }.padding(.horizontal, 10).background(
        hover ? Color.surface : Color.clear, in: RoundedRectangle(cornerRadius: 11)
      ).contentShape(Rectangle())
    }.onHover { hover = $0 }
  }
}
struct ChatCreator: View {
  @EnvironmentObject var m: Model
  @State var group: Bool
  @State var name = ""
  @State var query = ""
  @State var selected = Set<String>()
  @FocusState var focus: Bool
  var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  func select(_ user: Obj) {
    if !group {
      m.startChat([user.id])
      return
    }
    if !selected.insert(user.id).inserted { selected.remove(user.id) }
    query = ""
    focus = true
  }
  var body: some View {
    let people = m.people(query)
    VStack(spacing: 12) {
      ChoiceStrip(items: ["Личный чат", "Группа"], selected: group ? 1 : 0) { i in
        group = i == 1
        focus = true
      }
      if group {
        TextField("Название группы", text: $name).field().onSubmit { focus = true }
      }
      HStack {
        Image(systemName: "magnifyingglass").foregroundStyle(Color.muted)
        TextField("Имя или @ник", text: $query).focused($focus).textFieldStyle(.plain)
          .onSubmit { if let user = people.first { select(user) } }
        if !query.isEmpty {
          Button {
            query = ""
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Color.muted)
          }
        }
      }.padding(.horizontal, 12).frame(height: 38).background(
        Color.surface, in: RoundedRectangle(cornerRadius: 11))
      if group && !selected.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(selected.sorted(), id: \.self) { id in
              Button {
                selected.remove(id)
              } label: {
                HStack(spacing: 6) {
                  Avatar(uid: id, size: 22)
                  Text(m.user(id).s("name")).font(.system(size: 12, weight: .medium))
                  Image(systemName: "xmark").font(.system(size: 10))
                }.padding(.leading, 4).padding(.vertical, 4).padding(.trailing, 10).background(
                  m.accent.opacity(0.13), in: Capsule())
              }
            }
          }
        }.frame(height: 32)
      }
      ScrollView {
        LazyVStack(spacing: 2) {
          ForEach(people, id: \.id) { user in
            UserButton(user: user, selected: group ? selected.contains(user.id) : nil) {
              select(user)
            }
          }
          if people.isEmpty {
            Text(m.users.count <= 1 ? "В пространстве пока только вы" : "Никого не нашли")
              .foregroundStyle(Color.muted).padding(.vertical, 24)
          }
        }
      }.frame(maxHeight: 265)
      if group {
        if title.count > 64 {
          Text("В названии может быть до 64 символов").foregroundStyle(Color.danger)
        }
        let ready = !selected.isEmpty && !title.isEmpty && title.count <= 64
        Big(selected.isEmpty ? "Создать группу" : "Создать группу · \(selected.count + 1) чел.") {
          m.startChat(Array(selected), title)
        }.disabled(!ready).opacity(ready ? 1 : 0.46)
      }
      Button {
        m.modal = "invite"
      } label: {
        Label("Пригласить по ссылке или QR", systemImage: "qrcode")
          .frame(maxWidth: .infinity, minHeight: 28).foregroundStyle(m.accent)
      }
    }.onAppear { focus = true }
  }
}
struct ChatDetails: View {
  @EnvironmentObject var m: Model
  @State var query = ""
  @State var tab = 0
  var group: Bool { m.current.s("kind") == "group" }
  var admin: Bool { group && m.current.s("role") == "admin" }
  var membership: [String: String] {
    Dictionary(uniqueKeysWithValues: m.current.list("people").map { ($0.s("uid"), $0.s("role")) })
  }
  var body: some View {
    let members = membership
    let files = m.history(m.room).filter { !$0.s("file").isEmpty }.reversed()
    VStack(spacing: 10) {
      if group && (m.canEditGroup(m.current) || !m.current.s("about").isEmpty || !m.current.s("tone").isEmpty) {
        HStack(spacing: 12) {
          GroupAvatar(room: m.current, size: 48)
          VStack(alignment: .leading, spacing: 4) {
            Text(m.current.s("title")).font(.system(size: 15, weight: .semibold))
              .lineLimit(2).fixedSize(horizontal:false, vertical:true)
            let about = m.current.s("about")
            Text(about.isEmpty ? "Без описания" : about)
              .font(.system(size:13)).foregroundStyle(Color.muted)
              .fixedSize(horizontal:false, vertical:true)
          }
          Spacer()
          if m.canEditGroup(m.current) {
            Icon("pencil", "Изменить группу") { m.modal = "groupProfile" }.foregroundStyle(m.accent)
          }
        }
      }
      if m.state.i("alertAPI") >= 1 {
        HStack(spacing: 7) {
          RoomAlertMenu(room: m.current).menuStyle(.borderlessButton)
            .font(.system(size: 14, weight: .medium))
          Spacer(minLength: 0)
          RoomPinActions(room: m.current, compact: true)
        }.padding(8).background(Color.surface, in: RoundedRectangle(cornerRadius: 12))
      }
      if group {
        ChoiceStrip(
          items: admin && m.room != "general"
            ? ["Участники · \(members.count)", "Вложения", "Добавить"]
            : ["Участники · \(members.count)", "Вложения"], selected: tab
        ) {
          tab = $0
          query = ""
        }
        if tab != 1 { TextField("Имя или @ник", text: $query).field() }
      } else {
        PersonRow(user: m.other(m.current))
        Text("Вложения").fontWeight(.semibold).frame(maxWidth: .infinity, alignment: .leading)
      }
      ScrollView {
        LazyVStack(spacing: 0) {
          if !group || tab == 1 {
            if files.isEmpty {
              Text("В загруженных сообщениях нет файлов").foregroundStyle(Color.muted).padding()
            }
            ForEach(Array(files), id: \.seq) { file in
              if PlainDocument.readable(file) {
                FileCard(item: file).padding(.vertical, 8)
                  .frame(maxWidth: .infinity, alignment: .leading)
              } else {
                Button {
                  m.download(file)
                } label: {
                  Label(file.s("filename"), systemImage: "arrow.down.circle").line()
                }
              }
            }
          } else {
            let people = m.users.filter { user in
              (members[user.id] == nil) == (tab == 2)
                && (query.isEmpty
                  || (user.s("name") + " @" + user.s("nick")).localizedCaseInsensitiveContains(
                    query))
            }
            if people.isEmpty {
              Text(tab == 2 && query.isEmpty ? "Все уже в группе" : "Никого не нашли")
                .foregroundStyle(Color.muted).padding()
            }
            ForEach(people, id: \.id) { u in
              HStack(spacing: 8) {
                Button {
                  m.startChat([u.id])
                } label: {
                  PersonRow(user: u, showStatus: false)
                }
                .disabled(u.id == m.me).help(u.id == m.me ? "Вы" : "Написать лично")
                if members[u.id] == nil {
                  Button("Добавить") { setRole(u, "member") }.foregroundStyle(m.accent)
                } else if admin && u.id != m.me
                  && (m.room != "general" || u.id != m.state.s("owner"))
                {
                  Menu(members[u.id] == "admin" ? "Админ" : "Участник") {
                    Button("Написать лично") { m.startChat([u.id]) }
                    if members[u.id] == "admin" {
                      Button("Снять права администратора") { setRole(u, "member") }
                    } else {
                      Button("Назначить администратором") { setRole(u, "admin") }
                    }
                    if m.room != "general" {
                      Button("Удалить из группы", role: .destructive) {
                        if confirm("Удалить из группы?", u.s("name")) { setRole(u, "remove") }
                      }
                    }
                  }.fixedSize()
                } else {
                  Text(u.id == m.me ? "Вы" : members[u.id] == "admin" ? "Админ" : "Участник").font(
                    .system(size: 12)
                  ).foregroundStyle(Color.muted)
                }
              }.padding(.vertical, 3)
            }
          }
        }
      }.frame(maxHeight: 340)
      if group {
        HStack {
          Button("Пригласить в пространство") { m.modal = "invite" }.foregroundStyle(m.accent)
          if m.canLeaveGroup(m.current) {
            Spacer()
            Button("Выйти из группы", role: .destructive) { m.modal = "leaveGroup" }
              .foregroundStyle(Color.danger)
          }
        }.frame(minHeight: 28)
      }
    }
  }
  func setRole(_ user: Obj, _ role: String) {
    m.action("member", ["room": m.room, "role": role, "id": user.id, "previous": membership[user.id] ?? ""])
  }
}
