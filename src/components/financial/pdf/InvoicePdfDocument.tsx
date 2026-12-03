/**
 * Faktura jako PDF (@react-pdf/renderer) pro prilohu e-mailu. Obsahem
 * odpovida tiskove sablone v InvoiceDetailPage (handlePrint); pri zmene
 * obsahu drzte obe podoby v souladu.
 */
import { Document, Page, View, Text, Image } from '@react-pdf/renderer';
import type { InvoiceItem, VatBreakdown } from '../../../lib/invoiceUtils';

export interface InvoicePdfData {
  title: string;
  accent: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxableDate: string;
  dueDate: string;
  issuer: { name: string; ico: string; dic: string; address: string };
  client: { name: string; ico: string; dic: string; address: string };
  paymentMethod: string;
  bankAccount: string;
  iban: string;
  variableSymbol: string;
  constantSymbol: string;
  items: InvoiceItem[];
  subtotal: number;
  vatBreakdown: VatBreakdown[];
  total: number;
  paidAmount: number;
  note: string;
  issuedBy: string;
  /** Vazba na jiny doklad (dobropis, vyuctovani): hotovy text. */
  relatedText: string;
  creditReason: string;
  /** QR platba jako PNG data URL; prazdne = bez QR. */
  qrDataUrl: string;
}

const C = {
  ink: '#0f172a',
  text: '#1e293b',
  muted: '#64748b',
  faint: '#94a3b8',
  line: '#e2e8f0',
  soft: '#f8fafc',
};

function money(value: number): string {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 0.000001;
  // Pevna mezera jako oddelovac tisicu, aby se castka nezalomila.
  return rounded
    .toLocaleString('cs-CZ', { minimumFractionDigits: hasCents ? 2 : 0, maximumFractionDigits: hasCents ? 2 : 0 })
    .replace(/\s/g, ' ');
}

function quantity(value: number): string {
  return (Number(value) || 0).toLocaleString('cs-CZ', { maximumFractionDigits: 3 }).replace(/\s/g, ' ');
}

function Party({ label, party }: { label: string; party: InvoicePdfData['issuer'] }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: 7, fontWeight: 700, letterSpacing: 1.1, color: C.faint, marginBottom: 4 }}>{label.toUpperCase()}</Text>
      <Text style={{ fontSize: 11, fontWeight: 700, color: C.ink }}>{party.name || '—'}</Text>
      {party.ico ? <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 2 }}>IČO: {party.ico}</Text> : null}
      {party.dic ? <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 1 }}>DIČ: {party.dic}</Text> : null}
      {party.address ? <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 3 }}>{party.address}</Text> : null}
    </View>
  );
}

function PayCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: 7.5, color: C.faint }}>{label}</Text>
      <Text style={{ fontSize: 9, fontWeight: 500, color: C.text, marginTop: 1 }}>{value}</Text>
    </View>
  );
}

const COL = { qty: 52, unit: 36, price: 70, vat: 36, total: 80 };

