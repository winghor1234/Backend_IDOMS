export interface CertificateView {
  id: bigint;
  code: string;
  status: string;
  verify_token: string;
  amount: string;
  receipt_no: string | null;
  period_start: string;
  period_end: string;
  prepared_by: { id: bigint; name: string } | null;
  signed_by: { id: bigint; name: string } | null;
  signed_at: string | null;
  revoked_reason: string | null;
  created_at: string;
  company: { id: bigint; name: string; tin: string };
  project: { id: bigint; code: string; name: string };
  obligation: { id: bigint; code: string; type: string } | null;
}

/** A CLOSED obligation with no live certificate — "ພ້ອມອອກໃບຢັ້ງຢືນ". */
export interface ReadyItem {
  id: bigint;
  code: string;
  type: string;
  amount: string;
  closed_at: string | null;
  company: { id: bigint; name: string };
  project: { id: bigint; code: string; name: string };
}

export interface CertificateSummary {
  ready: number;
  pending_sign: number;
  issued: number;
}

/** What the public verify page may show — no internal ids, no people. */
export interface PublicCertificateView {
  code: string;
  status: string;
  company: string;
  tin: string;
  project: string;
  obligation: string | null;
  amount: string;
  period_start: string;
  period_end: string;
  signed_at: string | null;
}
