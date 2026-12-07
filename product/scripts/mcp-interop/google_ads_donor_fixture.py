"""Loopback-only MCP wrapper for the pinned Google Ads MCP search implementation."""

from hmac import compare_digest
import os
import re
from types import SimpleNamespace

os.environ["FASTMCP_CHECK_FOR_UPDATES"] = "off"

from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from fastmcp.server.dependencies import get_http_headers
from fastmcp.tools import Tool
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict

from ads_mcp.tools.search import search, utils


FIELDS = ("campaign.id", "campaign.name", "metrics.impressions", "metrics.cost_micros")
QUERY = f"SELECT {','.join(FIELDS)} FROM campaign LIMIT 1 PARAMETERS omit_unselected_resource_names=true"
ACCOUNT_ID = os.environ["NORTHSTAR_DONOR_GOOGLE_ACCOUNT"]
TOKEN = os.environ["NORTHSTAR_DONOR_GOOGLE_TOKEN"]
if not re.fullmatch(r"[0-9]{10}", ACCOUNT_ID) or not re.fullmatch(r"oauth-fixture-[A-Za-z0-9_-]{32,256}", TOKEN):
    raise RuntimeError("Invalid synthetic Google MCP fixture configuration")


class SyntheticGoogleAdsService:
    def search_stream(self, *, customer_id, query):
        if customer_id != ACCOUNT_ID or query != QUERY:
            raise ToolError("Fixture scope denied")
        row = SimpleNamespace(
            campaign=SimpleNamespace(id=42, name="Donor Campaign"),
            metrics=SimpleNamespace(impressions=0, cost_micros=9007199254740993),
        )
        return [SimpleNamespace(results=[row], field_mask=SimpleNamespace(paths=FIELDS))]


def fixture_service(name, *, login_customer_id=None):
    if name != "GoogleAdsService" or login_customer_id is not None:
        raise ToolError("Fixture service denied")
    return SyntheticGoogleAdsService()


# Replace the donor's external boundary before any tool call. There is no live client.
utils.get_googleads_service = fixture_service
mcp = FastMCP("North Star Google Ads donor fixture")


class CampaignReport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customerId: str
    campaignId: str
    campaignName: str
    impressions: str
    costMicros: str


def read_google_campaign_report(customer_id: str) -> CampaignReport:
    """Return a single permitted synthetic campaign through the official donor's search."""
    authorization = get_http_headers(include={"authorization"}).get("authorization", "")
    if customer_id != ACCOUNT_ID or not compare_digest(authorization, f"Bearer {TOKEN}"):
        raise ToolError("Fixture scope denied")
    rows = search(customer_id=customer_id, fields=list(FIELDS), resource="campaign", limit=1)
    if len(rows) != 1:
        raise ToolError("Unexpected fixture output")
    row = rows[0]
    report = CampaignReport(
        customerId=customer_id,
        campaignId=str(row["campaign.id"]),
        campaignName=row["campaign.name"],
        impressions=str(row["metrics.impressions"]),
        costMicros=str(row["metrics.cost_micros"]),
    )
    print("NORTHSTAR_GOOGLE_DONOR_TOOL_EXECUTED", flush=True)
    return report


tool = Tool.from_function(
    read_google_campaign_report,
    annotations=ToolAnnotations(readOnlyHint=True, destructiveHint=False, openWorldHint=False),
)
mcp.add_tool(tool.model_copy(update={"parameters": {**tool.parameters, "additionalProperties": False}}))


if __name__ == "__main__":
    mcp.run(transport="streamable-http", host="127.0.0.1", port=int(os.environ["NORTHSTAR_DONOR_GOOGLE_PORT"]))
