import os
import re
import certifi
import airportsdata
import pycountry
import requests
from dotenv import load_dotenv

load_dotenv()

os.environ["SSL_CERT_FILE"] = certifi.where()
os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()

API_KEY = os.getenv("AVIATIONSTACK_API_KEY")

DEFAULT_ORIGIN_IATA = os.getenv("DEFAULT_ORIGIN_IATA") or os.getenv("DEFAULT_ORIGIN_DATA", "CMB")

BASE_URL = "http://api.aviationstack.com/v1/flights"

AIRPORTS = airportsdata.load("IATA")

COUNTRY_ALIASES = {
    "usa": "US",
    "u.s.a": "US",
    "u.s.": "US",
    "america": "US",
    "united states": "US",
    "uk": "GB",
    "u.k.": "GB",
    "britain": "GB",
    "england": "GB",
    "uae": "AE",
    "united arab emirates": "AE",
    "emirates": "AE",
    "dubai": "AE",
    "sri lanka": "LK",
    "south korea": "KR",
    "korea": "KR",
    "russia": "RU",
    "vietnam": "VN",
    "bangladesh": "BD",
    "india": "IN",
    "japan": "JP",
    "china": "CN",
    "singapore": "SG",
    "malaysia": "MY",
    "thailand": "TH",
    "indonesia": "ID",
    "nepal": "NP",
    "qatar": "QA",
    "saudi arabia": "SA",
    "turkey": "TR",
    "canada": "CA",
    "australia": "AU",
    "germany": "DE",
    "france": "FR",
    "italy": "IT",
    "spain": "ES",
}


# Preferred main airport for country-level search
COUNTRY_MAIN_AIRPORT = {
    "BD": "DAC",
    "IN": "DEL",
    "JP": "NRT",
    "US": "JFK",
    "GB": "LHR",
    "AE": "DXB",
    "SG": "SIN",
    "MY": "KUL",
    "TH": "BKK",
    "ID": "CGK",
    "CN": "PEK",
    "KR": "ICN",
    "NP": "KTM",
    "QA": "DOH",
    "SA": "JED",
    "TR": "IST",
    "CA": "YYZ",
    "AU": "SYD",
    "DE": "FRA",
    "FR": "CDG",
    "IT": "FCO",
    "ES": "MAD",
    "LK": "CMB",
}




CITY_MAIN_AIRPORT = {
    "dhaka": "DAC",
    "delhi": "DEL",
    "new delhi": "DEL",
    "mumbai": "BOM",
    "kolkata": "CCU",
    "chennai": "MAA",
    "bangalore": "BLR",
    "bengaluru": "BLR",
    "tokyo": "NRT",
    "osaka": "KIX",
    "kyoto": "KIX",
    "new york": "JFK",
    "london": "LHR",
    "dubai": "DXB",
    "abu dhabi": "AUH",
    "colombo": "CMB",
    "singapore": "SIN",
    "kuala lumpur": "KUL",
    "bangkok": "BKK",
    "doha": "DOH",
    "istanbul": "IST",
    "toronto": "YYZ",
    "sydney": "SYD",
    "melbourne": "MEL",
    "brisbane": "BNE",
    "perth": "PER",
    "paris": "CDG",
    "rome": "FCO",
    "madrid": "MAD",
    "frankfurt": "FRA",
}

COMMON_3_LETTER_WORDS = {
    "THE", "FOR", "AND", "ARE", "BUT", "NOT", "YOU", "ALL", "CAN", "HAD",
    "HER", "WAS", "ONE", "OUR", "OUT", "DAY", "GET", "HAS", "HIM", "HIS",
    "HOW", "MAN", "NEW", "NOW", "OLD", "SEE", "TWO", "WAY", "WHO", "BOY",
    "DID", "ITS", "LET", "PUT", "SAY", "SHE", "TOO", "USE", "FLY", "ANY",
    "TRY", "ASK", "MAY", "BIG", "LOW", "TOP", "VIA", "PER", "HRS", "MIN",
    "MAX",
}

EXCLUDED_CITY_WORDS = {
    "hope", "mobile", "nice", "orange", "price", "reading", "bath", "male",
    "york", "best", "long", "port", "bay", "man", "gap", "green", "king",
}

_AIRPORT_CITY_NAMES = sorted(
    {
        str(airport.get("city", "")).lower().strip()
        for airport in AIRPORTS.values()
        if len(str(airport.get("city", "")).strip()) >= 4
        and str(airport.get("city", "")).lower().strip() not in EXCLUDED_CITY_WORDS
    },
    key=len,
    reverse=True,
)
_AIRPORT_CITY_PATTERN = (
    re.compile(r"\b(?:" + "|".join(re.escape(city) for city in _AIRPORT_CITY_NAMES) + r")\b")
    if _AIRPORT_CITY_NAMES
    else None
)


