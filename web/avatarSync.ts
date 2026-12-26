import type { Row } from "./client";

// Keep only references to the roster that was actually used for this
// request. A reconnect or another profile update can replace it in flight.
export class AvatarSync {
  private saved = new Map<string, Row>();
  constructor(users: Row[]) {
    for (const user of users) {
      if (this.saved.size >= 2000) break;
      if (
        user.id?.length === 36 &&
        user.avatar &&
        /^[a-f0-9]{32}$/.test(user.avatarVersion)
      )
        this.saved.set(user.id, user);
    }
  }
  prepare() {
    return {
      avatars: 1,
      knownAvatars: Object.fromEntries(
        Array.from(this.saved, ([uid, u]) => [uid, u.avatarVersion]),
      ),
    };
  }
  restore(data: Row) {
    if (!data.avatarAPI) return;
    for (const user of data.users) {
      if (!user.avatarVersion || Object.hasOwn(user, "avatar")) continue;
      const prev = this.saved.get(user.id);
      if (prev && prev.avatarVersion === user.avatarVersion)
        user.avatar = prev.avatar;
    }
  }
}

export function withAvatar(
  user: Row,
  avatar: unknown,
  avatarVersion: unknown,
): Row {
  const next = { ...user };
  if (avatar) next.avatar = avatar;
  else delete next.avatar;
  if (avatarVersion) next.avatarVersion = avatarVersion;
  else delete next.avatarVersion;
  return next;
}
