import type { ItemView } from "obsidian";

/**
 * Keep the pane of `view` from scrolling: its panels scroll by themselves. The CSS
 * already forbids it (`overflow: clip`); this also puts it back where iPadOS still
 * scrolls it to show a field above the on-screen keyboard, which slides the whole
 * view out of the pane.
 */
export function pinPane(view: ItemView): void {
	const el = view.contentEl;
	view.registerDomEvent(el, "scroll", () => {
		if (el.scrollTop !== 0) el.scrollTop = 0;
		if (el.scrollLeft !== 0) el.scrollLeft = 0;
	});
}
