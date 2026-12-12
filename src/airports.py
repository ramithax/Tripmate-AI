import json
import re
from typing import Any

import airportsdata
from langchain_core.messages import HumanMessage, SystemMessage
import pycountry

from llm import invoke_with_fallback

AIRPORTS: dict[str, dict[str, Any]] = airportsdata.load("IATA")

# Preferred primary international hub per well-known city or country.
PRIMARY_HUB_BY_PLACE: dict[str, str] = {
    "colombo": "CMB",
    "sri lanka": "CMB",
    "dubai": "DXB",
    "uae": "DXB",
    "united arab emirates": "DXB",
    "abu dhabi": "AUH",
    "doha": "DOH",
    "qatar": "DOH",
    "tokyo": "HND",
    "japan": "HND",
    "osaka": "KIX",
    "bangkok": "BKK",
    "thailand": "BKK",
    "singapore": "SIN",
    "kuala lumpur": "KUL",
    "malaysia": "KUL",
    "male": "MLE",
    "malé": "MLE",
    "maldives": "MLE",
    "london": "LHR",
    "uk": "LHR",
    "united kingdom": "LHR",
    "paris": "CDG",
    "france": "CDG",
    "new york": "JFK",
    "los angeles": "LAX",
    "delhi": "DEL",
    "new delhi": "DEL",
    "mumbai": "BOM",
    "chennai": "MAA",
    "bengaluru": "BLR",
    "bangalore": "BLR",
    "india": "DEL",
    "seoul": "ICN",
    "south korea": "ICN",
    "istanbul": "IST",
    "turkey": "IST",
    "bali": "DPS",
    "denpasar": "DPS",
    "indonesia": "CGK",
    "jakarta": "CGK",
    "sydney": "SYD",
    "melbourne": "MEL",
    "australia": "SYD",
    "rome": "FCO",
    "italy": "FCO",
    "zurich": "ZRH",
    "switzerland": "ZRH",
    "frankfurt": "FRA",
    "germany": "FRA",
    "amsterdam": "AMS",
    "netherlands": "AMS",
    "hong kong": "HKG",
}

NON_COMMERCIAL_KEYWORDS = ("air base", "afb", "nas", "helipad", "heliport", "seaplane")


def _to_airport_entry(code: str, info: dict[str, Any]) -> dict[str, str]:
    return {
        "iata": code,
        "name": str(info.get("name") or ""),
        "city": str(info.get("city") or ""),
        "country": str(info.get("country") or ""),
    }


def _resolve_country_code(place: str) -> str | None:
    try:
        matches = pycountry.countries.search_fuzzy(place)
        if matches:
            return matches[0].alpha_2
    except LookupError:
        return None
    return None


def find_airports_for_place(place: str, limit: int = 5) -> list[dict[str, str]]:
    """
    Look up matching airports and 3-letter IATA codes for a city, country, or IATA code.
    Ranks primary commercial/international hubs first.
    """
    cleaned = (place or "").strip()
    if not cleaned:
        return []

    upper = cleaned.upper()
    if len(upper) == 3 and upper.isalpha() and upper in AIRPORTS:
        return [_to_airport_entry(upper, AIRPORTS[upper])]

    lower = cleaned.lower()
    preferred_iata = PRIMARY_HUB_BY_PLACE.get(lower)
    country_code = _resolve_country_code(cleaned)

    scored: list[tuple[int, dict[str, str]]] = []
    for code, info in AIRPORTS.items():
        city_l = str(info.get("city") or "").lower()
        name_l = str(info.get("name") or "").lower()
        country_l = str(info.get("country") or "")

        if any(bad in name_l for bad in NON_COMMERCIAL_KEYWORDS):
            continue

        score = 0
        if code == preferred_iata:
            score += 100
        if city_l == lower:
            score += 60
        elif lower in city_l and len(lower) >= 3:
            score += 30
        elif country_code and country_l == country_code:
            score += 15
        elif lower in name_l and len(lower) >= 4:
            score += 10
        else:
            continue

        if "international" in name_l or "intl" in name_l:
            score += 12

        scored.append((score, _to_airport_entry(code, info)))

    scored.sort(key=lambda item: (-item[0], item[1]["iata"]))
    results = [entry for _, entry in scored[:limit]]

    if preferred_iata and preferred_iata in AIRPORTS and not any(
        r["iata"] == preferred_iata for r in results
    ):
        results.insert(0, _to_airport_entry(preferred_iata, AIRPORTS[preferred_iata]))
        results = results[:limit]

    return results


