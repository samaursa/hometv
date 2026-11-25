const selector =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';
export function controls(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
  );
}
export function focusOn(el?: HTMLElement) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
}
type Direction = "Left" | "Right" | "Up" | "Down";
export function move(dir: Direction) {
  const items = controls();
  const current = document.activeElement as HTMLElement;
  if (!items.includes(current)) {
    focusOn(items[0]);
    return;
  }
  const box = current.getBoundingClientRect();
  const horizontal = dir === "Left" || dir === "Right";
  const sign = dir === "Left" || dir === "Up" ? -1 : 1;
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const el of items) {
    if (el === current) continue;
    const target = el.getBoundingClientRect();
    const dx = (target.left + target.right - box.left - box.right) / 2;
    const dy = (target.top + target.bottom - box.top - box.bottom) / 2;
    const ahead = sign * (horizontal ? dx : dy);
    if (ahead <= 1) continue;
    const overlap = horizontal
      ? Math.min(box.bottom, target.bottom) - Math.max(box.top, target.top)
      : Math.min(box.right, target.right) - Math.max(box.left, target.left);
    const cross = Math.abs(horizontal ? dy : dx);
    const score = ahead + cross * 2 + (overlap <= 0 ? 10000 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  focusOn(best);
}
export function bindRemote(
  back: () => void,
  home: () => void,
  repeat: () => number,
) {
  let editingSelect: HTMLSelectElement | null = null;
  function toggleSelect(el: HTMLSelectElement) {
    editingSelect = editingSelect === el ? null : el;
    el.classList.toggle("adjusting", editingSelect === el);
  }
  document.addEventListener("focusout", () => {
    if (editingSelect) {
      editingSelect.classList.remove("adjusting");
      editingSelect = null;
    }
  });
  function adjust(dir: Direction) {
    if (!editingSelect) return false;
    const el = editingSelect;
    const delta = dir === "Up" || dir === "Left" ? -1 : 1;
    el.selectedIndex = Math.min(
      el.options.length - 1,
      Math.max(0, el.selectedIndex + delta),
    );
    const key = el.dataset.focus;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    const current = document.activeElement;
    if (current instanceof HTMLSelectElement && current.dataset.focus === key) {
      editingSelect = current;
      current.classList.add("adjusting");
    }
    return true;
  }
  let last = 0;
  const direction = (key: string) => move(key.slice(5) as Direction);
  window.addEventListener("keydown", (e) => {
    if (
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.isComposing
    )
      return;
    const el = e.target as HTMLElement;
    const editing = el.matches(
      "textarea,input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]):not([type=range]),[contenteditable=true]",
    );
    if (
      el instanceof HTMLSelectElement &&
      (e.key === "Enter" || e.key === " ")
    ) {
      e.preventDefault();
      if (!e.repeat) toggleSelect(el);
      return;
    }
    if (editingSelect && e.key === "Escape") {
      e.preventDefault();
      toggleSelect(editingSelect);
      return;
    }
    if (e.key === "Escape" || (e.key === "Backspace" && !editing)) {
      e.preventDefault();
      back();
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      home();
      return;
    }
    if (editing && !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    if (
      el.matches("input[type=range]") &&
      ["ArrowLeft", "ArrowRight"].includes(e.key)
    )
      return;
    if (
      e.key.startsWith("Arrow") ||
      e.key === "PageDown" ||
      e.key === "PageUp"
    ) {
      e.preventDefault();
      const now = performance.now();
      if (e.repeat && now - last < repeat()) return;
      last = now;
      if (e.key.startsWith("Arrow")) {
        if (!adjust(e.key.slice(5) as Direction)) direction(e.key);
      } else
        for (let n = 0; n < 3; n++) move(e.key === "PageDown" ? "Down" : "Up");
    } else if (e.key === " " && el instanceof HTMLAnchorElement) {
      e.preventDefault();
      if (!e.repeat) el.click();
    } else if (
      e.key === "Enter" &&
      el instanceof HTMLInputElement &&
      el.type === "checkbox"
    ) {
      e.preventDefault();
      if (!e.repeat) el.click();
    }
  });
  let timer = 0;
  let previous = "";
  let nextRepeat = 0;
  const stop = () => {
    window.clearInterval(timer);
    timer = 0;
    previous = "";
  };
  const poll = () => {
    if (document.hidden || !document.hasFocus()) {
      stop();
      return;
    }
    const pad = Array.from(navigator.getGamepads()).find(
      (p) => p?.mapping === "standard",
    );
    if (!pad) {
      stop();
      return;
    }
    const pressed = (i: number) => pad.buttons[i]?.pressed;
    const action = pressed(0)
      ? "Select"
      : pressed(1)
        ? "Back"
        : pressed(12) || pad.axes[1] < -0.6
          ? "Up"
          : pressed(13) || pad.axes[1] > 0.6
            ? "Down"
            : pressed(14) || pad.axes[0] < -0.6
              ? "Left"
              : pressed(15) || pad.axes[0] > 0.6
                ? "Right"
                : "";
    const now = performance.now();
    if (
      action &&
      (action !== previous ||
        (!["Select", "Back"].includes(action) && now >= nextRepeat))
    ) {
      if (action === "Select") {
        const el = document.activeElement;
        if (el instanceof HTMLSelectElement) toggleSelect(el);
        else (el as HTMLElement)?.click();
      } else if (action === "Back") {
        if (editingSelect) toggleSelect(editingSelect);
        else back();
      } else if (!adjust(action as Direction)) move(action as Direction);
      nextRepeat = now + (action === previous ? repeat() : 350);
    }
    previous = action;
  };
  const start = () => {
    if (
      !timer &&
      !document.hidden &&
      navigator.getGamepads &&
      Array.from(navigator.getGamepads()).some(Boolean)
    )
      timer = window.setInterval(poll, 80);
  };
  window.addEventListener("gamepadconnected", start);
  window.addEventListener("focus", start);
  document.addEventListener("visibilitychange", () =>
    document.hidden ? stop() : start(),
  );
  start();
}
