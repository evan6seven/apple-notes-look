import {
  EditorSelection,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { MarkdownView } from "obsidian";
import { findHighlightRanges, MatchRange } from "../utils/search";

export interface SearchHighlightState {
  terms: string[];
  activeFrom: number | null;
}

export const setSearchHighlightEffect =
  StateEffect.define<SearchHighlightState>();

function buildDecorations(
  docText: string,
  state: SearchHighlightState
): DecorationSet {
  if (state.terms.length === 0) {
    return Decoration.none;
  }
  const ranges = findHighlightRanges(docText, state.terms);
  if (ranges.length === 0) {
    return Decoration.none;
  }

  const builder = new RangeSetBuilder<Decoration>();
  for (const [from, to] of ranges) {
    const isActive = state.activeFrom !== null && from === state.activeFrom;
    builder.add(
      from,
      to,
      Decoration.mark({
        class: isActive
          ? "an-editor-search-highlight an-editor-search-highlight-active"
          : "an-editor-search-highlight",
      })
    );
  }
  return builder.finish();
}

const searchHighlightConfigField = StateField.define<SearchHighlightState>({
  create: () => ({ terms: [], activeFrom: null }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlightEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

const searchHighlightDecorationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    let configChanged = false;
    for (const effect of tr.effects) {
      if (effect.is(setSearchHighlightEffect)) {
        configChanged = true;
      }
    }
    if (!configChanged && !tr.docChanged) {
      return decorations;
    }
    const config = tr.state.field(searchHighlightConfigField);
    return buildDecorations(tr.state.doc.toString(), config);
  },
  provide: (f) => EditorView.decorations.from(f),
});

export const searchHighlightExtension = [
  searchHighlightConfigField,
  searchHighlightDecorationsField,
];

function getCodeMirrorView(view: MarkdownView): EditorView | null {
  return (view.editor as unknown as { cm?: EditorView })?.cm ?? null;
}

export function applyEditorSearchHighlight(
  view: MarkdownView,
  terms: string[],
  scrollTarget?: MatchRange | null,
  activeFromOverride?: number | null
): void {
  const cm = getCodeMirrorView(view);
  if (!cm) return;

  const activeFrom =
    activeFromOverride !== undefined
      ? activeFromOverride
      : scrollTarget
        ? scrollTarget.from
        : null;
  const effects: StateEffect<unknown>[] = [
    setSearchHighlightEffect.of({ terms, activeFrom }),
  ];

  if (scrollTarget) {
    const docLen = cm.state.doc.length;
    const from = Math.max(0, Math.min(docLen, scrollTarget.from));
    const to = Math.max(from, Math.min(docLen, scrollTarget.to));
    effects.push(
      EditorView.scrollIntoView(EditorSelection.range(from, to), {
        y: "center",
      })
    );
  }

  cm.dispatch({ effects });
}

export function scrollEditorToMatch(
  view: MarkdownView,
  scrollTarget: MatchRange
): void {
  const cm = getCodeMirrorView(view);
  if (!cm) return;
  const docLen = cm.state.doc.length;
  const from = Math.max(0, Math.min(docLen, scrollTarget.from));
  const to = Math.max(from, Math.min(docLen, scrollTarget.to));
  cm.dispatch({
    effects: EditorView.scrollIntoView(EditorSelection.range(from, to), {
      y: "center",
    }),
  });
}