def clean_text(text: str) -> str:
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\s+", " ", text)

    stop_words = {
        "flight", "flights", "ticket", "tickets", "trip", "travel",
        "plan", "planning", "complete", "days", "day", "including", "hotel",
        "hotels", "sightseeing", "under", "budget", "info", "information"
    }

    words = [w for w in text.split() if w not in stop_words]
    return " ".join(words).strip()


def country_name_to_code(text: str):
    raw_lower = text.lower().strip()
    if raw_lower in COUNTRY_ALIASES:
        return COUNTRY_ALIASES[raw_lower]

    text = clean_text(text)
    if not text:
        return None

    if text in COUNTRY_ALIASES:
        return COUNTRY_ALIASES[text]

    try:
        country = pycountry.countries.lookup(text)
        return country.alpha_2
    except LookupError:
        pass

    # Detect country name inside longer text using word boundaries
    for country in pycountry.countries:
        country_name = country.name.lower()
        if len(country_name) >= 4 and re.search(rf"\b{re.escape(country_name)}\b", text):
            return country.alpha_2

    for alias, code in COUNTRY_ALIASES.items():
        if re.search(rf"\b{re.escape(alias)}\b", text):
            return code

    return None



def airport_country_matches(airport: dict, country_code: str) -> bool:
    airport_country = str(airport.get("country", "")).upper().strip()

    if airport_country == country_code:
        return True

    try:
        country = pycountry.countries.get(alpha_2=country_code)
        if country and airport_country.lower() == country.name.lower():
            return True
    except Exception:
        pass

    return False




def get_best_airport_for_country(country_code: str):
    preferred = COUNTRY_MAIN_AIRPORT.get(country_code)

    if preferred and preferred in AIRPORTS:
        return preferred

    candidates = []

    for iata, airport in AIRPORTS.items():
        if not iata:
            continue

        if airport_country_matches(airport, country_code):
            name = str(airport.get("name", "")).lower()
            city = str(airport.get("city", "")).lower()

            score = 0

            if "international" in name:
                score += 50
            if "intl" in name:
                score += 40
            if "capital" in name:
                score += 20
            if city:
                score += 5

            candidates.append((score, iata))

    if not candidates:
        return None

    candidates.sort(reverse=True)
    return candidates[0][1]


def resolve_location_to_iata(location: str):
    """
    Converts country/city/airport/IATA into IATA code.

    Examples:
    Bangladesh -> DAC
    Japan -> NRT
    Dhaka -> DAC
    Tokyo -> NRT
    DAC -> DAC
    """

    if not location:
        return None

    raw_location = location.strip()

    # Direct IATA code (skip country aliases like USA so they resolve to main airport)
    if re.fullmatch(r"[A-Za-z]{3}", raw_location) and raw_location.lower() not in COUNTRY_ALIASES:
        code = raw_location.upper()
        if code in AIRPORTS:
            return code

    location_clean = clean_text(raw_location)

    if not location_clean:
        return None

    # City preferred airport
    if location_clean in CITY_MAIN_AIRPORT:
        return CITY_MAIN_AIRPORT[location_clean]

    # Country preferred airport
    country_code = country_name_to_code(raw_location)
    if country_code:
        airport = get_best_airport_for_country(country_code)
        if airport:
            return airport

    # Exact or word-boundary city/airport match from airport database
    city_matches = []
    pattern = re.compile(rf"\b{re.escape(location_clean)}\b")

    for iata, airport in AIRPORTS.items():
        city = str(airport.get("city", "")).lower().strip()
        name = str(airport.get("name", "")).lower().strip()

        score = 0

        if city == location_clean:
            score += 100
        elif city and pattern.search(city):
            score += 70

        if name and pattern.search(name):
            score += 50

        if score > 0:
            if "international" in name:
                score += 10
            city_matches.append((score, iata))

    if city_matches:
        city_matches.sort(reverse=True)
        return city_matches[0][1]

    return None


def _is_valid_iata_token(code: str) -> bool:
    return (
        code in AIRPORTS
        and code.lower() not in COUNTRY_ALIASES
        and code not in COMMON_3_LETTER_WORDS
    )


