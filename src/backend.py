
import asyncio
import json
import logging
import operator
import os
import uuid
import certifi

from dotenv import load_dotenv
from typing import TypedDict, Annotated, Any

load_dotenv()

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

import psycopg
from psycopg.rows import dict_row

from langgraph.graph import StateGraph, START, END
from langgraph.types import Command,interrupt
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

    # Supervisor + guardrails
    guardrail_allowed: bool
    guardrail_reason: str
    response_mode: str
    selected_agents: list[str]
    trip_constraints: dict[str, Any]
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
    "weather_agent",
    "budget_agent",
    "itinerary_agent",
}

AGENT_ORDER = [
    "flight_agent",
    "hotel_agent",
    "weather_agent",
    "budget_agent",
    "itinerary_agent",
]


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

    if start == -1 or end == -1 or end < start:
        raise ValueError("The model did not return a JSON object")

    return json.loads(text[start : end + 1])


def _empty_constraints() -> dict[str, Any]:
    return {
        "destination": "",
        "origin": "",
        "duration": "",
        "budget": "",
        "travel_style": "",
        "special_preferences": [],
    }


# Supervisor agent
def supervisor_agent(state: TravelState):
    query = state["user_query"]
    llm_calls = state.get("llm_calls", 0)

    combined_prompt = f"""
Evaluate this user message for TripMate AI (a conversational travel assistant and trip planner).

1. Input Guardrail (`allowed`):
   - Allow greetings, casual chat, thank-yous, meta-questions about TripMate AI, general travel questions (visas, packing, season, currency), follow-up questions about an existing trip, and trip-planning requests.
   - Set `"allowed": false` ONLY for clearly unrelated tasks (e.g. coding, math homework) or harmful/illegal instructions.
2. Route (`route`, when allowed):
   - `"conversation"`: greetings, thanks, casual chat, quick general travel questions, or follow-up questions about an already generated trip plan.
   - `"trip_plan"`: user wants live trip information or a trip plan built/updated (flights, hotels, weather forecast, or a multi-day itinerary).
3. Specialist agents (only for `"trip_plan"`):
   `flight_agent`, `hotel_agent`, `weather_agent`, `budget_agent`, `itinerary_agent` (`itinerary_agent` must be included for `"trip_plan"`).

Return strict JSON only:
{{
  "allowed": true,
  "reason": "",
  "route": "trip_plan",
  "selected_agents": ["flight_agent", "hotel_agent", "weather_agent", "budget_agent", "itinerary_agent"],
  "trip_constraints": {{
    "destination": "",
    "origin": "",
    "duration": "",
    "budget": "",
    "travel_style": "",
    "special_preferences": []
  }},
  "reasoning": ""
}}

User request:
{query}
"""

    try:
        raw = _llm_text(
            "You are the guardrail and supervisor router for TripMate AI. Return strict JSON only.",
            combined_prompt,
        )
        parsed = _json_from_llm(raw)
        allowed = bool(parsed.get("allowed", True))
        guardrail_reason = str(parsed.get("reason", "")).strip()
        llm_calls += 1
    except Exception as exc:
        print(f"Supervisor fallback used: {exc}")
        parsed = {}
        allowed = True
        guardrail_reason = ""

    if not allowed:
        reason = guardrail_reason or (
            "TripMate AI can only help with travel-planning requests. "
            "Please ask about a destination, flight, hotel, weather, or itinerary."
        )
        return {
            "guardrail_allowed": False,
            "guardrail_reason": reason,
            "response_mode": "guardrail",
            "selected_agents": [],
            "trip_constraints": _empty_constraints(),
            "supervisor_reasoning": reason,
            "final_response": reason,
            "messages": [AIMessage(content=f"Guardrail blocked request: {reason}")],
            "llm_calls": llm_calls,
        }

    route_choice = str(parsed.get("route", "trip_plan")).strip().lower()
    if route_choice not in {"conversation", "trip_plan"}:
        route_choice = "trip_plan"

    constraints = _empty_constraints()
    parsed_constraints = parsed.get("trip_constraints", {})
    if isinstance(parsed_constraints, dict):
        constraints.update(parsed_constraints)

    reasoning = str(parsed.get("reasoning", "")).strip()

    if route_choice == "conversation":
        selected_agents = ["conversation_agent"]
        response_mode = "conversation"
    else:
        requested_agents = parsed.get("selected_agents", [])
        if isinstance(requested_agents, list) and requested_agents:
            selected_agents = [
                name for name in AGENT_ORDER
                if name in requested_agents and name in KNOWN_AGENTS
            ]
        else:
            selected_agents = AGENT_ORDER.copy()

        if "itinerary_agent" not in selected_agents:
            selected_agents.append("itinerary_agent")
        response_mode = "trip_plan"

    return {
        "guardrail_allowed": True,
        "guardrail_reason": guardrail_reason,
        "response_mode": response_mode,
        "selected_agents": selected_agents,
        "trip_constraints": constraints,
        "supervisor_reasoning": reasoning,
        "messages": [AIMessage(content=f"Supervisor routed request to {response_mode}.")],
        "llm_calls": llm_calls,
    }


