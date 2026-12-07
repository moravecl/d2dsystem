import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { receivedInvoicePayment, receivedInvoiceSpayd, type ReceivedPaymentSource } from '../../../lib/receivedInvoices/payment';
import { formatCzAccount, formatIban } from '../../../lib/payments/czAccount';

const fmtMoney = (n: number, currency: string) =>
  `${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'CZK' ? 'Kč' : currency}`;

/**
 * QR platba k přijaté faktuře a souhrn platby vedle ní. Když platbu nejde
 * připravit (chybí účet, faktura je zaplacená…), ukáže proč.
 */
export default function PaymentQrCode({ invoice, size = 168, compact = false }: {
  invoice: ReceivedPaymentSource;
  size?: number;
  compact?: boolean;
}) {
  const payment = receivedInvoicePayment(invoice);
  const spayd = receivedInvoiceSpayd(invoice);
  const [qr, setQr] = useState('');

  useEffect(() => {
    let alive = true;
    if (!spayd) { setQr(''); return; }
    QRCode.toDataURL(spayd, { width: size * 2, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((url) => { if (alive) setQr(url); })
      .catch(() => { if (alive) setQr(''); });
    return () => { alive = false; };
  }, [spayd, size]);

  if (!payment.ok) {
    return (
      <div className="text-xs text-slate-400" role="status">
        QR platba není k dispozici: {payment.problem}
      </div>
    );
  }

  return (
    <div className={`flex ${compact ? 'flex-col items-center gap-3' : 'items-start gap-4'}`}>
      <figure className="shrink-0 rounded-xl bg-white p-2" style={{ width: size + 16 }}>
        {qr
          ? <img src={qr} width={size} height={size} alt={`QR platba ${fmtMoney(payment.amount, payment.currency)}`} />
          : <div style={{ width: size, height: size }} className="animate-pulse bg-slate-200 rounded" />}
        <figcaption className="text-[10px] font-bold text-center text-slate-700 mt-1 tracking-wide">QR PLATBA</figcaption>
      </figure>
      <dl className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs min-w-0 ${compact ? 'w-full' : ''}`}>
        <dt className="text-slate-500">Částka</dt>
        <dd className="font-bold text-white">{fmtMoney(payment.amount, payment.currency)}</dd>
        <dt className="text-slate-500">Účet</dt>
        <dd className="text-slate-200 break-all">{payment.cz ? formatCzAccount(payment.cz) : formatIban(payment.iban)}</dd>
        {payment.cz && (<>
          <dt className="text-slate-500">IBAN</dt>
          <dd className="text-slate-400 break-all">{formatIban(payment.iban)}</dd>
        </>)}
        <dt className="text-slate-500">VS</dt>
        <dd className="text-slate-200">{payment.variableSymbol || '—'}</dd>
        {payment.constantSymbol && (<><dt className="text-slate-500">KS</dt><dd className="text-slate-200">{payment.constantSymbol}</dd></>)}
        {payment.specificSymbol && (<><dt className="text-slate-500">SS</dt><dd className="text-slate-200">{payment.specificSymbol}</dd></>)}
        <dt className="text-slate-500">Zpráva</dt>
        <dd className="text-slate-200">{payment.message}</dd>
        {payment.dueDate && (<>
          <dt className="text-slate-500">Splatnost</dt>
          <dd className="text-slate-200">{new Date(payment.dueDate).toLocaleDateString('cs-CZ')}</dd>
        </>)}
      </dl>
    </div>
  );
}
