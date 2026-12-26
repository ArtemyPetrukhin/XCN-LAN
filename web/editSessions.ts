import type { Msg } from "./client";

export type EditSession = {
  message: Msg;
  text: string;
  request?: symbol;
  issue?: string;
  conflict?: string;
};

// Edits are private to the current tab. Keep them outside the dialog so
// leaving a room or opening a thread cannot lose an in-flight correction.
// A keystroke here should only re-render the active composer and dialog.
export class EditSessions {
  private values = new Map<string, EditSession>();
  private listeners = new Set<() => void>();

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  get(key: string) {
    return this.values.get(key);
  }
  set(key: string, state?: EditSession) {
    if (state) this.values.set(key, state);
    else if (!this.values.delete(key)) return;
    this.listeners.forEach((f) => f());
  }
  prune(rooms: Set<string>) {
    for (const [key, state] of this.values)
      if (!rooms.has(state.message.room)) this.set(key);
  }
  clear() {
    this.values.clear();
    this.listeners.forEach((f) => f());
  }
}
