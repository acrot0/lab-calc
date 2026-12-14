import { lazy, Suspense, useState } from 'react';
import { useI18n } from '../preferences-bindings.jsx';

const Spectrum = lazy(() => import('./IsotopeSpectrum.jsx'));
export default function IsotopeLens({formula, expanded=false}) {
  const [open,setOpen] = useState(expanded);
  const { locale } = useI18n();
  if (!formula?.trim()) return null;
  return <details className="sp-lens" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>HRMS · {locale==='zh'?'同位素包络':'Isotope envelope'} · {formula}</summary>
    {open && <Suspense fallback={<progress/>}><Spectrum formula={formula.trim()}/></Suspense>}
  </details>;
}
