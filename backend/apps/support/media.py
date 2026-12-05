"""What a support voice attachment really is, judged by its own bytes."""

# Containers a browser or phone recorder produces. The declared upload type
# is written by the sender, so only the leading bytes decide.
_EXTENSIONS = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/wav": "wav",
    "audio/aac": "aac",
    "audio/mpeg": "mp3",
}
LEGACY_AUDIO_TYPE = "audio/webm"


def audio_type(data) -> str | None:
    """Return the audio media type of ``data``, or None if it is not audio."""
    head = bytes(data[:12])
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "audio/webm"
    if head.startswith(b"OggS"):
        return "audio/ogg"
    if head[4:8] == b"ftyp":
        return "audio/mp4"
    if head.startswith(b"RIFF") and head[8:12] == b"WAVE":
        return "audio/wav"
    if head.startswith(b"ID3"):
        return "audio/mpeg"
    if len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0:
        return "audio/aac" if head[1] & 0xF6 == 0xF0 else "audio/mpeg"
    return None


def audio_extension(media_type: str) -> str:
    return _EXTENSIONS.get(media_type, "webm")
