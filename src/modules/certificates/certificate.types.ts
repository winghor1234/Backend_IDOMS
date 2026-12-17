type Person = { id: bigint; name: string } | null;

export interface CertificateView {
  id: bigint;
  code: string;
  status: string;
  verify_token: string;
  verify_code: string;
  amount: string;
  receipt_no: string | null;
  period_start: string;
  period_end: string;
  issued_by: Person;
  issued_at: string | null;
  revoked_by: Person;
  revoked_at: string | null;
  revoked_reason: string | null;
  created_at: string;
  company: { id: bigint; name: string; tin: string };
  project: { id: bigint; code: string; name: string };
  obligation: { id: bigint; code: string; type: string } | null;
}

/** A CLOSED obligation with no valid certificate — "ພ້ອມອອກໃບຢັ້ງຢືນ". */
export interface ReadyItem {
  id: bigint;
  code: string;
  type: string;
  /** What was paid (the certificate's amount). */
  amount: string;
  closed_at: string | null;
  company: { id: bigint; name: string; tin: string };
  project: { id: bigint; code: string; name: string };
  receipts: { payment_id: bigint; no: string }[];
}

export interface CertificateSummary {
  ready: number;
  issued: number;
  revoked: number;
}

/** What the public verify page may show — no internal ids, no people. */
export interface PublicCertificateView {
  code: string;
  verify_code: string;
  status: string;
  company: string;
  tin: string;
  project: string;
  obligation: string | null;
  amount: string;
  period_start: string;
  period_end: string;
  issued_at: string | null;
  revoked_at: string | null;
}
