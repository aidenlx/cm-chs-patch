import type { Extension, SelectionRange } from "@codemirror/state";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { around } from "monkey-around";
import { Component } from "obsidian";

import type CMChsPatch from "../chsp-main";
import { getChsPatchExtension } from "./chs-extension";
import cm6GetChsSeg from "./get-seg";

/**
 * Every editor-side patch, installed on load and removed on unload.
 * `extensions` is the array the plugin registered with
 * `registerEditorExtension`; it is filled and emptied here.
 */
export class EditorPatch extends Component {
  constructor(
    private readonly plugin: CMChsPatch,
    private readonly extensions: Extension[],
  ) {
    super();
  }

  onload() {
    const { plugin } = this;
    this.register(
      around(EditorState.prototype, {
        wordAt: (next) =>
          function (this: EditorState, pos: number) {
            const srcRange = next.call(this, pos);
            return cm6GetChsSeg(plugin, pos, srcRange, this) ?? srcRange;
          },
      }),
    );
    this.register(
      around(EditorView.prototype, {
        moveByGroup: (next) =>
          function (this: EditorView, start: SelectionRange, forward: boolean) {
            const dest = next.call(this, start, forward);
            const destPos = plugin.getSegDestFromGroup(
              start.head,
              dest.head,
              this.state.sliceDoc.bind(this.state),
            );
            if (destPos !== null)
              return EditorSelection.cursor(destPos, dest.assoc);
            return dest;
          },
      }),
    );

    this.extensions.push(...getChsPatchExtension(plugin));
    plugin.app.workspace.updateOptions();
    this.register(() => {
      this.extensions.length = 0;
      plugin.app.workspace.updateOptions();
    });
  }
}
