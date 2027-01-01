import { FSpinner } from '@focess/ui';

export default function BusyIndicator({ label, icon = true }: { label: string; icon?: boolean }) {
  return icon ? <FSpinner label={label} size="sm" /> : <span role="status">{label}</span>;
}
