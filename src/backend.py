
import os
import certifi
import uuid
import operator
import logging
import asyncio

from dotenv import load_dotenv
from typing import TypedDict, Annotated

load_dotenv()

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

import psycopg
from psycopg.rows import dict_row

from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.postgres import PostgresSaver

from langchain_core.messages import (
    AnyMessage,
    HumanMessage,
    AIMessage,
    SystemMessage
)

from langchain_groq import ChatGroq
from langchain_openai import ChatOpenAI

from mcp_client import  tavily_mcp_search,aviation_mcp_tools



# DATABASE CONFIGURATION

def get_database_url():
    database_url = os.getenv("DATABASE_URL")

    if not database_url:
        raise ValueError(
            "DATABASE_URL is missing. "
            "Please add your PostgreSQL URL to .env"
        )

    if "sslmode=" not in database_url:
        separator = "&" if "?" in database_url else "?"
        database_url = f"{database_url}{separator}sslmode=require"

    return database_url


# LLM

logger = logging.getLogger(__name__)

def get_freellmapi():
    base_url = os.getenv("FREELLMAPI_BASE_URL")
    api_key = os.getenv("FREELLMAPI_API_KEY")

    if not base_url or not api_key:
        raise ValueError("FreeLLMAPI configuration is missing")

    return ChatOpenAI(
        model=os.getenv("FREELLMAPI_MODEL", "auto"),
        base_url=base_url,
        api_key=api_key,
        temperature=0.2,
        timeout=25,
        max_retries=0
    )


def get_groq():
    api_key = os.getenv("GROQ_API_KEY")

    if not api_key:
        raise ValueError("GROQ_API_KEY is missing")

    return ChatGroq(
        model="openai/gpt-oss-120b",
        api_key=api_key,
        temperature=0.2,
        timeout=30,
        max_retries=0
    )


def invoke_with_fallback(messages):
    # Use Groq first (sub-second responses, handles long travel prompts reliably)
    # and fall back to FreeLLMAPI with a bounded timeout if Groq fails.
    providers = [
        ("Groq", get_groq),
        ("FreeLLMAPI", get_freellmapi),
    ]

    errors = []

    for provider_name, provider_factory in providers:
        try:
            logger.info("Trying LLM provider: %s", provider_name)

            llm = provider_factory()
            response = llm.invoke(messages)

            logger.info("LLM response received from: %s", provider_name)
            return response

        except Exception as error:
            logger.warning(
                "%s failed (%s: %s). Trying next provider.",
                provider_name,
                type(error).__name__,
                error,
            )
            errors.append(f"{provider_name}: {type(error).__name__}: {error}")

    raise RuntimeError(
        "All LLM providers failed:\n" + "\n".join(errors)
    )


# TRAVEL STATE

class TravelState(TypedDict):
    messages: Annotated[list[AnyMessage], operator.add]
    user_query: str
    flight_results: str
    hotel_results: str
    itinerary: str
    llm_calls: int


# Flight Tool Router Prompt
FLIGHT_AGENT_PROMPT = """
You are a travel flight expert.

User Query:
{query}

Airport Information:
{airport_data}

Airline Information:
{airline_data}

Generate:

1. Likely departure airport
2. Likely arrival airport
3. Airlines serving this route
4. Typical flight duration
5. Estimated airfare range
6. Peak season pricing warning
7. Booking advice

Return concise travel guidance.
"""




async def _fetch_aviation_context():
    airports = await aviation_mcp_tools("list_airports")
    airlines = await aviation_mcp_tools("list_airlines")
    return airports, airlines


# Flight Agent
def flight_agent(state: TravelState):
    print("\nINSIDE FLIGHT AGENT\n")

    query = state["user_query"]

    try:
        airports, airlines = asyncio.run(_fetch_aviation_context())

        print("\nAIRPORTS:", airports)
        print("\nAIRLINES:", airlines)

        prompt = FLIGHT_AGENT_PROMPT.format(
            query=query,
            airport_data=str(airports)[:3000],
            airline_data=str(airlines)[:3000]
        )

        response = invoke_with_fallback([
            SystemMessage(
                content="You are an expert travel flight planner."
            ),
            HumanMessage(content=prompt)
        ])

        flight_data = response.content

    except Exception as e:

        flight_data = f"Flight information unavailable: {str(e)}"

    return {
        "flight_results": flight_data,
        "messages": [
            AIMessage(
                content="Flight recommendations generated"
            )
        ],
        "llm_calls": state.get("llm_calls", 0) + 1
    }


# =========================
# Hotel Agent
# =========================

def hotel_agent(state: TravelState):
    query = f"Best hotels for {state['user_query']}"
    try:
        raw_results = asyncio.run(tavily_mcp_search(query))
        hotel_results = str(raw_results)[:2500]
    except Exception as e:
        logger.warning("Hotel search failed (%s): %s", type(e).__name__, e)
        hotel_results = f"Hotel search unavailable: {e}"

    return {
        "hotel_results": hotel_results,
        "messages": [
            AIMessage(content="Hotel information fetched.")
        ],
        "llm_calls": state.get("llm_calls", 0) + 1
    }


# ITINERARY AGENT