export default function InvoicePdfDocument({ data }: { data: InvoicePdfData }) {
  const method = data.paymentMethod === 'bank_transfer' ? 'Bankovní převod' : data.paymentMethod === 'cash' ? 'Hotovost' : 'Kartou';
  const remaining = Math.round((data.total - data.paidAmount) * 100) / 100;
  const partlyPaid = data.paidAmount > 0.005 && remaining > 0.005;

  return (
    <Document title={`${data.title} ${data.invoiceNumber}`} author={data.issuer.name}>
      <Page size="A4" style={{ fontFamily: 'Roboto', fontSize: 9.5, color: C.text, paddingTop: 36, paddingBottom: 48, paddingHorizontal: 40, lineHeight: 1.35 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 22 }}>
          <View>
            <Text style={{ fontSize: 8, fontWeight: 700, letterSpacing: 1, color: data.accent, marginBottom: 4 }}>{data.title}</Text>
            <Text style={{ fontSize: 18, fontWeight: 700, color: C.ink }}>{data.invoiceNumber}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            {data.invoiceDate ? <Text style={{ fontSize: 8.5, color: C.muted }}>Datum vystavení: <Text style={{ fontWeight: 500, color: C.text }}>{data.invoiceDate}</Text></Text> : null}
            {data.taxableDate ? <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 1 }}>Datum zdan. plnění: <Text style={{ fontWeight: 500, color: C.text }}>{data.taxableDate}</Text></Text> : null}
            {data.dueDate ? <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 1 }}>Splatnost: <Text style={{ fontWeight: 700, color: C.ink }}>{data.dueDate}</Text></Text> : null}
          </View>
        </View>

        {data.relatedText ? (
          <View style={{ marginBottom: 12, paddingVertical: 7, paddingHorizontal: 10, borderLeftWidth: 2, borderLeftColor: data.accent, backgroundColor: C.soft }}>
            <Text style={{ fontSize: 8.5 }}><Text style={{ fontWeight: 700 }}>Vazba na doklad: </Text>{data.relatedText}</Text>
            {data.creditReason ? <Text style={{ fontSize: 8.5, marginTop: 2 }}><Text style={{ fontWeight: 700 }}>Důvod: </Text>{data.creditReason}</Text> : null}
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 24, marginBottom: 20 }}>
          <Party label="Dodavatel" party={data.issuer} />
          <Party label="Odběratel" party={data.client} />
        </View>

        <View style={{ flexDirection: 'row', gap: 12, backgroundColor: C.soft, borderRadius: 5, padding: 10, marginBottom: 20 }}>
          <PayCell label="Způsob platby" value={method} />
          {data.bankAccount ? <PayCell label="Číslo účtu" value={data.bankAccount} /> : null}
          {data.variableSymbol ? <PayCell label="Variabilní symbol" value={data.variableSymbol} /> : null}
          {data.constantSymbol ? <PayCell label="Konstantní symbol" value={data.constantSymbol} /> : null}
        </View>

        <View style={{ flexDirection: 'row', borderBottomWidth: 1.2, borderBottomColor: C.line, paddingBottom: 6 }} fixed>
          <Text style={{ flex: 1, fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>POPIS</Text>
          <Text style={{ width: COL.qty, textAlign: 'right', fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>MNOŽSTVÍ</Text>
          <Text style={{ width: COL.unit, paddingLeft: 6, fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>JEDN.</Text>
          <Text style={{ width: COL.price, textAlign: 'right', fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>CENA/J.</Text>
          <Text style={{ width: COL.vat, textAlign: 'right', fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>DPH</Text>
          <Text style={{ width: COL.total, textAlign: 'right', fontSize: 7, fontWeight: 700, letterSpacing: 0.8, color: C.faint }}>CELKEM</Text>
        </View>
        {data.items.map((item, index) => (
          <View key={item.id ?? index} style={{ flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 0.6, borderBottomColor: '#f1f5f9' }} wrap={false}>
            <Text style={{ flex: 1, fontSize: 9, paddingRight: 8 }}>{item.description}</Text>
            <Text style={{ width: COL.qty, textAlign: 'right', fontSize: 9 }}>{quantity(item.quantity)}</Text>
            <Text style={{ width: COL.unit, paddingLeft: 6, fontSize: 9 }}>{item.unit}</Text>
            <Text style={{ width: COL.price, textAlign: 'right', fontSize: 9 }}>{money(item.unit_price)}</Text>
            <Text style={{ width: COL.vat, textAlign: 'right', fontSize: 9 }}>{item.vat_rate} %</Text>
            <Text style={{ width: COL.total, textAlign: 'right', fontSize: 9, fontWeight: 500 }}>{money(item.total_price)} Kč</Text>
          </View>
        ))}

        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 14 }} wrap={false}>
          <View style={{ width: 230 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
              <Text style={{ fontSize: 9, color: C.muted }}>Základ celkem</Text>
              <Text style={{ fontSize: 9, fontWeight: 500 }}>{money(data.subtotal)} Kč</Text>
            </View>
            {data.vatBreakdown.map((row) => (
              <View key={row.rate} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
                <Text style={{ fontSize: 9, color: C.muted }}>DPH {row.rate} % (základ {money(row.base)} Kč)</Text>
                <Text style={{ fontSize: 9, fontWeight: 500 }}>{money(row.vat)} Kč</Text>
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, paddingTop: 8, borderTopWidth: 1.4, borderTopColor: C.ink }}>
              <Text style={{ fontSize: 12, fontWeight: 700, color: C.ink }}>Celkem k úhradě</Text>
              <Text style={{ fontSize: 12, fontWeight: 700, color: C.ink }}>{money(data.total)} Kč</Text>
            </View>
            {partlyPaid ? (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 5 }}>
                  <Text style={{ fontSize: 9, color: C.muted }}>Již uhrazeno</Text>
                  <Text style={{ fontSize: 9, fontWeight: 500 }}>{money(data.paidAmount)} Kč</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 2 }}>
                  <Text style={{ fontSize: 9.5, fontWeight: 700 }}>Zbývá uhradit</Text>
                  <Text style={{ fontSize: 9.5, fontWeight: 700 }}>{money(remaining)} Kč</Text>
                </View>
              </>
            ) : null}
          </View>
        </View>

        {data.note ? (
          <View style={{ marginTop: 20, paddingTop: 12, borderTopWidth: 0.6, borderTopColor: C.line }}>
            <Text style={{ fontSize: 7, fontWeight: 700, letterSpacing: 1.1, color: C.faint, marginBottom: 3 }}>POZNÁMKA</Text>
            <Text style={{ fontSize: 8.5, color: '#475569' }}>{data.note}</Text>
          </View>
        ) : null}

        {data.qrDataUrl ? (
          <View style={{ marginTop: 18, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderWidth: 0.6, borderColor: C.line, borderRadius: 5 }} wrap={false}>
            <Image src={data.qrDataUrl} style={{ width: 74, height: 74 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 9.5, fontWeight: 700, color: C.ink }}>QR platba</Text>
              <Text style={{ fontSize: 8.5, color: C.muted, marginTop: 2 }}>Naskenujte kód v mobilní bankovní aplikaci. Částka, účet i variabilní symbol se vyplní samy.</Text>
            </View>
          </View>
        ) : null}

        <View style={{ position: 'absolute', left: 40, right: 40, bottom: 22, flexDirection: 'row', justifyContent: 'space-between' }} fixed>
          <Text style={{ fontSize: 7.5, color: C.faint }}>{data.issuedBy ? `Vystavil: ${data.issuedBy}` : ''}</Text>
          <Text style={{ fontSize: 7.5, color: C.faint }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Strana ${pageNumber} z ${totalPages}` : '')} />
        </View>
      </Page>
    </Document>
  );
}
