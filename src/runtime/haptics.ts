/** Feedback is optional. A bridge failure must never interrupt a bench action. */
export function benchHaptic(kind: 'step' | 'check' | 'save' | 'timer'): void {
  const capacitor = (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  try { if (capacitor?.getPlatform?.() !== 'android') return; }
  catch { return; }
  void import('@capacitor/haptics').then(({ Haptics, ImpactStyle, NotificationType }) => {
    if (kind === 'step' || kind === 'check') {
      return Haptics.impact({ style: kind === 'step' ? ImpactStyle.Light : ImpactStyle.Medium });
    }
    return Haptics.notification({ type: kind === 'timer' ? NotificationType.Warning : NotificationType.Success });
  }).catch(() => {});
}
