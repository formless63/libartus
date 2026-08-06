/**
 * Colour validation for the highlight overlay.
 *
 * An annotation's colour is not book-derived, but it is not app-authored
 * either: annotations round-trip through sync (SPEC §7), so by the time one
 * reaches the renderer it is remote input. It ends up in an SVG `fill`
 * attribute, which cannot execute anything — but "cannot execute anything" is a
 * property of the sink, and SPEC §10.1 asks us not to rely on that. Validating
 * here keeps the guarantee local: only a literal CSS colour ever reaches the
 * overlay, and anything else degrades to the default instead of being drawn.
 */

/** Highlight colour used when an annotation names none, or names a bad one. */
export const DEFAULT_HIGHLIGHT_COLOR = "#ffd54f";

/**
 * Hex, a bare CSS colour keyword, or one of the colour *functions* by name.
 *
 * The function names are an allowlist rather than "any identifier": `url()`,
 * `attr()` and `var()` are all shaped like colour functions and none of them
 * are one, and the character class inside the parentheses then leaves no room
 * for a nested call. `color-mix()`/`light-dark()` are excluded on purpose —
 * they take other functions as arguments, so admitting them would mean parsing.
 */
const CSS_COLOR =
  /^(?:#[0-9a-f]{3,8}|[a-z]{3,24}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[0-9a-z.,%/\s+-]{1,64}\))$/i;

/** True when `color` is a plain CSS colour safe to hand to the overlay. */
export function isSafeColor(color: string): boolean {
  return CSS_COLOR.test(color.trim());
}

/** `color` if it is a safe CSS colour, else {@link DEFAULT_HIGHLIGHT_COLOR}. */
export function highlightColor(color: string | undefined): string {
  return color !== undefined && isSafeColor(color)
    ? color.trim()
    : DEFAULT_HIGHLIGHT_COLOR;
}