def find_location_mention_spans(query: str):
    """
    Finds country, city, or IATA mentions inside a natural language query,
    ordered left-to-right as they appear in the text.
    """
    q = query.lower()
    raw_spans = []

    # Country aliases
    for alias in COUNTRY_ALIASES:
        for match in re.finditer(rf"(?<!\w){re.escape(alias)}(?!\w)", q):
            raw_spans.append((match.start(), match.end(), match.group(0)))

    # Country names from pycountry
    for country in pycountry.countries:
        name = country.name.lower()
        if len(name) >= 4:
            for match in re.finditer(rf"\b{re.escape(name)}\b", q):
                raw_spans.append((match.start(), match.end(), match.group(0)))

    # City names from our preferred city map
    for city in CITY_MAIN_AIRPORT:
        for match in re.finditer(rf"\b{re.escape(city)}\b", q):
            raw_spans.append((match.start(), match.end(), match.group(0)))

    # Other airport city names from airportsdata
    if _AIRPORT_CITY_PATTERN:
        for match in _AIRPORT_CITY_PATTERN.finditer(q):
            raw_spans.append((match.start(), match.end(), match.group(0)))

    # Direct uppercase IATA codes in original query
    for match in re.finditer(r"\b[A-Z]{3}\b", query):
        code = match.group(0)
        if _is_valid_iata_token(code):
            raw_spans.append((match.start(), match.end(), code))

    # Keep non-overlapping spans sorted by position, preferring longer matches
    raw_spans.sort(key=lambda item: (item[0], -(item[1] - item[0])))

    selected = []
    last_end = -1
    for start, end, text in raw_spans:
        if start >= last_end:
            selected.append((start, end, text))
            last_end = end

    return selected


def find_location_mentions(query: str):
    """
    Finds country or city names inside a natural language query in order of appearance.
    """
    unique_mentions = []
    for _, _, text in find_location_mention_spans(query):
        if text not in unique_mentions:
            unique_mentions.append(text)
    return unique_mentions


def _resolve_phrase_or_mention(text: str, prefer_last: bool = False):
    iata = resolve_location_to_iata(text)
    if iata:
        return iata
    mentions = find_location_mentions(text)
    if not mentions:
        return None
    chosen = mentions[-1] if prefer_last else mentions[0]
    return resolve_location_to_iata(chosen)


def parse_route(query: str):
    """
    Returns:
    dep_iata, arr_iata

    Can return:
    None, None  -> global live flights
    DAC, NRT    -> filtered route
    DAC, None   -> all flights from DAC
    None, NRT   -> all flights to NRT
    """

    q = query.strip()
    q_lower = q.lower()

    # Global / all-country query
    global_keywords = [
        "all country",
        "all countries",
        "global flight",
        "global flights",
        "all flight",
        "all flights",
        "worldwide flight",
        "worldwide flights",
    ]

    if any(keyword in q_lower for keyword in global_keywords):
        return None, None

    # Direct IATA code route: DAC to NRT
    codes = [c for c in re.findall(r"\b[A-Z]{3}\b", q) if _is_valid_iata_token(c)]
    if len(codes) >= 2:
        return codes[0], codes[1]

    # Pattern: from X to Y
    match = re.search(
        r"\bfrom\s+(.+?)\s+\bto\s+(.+?)(?:\s+(?:on|for|under|including|with|in|at)\b|[.!?]|$)",
        q_lower,
    )
    if match:
        dep_iata = _resolve_phrase_or_mention(match.group(1))
        arr_iata = _resolve_phrase_or_mention(match.group(2))
        if dep_iata and arr_iata:
            return dep_iata, arr_iata

    # Pattern: to Y from X
    match = re.search(
        r"\bto\s+(.+?)\s+\bfrom\s+(.+?)(?:\s+(?:on|for|under|including|with|in|at)\b|[.!?]|$)",
        q_lower,
    )
    if match:
        arr_iata = _resolve_phrase_or_mention(match.group(1), prefer_last=True)
        dep_iata = _resolve_phrase_or_mention(match.group(2))
        if dep_iata and arr_iata:
            return dep_iata, arr_iata

    # Location-mention extraction in left-to-right query order
    mention_spans = find_location_mention_spans(q)

    if len(mention_spans) >= 2:
        resolved = []
        for start, end, text in mention_spans:
            iata = resolve_location_to_iata(text)
            if iata:
                resolved.append((start, end, iata))

        if len(resolved) >= 2:
            s0, e0, iata0 = resolved[0]
            s1, e1, iata1 = resolved[1]

            prefix0 = q_lower[:s0]
            between = q_lower[e0:s1]

            if re.search(r"\bfrom\s+(?:the\s+)?$", between):
                return iata1, iata0
            if re.search(r"\bfrom\s+(?:the\s+)?$", prefix0):
                return iata0, iata1
            return iata0, iata1

    if len(mention_spans) == 1:
        start, _, text = mention_spans[0]
        iata = resolve_location_to_iata(text)
        if iata:
            prefix = q_lower[:start]
            if re.search(r"\bfrom\s+(?:the\s+)?$", prefix):
                return iata, None
            dep_iata = None if DEFAULT_ORIGIN_IATA == iata else DEFAULT_ORIGIN_IATA
            return dep_iata, iata

    # Fallback: flights from X
    match = re.search(r"\bfrom\s+(.+?)(?:[.!?]|$)", q_lower)
    if match:
        dep_iata = _resolve_phrase_or_mention(match.group(1))
        if dep_iata:
            return dep_iata, None

    # Fallback: flights to X (check last "to ..." segment first to avoid "to go ...")
    to_matches = list(re.finditer(r"\bto\s+(.+?)(?=\s+\bto\b|[.!?]|$)", q_lower))
    for match in reversed(to_matches):
        arr_iata = _resolve_phrase_or_mention(match.group(1), prefer_last=True)
        if arr_iata:
            dep_iata = None if DEFAULT_ORIGIN_IATA == arr_iata else DEFAULT_ORIGIN_IATA
            return dep_iata, arr_iata

    return None, None


