import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {PostgresService} from './postgres.service';
import {Migrator,loadMigrations} from './migrator';
import {PgLeadExportStore} from './pg-lead-export.store';
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('audited single-lead PostgreSQL export',()=>{
 let db:PostgresService;let store:PgLeadExportStore;
 const ws=`export-${randomUUID()}`,other=`foreign-${randomUUID()}`,lead=randomUUID();
 beforeAll(async()=>{db=new PostgresService({connectionString:process.env.TEST_DATABASE_URL});await new Migrator(db,loadMigrations()).up();store=new PgLeadExportStore(db);
  await db.query('INSERT INTO workspace(id,name) VALUES ($1,$1),($2,$2)',[ws,other]);await db.query("INSERT INTO lead(id,workspace_id,display_name) VALUES ($1,$2,'private lead')",[lead,ws]);});
 afterAll(async()=>{await db?.onModuleDestroy();});
 it('exports consistent lead scope and appends payload-free export audit',async()=>{
  const work=randomUUID();
  await db.query("INSERT INTO pilot_work_item(id,lead_id,workspace_id,action,responsible_party,origin,status,completion_evidence,actor) VALUES ($1,$2,$3,'fixture action','internal','explicit-request','open','absent','admin')",[work,lead,ws]);
  await db.query("INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES ('commercial-event',$1,$2,'admin','work_created','{}'::jsonb)",[work,ws]);
  expect(await store.exportLead(other,lead,'admin')).toBeUndefined();
  const artifact=await store.exportLead(ws,lead,'admin');expect(artifact?.records.lead[0].display_name).toBe('private lead');expect(artifact?.synthetic).toBe('unknown');
  expect(artifact?.records.audit_record.some(row=>row.event_type==='work_created'&&row.entity_id===work)).toBe(true);
  const audit=(await db.query<{new_value:unknown}>("SELECT new_value FROM audit_record WHERE workspace_id=$1 AND event_type='LEAD_DATA_EXPORTED'",[ws])).rows;
  expect(audit).toHaveLength(1);expect(JSON.stringify(audit)).not.toContain('private lead');
 });
 it('exports post-030 lead-scoped commercial records and strictly excludes foreign-tenant and sibling-lead rows (GR02-H-06)',async()=>{
  const siblingLead=randomUUID(),foreignLead=randomUUID();
  const cust=randomUUID(),foreignCust=randomUUID();
  const deal=randomUUID(),siblingDeal=randomUUID(),foreignDeal=randomUUID();
  const order=randomUUID(),siblingOrder=randomUUID(),foreignOrder=randomUUID();
  const payment=randomUUID(),foreignPayment=randomUUID();
  const attr=randomUUID(),foreignAttr=randomUUID();
  await db.query("INSERT INTO lead(id,workspace_id,display_name) VALUES ($1,$2,'sibling lead'),($3,$4,'foreign lead')",[siblingLead,ws,foreignLead,other]);
  await db.query("INSERT INTO crm_customer(id,workspace_id,display_name,created_by) VALUES ($1,$2,'Lead Customer','admin'),($3,$4,'Foreign Customer','admin')",[cust,ws,foreignCust,other]);
  await db.query("INSERT INTO crm_lead_extension(workspace_id,lead_id,intake_mode,source_channel,phone_masked,created_by) VALUES ($1,$2,'manual_capture','zalo','091***111','admin'),($3,$4,'manual_capture','zalo','099***999','admin')",[ws,lead,other,foreignLead]);
  await db.query("INSERT INTO crm_customer_lead_link(workspace_id,customer_id,lead_id,action,reason,evidence_ref,actor_id) VALUES ($1,$2,$3,'link','verified','ev-1','admin'),($4,$5,$6,'link','foreign','ev-f','admin')",[ws,cust,lead,other,foreignCust,foreignLead]);
  await db.query("INSERT INTO crm_deal(id,workspace_id,lead_id,customer_id,pipeline_id,stage_key,title,expected_value_minor,currency,created_by) VALUES ($1,$2,$3,$4,'default','new','Lead Deal',5000000,'VND','admin'),($5,$2,$6,NULL,'default','new','Sibling Deal',1000000,'VND','admin'),($7,$8,$9,$10,'default','new','Foreign Deal',9000000,'VND','admin')",[deal,ws,lead,cust,siblingDeal,siblingLead,foreignDeal,other,foreignLead,foreignCust]);
  await db.query("INSERT INTO crm_deal_stage_history(workspace_id,deal_id,pipeline_id,from_stage_key,to_stage_key,reason,actor_id) VALUES ($1,$2,'default',NULL,'new','created','admin'),($3,$4,'default',NULL,'new','foreign','admin')",[ws,deal,other,foreignDeal]);
  await db.query("INSERT INTO crm_order(id,workspace_id,lead_id,deal_id,customer_id,gross_amount_minor,currency,created_by) VALUES ($1,$2,$3,$4,$5,5000000,'VND','admin'),($6,$2,$7,$8,NULL,1000000,'VND','admin'),($9,$10,$11,$12,$13,9000000,'VND','admin')",[order,ws,lead,deal,cust,siblingOrder,siblingLead,siblingDeal,foreignOrder,other,foreignLead,foreignDeal,foreignCust]);
  await db.query("INSERT INTO crm_payment_evidence(id,workspace_id,order_id,entry_kind,amount_minor,currency,payment_method,verification_status,evidence_ref,recorded_by) VALUES ($1,$2,$3,'payment',2500000,'VND','bank_transfer','claimed','receipt-ws','admin'),($4,$5,$6,'payment',9000000,'VND','bank_transfer','claimed','receipt-foreign','admin')",[payment,ws,order,foreignPayment,other,foreignOrder]);
  await db.query("INSERT INTO attribution_record(id,workspace_id,order_id,lead_id,last_qualifying_channel,first_touch_channel,corroborated_revenue_minor,currency,status) VALUES ($1,$2,$3,$4,'zalo','meta',2500000,'VND','attributed'),($5,$6,$7,$8,'meta','meta',9000000,'VND','attributed')",[attr,ws,order,lead,foreignAttr,other,foreignOrder,foreignLead]);

  const artifact=await store.exportLead(ws,lead,'admin');
  expect(artifact).toBeDefined();
  expect(artifact!.records.crm_lead_extension.map(r=>r.lead_id)).toEqual([lead]);
  expect(artifact!.records.crm_customer_lead_link.map(r=>r.lead_id)).toEqual([lead]);
  expect(artifact!.records.crm_deal.map(r=>r.id)).toEqual([deal]);
  expect(artifact!.records.crm_deal_stage_history.map(r=>r.deal_id)).toEqual([deal]);
  expect(artifact!.records.crm_order.map(r=>r.id)).toEqual([order]);
  expect(artifact!.records.crm_payment_evidence.map(r=>r.id)).toEqual([payment]);
  expect(artifact!.records.attribution_record.map(r=>r.id)).toEqual([attr]);
  const serialized=JSON.stringify(artifact!.records);
  expect(serialized).not.toContain(foreignDeal);
  expect(serialized).not.toContain(siblingDeal);
  expect(serialized).not.toContain(foreignOrder);
  expect(serialized).not.toContain(siblingOrder);
  expect(serialized).not.toContain(foreignPayment);
  expect(serialized).not.toContain(foreignAttr);
  expect(artifact!.records.crm_customer).toBeUndefined();
 });
 it('refuses to deliver artifact when required audit cannot append',async()=>{
  await db.query(`CREATE FUNCTION fail_export_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type='LEAD_DATA_EXPORTED' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN NEW; END $$`);
  await db.query('CREATE TRIGGER fail_export_test BEFORE INSERT ON audit_record FOR EACH ROW EXECUTE FUNCTION fail_export_test()');
  try{await expect(store.exportLead(ws,lead,'admin')).rejects.toThrow('audit unavailable');}finally{await db.query('DROP TRIGGER fail_export_test ON audit_record');await db.query('DROP FUNCTION fail_export_test()');}
 });
 it('refuses truncation rather than silently returning incomplete data',async()=>{
  await db.query("INSERT INTO assertion_envelope(workspace_id,subject_type,subject_id,event_type,value,acquisition_mode,source_actor,created_by) SELECT $1,'lead',$2,'x','value','claimed','test','test' FROM generate_series(1,1001)",[ws,lead]);
  await expect(store.exportLead(ws,lead,'admin')).rejects.toMatchObject({code:'EXPORT_TOO_LARGE',status:413});
 });
});
