"""Ausgehende Abrufe fremder Adressen (Rezeptimport, Webhooks) mit SSRF-Schutz.

Der Name wird einmal aufgelöst, geprüft und die Verbindung fest an diese Adresse gebunden; Umleitungen
werden einzeln erneut geprüft. DNS-Rebinding läuft damit ins Leere.
"""

import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlsplit

import httpx

from .errors import Invalid, Unavailable


async def _resolve(host: str, port: int, allow_private: bool) -> str:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise Invalid("Die Adresse ist nicht erreichbar.") from exc
    addresses = [ipaddress.ip_address(i[4][0]) for i in infos]
    for a in addresses:
        mapped = getattr(a, "ipv4_mapped", None) or a
        blocked = mapped.is_loopback or mapped.is_link_local or mapped.is_multicast or mapped.is_unspecified or mapped.is_reserved
        if blocked or (not mapped.is_global and not (allow_private and mapped.is_private)):
            raise Invalid("Diese Adresse ist aus Sicherheitsgründen nicht erlaubt.")
    return str(addresses[0])


async def request(method: str, url: str, *, allow_private: bool = False, max_bytes: int = 5_000_000, headers: dict[str, str] | None = None,
                  content: bytes | None = None, redirects: int = 4) -> tuple[int, str, bytes, str]:
    """Liefert Status, Content-Type, Inhalt und endgültige URL."""
    for _ in range(redirects + 1):
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
            raise Invalid("Bitte eine vollständige Adresse mit https:// angeben.")
        port = parts.port or (443 if parts.scheme == "https" else 80)
        if not allow_private and port not in (80, 443):
            raise Invalid("Diese Adresse ist aus Sicherheitsgründen nicht erlaubt.")
        address = await _resolve(parts.hostname, port, allow_private)
        literal = f"[{address}]" if ":" in address else address
        pinned = parts._replace(netloc=f"{literal}:{port}").geturl()
        host = parts.hostname if port in (80, 443) else f"{parts.hostname}:{port}"
        try:
            async with (
                httpx.AsyncClient(timeout=15, follow_redirects=False, trust_env=False) as client,
                client.stream(method, pinned, headers={"Host": host, "User-Agent": "Mozilla/5.0 (compatible; Inventra)", "Accept-Language": "de,en;q=0.7", **(headers or {})},
                              content=content, extensions={"sni_hostname": parts.hostname}) as response,
            ):
                if response.is_redirect and "location" in response.headers:
                    url = urljoin(url, response.headers["location"])
                    continue
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data += chunk
                    if len(data) > max_bytes:
                        raise Invalid("Die Antwort ist zu groß.")
                return response.status_code, response.headers.get("content-type", ""), bytes(data), url
        except httpx.HTTPError as exc:
            raise Unavailable("Die Adresse antwortet nicht.", code="fetch_failed") from exc
    raise Invalid("Die Adresse leitet zu oft um.")
