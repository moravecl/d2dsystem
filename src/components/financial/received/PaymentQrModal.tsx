import Modal from '../../ui/Modal';
import PaymentQrCode from './PaymentQrCode';
import type { ReceivedPaymentSource } from '../../../lib/receivedInvoices/payment';

/** QR platba k jedné přijaté faktuře: naskenovat mobilním bankovnictvím. */
export default function PaymentQrModal({ invoice, onClose }: {
  invoice: ReceivedPaymentSource | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={!!invoice}
      onClose={onClose}
      title={invoice ? `QR platba – ${invoice.supplier_name || 'faktura'} ${invoice.invoice_number}` : 'QR platba'}
      size="md"
      footer={
        <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition">
          Zavřít
        </button>
      }
    >
      {invoice && (
        <div className="space-y-4">
          <PaymentQrCode invoice={invoice} size={220} compact />
          <p className="text-xs text-slate-500 text-center">
            Naskenujte kód v mobilním bankovnictví. Údaje platby zkontrolujte před odesláním.
          </p>
        </div>
      )}
    </Modal>
  );
}
