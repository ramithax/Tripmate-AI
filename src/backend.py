
import asyncio
import json
import logging
import operator
import os
import uuid
import certifi
import json

from dotenv import load_dotenv
from typing import TypedDict, Annotated,Any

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

from airports import extract_route_iata, format_airport_list
from llm import invoke_with_fallback
from mcp_client import (
    aviation_mcp_call,
    extract_destination,
    forecast_mcp_search,
    tavily_mcp_search,
    weather_mcp_search,
)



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


# LOGGING

logger = logging.getLogger(__name__)


# TRAVEL STATE

class TravelState(TypedDict, total= False):
    messages: Annotated[list[AnyMessage], operator.add]
    user_query: str

    #Supervisor + guardrails
    guardrail_allowed: bool
    guardrail_reasins: str
    selected_agent: list[str]
    trip_constraints: dict[str,Any]
    supervisor_reasoning: str

    flight_results: str
    hotel_results: str
    weather_results: str
    itinerary: str

    #Budget + HITL
    budget_results: str
    approval_request: str
    approved: bool
    human_feedback: str
    final_response: str

    llm_calls: int

# Shared helpers
KNOWN_AGENTS = {
    "flight_agent",
    "hotel_agent",
    "weathr_agent",
    "budget_agent",
    "iternary_agent",
}

AGENT_ORDER = {
    "flight_agnet",
    "hotel_agent",
    "weather_agent",
    "budget_agent",
    "itinerary_agent",
}

def _llm_text(system_prompt: str, user_prompt: str) -> str:
    response = invoke_with_fallback(
        [
            SystemMessage(content=system_prompt),
            HumanMessage(content=user_prompt),
        ]
    )
    return str(response.content)

def _json_from_llm(text: str) -> dict[str, Any]:
    start = text.find("{")
    end = text.rfind("}")

    if start == -1 and end == -1 or end < start:
        raise ValueError("The model did not return a JSON object")

    return json.loads(text[start : end + q])
    

def _empty_constraint() -> dict[str, Any]:
    return {
        "destination": "",
        "origin": "",
        "duration": "",
        "budget": "",
        "travel_style": "",
        "special_preferences": [],
    }

# Flight Tool Router Prompt
FLIGHT_AGENT_PROMPT = """
You are a travel flight expert.

User Query:
{query}

Origin Airports & IATA Codes:
{origin_airports}

Destination Airports & IATA Codes:
{destination_airports}

Live Flight Schedules (Free AviationStack Schedule Feed):
{schedule_data}

Generate:

1. Likely departure airport (with 3-letter IATA code)
2. Likely arrival airport (with 3-letter IATA code)
3. Airlines serving this route (referencing live schedules where matching)
4. Typical flight duration
5. Estimated airfare range in LKR (mark as approximate; note live schedule API has no ticket pricing)
6. Peak season pricing warning
7. Booking advice

Return concise travel guidance.
"""


def _unpack_mcp_payload(raw_result) -> dict:
    text = ""
    if isinstance(raw_result, list) and raw_result:
        first = raw_result[0]
        text = first.get("text", "") if isinstance(first, dict) else str(first)
    elif isinstance(raw_result, str):
        text = raw_result
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {"raw": parsed}
    except Exception:
        return {"raw": str(raw_result)[:1200]}


async def _fetch_aviation_context(origin_iata: str | None, destination_iata: str | None):
    schedules: dict[str, object] = {}

    if origin_iata:
        dep_raw = await aviation_mcp_call(
            "flight_arrival_departure_schedule",
            {
                "airport_iata_code": origin_iata,
                "schedule_type": "departure",
                "number_of_flights": 25,
            },
        )
        dep_parsed = _unpack_mcp_payload(dep_raw)
        dep_rows = dep_parsed.get("data") or []
        matching_dep = (
            [r for r in dep_rows if r.get("arrival_airport_code") == destination_iata]
            if destination_iata
            else []
        )
        schedules["departures_from_origin"] = matching_dep or dep_rows[:8]
        schedules["matched_direct_count"] = len(matching_dep)

    if destination_iata:
        arr_raw = await aviation_mcp_call(
            "flight_arrival_departure_schedule",
            {
                "airport_iata_code": destination_iata,
                "schedule_type": "arrival",
                "number_of_flights": 15,
            },
        )
        arr_parsed = _unpack_mcp_payload(arr_raw)
        arr_rows = arr_parsed.get("data") or []
        schedules["arrivals_at_destination"] = arr_rows[:6]

    return schedules


# Flight Agent
def flight_agent(state: TravelState):
    print("\nINSIDE FLIGHT AGENT\n")

    query = state["user_query"]

    try:
        route = extract_route_iata(query)
        origin_iata = route.get("origin_iata")
        destination_iata = route.get("destination_iata")

        schedule_data = asyncio.run(
            _fetch_aviation_context(origin_iata, destination_iata)
        )

        print("\nROUTE IATA:", origin_iata, "->", destination_iata)

        prompt = FLIGHT_AGENT_PROMPT.format(
            query=query,
            origin_airports=format_airport_list(route.get("origin_airports") or []),
            destination_airports=format_airport_list(route.get("destination_airports") or []),
            schedule_data=json.dumps(schedule_data, ensure_ascii=False)[:2500],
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


# WEATHER AGENT

async def _fetch_weather_context(city: str):
    weather_data = await weather_mcp_search(city)
    forecast_data = await forecast_mcp_search(city)
    return weather_data, forecast_data


def weather_agent(state: TravelState):
    try:
        city = extract_destination(state["user_query"])
        weather_data, forecast_data = asyncio.run(_fetch_weather_context(city))
        weather_results = f"""
        Destination: {city}
        Current Weather:
        {weather_data}

        Forecast:
        {forecast_data}
        """
    except Exception as e:
        logger.warning("Weather lookup failed (%s): %s", type(e).__name__, e)
        weather_results = f"Weather information unavailable: {e}"

    return {
        "weather_results": weather_results,
        "messages": [
            AIMessage(
                content="Weather information fetched"
            )
        ]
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

Weather Results:
{str(state['weather_results'])[:2000]}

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

Weather Results:
{str(state['weather_results'])[:2000]}

Itinerary:
{str(state['itinerary'])[:3000]}

Format the final answer cleanly and concisely using these sections:

1. Trip Summary (2–3 sentences)
2. Flight Information (brief route summary + up to 3 example flights; do not list every flight)
3. Hotel Suggestions (3 concise picks with area and estimated nightly LKR range)
4. Weather information
5. Day-by-Day Itinerary (use "Day 1: ...", "Day 2: ..." subheadings with 3 short bullets per day and an estimated daily spend in LKR — do NOT put multi-line itineraries inside a Markdown table)
6. Estimated Budget (4–5 short lines for stays, food/transport, activities, and total in LKR)
7. Final Recommendations (3 brief practical tips)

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
graph.add_node("weather_agent", weather_agent)
graph.add_node("itinerary_agent", itinerary_agent)
graph.add_node("final_agent", final_agent)

graph.add_edge(START, "flight_agent")
graph.add_edge("flight_agent", "hotel_agent")
graph.add_edge("flight_agent", "weather_agent")
graph.add_edge("hotel_agent", "itinerary_agent")
graph.add_edge("weather_agent", "itinerary_agent")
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
            "weather_results": "",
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
        "weather_results": results.get("weather_results", ""),
        "itinerary": results.get("itinerary", ""),
        "llm_calls": results.get("llm_calls", 0)
    }