def itinerary_agent(state: TravelState):

    prompt = f"""
Create a complete travel itinerary.

User Query:
{state['user_query']}

Flight Results:
{str(state['flight_results'])[:2000]}

Hotel Results:
{str(state['hotel_results'])[:2500]}

Make the itinerary concise, scannable, and easy to follow without overwhelming detail.

Include:
- Short Day-by-day highlights (use "Day 1:", "Day 2:", ... with 3–4 brief bullets per day covering top sights, area, and food)
- 3 top recommended hotels/areas (1 line each)
- Key local transport tip
- Estimated daily expense range in Sri Lankan Rupees (LKR)

Formatting & Currency rules:
- Keep every section brief and human-friendly. Never use HTML tags like <br>.
- Present ALL estimated costs, daily expenses, and budget breakdowns in Sri Lankan Rupees (LKR), formatted like "LKR 25,000" or "LKR 15,000 – LKR 25,000".
- If Flight Results or Hotel Results mention prices in another currency (such as USD, EUR, GBP, AED, AUD, JPY, SGD, or INR), convert those figures to approximate LKR estimates and note that they are approximate.
"""

    response = invoke_with_fallback([
        SystemMessage(
            content=(
                "You are a concise, expert travel planner. Keep itineraries short, clear, "
                "and scannable, and present all cost estimates in Sri Lankan Rupees (LKR)."
            )
        ),
        HumanMessage(content=prompt)
    ])

    return {
        "itinerary": response.content,
        "messages": [response],
        "llm_calls": state.get("llm_calls", 0) + 1
    }


# FINAL RESPONSE AGENT

def final_agent(state: TravelState):

    final_prompt = f"""
Generate the final travel response for the user.

User Request:
{state['user_query']}

Flights:
{str(state['flight_results'])[:2000]}

Hotels:
{str(state['hotel_results'])[:1500]}

Itinerary:
{str(state['itinerary'])[:3000]}

Format the final answer cleanly and concisely using these sections:

1. Trip Summary (2–3 sentences)
2. Flight Information (brief route summary + up to 3 example flights; do not list every flight)
3. Hotel Suggestions (3 concise picks with area and estimated nightly LKR range)
4. Day-by-Day Itinerary (use "Day 1: ...", "Day 2: ..." subheadings with 3 short bullets per day and an estimated daily spend in LKR — do NOT put multi-line itineraries inside a Markdown table)
5. Estimated Budget (4–5 short lines for stays, food/transport, activities, and total in LKR)
6. Final Recommendations (3 brief practical tips)

Important:
- Keep the entire response concise, scannable, and easy to read — avoid walls of text or overly granular time-by-time clutter.
- Never use HTML tags such as <br>.
- Present ALL budgets, daily expenses, and estimated costs in Sri Lankan Rupees (LKR) (e.g., LKR 18,000 – LKR 30,000). Do not output final budget totals in USD or other foreign currencies.
- If any source snippet mentions another currency (e.g., USD, AED, EUR, GBP, AUD, JPY, SGD, INR), convert it to an approximate LKR amount and clearly mark it as an estimate.
- Mention briefly that the live flight API does not provide ticket prices if pricing is unavailable.
- Do not invent confirmed flight prices or hotel prices; distinguish estimated LKR costs from confirmed prices.
"""

    response = invoke_with_fallback([
        SystemMessage(
            content=(
                "You are a concise, professional AI travel planning assistant. "
                "Keep plans clean, brief, and scannable, never use HTML tags like <br>, "
                "and report all budgets and cost estimates in Sri Lankan Rupees (LKR)."
            )
        ),
        HumanMessage(content=final_prompt)
    ])

    return {
        "messages": [response],
        "llm_calls": state.get("llm_calls", 0) + 1
    }


# BUILD LANGGRAPH

graph = StateGraph(TravelState)

graph.add_node("flight_agent", flight_agent)
graph.add_node("hotel_agent", hotel_agent)
graph.add_node("itinerary_agent", itinerary_agent)
graph.add_node("final_agent", final_agent)

graph.add_edge(START, "flight_agent")
graph.add_edge("flight_agent", "hotel_agent")
graph.add_edge("hotel_agent", "itinerary_agent")
graph.add_edge("itinerary_agent", "final_agent")
graph.add_edge("final_agent", END)


# POSTGRES CHECKPOINTER

DATABASE_URL = get_database_url()

_conn = psycopg.connect(
    DATABASE_URL,
    autocommit=True,
    row_factory=dict_row
)

checkpointer = PostgresSaver(_conn)

checkpointer.setup()

travel_graph = graph.compile(
    checkpointer=checkpointer
)


# RUN TRAVEL AGENT

def run_travel_agent(
    user_input: str,
    thread_id: str | None = None
):

    if not thread_id:
        thread_id = f"user_{uuid.uuid4().hex}"

    config = {
        "configurable": {
            "thread_id": thread_id
        }
    }

    results = travel_graph.invoke(
        {
            "messages": [
                HumanMessage(content=user_input)
            ],
            "user_query": user_input,
            "flight_results": "",
            "hotel_results": "",
            "itinerary": "",
            "llm_calls": 0
        },
        config=config
    )

    final_answer = results["messages"][-1].content

    return {
        "thread_id": thread_id,
        "answer": final_answer,
        "flight_results": results.get("flight_results", ""),
        "hotel_results": results.get("hotel_results", ""),
        "itinerary": results.get("itinerary", ""),
        "llm_calls": results.get("llm_calls", 0)
    }
