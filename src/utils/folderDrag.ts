import { FOLDER_ALL_ID, FOLDER_ROOT_ID } from "../types";
import { ICONS, setSvgIcon } from "./icons";
import { isDomNode } from "./dom";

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

export type FolderPlacement = "inside" | "before" | "after";

export interface FolderDropTarget {
  targetEl: HTMLElement;
  targetFolderId: string;
  placement: FolderPlacement;
}

export function getFolderRowDrop(
  sourcePath: string, row: HTMLElement, clientY: number
): FolderDropTarget | null {
  const targetFolderId = row.dataset.folderId;
  if (!targetFolderId || !canNestFolder(sourcePath, targetFolderId)) return null;

  let placement: FolderPlacement = "inside";
  if (targetFolderId !== FOLDER_ROOT_ID && targetFolderId !== FOLDER_ALL_ID &&
      getParentPath(sourcePath) === getParentPath(targetFolderId)) {
    const bounds = row.getBoundingClientRect();
    const offset = (clientY - bounds.top) / bounds.height;
    if (offset <= 0.3) placement = "before";
    else if (offset >= 0.7) placement = "after";
  }
  return { targetEl: row, targetFolderId, placement };
}

export function showFolderDrop(el: HTMLElement, placement: FolderPlacement | null): void {
  el.classList.toggle("is-drop-target", placement === "inside");
  el.classList.toggle("is-drop-before", placement === "before");
  el.classList.toggle("is-drop-after", placement === "after");
}

export type FolderDropHandler = (
  sourcePath: string, targetFolderId: string, placement: FolderPlacement
) => void;

export function draggedFolderIn(container: HTMLElement): string | undefined {
  return container.querySelector<HTMLElement>(".an-folder-row.is-dragging")?.dataset.folderId;
}

export function attachFolderMouseDrag(
  row: HTMLElement, container: HTMLElement, folderName: string, onDrop: FolderDropHandler
): void {
  const folderType = "text/x-an-folder-path";
  const path = row.dataset.folderId!;
  if (path !== FOLDER_ALL_ID && path !== FOLDER_ROOT_ID) {
    row.draggable = true;
    let compactTouch = false;
    row.addEventListener("pointerdown", e => {
      compactTouch = e.pointerType === "touch" && row.ownerDocument.body.hasClass("an-compact-mode");
    });
    row.addEventListener("dragstart", e => {
      if (compactTouch || !e.dataTransfer) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData(folderType, path);
      e.dataTransfer.setData("text/plain", folderName);
      e.dataTransfer.effectAllowed = "move";
      row.addClass("is-dragging");
    });
    row.addEventListener("dragend", () => {
      row.removeClass("is-dragging");
      container.querySelectorAll<HTMLElement>(".is-drop-target, .is-drop-before, .is-drop-after")
        .forEach(el => showFolderDrop(el, null));
    });
  }

  row.addEventListener("dragover", e => {
    if (!e.dataTransfer?.types.includes(folderType)) return;
    const source = draggedFolderIn(container);
    const target = source && getFolderRowDrop(source, row, e.clientY);
    showFolderDrop(row, target ? target.placement : null);
    if (target) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    }
  });
  row.addEventListener("dragleave", e => {
    const related = e.relatedTarget;
    if (!isDomNode(related) || !row.contains(related)) {
      showFolderDrop(row, null);
    }
  });
  row.addEventListener("drop", e => {
    showFolderDrop(row, null);
    const source = e.dataTransfer?.getData(folderType);
    const target = source && getFolderRowDrop(source, row, e.clientY);
    if (target) {
      e.preventDefault();
      onDrop(source, path, target.placement);
    }
  });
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
  ) => FolderDropTarget | null;
  onDrop: FolderDropHandler;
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
  let activeTarget: FolderDropTarget | null = null;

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

  const setActiveTarget = (next: FolderDropTarget | null) => {
    if (activeTarget?.targetEl === next?.targetEl && activeTarget?.placement === next?.placement) return;
    if (activeTarget) {
      showFolderDrop(activeTarget.targetEl, null);
    }
    activeTarget = next;
    if (activeTarget) {
      showFolderDrop(activeTarget.targetEl, activeTarget.placement);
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
    ghostEl.setCssStyles({
      transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -65%) scale(1.03)`,
    });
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
    const doc = row.ownerDocument;
    doc.body.addClass("an-folder-touch-dragging");

    if (typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(15);
      } catch {
        // ignore unsupported vibrate
      }
    }

    ghostEl = doc.body.createDiv({ cls: "an-folder-drag-ghost" });
    const iconWrap = ghostEl.createSpan({ cls: "an-folder-drag-ghost-icon" });
    setSvgIcon(iconWrap, ICONS.folder);
    ghostEl.createSpan({
      cls: "an-folder-drag-ghost-name",
      text: folderName,
    });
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
    row.ownerDocument.body.removeClass("an-folder-touch-dragging");
    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }
    if (activeTarget) {
      showFolderDrop(activeTarget.targetEl, null);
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
      onDrop(sourcePath, dropTarget.targetFolderId, dropTarget.placement);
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
