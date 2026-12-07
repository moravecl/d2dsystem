import type { ExtractionCheck } from '../../../lib/receivedInvoices/invoiceExtract';

export interface ExtractPanelState {
  /** Soubor vybraný pro vytěžení (u nové faktury se uloží jako příloha). */
  file: File | null;
  busy: boolean;
  error: string;
  checks: ExtractionCheck[];
  /** Vytěženo v tomto otevření formuláře. */
  done: boolean;
  costUsd: number;
  /** Co se právě děje (u dlouhé faktury po stranách). */
  progress: string;
}

export const EMPTY_EXTRACT: ExtractPanelState = { file: null, busy: false, error: '', checks: [], done: false, costUsd: 0, progress: '' };
