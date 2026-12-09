import { FOLDER_ALL_ID, FOLDER_ROOT_ID } from "../types";
import { ICONS, setSvgIcon } from "./icons";

export function getParentPath(folderPath: string): string {
  const idx = folderPath.lastIndexOf("/");
  return idx >= 0 ? folderPath.slice(0, idx) : "";
}

/**
 * Returns true if dragging `sourcePath` onto `targetFolderId` is a valid move.
 * - Real folder -> another real folder: valid unless self, descendant, or already direct child.
 * - Nested folder -> FOLDER_ALL_ID / FOLDER_ROOT_ID: valid (moves folder back to vault root).
 */
export function canNestFolder(
  sourcePath: string,
  targetFolderId: string
): boolean {
  if (!sourcePath) return false;
  if (sourcePath === FOLDER_ALL_ID || sourcePath === FOLDER_ROOT_ID) {
    return false;
  }

  if (targetFolderId === FOLDER_ALL_ID || targetFolderId === FOLDER_ROOT_ID) {
    // Only nested folders can be moved back to root
    return sourcePath.includes("/");
  }

  if (targetFolderId === sourcePath) return false;
  if (targetFolderId.startsWith(`${sourcePath}/`)) return false;
  if (getParentPath(sourcePath) === targetFolderId) return false;
  return true;
}

export interface MobileFolderDropTarget {
  targetEl: HTMLElement;
  targetFolderId: string;
}

export interface MobileFolderDragOptions {
  row: HTMLElement;
  sourcePath: string;
  folderName: string;
  scrollContainer: HTMLElement;
  isCompactMode: () => boolean;
  resolveDropTarget: (
    clientX: number,
    clientY: number
  ) => MobileFolderDropTarget | null;
  onDrop: (sourcePath: string, targetFolderId: string) => void;
}

/**
 * Enables native-feeling iOS long-press + drag folder nesting on touch devices
 * without interfering with normal tapping or vertical scrolling.
 */
export function attachMobileFolderTouchDrag(
  opts: MobileFolderDragOptions
): void {
  const {
    row,
    sourcePath,
    folderName,
    scrollContainer,
    isCompactMode,
    resolveDropTarget,
    onDrop,
  } = opts;

  const LONG_PRESS_MS = 300;
  const MOVE_CANCEL_PX = 10;

  let pressTimer: number | null = null;
  let autoScrollRaf: number | null = null;
  let isDragging = false;
  let suppressClick = false;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let ghostEl: HTMLElement | null = null;
  let activeTarget: MobileFolderDropTarget | null = null;

  const clearPressTimer = () => {
    if (pressTimer !== null) {
      window.clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  const stopAutoScroll = () => {
    if (autoScrollRaf !== null) {
      window.cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
  };

  const setActiveTarget = (next: MobileFolderDropTarget | null) => {
    if (activeTarget?.targetEl === next?.targetEl) return;
    if (activeTarget) {
      activeTarget.targetEl.removeClass("is-drop-target");
    }
    activeTarget = next;
    if (activeTarget) {
      activeTarget.targetEl.addClass("is-drop-target");
      if (typeof navigator.vibrate === "function") {
        try {
          navigator.vibrate(8);
        } catch {
          // ignore unsupported vibrate
        }
      }
    }
  };

  const positionGhost = (x: number, y: number) => {
    if (!ghostEl) return;
    ghostEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -65%) scale(1.03)`;
  };

  const updateHitTarget = (x: number, y: number) => {
    const resolved = resolveDropTarget(x, y);
    setActiveTarget(resolved);
  };

  const runAutoScroll = () => {
    if (!isDragging) return;
    const rect = scrollContainer.getBoundingClientRect();
    const edgeZone = 68;
    let delta = 0;
    if (lastY < rect.top + edgeZone) {
      const ratio = Math.max(0, (rect.top + edgeZone - lastY) / edgeZone);
      delta = -Math.ceil(ratio * 10);
    } else if (lastY > rect.bottom - edgeZone) {
      const ratio = Math.max(0, (lastY - (rect.bottom - edgeZone)) / edgeZone);
      delta = Math.ceil(ratio * 10);
    }
    if (delta !== 0) {
      scrollContainer.scrollTop += delta;
      updateHitTarget(lastX, lastY);
    }
    autoScrollRaf = window.requestAnimationFrame(runAutoScroll);
  };

  const beginDrag = () => {
    isDragging = true;
    suppressClick = true;
    row.addClass("is-dragging");
    document.body.addClass("an-folder-touch-dragging");

    if (typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(15);
      } catch {
        // ignore unsupported vibrate
      }
    }

    ghostEl = document.createElement("div");
    ghostEl.className = "an-folder-drag-ghost";
    const iconWrap = ghostEl.createSpan({ cls: "an-folder-drag-ghost-icon" });
    setSvgIcon(iconWrap, ICONS.folder);
    ghostEl.createSpan({
      cls: "an-folder-drag-ghost-name",
      text: folderName,
    });
    document.body.appendChild(ghostEl);
    positionGhost(lastX, lastY);
    updateHitTarget(lastX, lastY);

    stopAutoScroll();
    autoScrollRaf = window.requestAnimationFrame(runAutoScroll);
  };

  const cleanupDrag = () => {
    clearPressTimer();
    stopAutoScroll();
    isDragging = false;
    row.removeClass("is-dragging");
    document.body.removeClass("an-folder-touch-dragging");
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }
    if (activeTarget) {
      activeTarget.targetEl.removeClass("is-drop-target");
      activeTarget = null;
    }
  };

  row.addEventListener(
    "touchstart",
    (e) => {
      if (!isCompactMode() || e.touches.length !== 1) return;
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      clearPressTimer();
      pressTimer = window.setTimeout(() => {
        pressTimer = null;
        beginDrag();
      }, LONG_PRESS_MS);
    },
    { passive: true }
  );

  row.addEventListener(
    "touchmove",
    (e) => {
      if (!isCompactMode() || e.touches.length !== 1) return;
      const touch = e.touches[0];
      lastX = touch.clientX;
      lastY = touch.clientY;

      if (!isDragging) {
        if (
          pressTimer !== null &&
          Math.hypot(lastX - startX, lastY - startY) > MOVE_CANCEL_PX
        ) {
          clearPressTimer();
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      positionGhost(lastX, lastY);
      updateHitTarget(lastX, lastY);
    },
    { passive: false }
  );

  const finishDrag = (commit: boolean, e: TouchEvent) => {
    clearPressTimer();
    if (!isDragging) return;
    e.preventDefault();
    e.stopPropagation();

    const dropTarget = commit ? activeTarget : null;
    cleanupDrag();

    window.setTimeout(() => {
      suppressClick = false;
    }, 350);

    if (dropTarget) {
      onDrop(sourcePath, dropTarget.targetFolderId);
    }
  };

  row.addEventListener("touchend", (e) => finishDrag(true, e), {
    passive: false,
  });
  row.addEventListener("touchcancel", (e) => finishDrag(false, e), {
    passive: false,
  });

  // Suppress synthetic click / contextmenu fired right after a touch drag
  row.addEventListener(
    "click",
    (e) => {
      if (suppressClick) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    { capture: true }
  );

  row.addEventListener(
    "contextmenu",
    (e) => {
      if (isCompactMode() && (isDragging || suppressClick)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    { capture: true }
  );
}
