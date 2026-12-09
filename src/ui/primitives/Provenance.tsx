const origins = {
  atomic: ['n = cV · m = nM', 'IUPAC CIAAW · Standard Atomic Weights', 'https://ciaaw.org/atomic-weights.htm'],
  dilution: ['C₁V₁ = C₂V₂', 'Lab Calc · Scientific Models', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
  buffer: ['pH = pKₐ + log₁₀(a(base)/a(acid))', 'Lab Calc · Scientific Models §1', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
  constants: ['E = E° − RT logₑ(Q)/(nF)', 'NIST · CODATA constants', 'https://physics.nist.gov/cuu/Constants/'],
  hplc: ['V ∝ L · d²', 'USP ⟨621⟩ · Chromatography (Scientific Models §6)', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
  uncertainty: ['u = a/√3', 'JCGM 100:2008 · GUM', 'https://www.bipm.org/en/committees/jc/jcgm/publications'],
  centrifuge: ['RCF = 1.118 × 10⁻⁵ r(cm) RPM²', 'Lab Calc · Scientific Models', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
  normality: ['N = z · M', 'Lab Calc · Scientific Models', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
  mixture: ['m = cV · V₁ = c₂V₂/c₁', 'Lab Calc · Scientific Models', 'https://github.com/acrot0/lab-calc/blob/main/docs/MODELS.md'],
} as const;

export type ProvenanceId = keyof typeof origins;

export function Provenance({ id, locale }: { id: ProvenanceId; locale: 'en' | 'zh' }) {
  const [formula, reference, url] = origins[id];
  return <details className="moat-provenance">
    <summary>{locale === 'zh' ? '依据与出处' : 'Model and references'}</summary>
    <p><code>{formula}</code></p>
    <a href={url} target="_blank" rel="noopener noreferrer">{reference}</a>
  </details>;
}
