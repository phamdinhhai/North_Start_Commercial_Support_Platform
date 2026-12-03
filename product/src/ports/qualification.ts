export type QualificationDecision = 'qualified' | 'rejected' | 'deferred';
export type QualificationContactKind = 'phone' | 'email' | 'unknown';
export type QualificationContactValidity = 'valid' | 'invalid' | 'unknown';

export interface QualificationRecord {
  readonly id: string;
  readonly leadId: string;
  readonly workspaceId: string;
  readonly actor: string;
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly sourceEvidenceRef: string;
  readonly contactKind: QualificationContactKind;
  readonly contactAvailable: boolean;
  readonly contactValueDigest?: string;
  readonly requirementsDigest?: string;
  readonly contactValidity: QualificationContactValidity;
  readonly decision: QualificationDecision;
  readonly expectedLeadVersion: number;
  readonly idempotencyKey: string;
  readonly recordedAt: string;
}

export interface QualificationInput {
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly sourceEvidenceRef: string;
  readonly contactKind: QualificationContactKind;
  /** Transient human-declared value; the store digests it and never persists it. */
  readonly contactValue?: string;
  /** Transient human-declared requirement; the store digests it and never persists it. */
  readonly requirements?: string;
  readonly contactValidity: QualificationContactValidity;
  readonly decision: QualificationDecision;
  readonly expectedLeadVersion: number;
  readonly idempotencyKey: string;
}

export interface QualificationStore {
  latest(workspaceId: string, leadId: string): Promise<QualificationRecord | undefined>;
  record(workspaceId: string, leadId: string, actor: string, input: QualificationInput): Promise<QualificationRecord>;
}

export const QUALIFICATION_STORE = Symbol('QUALIFICATION_STORE');
