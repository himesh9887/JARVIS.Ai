"""
ZARA Network Utilities.
"""

import socket


def get_lan_ip() -> str | None:
    """Best-effort detection of this machine's LAN-facing IP address, using
    the well-known UDP trick: connecting a UDP socket doesn't actually send
    any packets, it just makes the OS pick the real outbound interface/IP
    for that route, which we then read back. Returns None if nothing usable
    is found (e.g. no network at all)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return None
    finally:
        sock.close()
