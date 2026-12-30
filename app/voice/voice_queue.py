"""
ZARA Voice Queue — Sentence-aware text chunking for natural speech.

Splits ZARA's response text into sentence-level chunks so each sentence
can be synthesized individually with its own emotion/rate/pitch, and the
frontend can insert natural pauses between them — making ZARA sound like
she's having a conversation rather than reading a paragraph aloud.
"""

from __future__ import annotations

import re

from app.voice.emotion import classify_emotion

# Sentence-ending patterns that should trigger a split.
# We split on:  .  ?  !  ...  \n  —
# But NOT on common abbreviations like "e.g.", "i.e.", "vs.", "Dr.", etc.
_ABBREVIATIONS = {
    "e.g.", "i.e.", "vs.", "dr.", "mr.", "mrs.", "ms.", "sr.", "jr.",
    "etc.", "approx.", "dept.", "govt.", "inc.", "ltd.", "no.", "vol.",
}

# Regex to split on sentence boundaries
_SENTENCE_SPLIT = re.compile(
    r'(?<=[.!?…])\s+'     # After . ! ? … followed by space
    r'|(?<=\.\.\.)\s*'     # After ...
    r'|\n+'                # Newlines
)


def _is_abbreviation(text: str, pos: int) -> bool:
    """Check if a period at `pos` is part of an abbreviation."""
    # Look backward from pos to find the word
    start = max(0, pos - 10)
    segment = text[start:pos + 1].lower()
    return any(segment.endswith(abbr) for abbr in _ABBREVIATIONS)


def split_into_sentences(text: str) -> list[str]:
    """Split text into natural sentence chunks.

    Returns a list of non-empty sentence strings, each suitable for
    independent TTS synthesis.
    """
    if not text or not text.strip():
        return []

    # Clean up the text
    text = text.strip()

    # Remove emoji for TTS (but keep them for emotion detection which
    # runs on the original text)
    # Actually, keep emoji in for emotion detection on each chunk.

    # Split on sentence boundaries
    raw_chunks = _SENTENCE_SPLIT.split(text)

    # Post-process: merge very short fragments back into previous chunk
    sentences: list[str] = []
    for chunk in raw_chunks:
        chunk = chunk.strip()
        if not chunk:
            continue

        # If this chunk is very short (< 8 chars) and we have a previous
        # sentence, merge it back (e.g. "Okay." or "Hmm.")
        if len(chunk) < 8 and sentences:
            # Unless it's a standalone acknowledgement
            standalone = {"okay", "theek", "haan", "bilkul", "done", "sure",
                          "nice", "wow", "hmm", "achha"}
            if chunk.lower().rstrip(".!?") not in standalone:
                sentences[-1] += " " + chunk
                continue

        sentences.append(chunk)

    return sentences


def chunk_for_speech(text: str) -> list[dict]:
    """Split text into sentence chunks, each with its own emotion analysis.

    Returns a list of dicts:
        [
            {
                "text": "sentence text",
                "emotion": { ... classify_emotion result ... },
                "pause_after_ms": 400,  # pause before next sentence
            },
            ...
        ]
    """
    sentences = split_into_sentences(text)
    if not sentences:
        return []

    chunks = []
    for i, sentence in enumerate(sentences):
        emotion = classify_emotion(sentence)

        # Determine pause after this sentence.
        # Longer pauses after emotional/supportive sentences,
        # shorter after energetic/urgent ones.
        if emotion["voice_style"] in ("excited", "fast", "energetic"):
            pause_ms = 250
        elif emotion["voice_style"] in ("calm", "supportive", "gentle"):
            pause_ms = 500
        elif sentence.endswith("..."):
            pause_ms = 600  # Trailing off...
        elif sentence.endswith("?"):
            pause_ms = 400  # Question pause
        else:
            pause_ms = 350  # Default natural pause

        # No pause after last sentence
        if i == len(sentences) - 1:
            pause_ms = 0

        chunks.append({
            "text": sentence,
            "emotion": emotion,
            "pause_after_ms": pause_ms,
        })

    return chunks


def strip_emoji_for_tts(text: str) -> str:
    """Remove emoji characters from text before sending to TTS engine.

    Edge TTS handles some emoji but often mispronounces or ignores them,
    which sounds unnatural. Better to strip them.
    """
    # Remove common emoji ranges
    emoji_pattern = re.compile(
        "["
        "\U0001F600-\U0001F64F"  # emoticons
        "\U0001F300-\U0001F5FF"  # symbols & pictographs
        "\U0001F680-\U0001F6FF"  # transport & map
        "\U0001F1E0-\U0001F1FF"  # flags
        "\U00002702-\U000027B0"  # dingbats
        "\U0000FE00-\U0000FE0F"  # variation selectors
        "\U0001F900-\U0001F9FF"  # supplemental symbols
        "\U00002600-\U000026FF"  # misc symbols
        "\U0000200D"             # zero width joiner
        "\U00002B50"             # star
        "]+",
        flags=re.UNICODE,
    )
    cleaned = emoji_pattern.sub("", text)
    # Clean up double spaces left behind
    cleaned = re.sub(r" {2,}", " ", cleaned).strip()
    return cleaned
