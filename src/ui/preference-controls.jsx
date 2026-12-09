import { THEME_GROUPS, THEMES } from './theme.mjs';
import { PALETTES } from './palettes.mjs';
import { STYLE_WEIGHT } from './icon-style.mjs';
import { Icons, ICON_SIZE } from './icons.jsx';
import { useI18n, useIconStyleToggle, useTheme } from './preferences-bindings.jsx';

/** The label for a theme key in the current locale. */
export function labelOf(key, locale) {
  const t = THEMES[key];
  return t ? (locale === 'zh' ? t.zh : t.en) : key;
}

/**
 * A swatch showing a palette's own colours.
 *
 * Three bars — background, surface and accent — drawn from the palette
 * registry rather than from the active theme, so the menu shows what each
 * option *is* before it is chosen. A list of names alone asks the reader to
 * remember what "Catppuccin Mocha" looks like.
 */
function Swatch({ themeKey }) {
  const p = PALETTES[themeKey];
  if (!p) return <span className="swatch swatch-system" aria-hidden="true" />;
  const { tokens } = p;
  return (
    <span className="swatch" aria-hidden="true" style={{ background: tokens.bg }}>
      <span className="swatch-bar" style={{ background: tokens.surface3 }} />
      <span className="swatch-bar" style={{ background: tokens.accent }} />
    </span>
  );
}

/**
 * The theme list, rendered flat.
 *
 * The same list the menu shows, without the menu. It exists because the theme
 * picker now lives inside the settings popover, and a menu that opens a menu is
 * a thing to get wrong — the inner one has to close the outer one on an outside
 * click, and the two compete for the same Escape key. Flat, there is one
 * overlay and one Escape.
 *
 * Grouped by scheme, which is the distinction that matters most: a user looking
 * for a light theme should not have to read the dark ones to find it.
 */
export function ThemePicker() {
  const { preference, resolved, setPreference } = useTheme();
  const { locale, t } = useI18n();

  return (
    <>
      {THEME_GROUPS.map((group) => (
        <div className="theme-group" key={group.id}>
          <div className="theme-group-label">{t(`theme.group_${group.id}`)}</div>
          {group.keys.map((key) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={preference === key}
              className={`theme-item${preference === key ? ' is-on' : ''}`}
              key={key}
              onClick={(e) => setPreference(key, e)}
            >
              <Swatch themeKey={key === 'system' ? resolved : key} />
              <span className="theme-name">{labelOf(key, locale)}</span>
              {PALETTES[key]?.credit && (
                <span className="theme-credit">{PALETTES[key].credit}</span>
              )}
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

export function IconStyleToggle() {
  const { style, cycle } = useIconStyleToggle();
  const weight = STYLE_WEIGHT[style];
  const { t } = useI18n();

  return (
    <button
      type="button"
      className="control"
      onClick={cycle}
      title={t('iconStyle.switch')}
    >
      <Icons.icons size={ICON_SIZE.control} weight={weight} aria-hidden="true" />
      <span className="control-label">{t(`iconStyle.${style}`)}</span>
    </button>
  );
}
