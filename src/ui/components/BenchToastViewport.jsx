import { Toaster, toast } from 'sonner';
import { useI18n } from '../preferences-bindings.jsx';

export { toast };

export default function BenchToastViewport() {
  const { t } = useI18n();
  return (
    <Toaster
      position="bottom-right"
      mobileOffset={{ bottom: '5rem' }}
      closeButton
      containerAriaLabel={t('bench.messages')}
      toastOptions={{ unstyled: true, classNames: {
        toast: 'bench-toast', title: 'bench-toast-title', actionButton: 'bench-toast-action', closeButton: 'bench-toast-close',
      } }}
    />
  );
}
