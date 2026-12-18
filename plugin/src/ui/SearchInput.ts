/**
 * Make `input` a live search: `onChange` runs with every change of its value,
 * while typing, also on iPad. There, autocorrect and predictive text hold a
 * word back until it's accepted or the field is left, so they're turned off
 * (not wanted for card names anyway), and the value is also read on key-up
 * and at the end of a composition, in case no `input` event comes. So
 * `onChange` can run more than once with the same value.
 */
export function makeLiveSearch(input: HTMLInputElement, onChange: (value: string) => void): void {
	input.setAttrs({ autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search" });
	const check = () => onChange(input.value);
	for (const type of ["input", "keyup", "compositionend", "change", "search"]) input.addEventListener(type, check);
}
