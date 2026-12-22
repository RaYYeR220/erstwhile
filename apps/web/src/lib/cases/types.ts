import type { AnalysisResult, CustodyEntry, LedgerExtraction, NarrativeBlock, ReportDocument } from '@erstwhile/engine';

export type CaseStatus = 'new' | 'analysed' | 'reported' | 'sealed';

export interface CaseRecord {
  id: string;
  createdAt: string;
  fileName: string;
  sampleId: string | null;
  sha256: string;
  size: number;
  status: CaseStatus;
  custody: CustodyEntry[];
  /** Whether a language model read the ledger for this case. */
  aiAssisted: boolean;
  analysis: AnalysisResult | null;
  ledger: LedgerExtraction | null;
  /** Placeholder → value map from masking the text layer; kept in this browser only. */
  maskMap?: Record<string, string> | null;
  narrative: NarrativeBlock | null;
  report: ReportDocument | null;
  error: string | null;
}
