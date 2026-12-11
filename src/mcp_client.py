
import os
import certifi
from dotenv import load_dotenv
from langchain_mcp_adapters.client import MultiServerMCPClient

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

load_dotenv()

TAVILY_API_KEY = os.getenv("TAVILY_API_KEY")
AVIATIONSTACK_API_KEY = os.getenv("AVIATIONSTACK_API_KEY")

if not TAVILY_API_KEY:
    raise ValueError("TAVILY_API_KEY is missing")

if not AVIATIONSTACK_API_KEY:
    raise ValueError("AVIATIONSTACK_API_KEY is missing")

client = MultiServerMCPClient({
    "tavily": {
        "transport": "streamable_http",
        "url": f"https://mcp.tavily.com/mcp/?tavilyApiKey={TAVILY_API_KEY}"
    },
    "aviationstack": {
        "transport": "stdio",
        "command": "uvx",
        "args": ["aviationstack-mcp"],
        "env": {
            "AVIATION_STACK_API_KEY": AVIATIONSTACK_API_KEY
        }
    }
})

# MCP tool storage
all_tools = {}

async def initiate_mcp():
    global all_tools

    if all_tools:
        return

    tools = await client.get_tools()

    print("\nAvailable MCP tools:\n")

    for tool in tools:
        print(tool.name)
        all_tools[tool.name] = tool

    if "tavily_search" not in all_tools:
        raise ValueError("Tavily search tool was not found")

    print("\nMCP initialization completed.")


async def tavily_mcp_search(query: str):
    await initiate_mcp()

    tool = all_tools["tavily_search"]

    return await tool.ainvoke({
        "query": query
    })


async def aviation_mcp_tools(
    tool_name: str,
    tool_args: dict = None
):
    await initiate_mcp()

    if tool_name not in all_tools:
        raise ValueError(
            f"AviationStack tool '{tool_name}' not found. "
            f"Available tools: {list(all_tools.keys())}"
        )

    tool = all_tools[tool_name]

    return await tool.ainvoke(tool_args or {})
