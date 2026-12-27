import { useActionsUiAdapter } from '@embedpdf/react/actions';
import { toast } from './toast';

export function ViewerShell() {
  useActionsUiAdapter({ alert: (message) => toast(message) });
  return <>{/* your viewer */}</>;
}
