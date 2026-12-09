import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TikTokMarketingConnector } from './tiktok-marketing-connector';
import { ConfiguredHybridFixtureReader } from '../hybrid-sdk/fixture-reader';

describe('TikTok report context contract',()=>{
  let server:ReturnType<typeof createServer>;
  let base:string;
  const calls:string[]=[];
  let advertiserTimezone='America/New_York';
  const scope = {
    workspaceId:'fixture-workspace',connectionId:'fixture-tiktok',pageId:'1900000000000123456',accountId:'1900000000000123456',
    providerSurface:'tiktok-marketing' as const,target:{campaignId:'fixture-1900000000000654321'},
  };
  beforeEach(async()=>{
    calls.length=0;
    advertiserTimezone='America/New_York';
    server=createServer((req,res)=>{
      const url=new URL(req.url??'/','http://127.0.0.1');
      calls.push(url.pathname);
      res.writeHead(200,{'content-type':'application/json'});
      if(url.pathname.endsWith('/advertiser/info/')) {
        if (url.searchParams.get('fields') !== '["advertiser_id","currency","timezone"]' ||
            url.searchParams.get('advertiser_ids') !== '["1900000000000123456"]') return res.end('{}');
        return res.end(JSON.stringify({code:0,data:{list:[{
          advertiser_id:'1900000000000123456',currency:'USD',timezone:advertiserTimezone,
        }]}}));
      }
      return res.end(JSON.stringify({code:0,data:{list:[{
        dimensions:{campaign_id:'1900000000000654321',stat_time_day:'2026-11-02 00:00:00'},
        metrics:{impressions:'42',clicks:'4',spend:'19.75000000'},
      }],page_info:{page:1,page_size:100,total_page:1}}}));
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  });
  afterEach(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));});
  it('binds advertiser context to a bounded period/report and preserves native units',async()=>{
    const connector=new TikTokMarketingConnector(base,'tiktok-fixture-context','1900000000000123456');
    await expect(connector.readReportingContext()).resolves.toEqual({currency:'USD',timezone:'America/New_York'});
    await expect(connector.readReportPage({startDate:'2026-11-02',endDate:'2026-11-02'}))
      .resolves.toMatchObject({records:[{advertiserId:'1900000000000123456',date:'2026-11-02',
        impressions:'42',clicks:'4',spend:'19.75000000'}]});
  });
  it('returns scoped report facts through the existing provider reader and denies context drift before the reporting call',async()=>{
    const reader=new ConfiguredHybridFixtureReader(JSON.stringify([{...scope,baseUrl:base,accessToken:'tiktok-fixture-context',
      expiresAt:'2099-01-01T00:00:00Z',reportDate:'2026-11-02',currency:'USD',timezone:'America/New_York'}]));
    await expect(reader.read(scope)).resolves.toMatchObject({native:{...scope.target,accountId:scope.accountId},facts:{
      currency:'USD',timezone:'America/New_York',reportDate:'2026-11-02',spend:'19.75000000',
      reportingFacts:{period:'ADVERTISER_LOCAL_DAY',spendUnit:'CURRENCY_MAJOR_DECIMAL',completeness:'UNKNOWN'},
    }});
    expect(calls).toEqual(['/open_api/v1.3/advertiser/info/','/open_api/v1.3/report/integrated/get/']);
    advertiserTimezone='UTC';
    const nextScope={...scope,connectionId:'fixture-tiktok-other'};
    const changed=new ConfiguredHybridFixtureReader(JSON.stringify([{...nextScope,baseUrl:base,accessToken:'tiktok-fixture-context',
      expiresAt:'2099-01-01T00:00:00Z',reportDate:'2026-11-02',currency:'USD',timezone:'America/New_York'}]));
    await expect(changed.read(nextScope)).rejects.toMatchObject({code:'PROVIDER_REPORT_CONTEXT_MISMATCH'});
    expect(calls.at(-1)).toBe('/open_api/v1.3/advertiser/info/');
  });
});
