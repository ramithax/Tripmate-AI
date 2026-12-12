import logging
import os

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
        timeout=25,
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
        max_retries=0,
    )


def invoke_with_fallback(messages):
    """Use Groq first and fall back to FreeLLMAPI on error or rate limit."""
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

    raise RuntimeError("All LLM providers failed:\n" + "\n".join(errors))
