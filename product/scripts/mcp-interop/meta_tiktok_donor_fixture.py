"""Expose one offline Meta or TikTok reporting tool from a verified donor source checkout."""

import argparse
import hashlib
from hmac import compare_digest
import json
import os
from pathlib import Path
import re
from types import SimpleNamespace

os.environ["FASTMCP_CHECK_FOR_UPDATES"] = "off"

from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.server.dependencies import get_http_headers
from fastmcp.tools import Tool
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict

DAY = "2026-01-02"
META_FIELDS = ("account_id", "campaign_id", "impressions", "spend", "account_currency")
DONORS = {
    "meta-ads": ("server.py", "56179433432fa5da13a1d69ab463ca59538ad5258ac7b56b320d5c8e1aef2613"),
    "tiktok-ads": (
        "tiktok_ads_mcp/tools/reports.py",
        "d4b4bbc2b037e429ddae046b51dacce891ffc51e0c22d4f26db6fa5e3c8a0f64",
    ),
}


def load_donor(provider, checkout):
    module_path, sha256 = DONORS[provider]
    file = checkout / module_path
    source = file.read_text(encoding="utf8")
    if hashlib.sha256(source.encode()).hexdigest() != sha256:
        raise RuntimeError("Donor module does not match the reviewed source")
    if provider == "meta-ads":
        # The donor still imports the removed MCP 1.x FastMCP location.
        # Its server object remains unserved; preserve the actual insights implementation.
        source = source.replace("from mcp.server.fastmcp import FastMCP", "from fastmcp import FastMCP", 1)
    donor = SimpleNamespace(__name__="northstar_pinned_donor", __file__=str(file))
    exec(compile(source, str(file), "exec"), vars(donor))
    return donor


class CampaignReport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    accountId: str
    campaignId: str
    reportDate: str
    impressions: str | None
    spend: str | None
    currency: str | None


def meta_report(donor, account):
    fields = list(META_FIELDS)
    dates = {"since": DAY, "until": DAY}

    def fake_graph(url, params):
        expected = {
            "access_token": "offline-fixture",
            "fields": ",".join(fields),
            "time_range": dates,
            "level": "campaign",
            "limit": 1,
        }
        actual = {**params, "time_range": json.loads(params["time_range"])}
        if url != f"{donor.FB_GRAPH_URL}/{account}/insights" or actual != expected:
            raise ToolError("Meta fixture scope denied")
        return {"data": [{
            "account_id": account.removeprefix("act_"), "campaign_id": "61", "impressions": "0",
            "account_currency": "USD",
        }]}

    donor._get_fb_access_token = lambda: "offline-fixture"
    donor._make_graph_api_call = fake_graph
    row, = donor.get_adaccount_insights(
        account, fields=fields, time_range=dates, level="campaign", limit=1, use_unified_attribution_setting=False,
    )["data"]
    return CampaignReport(
        accountId="act_" + row["account_id"], campaignId=row["campaign_id"], reportDate=DAY,
        impressions=row.get("impressions"), spend=row.get("spend"), currency=row.get("account_currency"),
    )


async def tiktok_report(donor, account):
    dimensions = ["campaign_id"]
    metrics = ["impressions", "spend"]

    class FixtureClient:
        async def _make_request(self, method, endpoint, params):
            if method != "GET" or endpoint != "report/integrated/get/" or params != {
                "advertiser_id": account, "report_type": "BASIC", "data_level": "AUCTION_CAMPAIGN",
                "page": 1, "page_size": 1, "service_type": "AUCTION", "order_type": "DESC",
                "dimensions": json.dumps(dimensions), "metrics": json.dumps(metrics),
                "start_date": DAY, "end_date": DAY,
            }:
                raise ToolError("TikTok fixture scope denied")
            return {"data": {"list": [{"dimensions": {"campaign_id": "62"},
                                      "metrics": {"spend": "12.340001"}}]}}

    row, = (await donor.get_reports(
        FixtureClient(), advertiser_id=account, dimensions=dimensions, metrics=metrics,
        start_date=DAY, end_date=DAY, page_size=1,
    ))["list"]
    return CampaignReport(
        accountId=account, campaignId=row["dimensions"]["campaign_id"], reportDate=DAY,
        impressions=row["metrics"].get("impressions"), spend=row["metrics"].get("spend"), currency=None,
    )


def build_mcp(provider, donor, account, token):
    def check_scope(account_id):
        authorization = get_http_headers(include={"authorization"}).get("authorization", "")
        if account_id != account or not compare_digest(authorization, f"Bearer {token}"):
            raise ToolError("Fixture scope denied")

    def read_meta_campaign_report(account_id: str) -> CampaignReport:
        """Return one synthetic campaign Insights row via the pinned Meta donor."""
        check_scope(account_id)
        report = meta_report(donor, account)
        print("NORTHSTAR_META_DONOR_TOOL_EXECUTED", flush=True)
        return report

    async def read_tiktok_campaign_report(account_id: str) -> CampaignReport:
        """Return one synthetic campaign BASIC report row via the pinned TikTok donor."""
        check_scope(account_id)
        report = await tiktok_report(donor, account)
        print("NORTHSTAR_TIKTOK_DONOR_TOOL_EXECUTED", flush=True)
        return report

    mcp = FastMCP(f"North Star {provider} donor fixture")
    tool = Tool.from_function(
        read_meta_campaign_report if provider == "meta-ads" else read_tiktok_campaign_report,
        annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
    )
    mcp.add_tool(tool.model_copy(update={"parameters": {**tool.parameters, "additionalProperties": False}}))
    return mcp


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("provider", choices=DONORS)
    parser.add_argument("checkout", type=Path)
    args = parser.parse_args()
    account = os.environ["NORTHSTAR_DONOR_ADS_ACCOUNT"]
    token = os.environ["NORTHSTAR_DONOR_ADS_TOKEN"]
    account_pattern = r"act_[1-9][0-9]{0,19}" if args.provider == "meta-ads" else r"[0-9]{1,24}"
    if not re.fullmatch(account_pattern, account) or not re.fullmatch(r"oauth-fixture-[A-Za-z0-9_-]{32,256}", token):
        raise RuntimeError("Invalid synthetic MCP fixture configuration")
    mcp = build_mcp(args.provider, load_donor(args.provider, args.checkout), account, token)
    mcp.run(transport="streamable-http", host="127.0.0.1", port=int(os.environ["NORTHSTAR_DONOR_ADS_PORT"]))
