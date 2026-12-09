/**
 * The surface material — frosted glass or solid.
 *
 * Kept separate from theme.mjs because the two are orthogonal: a material is
 * how a surface transmits light, a theme is what colour it is, and every
 * combination of the six palettes and the two materials has to be legible. A
 * user on Catppuccin Latte can choose frosted glass just as one on Mocha can
 * choose solid.
 *
 * Frosted means a translucent background plus a backdrop blur. Both halves are
 * needed: translucency alone over a gradient background reads as a rendering
 * fault, and a blur alone over an opaque background does nothing at all. The
 * blur is also what makes the translucency safe — text sitting on a blurred
 * backdrop keeps its contrast, whereas text on an unblurred translucent panel
 * takes whatever colour happens to be behind it.
 *
 * Only chrome is frosted: the navigation rail, the topbar, and the overlay
 * scrims. Content cards stay opaque. The project's six palettes were each
 * contrast-checked against the card surface, and a translucent card would put
 * body text over the page gradient, invalidating that check for every theme at
 * once. Frosting the chrome costs nothing legible and is where the effect
 * actually reads as depth — panels floating over the content they navigate.
 */

/**
 * The two materials.
 *
 * There is no chooser: the OS decides. The list stays private because it is an
 * implementation detail of `applyMaterial` — the CSS knows the names, and the
 * only entry point is `applyMaterial`, which validates against this list so a
 * typo in the provider fails at the boundary rather than silently styling
 * nothing.
 */
const MATERIALS = ['frosted', 'solid'];

const DEFAULT_MATERIAL = 'frosted';

/**
 * Publish the choice on the document element, where the stylesheet reads it.
 *
 * A data attribute rather than a class: `data-material="frosted"` is
 * self-describing in the inspector, and the CSS can match
 * `[data-material="frosted"]` without the specificity puzzles a boolean class
 * invites.
 */
export function applyMaterial(root, material) {
  if (!root?.dataset) return;
  // Anything unrecognised resolves to the default rather than to no material.
  root.dataset.material = MATERIALS.includes(material) ? material : DEFAULT_MATERIAL;
}

/**
 * Whether to ask the browser to reduce transparency.
 *
 * `prefers-reduced-transparency` is the OS-level "reduce transparency" switch.
 * It is reported separately from `prefers-reduced-motion`, so a user who wants
 * solid surfaces but still wants animations gets both honoured. Support is
 * still thin, hence the fallback to false — an unsupported query must not
 * silently switch everyone to solid.
 */
/** @internal */
export function prefersSolid(win = globalThis) {
  if (typeof win?.matchMedia !== 'function') return false;
  try {
    return win.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  } catch {
    return false;
  }
}
