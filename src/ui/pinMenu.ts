import type { Menu, TFile } from "obsidian";
import type { PinScope } from "../types";

export type TogglePin = (file: TFile, scope: PinScope) => void;

export function addPinActions(
  menu: Menu,
  file: TFile,
  current: PinScope | null,
  toggle: TogglePin
): void {
  menu.addItem(item =>
    item
      .setTitle(current === "global" ? "Unpin Everywhere" : "Pin Everywhere")
      .setIcon("pin")
      .setChecked(current === "global")
      .onClick(() => toggle(file, "global"))
  );
  menu.addItem(item =>
    item
      .setTitle(current === "folder" ? "Unpin from Folder" : "Pin in Folder Only")
      .setIcon("folder")
      .setChecked(current === "folder")
      .onClick(() => toggle(file, "folder"))
  );
}
