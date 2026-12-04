export interface MetaObservationAdmissionInput {
  readonly leadId: string;
  readonly workspaceId: string;
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly receiptId: string;
  readonly sourceCapturedAt: string;
  readonly observedAt: string;
  readonly pageId: string;
  readonly formId: string;
  readonly expectedLeadVersion: number;
  readonly idempotencyKey: string;
}
export interface MetaObservationAdmissionRecord {
  readonly admissionId: string;
  readonly leadId: string;
  readonly workspaceId: string;
  readonly commercialEnvelopeId: string;
  readonly nativeObservationId: string;
  readonly providerLeadId: string;
  readonly receiptId: string;
  readonly actor: string;
  readonly recordedAt: string;
}
export interface MetaObservationAdmissionStore {
  admit(actor: string, input: MetaObservationAdmissionInput): Promise<MetaObservationAdmissionRecord>;
  find(workspaceId: string, leadId: string, nativeObservationId: string): Promise<MetaObservationAdmissionRecord | undefined>;
  hasLeadAdmission(workspaceId: string, leadId: string): Promise<boolean>;
}
export const META_OBSERVATION_ADMISSION_STORE = Symbol('META_OBSERVATION_ADMISSION_STORE');
