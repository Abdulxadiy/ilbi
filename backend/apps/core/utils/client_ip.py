"""The single trusted way to read the address of the peer that sent a request."""

from ipaddress import IPv6Address, ip_address, ip_network

UNKNOWN_CLIENT = "unknown"


def client_ip(request) -> str:
    """Return the client address as recorded by our own edge proxy.

    Both project Nginx configs set the real peer address as the last
    ``X-Forwarded-For`` entry, so only that entry is trustworthy: anything
    before it was written by the client and must never choose a rate-limit
    bucket or an audit value. Without a proxy the socket address is used.
    """
    meta = getattr(request, "META", None) or {}
    forwarded = meta.get("HTTP_X_FORWARDED_FOR", "")
    candidates = [forwarded.split(",")[-1].strip()] if forwarded else []
    candidates.append(meta.get("REMOTE_ADDR", ""))
    for candidate in candidates:
        try:
            return str(ip_address(candidate))
        except ValueError:
            continue
    return UNKNOWN_CLIENT


def stored_client_ip(request) -> str | None:
    """``client_ip`` for a record: ``None`` instead of ``"unknown"``."""
    if request is None:
        return None
    address = client_ip(request)
    return None if address == UNKNOWN_CLIENT else address


def client_bucket(address: str | None) -> str:
    """Collapse an address to the unit one subscriber controls.

    A single IPv6 customer owns a whole /64 and can rotate through it for
    free, so the /64 is the bucket. IPv4 addresses are used as they are.
    """
    try:
        parsed = ip_address(address or "")
    except ValueError:
        return UNKNOWN_CLIENT
    if isinstance(parsed, IPv6Address):
        if parsed.ipv4_mapped is not None:
            return str(parsed.ipv4_mapped)
        return str(ip_network(f"{parsed}/64", strict=False).network_address) + "/64"
    return str(parsed)
