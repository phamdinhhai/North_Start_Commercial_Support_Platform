import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { IntegrationIntake } from '../application/integration/intake';
import { PilotClosureService } from '../application/pilot/pilot-closure.service';
import { AUTH_CONTEXT_RESOLVER } from '../ports/auth';
import { IntegrationError } from '../ports/integration';
import { META_OBSERVATION_ADMISSION_STORE } from '../ports/meta-observation-admission';
import { QUALIFICATION_STORE } from '../ports/qualification';
import { MetaObservationAdmissionController } from './meta-observation-admission.controller';

describe('Meta pre-Lead evidence review HTTP', () => {
  it('limits review to current workspace reviewers and exposes only receipt metadata', async () => {
    const receiptId = '00000000-0000-4000-8000-000000000001';
    const firstSeenAt = '2026-01-02T10:00:00.000Z';
    const createdAt = '2026-01-01T10:00:00.000Z';
    const observation = {
      workspaceId: 'workspace-a', formId: '202', leadId: '303', nativeObservationId: 'provider-observation',
      createdAt, firstSeenAt, contactFieldAvailability: { email: 'PRESENT', phone: 'UNKNOWN' },
      conflictingContactFields: ['phone'], timestampAgreement: 'MATCHED_IN_INSPECTED_DELIVERIES',
      deliveryHistoryTruncated: false, completeness: 'UNKNOWN',
      deliveries: [{
        receiptId, source: 'SIGNED_WEBHOOK', receivedAt: firstSeenAt, syntheticContactReference: receiptId,
        captureId: 'internal-capture', submittedContactFields: { email: 'do-not-return' },
      }],
    };
    vi.stubEnv('DEPLOYMENT_MODE', 'test');
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('NS_J02_META_REVIEW_TOKEN', 'fixture-grant');
    vi.stubEnv('NS_J02_META_FORM_ID', '202');
    const readMetaLeadQualification = vi.fn(async () => observation);
    const admit = vi.fn();
    let app: NestFastifyApplication | undefined;
    try {
      const module = await Test.createTestingModule({
        controllers: [MetaObservationAdmissionController],
        providers: [
          { provide: AUTH_CONTEXT_RESOLVER, useValue: { resolve: ({ headers }: { headers: Record<string, string> }) => {
            if (!headers.authorization) return null;
            return { workspaceId: headers.authorization === 'foreign' ? 'workspace-b' : 'workspace-a',
              userId: 'actor', role: headers.authorization === 'sales' ? 'sales' : 'manager', isDemo: false };
          } } },
          { provide: IntegrationIntake, useValue: { readMetaLeadQualification } },
          { provide: META_OBSERVATION_ADMISSION_STORE, useValue: { admit } },
          { provide: PilotClosureService, useValue: {} },
          { provide: QUALIFICATION_STORE, useValue: {} },
        ],
      }).compile();
      app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      app.setGlobalPrefix('v1');
      await app.init();
      const http = app.getHttpAdapter().getInstance();
      await http.ready();
      const request = (authorization?: string, nativeLeadId = '303') => http.inject({
        method: 'GET', url: '/v1/pilot/meta-observation-admissions/observations/' + nativeLeadId,
        ...(authorization ? { headers: { authorization } } : {}),
      });
      expect((await request()).statusCode).toBe(403);
      expect((await request('sales')).statusCode).toBe(403);
      expect((await request('manager', 'invalid')).statusCode).toBe(400);
      expect(readMetaLeadQualification).not.toHaveBeenCalled();

      const review = await request('manager');
      expect(review.statusCode).toBe(200);
      expect(review.headers['cache-control']).toBe('no-store');
      expect(review.json()).toEqual({
        formId: '202', nativeLeadId: '303', nativeObservationId: 'provider-observation',
        sourceCapturedAt: createdAt, firstSeenAt, contactFieldAvailability: observation.contactFieldAvailability,
        conflictingContactFields: ['phone'], timestampAgreement: observation.timestampAgreement,
        deliveryHistoryTruncated: false, completeness: 'UNKNOWN', identityResolution: 'UNKNOWN',
        deliveries: [{ receiptId, source: 'SIGNED_WEBHOOK', receivedAt: firstSeenAt, syntheticContactReferenceAvailable: true }],
      });
      expect(readMetaLeadQualification).toHaveBeenLastCalledWith('Bearer fixture-grant', '202', '303', 'workspace-a');
      expect((await request('foreign')).statusCode).toBe(404);
      readMetaLeadQualification.mockRejectedValueOnce(new IntegrationError('ENROLLMENT_REVOKED', 403));
      expect((await request('manager')).json()).toMatchObject({ code: 'ENROLLMENT_REVOKED' });
      vi.stubEnv('DEPLOYMENT_MODE', 'production');
      expect((await request('manager')).statusCode).toBe(404);
      expect(readMetaLeadQualification).toHaveBeenCalledTimes(3);
      expect(admit).not.toHaveBeenCalled();
    } finally {
      await app?.close();
      vi.unstubAllEnvs();
    }
  });
});
