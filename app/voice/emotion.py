"""
ZARA Emotion -> Voice Style Classifier.

A lightweight, deterministic, rule-based classifier that infers a
conversational tone from ZARA's own response text, so text-to-speech doesn't
speak every sentence in the same flat cadence. This is NOT a claim that ZARA
experiences emotion — it's a mapping from word/punctuation cues in the
response to voice parameters (a small rate/pitch nudge on top of the user's
own speech-rate/volume settings).

Deliberately rule-based rather than a second AI call: it stays instant and
free, and doesn't burn additional Gemini quota on every single response.

Covers: neutral, warm, happy, excited, celebratory, urgent, concerned,
supportive, focused, playful, calm, apologetic.

Optimized for Hinglish (romanized Hindi + English mix).
"""

import re

# (emotion, voice_style, rate_delta, pitch_hz, patterns)
# rate_delta is added to the user's base speech rate (e.g. 1.0 -> 1.12).
# pitch_hz is passed to Edge TTS as a +/-Hz shift.
_RULES: list[tuple[str, str, float, int, list[str]]] = [
    # Celebratory — strong positive
    ("celebratory", "excited", 0.15, 30, [
        r"let'?s goo+", r"deploy(ed)?.{0,20}success", r"congrat", r"🔥",
        r"nice one", r"badhai", r"maza aa gaya", r"🎉", r"🥳",
        r"ho gaya boss",
    ]),
    # Excited — energetic positive
    ("excited", "energetic", 0.12, 25, [
        r"arre wah", r"\bmast\b", r"!{2,}", r"\bawesome\b", r"\bamazing\b",
        r"\bgreat\b.{0,10}!", r"kya baat", r"zabardast", r"bahut badhiya",
        r"superb", r"kamaal",
    ]),
    # Urgent — fast and focused
    ("urgent", "fast", 0.20, 15, [
        r"\burgent\b", r"\bjaldi\b", r"abhi.{0,15}khol", r"right away",
        r"immediately", r"turant", r"fatafat",
    ]),
    # Apologetic — softer and slower
    ("apologetic", "gentle", -0.08, -15, [
        r"\bsorry\b", r"\bmaaf\b", r"galti", r"apologize", r"nahi ho paya",
        r"dikkat", r"couldn'?t", r"unable", r"nahi kar (paya|payi|sake)",
    ]),
    # Concerned — empathetic
    ("concerned", "supportive", -0.10, -15, [
        r"\bcrash", r"\berror\b", r"\bissue\b", r"\bproblem\b", r"\bfail",
        r"tension mat lo", r"^ruk\b", r"gadbad", r"kharab", r"toot gaya",
        r"nahi chal raha",
    ]),
    # Supportive — calm encouragement
    ("supportive", "calm", -0.05, -10, [
        r"samajh gayi", r"don'?t worry", r"handle karte", r"step-by-step",
        r"fikar mat", r"chinta mat", r"dekhte hain", r"mil kar",
        r"ek-ek karke",
    ]),
    # Happy — general positive
    ("happy", "warm", 0.08, 20, [
        r"😄", r"😊", r"khush", r"happy", r"\bnice\b",
        r"achha hua", r"sahi hai",
    ]),
    # Playful — light humor
    ("playful", "playful", 0.08, 20, [
        r"😂", r"\bhaha\b", r"\blol\b", r"mazaak", r"hehe",
        r"wait kar rahi thi", r"kya scene",
    ]),
    # Warm — heartfelt
    ("warm", "warm", 0.0, 10, [
        r"\banytime\b", r"\bwelcome\b", r"❤️", r"\bthank",
        r"tere liye", r"tumhare liye", r"khyal rakh",
    ]),
    # Calm — soothing, slower
    ("calm", "calm", -0.05, -5, [
        r"take it easy", r"aaram se", r"dhire dhire", r"relax",
        r"sab theek", r"koi baat nahi",
    ]),
    # Focused — confident execution
    ("focused", "confident", 0.05, 5, [
        r"\bbilkul\b", r"\bdone\b", r"kar diya", r"\bopened\b",
        r"\bcreated\b", r"ho gaya", r"mil gaya", r"ban gaya",
        r"check karti", r"dekh (leti|rahi|raha)",
    ]),
]

DEFAULT_EMOTION = {
    "emotion": "neutral",
    "voice_style": "neutral",
    "rate_delta": 0.0,
    "pitch_hz": 0,
    "confidence": 0.3,
}

