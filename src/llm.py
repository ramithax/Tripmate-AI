import logging
import os
import re
import time

from dotenv import load_dotenv
from langchain_groq import ChatGroq
from langchain_openai import ChatOpenAI

load_dotenv()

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
        timeout=18,
        max_tokens=1400,
        max_retries=0,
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
        max_tokens=1400,
        max_retries=0,
    )


def _extract_retry_seconds(error_text: str) -> float | None:
    match = re.search(r"try again in\s+([0-9]+(?:\.[0-9]+)?)s", error_text, re.IGNORECASE)
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def invoke_with_fallback(messages):
    """Use Groq first, fall back to FreeLLMAPI, and retry Groq once after brief rate-limit cooldown."""
    providers = [
        ("Groq", get_groq),
        ("FreeLLMAPI", get_freellmapi),
    ]

    errors = []
    groq_retry_wait: float | None = None

    for provider_name, provider_factory in providers:
        try:
            logger.info("Trying LLM provider: %s", provider_name)
            llm = provider_factory()
            response = llm.invoke(messages)
            logger.info("LLM response received from: %s", provider_name)
            return response
        except Exception as error:
            msg = f"{error}"
            if provider_name == "Groq":
                groq_retry_wait = _extract_retry_seconds(msg)
            logger.warning(
                "%s failed (%s: %s). Trying next provider.",
                provider_name,
                type(error).__name__,
                error,
            )
            errors.append(f"{provider_name}: {type(error).__name__}: {error}")

    if groq_retry_wait is not None and groq_retry_wait <= 20.0:
        wait_s = min(groq_retry_wait + 0.6, 21.0)
        logger.info("Waiting %.1fs for Groq TPM window reset and retrying once.", wait_s)
        time.sleep(wait_s)
        try:
            response = get_groq().invoke(messages)
            return response
        except Exception as error:
            errors.append(f"Groq(retry): {type(error).__name__}: {error}")

    raise RuntimeError("All LLM providers failed:\n" + "\n".join(errors))
