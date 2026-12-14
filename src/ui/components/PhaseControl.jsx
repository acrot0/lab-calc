import { useI18n } from '../preferences-bindings.jsx';
export const PHASE_COLORS = {
  solid: 'var(--element-solid)',
  liquid: 'var(--element-liquid)',
  gas: 'var(--element-gas)',
};

const TEMP_PRESETS = [
  {k:77,label:'77 K'}, {k:195,label:'195 K'}, {k:273.15,label:'0 °C'}, {k:298.15,label:'25 °C'},
  {k:310.15,label:'37 °C'}, {k:373.15,label:'100 °C'}, {k:1273.15,label:'1000 °C'},
  {k:1500,label:'1500 K'}, {k:3500,label:'3500 K'},
];

/**
 * Physical state at temperature `tempK` (Kelvin) from PubChem melt/boil data.
 * Elements missing required transition points return `'unknown'` rather than
 * interpolating or fabricating values.
 */
export function phaseAt(props, tempK) {
  if (!props || (props.melt == null && props.boil == null)) return 'unknown';
  if (props.boil != null && tempK >= props.boil) return 'gas';
  if (props.melt != null && tempK < props.melt) return 'solid';
  if (props.melt != null && props.boil != null && tempK >= props.melt && tempK < props.boil) {
    return 'liquid';
  }
  return 'unknown';
}

function fmtTempC(tempK) {
  const c = tempK - 273.15;
  const abs = Math.abs(c).toFixed(2);
  return c < 0 ? `−${abs} °C` : `${abs} °C`;

}

export function PhaseControl({tempK,setTempK}) {
  const {t} = useI18n();
  return (
        <div
          className="temp-bar temp-slider-bar"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '10px 12px',
            marginBottom: '10px',
            border: '1px solid var(--border)',
            borderRadius: 'var(--r-md, 8px)',
            background: 'var(--surface-2)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <label
              htmlFor="el-temp-slider"
              style={{ fontSize: 'var(--t-xs, 12px)', color: 'var(--text-mid)', fontWeight: 600 }}
            >
              {t('elements.tempControl')}
            </label>
            <span
              style={{
                fontSize: 'var(--t-sm, 13px)',
                fontVariantNumeric: 'tabular-nums',
                color: 'var(--text)',
                fontWeight: 600,
              }}
            >
              {`${tempK} K (${fmtTempC(tempK)})`}
            </span>
          </div>
          <input
            id="el-temp-slider"
            type="range"
            min={0}
            max={6000}
            step={0.01}
            value={tempK}
            aria-label={t('elements.tempSliderLabel')}
            onChange={(e) => setTempK(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
          />
          <div className="chip-row">
            {TEMP_PRESETS.map((p) => {
              const active = tempK === p.k;
              return (
                <button
                  key={p.k}
                  type="button"
                  className="chip"
                  aria-pressed={active}
                  onClick={() => setTempK(p.k)}
                  style={active ? { borderColor: 'var(--accent)', color: 'var(--text)', background: 'var(--surface-3)' } : undefined}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
  );
}