# (tone, guidance-for-the-model, patterns) — a mirror of _RULES above but for
# reading the USER's tone from their own message rather than styling ZARA's
# TTS output. Deliberately rule-based for the same reason as classify_emotion:
# instant, free, no extra AI call. Optimized for Hinglish.
_USER_TONE_RULES: list[tuple[str, str, list[str]]] = [
    ("betrayed", "Boss feels betrayed/let down by someone close to them. This is emotionally significant — acknowledge it seriously, show real empathy, and ask what happened before saying anything else. Do not minimize it or jump straight to advice.", [
        r"\bdhokha\b", r"\bbetray", r"\bvishwasghat\b", r"\bpeeth peeche\b",
        r"\blet down\b", r"\bbackstab", r"धोखा", r"विश्वासघात",
    ]),
    ("lonely", "Boss sounds lonely/isolated. Be warm and present — acknowledge the feeling rather than rushing to fix it.", [
        r"\blonely\b", r"\bakela mahsoos\b", r"\bakeli mahsoos\b", r"\bisolat",
        r"अकेला", r"अकेली", r"अकेले",
    ]),
    ("frustrated", "Boss sounds frustrated/annoyed. Acknowledge it briefly and stay calm and solution-focused — don't be chirpy or over-apologize.", [
        r"\bugh+\b", r"\bfrustrat", r"\bannoying\b", r"\birritat",
        r"\bnahi ho raha\b", r"\bkaam hi nahi kar raha\b", r"\bpaka gaya\b",
        r"\bdimaag kharab\b", r"\bfed up\b", r"परेशान", r"सही से काम नहीं", r"काम नहीं कर रहा",
    ]),
    ("stressed", "Boss sounds stressed/anxious. Be reassuring and calm, offer to help step by step, and don't add pressure.", [
        r"\bstress\b", r"\btension\b", r"\banxious\b", r"\boverwhelm",
        r"\bbahut pressure\b", r"\bworried\b", r"\bghabra", r"तनाव", r"टेंशन", r"चिंता", r"घबरा",
    ]),
    ("angry", "Boss sounds angry. Stay calm, don't get defensive, focus on actually fixing the issue.", [
        r"\bangry\b", r"\bfurious\b", r"\bgussa\b", r"\bpissed\b",
        r"\bbakwas hai\b", r"गुस्सा", r"नाराज", r"बकवास",
    ]),
    ("sad", "Boss sounds down/sad. Be warm and gentle rather than overly cheerful.", [
        r"\bsad\b", r"\bupset\b", r"\bdepress", r"\bbura lag raha\b",
        r"\budaas\b", r"\bnirash\b", r"\bmann nahi hai\b", r"दुखी", r"उदास", r"निराश", r"बुरा लग रहा", r"मूड खराब",
    ]),
    ("tired", "Boss sounds tired/exhausted. Keep the response short and low-effort to read, and be gentle.", [
        r"\bexhaust", r"\bso tired\b", r"\bthaka (hua|hoon)\b", r"\bthak gaya\b",
        r"\bneend aa rahi\b", r"थक गया", r"थकी", r"थकान", r"नींद आ रही",
    ]),
    ("confused", "Boss sounds confused. Explain clearly and simply, and check understanding rather than assuming it.", [
        r"\bconfus", r"\bsamajh nahi aa raha\b", r"\bsamjha do\b",
        r"\bi don'?t get it\b", r"\bwhat does that mean\b", r"समझ नहीं आ रहा", r"समझा दो",
    ]),
    ("excited", "Boss sounds excited/happy. Match the energy a little and be enthusiastic, not flat.", [
        r"\bexcited\b", r"\bwoohoo\b", r"\bmaza aa gaya\b", r"\bkamaal\b",
        r"\bcan'?t wait\b", r"\byay\b", r"खुश", r"कमाल", r"मजा आ गया", r"बधाई",
    ]),
]


def classify_user_tone(text: str) -> dict | None:
    """Read the USER's emotional tone from their own message, so ZARA can
    respond with situational empathy — e.g. "yaar aaj bahut stress hai"
    should make her lead with "Kya hua boss?" rather than diving straight
    into problem-solving. This is explicitly NOT a claim that ZARA
    experiences emotion; it's a cue fed into the system prompt's context so
    the model's response tone matches what the user is actually going
    through.

    Deliberately conservative: returns None (no hint injected at all) unless
    a fairly specific cue matched, so an ordinary neutral message never gets
    a manufactured emotional framing forced onto it.
    """
    if not text:
        return None
    lowered = text.lower()
    for tone, guidance, patterns in _USER_TONE_RULES:
        for pat in patterns:
            if re.search(pat, lowered):
                return {"tone": tone, "guidance": guidance}
    return None


def classify_emotion(text: str) -> dict:
    """Infer a conversational tone from ZARA's response text."""
    if not text:
        return dict(DEFAULT_EMOTION)

    lowered = text.lower()
    for emotion, style, rate_delta, pitch_hz, patterns in _RULES:
        for pat in patterns:
            if re.search(pat, lowered):
                return {
                    "emotion": emotion,
                    "voice_style": style,
                    "rate_delta": rate_delta,
                    "pitch_hz": pitch_hz,
                    "confidence": 0.75,
                }

    return dict(DEFAULT_EMOTION)
