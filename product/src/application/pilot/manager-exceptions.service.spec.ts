import {describe,it,expect,vi} from 'vitest';
import {ManagerExceptionsService,projectManagerException} from './manager-exceptions.service';
import type {ManagerExceptionRow} from '../../ports/manager-exceptions';
const row:ManagerExceptionRow={leadId:'a',displayName:'Fabricated',version:2,classification:'real',ownerMissing:true,awaitingSince:'2026-01-01T00:00:00Z',recipientState:'unknown',overdue:true,claimedWithOpen:true,evidenceMissing:true,contextUnknown:true,sourceUnknown:true};
describe('manager bounded observations',()=>{
 it('preserves unknown and reports age without SLA or financial claim',()=>{const item=projectManagerException(row,Date.parse('2026-01-01T00:01:00Z'));expect(item.awaitingAgeSeconds).toBe(60);expect(item.observations).toEqual(['owner_unassigned','awaiting_acceptance','recipient_unknown','overdue_open_work','claimed_outcome_with_open_work','source_evidence_missing','context_unknown','source_unknown']);expect(projectManagerException({...row,recipientState:'inactive'},0).observations).toContain('recipient_inactive');expect(item).not.toHaveProperty('revenue');});
 it.each(['sales','viewer'] as const)('denies %s before scanning',async role=>{const scan=vi.fn();await expect(new ManagerExceptionsService({scan}).list({workspaceId:'w',userId:'u',role,isDemo:false},{limit:1,classification:'real'})).rejects.toMatchObject({status:403});expect(scan).not.toHaveBeenCalled();});
 it('uses server workspace and page-only counts even when no observation matches',async()=>{const scan=vi.fn().mockResolvedValue([row,{...row,leadId:'b'}]);const result=await new ManagerExceptionsService({scan},()=>0).list({workspaceId:'server',userId:'u',role:'manager',isDemo:false},{limit:1,classification:'unknown'});expect(scan).toHaveBeenCalledWith({workspaceId:'server',limit:1,classification:'unknown'});expect(result).toMatchObject({scannedLeads:1,hasMore:true,nextAfter:'a',scope:'bounded_page'});expect(result.items).toHaveLength(1);expect(result).not.toHaveProperty('total');});
 it('emits no observations for known ordinary metadata',()=>{expect(projectManagerException({...row,ownerMissing:false,awaitingSince:null,recipientState:null,overdue:false,claimedWithOpen:false,evidenceMissing:false,contextUnknown:false,sourceUnknown:false},0).observations).toEqual([]);});
 it('projects Attention breach and reconciliation flags as metadata-only observations without mutating CE-1 or fabricating revenue',()=>{
  const cleanBase:ManagerExceptionRow={...row,ownerMissing:false,awaitingSince:null,recipientState:null,overdue:false,claimedWithOpen:false,evidenceMissing:false,contextUnknown:false,sourceUnknown:false};
  const projected=projectManagerException({...cleanBase,attentionBreaching:true,attentionReconciliationRequired:true},0);
  expect(projected.observations).toEqual(['attention_breaching','attention_reconciliation_required']);
  expect(projected).not.toHaveProperty('leadStatus');
  expect(projected).not.toHaveProperty('revenue');
  expect(projectManagerException({...cleanBase,attentionBreaching:false,attentionReconciliationRequired:false},0).observations).toEqual([]);
 });
});
