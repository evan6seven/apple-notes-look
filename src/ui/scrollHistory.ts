import { around } from "monkey-around";
import { MarkdownView, WorkspaceLeaf } from "obsidian";

function noteScroller(view: MarkdownView): HTMLElement | null {
  return view.contentEl.querySelector(
    view.getMode() === "preview"
      ? ".markdown-reading-view > .markdown-preview-view"
      : ".markdown-source-view > .cm-editor > .cm-scroller"
  );
}

interface BaseViewport {
  file: MarkdownView["file"];
  mode: ReturnType<MarkdownView["getMode"]>;
  width: number;
  top: number;
  embedHeights: number[];
}

function renderedBases(scroller: HTMLElement): HTMLElement[] {
  return Array.from(scroller.querySelectorAll<HTMLElement>(".bases-embed"));
}

function restoreBaseViewport(
  view: MarkdownView,
  scroller: HTMLElement,
  saved: BaseViewport,
  signal: AbortSignal,
  stop: () => void
): void {
  let frame = 0;
  let settledFrames = 0;

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(restore);
  }

  // A Base can mount well after the Markdown view, then resize as its rows arrive.
  const mounts = new MutationObserver(schedule);
  const sizes = new ResizeObserver(schedule);
  function restore() {
    frame = 0;
    if (!scroller.isConnected || view.file !== saved.file ||
        view.getMode() !== saved.mode || scroller.clientWidth !== saved.width) {
      stop();
      return;
    }
    const embeds = renderedBases(scroller);
    for (const embed of embeds) sizes.observe(embed);
    const ready = embeds.length === saved.embedHeights.length &&
      embeds.every((embed, i) => embed.offsetHeight === saved.embedHeights[i]);
    const target = Math.min(saved.top, scroller.scrollHeight - scroller.clientHeight);
    const atTarget = Math.abs(scroller.scrollTop - target) < 1;
    if (!atTarget) scroller.scrollTop = target;

    // Allow the editor's own scroll anchoring to finish after the last resize.
    settledFrames = ready && atTarget ? settledFrames + 1 : 0;
    if (settledFrames >= 3) stop();
    else if (ready) schedule();
  }

  signal.addEventListener("abort", () => {
    mounts.disconnect();
    sizes.disconnect();
    window.cancelAnimationFrame(frame);
  }, { once: true });
  for (const event of ["pointerdown", "wheel", "touchstart", "keydown"]) {
    scroller.ownerDocument.addEventListener(event, stop, { capture: true, passive: true, signal });
  }
  mounts.observe(scroller, { childList: true, subtree: true });
  sizes.observe(scroller);
  scroller.addEventListener("scroll", schedule, { passive: true, signal });
  schedule();
}

export function installScrollHistory(root: HTMLElement): () => void {
  // Key by history entry so two visits to the same note retain independent positions.
  const basePositions = new WeakMap<object, BaseViewport>();
  const pending = new Map<WorkspaceLeaf, AbortController>();
  const uninstall = around(WorkspaceLeaf.prototype, {
    getEphemeralState(next) {
      return function (this: WorkspaceLeaf): unknown {
        const state: unknown = next.call(this);
        const view = this.view;
        if (!(view instanceof MarkdownView) || !root.contains(view.contentEl)) return state;
        const scroller = noteScroller(view);
        if (!scroller?.clientHeight) return state;

        // Obsidian may still have the previous file's cached line on departure.
        const top = scroller.scrollTop;
        const scroll = top <= 0 ? 0 : view.currentMode.getScroll();
        const baseObj: Record<string, unknown> =
          state && typeof state === "object"
            ? (state as Record<string, unknown>)
            : {};
        const snapshot: unknown = Number.isFinite(scroll)
          ? { ...baseObj, scroll }
          : state;
        const embeds = renderedBases(scroller);
        if (embeds.length && snapshot && typeof snapshot === "object") {
          basePositions.set(snapshot, {
            file: view.file,
            mode: view.getMode(),
            width: scroller.clientWidth,
            top,
            embedHeights: embeds.map(embed => embed.offsetHeight),
          });
        }
        return snapshot;
      };
    },
    setEphemeralState(next) {
      return function (this: WorkspaceLeaf, state: unknown) {
        pending.get(this)?.abort();
        pending.delete(this);
        next.call(this, state);
        const saved =
          state && typeof state === "object"
            ? basePositions.get(state)
            : undefined;
        const view = this.view;
        if (!saved || !(view instanceof MarkdownView) || view.file !== saved.file ||
            view.getMode() !== saved.mode) return;
        const scroller = noteScroller(view);
        if (!scroller || scroller.clientWidth !== saved.width) return;

        const controller = new AbortController();
        pending.set(this, controller);
        restoreBaseViewport(view, scroller, saved, controller.signal, () => {
          controller.abort();
          pending.delete(this);
        });
      };
    },
  });

  return () => {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    uninstall();
  };
}