# Conversation agent (general chat, Q&A, follow-ups)
def conversation_agent(state: TravelState):
    history_lines = []
    for msg in state.get("messages", [])[-6:]:
        role = "User" if isinstance(msg, HumanMessage) else "Assistant"
        content = str(msg.content or "").strip()
        if content:
            history_lines.append(f"{role}: {content[:500]}")

    active_trip_context = state.get("final_response") or state.get("itinerary") or ""
    context_block = (
        f"\nActive Trip Plan Context:\n{str(active_trip_context)[:2200]}"
        if active_trip_context
        else ""
    )

    prompt = f"""
Conversation History:
{chr(10).join(history_lines)}
{context_block}

Latest User Message:
{state['user_query']}

Reply helpfully and concisely as TripMate AI, a conversational travel assistant.
- Answer greetings, questions about what TripMate AI does, or general/follow-up travel questions directly.
- If they seem ready to plan a specific trip (flights, hotels, weather, day-by-day plan), let them know they can ask with their destination and number of days.
- Never fabricate ticket prices, nightly hotel rates, taxes, or currency conversions.
- Keep your reply clear, friendly, and free of HTML tags like <br>.
"""

    response = invoke_with_fallback(
        [
            SystemMessage(
                content=(
                    "You are TripMate AI, a helpful conversational travel assistant. "
                    "Be warm, concise, and practical, and never invent ticket or hotel prices."
                )
            ),
            HumanMessage(content=prompt),
        ]
    )

    return {
        "response_mode": "conversation",
        "final_response": response.content,
        "messages": [response],
        "llm_calls": state.get("llm_calls", 0) + 1,
    }


