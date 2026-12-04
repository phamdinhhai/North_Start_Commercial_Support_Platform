import { randomUUID } from 'node:crypto';
import { PostgresService } from './postgres.service';
import type { AdsReportingObservation, AdsReportingObservationInput, AdsReportingStore } from '../../ports/ads-reporting';

export class PgAdsReportingStore implements AdsReportingStore {
  constructor(private readonly db: PostgresService) {}
  async record(input: AdsReportingObservationInput): Promise<AdsReportingObservation> {
    const id = randomUUID();
    const r = await this.db.query<Record<string, unknown>>(`INSERT INTO ads_reporting_observation
      (id,workspace_id,connection_id,provider,purpose,credential_version,native_resource_id,advertiser_scope,period_start,period_end,account_timezone,currency,units,query_shape,dimensions,metrics,context_digest,completeness)
      VALUES ($1,$2,$3,$4,'acquisition-reporting',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17) RETURNING *`,
      [id,input.workspaceId,input.connectionId,input.provider,input.credentialVersion,input.nativeResourceId,input.advertiserScope,input.periodStart,input.periodEnd,input.accountTimezone,input.currency,input.units,input.queryShape,JSON.stringify(input.dimensions),JSON.stringify(input.metrics),JSON.stringify(input.contextDigest),input.completeness]);
    const row = r.rows[0]; return {...input,id:String(row.id),observedAt:new Date(String(row.observed_at)).toISOString()};
  }
  async recordDelivery(observationId:string, workspaceId:string, nativeDeliveryId:string, provenance:Record<string,unknown>={}) {
    const id=randomUUID(); const existing=await this.db.query('SELECT 1 FROM ads_reporting_delivery WHERE workspace_id=$1 AND native_delivery_id=$2',[workspaceId,nativeDeliveryId]);
    if(existing.rows.length) return {duplicate:true};
    await this.db.query('INSERT INTO ads_reporting_delivery(id,observation_id,workspace_id,native_delivery_id,provenance) VALUES($1,$2,$3,$4,$5::jsonb)',[id,observationId,workspaceId,nativeDeliveryId,JSON.stringify(provenance)]); return {duplicate:false};
  }
  async revise(observationId:string, metrics:Record<string,unknown>, contextDigest:Record<string,unknown>) {
    const current=await this.db.query<{context_digest:Record<string,unknown>; revision:number}>(`SELECT context_digest,COALESCE((SELECT max(revision) FROM ads_reporting_metric_revision WHERE observation_id=$1),0)::int revision FROM ads_reporting_observation WHERE id=$1`,[observationId]);
    if(!current.rows[0]) throw new Error('OBSERVATION_NOT_FOUND'); const conflict=JSON.stringify(current.rows[0].context_digest)!==JSON.stringify(contextDigest); const revision=current.rows[0].revision+1;
    await this.db.query('INSERT INTO ads_reporting_metric_revision(id,observation_id,revision,metrics,context_digest) VALUES($1,$2,$3,$4::jsonb,$5::jsonb)',[randomUUID(),observationId,revision,JSON.stringify(metrics),JSON.stringify(contextDigest)]);
    if(conflict) await this.db.query('INSERT INTO ads_reporting_context_conflict(id,observation_id,expected_context,actual_context) VALUES($1,$2,$3::jsonb,$4::jsonb)',[randomUUID(),observationId,JSON.stringify(current.rows[0].context_digest),JSON.stringify(contextDigest)]);
    return {revision,conflict};
  }
}
