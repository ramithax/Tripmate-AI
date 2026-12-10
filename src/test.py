import asyncio
from mcp_clint_test import tavily_mcp_search

if __name__=="__main__":
    query = "latest tech"
    asyncio.run(tavily_mcp_search(query))