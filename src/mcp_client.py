import os
import certifi
from dotenv import load_dotenv
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_groq import ChatGroq

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

load_dotenv()

TAVILY_API_KEY = os.getenv("TAVILY_API_KEY")
AVIATION_STACK_API_KEY = os.getenv("AVIATIONSTACK_API_KEY")

client = MultiServerMCPClient(
    {
        "tavily": {
            "transport": "streamable_http",
            "url": f"https://mcp.tavily.com/mcp/?tavilyApiKey={TAVILY_API_KEY}"
        },

        "Aviationstack MCP": {
            "transport": "stdio",
            "command": "uvx",
            "args": [
                "aviationstack-mcp"
            ],
            "env": {
                "AVIATION_STACK_API_KEY": "AVIATION_STACK_API_KEY"     
            }
        }

    }
)

async def get_all_tools():
    tools = await client.get_tools()
    print("\nAvailable MCP tools:\n")

    for tool in tools:
        print(tool.name)


search_tools = None
aviation_tools = {}

async def initiate_mcp():

    global search_tools
    global aviation_tools

    if search_tools is not None and aviation_tools:
        return

    tools = await client.get_tools()

    print("\nAvailable MCP tools :\n")

    for tool in tools:
        print(tool.name)

    search_tools = next(
        tool
        for tool in tools
        if tool.name == "tavily_search"
    )
    aviation_tools = next(
        tool
        for tool in tools
        if tool.name == "aviationstack_mcp"
    )
    
    
async def tavily_mcp_search(query: str):
        await get_tavily_search_tool()
        results = await tavily_search_tool.ainvoke(
            {
                "query": query
            }
        )
        return results
        
        
        
        
async def aviation_mcp_tools(
    tool_name: str,
    tool_args: dict = None
    ):

    tools = await client.get_tools()

    tool = next(
        t for t in tools
        if t.name == tool_name
    )

    results = await tool.ainvoke(
        tool_args or {}
    )

    return results