def format_flight(flight: dict):
    airline = (flight.get("airline") or {}).get("name") or "Unknown airline"
    flight_number = (flight.get("flight") or {}).get("iata") or "Unknown flight number"
    status = flight.get("flight_status") or "Unknown"

    dep = flight.get("departure", {}) or {}
    arr = flight.get("arrival", {}) or {}

    dep_airport = dep.get("airport") or "Unknown departure airport"
    dep_iata = dep.get("iata") or "Unknown"
    dep_terminal = dep.get("terminal") or "N/A"
    dep_gate = dep.get("gate") or "N/A"
    dep_scheduled = dep.get("scheduled") or "Unknown"
    dep_delay = dep.get("delay")
    dep_delay_text = f"{dep_delay} minutes" if dep_delay is not None else "N/A"

    arr_airport = arr.get("airport") or "Unknown arrival airport"
    arr_iata = arr.get("iata") or "Unknown"
    arr_terminal = arr.get("terminal") or "N/A"
    arr_gate = arr.get("gate") or "N/A"
    arr_scheduled = arr.get("scheduled") or "Unknown"
    arr_delay = arr.get("delay")
    arr_delay_text = f"{arr_delay} minutes" if arr_delay is not None else "N/A"

    return f"""
Airline: {airline}
Flight: {flight_number}
Status: {status}

Departure:
- Airport: {dep_airport}
- IATA: {dep_iata}
- Terminal: {dep_terminal}
- Gate: {dep_gate}
- Scheduled: {dep_scheduled}
- Delay: {dep_delay_text}

Arrival:
- Airport: {arr_airport}
- IATA: {arr_iata}
- Terminal: {arr_terminal}
- Gate: {arr_gate}
- Scheduled: {arr_scheduled}
- Delay: {arr_delay_text}
""".strip()


def search_flights(query: str, limit: int = 10):
    if not API_KEY:
        return (
            "Flight API error: AVIATIONSTACK_API_KEY is missing.\n"
            "Please add this in your .env file:\n"
            "AVIATIONSTACK_API_KEY=your_api_key_here"
        )

    dep_iata, arr_iata = parse_route(query)

    params = {
        "access_key": API_KEY,
        "limit": min(limit, 100),
    }

    if dep_iata:
        params["dep_iata"] = dep_iata

    if arr_iata:
        params["arr_iata"] = arr_iata

    try:
        response = requests.get(BASE_URL, params=params, timeout=30)
        data = response.json()
    except requests.exceptions.RequestException as e:
        return f"Flight API request failed: {e}"
    except ValueError:
        return "Flight API returned invalid JSON."

    if "error" in data:
        error = data["error"]
        return (
            "Flight API error:\n"
            f"Code: {error.get('code', 'Unknown')}\n"
            f"Message: {error.get('message', 'Unknown error')}"
        )

    flight_data = data.get("data", [])

    if not flight_data:
        route_text = ""

        if dep_iata and arr_iata:
            route_text = f" for route {dep_iata} to {arr_iata}"
        elif dep_iata:
            route_text = f" from {dep_iata}"
        elif arr_iata:
            route_text = f" to {arr_iata}"

        return (
            f"No live flight data found{route_text}.\n\n"
            "Note: AviationStack provides live/status flight data, not ticket prices. "
            "For actual fare prices, use a flight-pricing API such as Amadeus."
        )

    route_info = "Global live flights"

    if dep_iata and arr_iata:
        route_info = f"Live flights from {dep_iata} to {arr_iata}"
    elif dep_iata:
        route_info = f"Live flights from {dep_iata}"
    elif arr_iata:
        route_info = f"Live flights to {arr_iata}"

    formatted_flights = [format_flight(flight) for flight in flight_data[:limit]]

    return f"{route_info}\n\n" + "\n\n---\n\n".join(formatted_flights)


if __name__ == "__main__":
    print(search_flights("Plan a 7 days Japan trip from Bangladesh"))
    print("\n" + "=" * 80 + "\n")
    print(search_flights("all country flight info"))