# Guardrail blocked response
def guardrail_blocked_agent(state: TravelState):
    reason = state.get("final_response") or state.get("guardrail_reason") or (
        "This request was blocked by the travel input guardrail."
    )
    return {
        "final_response": reason,
        "messages": [AIMessage(content=reason)],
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
4. Typical flight duration and non-stop vs connecting options
5. Booking timing and transit advice (do NOT include or guess ticket prices, taxes, or currency conversions)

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



# Hotel Agent
def hotel_agent(state: TravelState):
    query = (
        f"Best hotels for "
        f"{state['user_query']}"
    )

    try:
        raw_hotel_results = asyncio.run(
            tavily_mcp_search(query)
        )
        hotel_results = str(raw_hotel_results)[:2500]

    except Exception as exc:
        print(
            f"HOTEL AGENT MCP ERROR: "
            f"{type(exc).__name__}: {exc}",
            flush=True,
        )

        hotel_results = (
            "Live hotel search is temporarily unavailable. "
            "Provide general accommodation and neighborhood "
            "guidance based on the destination and clearly "
            "label it as non-live advice."
        )

    return {
        "hotel_results": hotel_results,
        "messages": [
            AIMessage(
                content="Hotel information processed."
            )
        ],
        "llm_calls": (
            state.get("llm_calls", 0) + 1
        ),
    }



# WEATHER AGENT

async def _fetch_weather_context(city: str):
    weather_data = await weather_mcp_search(city)
    forecast_data = await forecast_mcp_search(city)
    return weather_data, forecast_data


def weather_agent(state: TravelState):
    try:
        constraints = state.get("trip_constraints") or {}
        city = str(constraints.get("destination") or "").strip() or extract_destination(
            state["user_query"]
        )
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

# Budget Agent
def budget_agent(state: TravelState):
    prompt = f"""
Provide practical value and cost-saving travel guidance for this trip WITHOUT quoting or guessing prices.

User Query:
{state['user_query']}

Trip Constraints:
{state.get('trip_constraints', {})}

Flight Results:
{str(state.get('flight_results', ''))[:1000]}

Hotel Results:
{str(state.get('hotel_results', ''))[:1000]}

Weather Results:
{str(state.get('weather_results', ''))[:700]}

Return:
1. Best-value neighborhoods and hotel tier guidance (no fabricated nightly rates)
2. Transit & airport transfer value tips (e.g., metro cards, passes)
3. Practical money-saving tips for dining and attractions
4. Peak vs off-peak timing advice

Strict rule: Do NOT invent ticket prices, hotel rates, taxes, USD-to-LKR conversions, or numeric LKR/USD estimates.
"""

    response = invoke_with_fallback(
        [
            SystemMessage(
                content="You are a practical travel value advisor. Give actionable money-saving tips without inventing prices, taxes, or currency conversions."
            ),
            HumanMessage(content=prompt),
        ]
    )

    approval_request = (
        "Please review the generated draft itinerary. Approve it to create the "
        "final polished plan, or provide feedback for revision."
    )

    return {
        "budget_results": response.content,
        "approval_request": approval_request,
        "messages": [AIMessage(content="Budget assessment generated.")],
        "llm_calls": state.get("llm_calls", 0) + 1,
    }



# ITINERARY AGENT
def itinerary_agent(state: TravelState):

    prompt = f"""
Create a complete travel itinerary.

User Query:
{state['user_query']}

Flight Results:
{str(state.get('flight_results', ''))[:1100]}

Hotel Results:
{str(state.get('hotel_results', ''))[:1100]}

Weather Results:
{str(state.get('weather_results', ''))[:700]}

Make the itinerary concise, scannable, and easy to follow without overwhelming detail.

Include:
- Short Day-by-day highlights (use "Day 1:", "Day 2:", ... with 3–4 brief bullets per day covering top sights, area, and food)
- 3 top recommended hotels/areas (1 line each)
- Key local transport tip

Formatting rules:
- Keep every section brief and human-friendly. Never use HTML tags like <br>.
- Do NOT include flight ticket prices, hotel nightly prices, taxes, currency conversions, or daily LKR/USD expense estimates.
"""

    response = invoke_with_fallback([
        SystemMessage(
            content=(
                "You are a concise, expert travel planner. Keep itineraries short, clear, "
                "and scannable, and do not include guessed prices or currency conversions."
            )
        ),
        HumanMessage(content=prompt)
    ])

    return {
        "itinerary": response.content,
        "messages": [response],
        "llm_calls": state.get("llm_calls", 0) + 1
    }


# Human-in-the-Loop approval
def human_approval_agent(state: TravelState):
    # Do not wrap interrupt() in try/except. LangGraph uses it to pause execution.
    approval_msg = state.get("approval_request") or (
        "Please review the generated draft itinerary. Approve it to create the "
        "final polished plan, or provide feedback for revision."
    )
    review = interrupt(
        {
            "question": "Do you approve this itinerary?",
            "draft_itinerary": state.get("itinerary", ""),
            "approval_request": approval_msg,
            "selected_agents": state.get("selected_agents", []),
            "supervisor_reasoning": state.get("supervisor_reasoning", ""),
            "expected_response": {
                "approved": True,
                "feedback": "Optional revision feedback",
            },
        }
    )

    if isinstance(review, dict):
        approved = bool(review.get("approved", False))
        human_feedback = str(review.get("feedback", "")).strip()
    elif isinstance(review, bool):
        approved = review
        human_feedback = ""
    else:
        approved = str(review).strip().lower() in {"true", "yes", "approve", "approved", "1"}
        human_feedback = "" if approved else str(review).strip()

    return {
        "approved": approved,
        "human_feedback": human_feedback,
        "messages": [AIMessage(content="Human approval step completed.")],
    }


# FINAL RESPONSE AGENT
def final_agent(state: TravelState):
    if state.get("approved", False):
        review_instruction = (
            "The user approved the draft. Preserve its decisions while polishing it."
        )
    else:
        review_instruction = f"""
The user requested a revision. Apply this feedback carefully:
{state.get('human_feedback', '') or 'Improve the draft before finalizing it.'}
"""

    final_prompt = f"""
Generate the final travel response for the user.

Human Review:
{review_instruction}

User Request:
{state['user_query']}

Supervisor Constraints:
{state.get('trip_constraints', {})}

Flights:
{str(state.get('flight_results', ''))[:1000]}

Hotels:
{str(state.get('hotel_results', ''))[:900]}

Weather:
{str(state.get('weather_results', ''))[:700]}

Budget Analysis:
{str(state.get('budget_results', ''))[:800]}

Draft Itinerary:
{str(state.get('itinerary', ''))[:1800]}

Format the final answer cleanly and concisely using these sections:
1. Trip Summary
2. Flight Information
3. Hotel Suggestions
4. Weather Information
5. Day-by-Day Itinerary (use "Day 1: ...", "Day 2: ..." subheadings with 3–4 short bullets per day)
6. Value & Travel Logistics Tips
7. Final Recommendations

Important:
- Keep every section clear, scannable, and free of HTML tags like <br>.
- Do NOT include ticket prices, hotel rates, taxes, currency conversions, or estimated LKR/USD totals anywhere in the output.
- Include weather-based packing and travel advice.
- Incorporate the human feedback when revision was requested.
"""

    response = invoke_with_fallback(
        [
            SystemMessage(
                content=(
                    "You are a concise, professional AI travel booking assistant. "
                    "Never use HTML tags like <br>, and do not fabricate or include ticket/hotel pricing or currency conversions."
                )
            ),
            HumanMessage(content=final_prompt),
        ]
    )

    return {
        "final_response": response.content,
        "messages": [response],
        "llm_calls": state.get("llm_calls", 0) + 1,
    }


# Dynamic Supervisor Routing
ROUTE_MAP = {
    "guardrail_blocked": "guardrail_blocked",
    "conversation_agent": "conversation_agent",
    "flight_agent": "flight_agent",
    "hotel_agent": "hotel_agent",
    "weather_agent": "weather_agent",
    "budget_agent": "budget_agent",
    "itinerary_agent": "itinerary_agent",
}


def _selected_agents(state: TravelState) -> list[str]:
    selected = state.get("selected_agents", [])
    return [agent for agent in AGENT_ORDER if agent in selected]


def route_from_supervisor(state: TravelState) -> str:
    if not state.get("guardrail_allowed", True):
        return "guardrail_blocked"

    if state.get("response_mode") == "conversation":
        return "conversation_agent"

    selected = _selected_agents(state)
    return selected[0] if selected else "itinerary_agent"


def route_after_agent(current_agent: str):
    def route(state: TravelState) -> str:
        selected = _selected_agents(state)
        current_index = AGENT_ORDER.index(current_agent)

        for next_agent in AGENT_ORDER[current_index + 1 :]:
            if next_agent in selected:
                return next_agent

        return "itinerary_agent"

    return route

# BUILD LANGGRAPH
graph = StateGraph(TravelState)

graph.add_node("supervisor", supervisor_agent)
graph.add_node("guardrail_blocked", guardrail_blocked_agent)
graph.add_node("conversation_agent", conversation_agent)
graph.add_node("flight_agent", flight_agent)
graph.add_node("hotel_agent", hotel_agent)
graph.add_node("weather_agent", weather_agent)
graph.add_node("budget_agent", budget_agent)
graph.add_node("itinerary_agent", itinerary_agent)
graph.add_node("human_approval", human_approval_agent)
graph.add_node("final_agent", final_agent)

graph.add_edge(START, "supervisor")
graph.add_conditional_edges("supervisor", route_from_supervisor, ROUTE_MAP)
graph.add_edge("conversation_agent", END)

graph.add_conditional_edges(
    "flight_agent", route_after_agent("flight_agent"), ROUTE_MAP
)
graph.add_conditional_edges(
    "hotel_agent", route_after_agent("hotel_agent"), ROUTE_MAP
)
graph.add_conditional_edges(
    "weather_agent", route_after_agent("weather_agent"), ROUTE_MAP
)
graph.add_conditional_edges(
    "budget_agent", route_after_agent("budget_agent"), ROUTE_MAP
)

graph.add_edge("itinerary_agent", "human_approval")
graph.add_edge("human_approval", "final_agent")
graph.add_edge("final_agent", END)
graph.add_edge("guardrail_blocked", END)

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



# FastAPI-facing helpers
def _interrupt_payload(result: dict[str, Any]) -> dict[str, Any] | None:
    interrupts = result.get("__interrupt__", [])
    if not interrupts:
        return None

    first_interrupt = interrupts[0]
    payload = getattr(first_interrupt, "value", first_interrupt)
    return payload if isinstance(payload, dict) else {"value": payload}


def _serialize_result(
    result: dict[str, Any],
    thread_id: str,
) -> dict[str, Any]:
    messages = result.get("messages", [])
    last_message = messages[-1].content if messages else ""
    answer = result.get("final_response") or last_message
    interrupt_payload = _interrupt_payload(result)

    if interrupt_payload:
        answer = interrupt_payload.get("draft_itinerary") or result.get(
            "itinerary", ""
        )

    mode = result.get("response_mode") or "trip_plan"
    if not result.get("guardrail_allowed", True):
        mode = "guardrail"

    return {
        "thread_id": thread_id,
        "mode": mode,
        "answer": answer,
        "requires_approval": interrupt_payload is not None,
        "approval_request": (
            interrupt_payload.get("approval_request", "")
            if interrupt_payload
            else result.get("approval_request", "")
        ),
        "flight_results": result.get("flight_results", ""),
        "hotel_results": result.get("hotel_results", ""),
        "weather_results": result.get("weather_results", ""),
        "budget_results": result.get("budget_results", ""),
        "itinerary": (
            interrupt_payload.get("draft_itinerary", "")
            if interrupt_payload
            else result.get("itinerary", "")
        ),
        "selected_agents": result.get("selected_agents", []),
        "trip_constraints": result.get("trip_constraints", {}),
        "supervisor_reasoning": result.get("supervisor_reasoning", ""),
        "guardrail_allowed": result.get("guardrail_allowed", True),
        "guardrail_reason": result.get("guardrail_reason", ""),
        "approved": result.get("approved"),
        "human_feedback": result.get("human_feedback", ""),
        "llm_calls": result.get("llm_calls", 0),
    }


def run_travel_agent(user_input: str, thread_id: str | None = None):
    """Run conversational chat or specialist travel planning on a thread."""
    is_new_thread = not thread_id
    if not thread_id:
        thread_id = f"user_{uuid.uuid4().hex}"

    config = {"configurable": {"thread_id": thread_id}}

    existing_values = {}
    if not is_new_thread:
        try:
            existing_state = travel_graph.get_state(config)
            existing_values = getattr(existing_state, "values", None) or {}
        except Exception:
            existing_values = {}

    if existing_values.get("user_query"):
        payload: dict[str, Any] = {
            "messages": [HumanMessage(content=user_input)],
            "user_query": user_input,
            "final_response": "",
            "approval_request": "",
        }
    else:
        payload = {
            "messages": [HumanMessage(content=user_input)],
            "user_query": user_input,
            "guardrail_allowed": True,
            "guardrail_reason": "",
            "response_mode": "trip_plan",
            "selected_agents": [],
            "trip_constraints": _empty_constraints(),
            "supervisor_reasoning": "",
            "flight_results": "",
            "hotel_results": "",
            "weather_results": "",
            "budget_results": "",
            "itinerary": "",
            "approval_request": "",
            "approved": False,
            "human_feedback": "",
            "final_response": "",
            "llm_calls": 0,
        }

    result = travel_graph.invoke(payload, config=config)

    return _serialize_result(result, thread_id)


def resume_travel_agent(
    thread_id: str,
    approved: bool,
    feedback: str = "",
):
    """Resume the paused LangGraph thread after human review."""
    if not thread_id:
        raise ValueError("thread_id is required to resume a travel plan.")

    config = {"configurable": {"thread_id": thread_id}}
    result = travel_graph.invoke(
        Command(
            resume={
                "approved": approved,
                "feedback": feedback.strip(),
            }
        ),
        config=config,
    )

    return _serialize_result(result, thread_id)