def format_airport_list(airports: list[dict[str, str]]) -> str:
    if not airports:
        return "None found"
    return "\n".join(
        f"- {a['iata']}: {a['name']} ({a['city']}, {a['country']})"
        for a in airports
    )


_STOP_CLAUSE = r"(?:\s+(?:with|for|on|in|by|next|this|around|including|flights?|stays?|hotels?|itinerar\w*)\b|[.,;!?]|$)"


def _extract_places_rule_based(query: str) -> tuple[str, str]:
    text = " ".join((query or "").strip().split())
    if not text:
        return "", ""

    patterns = [
        # "... to Dubai from Colombo"
        (rf"\bto\s+([A-Za-z][A-Za-z\s'-]{{1,32}}?)\s+from\s+([A-Za-z][A-Za-z\s'-]{{1,32}}?){_STOP_CLAUSE}", (2, 1)),
        # "... from Colombo to Dubai"
        (rf"\bfrom\s+([A-Za-z][A-Za-z\s'-]{{1,32}}?)\s+to\s+([A-Za-z][A-Za-z\s'-]{{1,32}}?){_STOP_CLAUSE}", (1, 2)),
        # "CMB -> DXB" / "Colombo -> Dubai"
        (rf"([A-Za-z][A-Za-z\s'-]{{1,32}}?)\s*(?:->|→)\s*([A-Za-z][A-Za-z\s'-]{{1,32}}?){_STOP_CLAUSE}", (1, 2)),
    ]
    for pattern, (orig_idx, dest_idx) in patterns:
        m = re.search(pattern, text, flags=re.IGNORECASE)
        if m:
            return m.group(orig_idx).strip(), m.group(dest_idx).strip()

    dest_only = re.search(
        rf"\b(?:to|in|visit)\s+([A-Za-z][A-Za-z\s'-]{{1,32}}?){_STOP_CLAUSE}",
        text,
        flags=re.IGNORECASE,
    )
    if dest_only:
        return "", dest_only.group(1).strip()
    return "", ""


def extract_route_iata(query: str) -> dict[str, Any]:
    """
    Extract origin and destination from the user's travel query and resolve them
    to verified 3-letter IATA airport codes and airport lists.
    """
    origin_text, destination_text = _extract_places_rule_based(query)
    origin_airports = find_airports_for_place(origin_text, limit=3) if origin_text else []
    destination_airports = (
        find_airports_for_place(destination_text, limit=3) if destination_text else []
    )

    if not origin_airports or not destination_airports:
        prompt = (
            "Extract the departure city/country (origin) and arrival city/country (destination) "
            "from this travel request. Return ONLY valid JSON with keys "
            '{"origin": "<city/country or empty string>", "destination": "<city/country or empty string>"}.\n'
            f"Query: {query}"
        )
        try:
            response = invoke_with_fallback(
                [
                    SystemMessage(content="Return only compact JSON with keys origin and destination."),
                    HumanMessage(content=prompt),
                ]
            )
            raw = response.content.strip()
            match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
            if match:
                parsed = json.loads(match.group(0))
                if not origin_airports:
                    origin_text = str(parsed.get("origin") or "").strip()
                    origin_airports = (
                        find_airports_for_place(origin_text, limit=3) if origin_text else []
                    )
                if not destination_airports:
                    destination_text = str(parsed.get("destination") or "").strip()
                    destination_airports = (
                        find_airports_for_place(destination_text, limit=3)
                        if destination_text
                        else []
                    )
        except Exception:
            pass

    return {
        "origin": origin_text or None,
        "origin_iata": origin_airports[0]["iata"] if origin_airports else None,
        "origin_airports": origin_airports,
        "destination": destination_text or None,
        "destination_iata": destination_airports[0]["iata"] if destination_airports else None,
        "destination_airports": destination_airports,
    }
