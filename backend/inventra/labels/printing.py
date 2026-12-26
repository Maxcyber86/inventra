"""Druckausgabe: IPP (Netzwerkdrucker und CUPS) sowie ZPL über TCP. Nur private Zieladressen."""

import asyncio
import ipaddress
import socket
import struct
from urllib.parse import urlsplit

import httpx

from ..errors import AppError, Invalid


class PrintError(AppError):
    status = 502
    code = "print_failed"


def _tag(tag: int, name: str, value: bytes) -> bytes:
    raw = name.encode()
    return struct.pack(">BH", tag, len(raw)) + raw + struct.pack(">H", len(value)) + value


def ipp_print_job(uri: str, document: bytes, title: str, mime: str = "application/pdf") -> bytes:
    """RFC 8011, Print-Job."""
    head = struct.pack(">BBHI", 2, 0, 0x0002, 1) + b"\x01"
    head += _tag(0x47, "attributes-charset", b"utf-8") + _tag(0x48, "attributes-natural-language", b"de")
    head += _tag(0x45, "printer-uri", uri.encode()) + _tag(0x42, "requesting-user-name", b"inventra")
    head += _tag(0x42, "job-name", title.encode()[:120]) + _tag(0x49, "document-format", mime.encode())
    return head + b"\x02" + _tag(0x44, "print-scaling", b"none") + b"\x03" + document


async def resolve_private(host: str, port: int) -> str:
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise PrintError(f"Der Drucker „{host}“ ist im Netz nicht zu finden.") from exc
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if address.is_private and not (address.is_loopback or address.is_link_local or address.is_unspecified):
            return str(address)
    raise Invalid("Drucker sind nur über Adressen im privaten Netz erlaubt.")


def parse_uri(kind: str, uri: str) -> tuple[str, int, str]:
    parts = urlsplit(uri if "://" in uri else f"{'tcp' if kind == 'zpl' else 'ipp'}://{uri}")
    if not parts.hostname or parts.username or parts.password:
        raise Invalid("Die Druckeradresse ist ungültig. Beispiel: ipp://192.168.1.50/ipp/print oder tcp://192.168.1.51:9100")
    if kind == "zpl":
        if parts.scheme not in ("tcp", "socket"):
            raise Invalid("ZPL-Drucker werden als tcp://Adresse:9100 eingetragen.")
        return parts.hostname, parts.port or 9100, ""
    if parts.scheme not in ("ipp", "ipps", "http", "https"):
        raise Invalid("IPP-Drucker werden als ipp://Adresse/ipp/print eingetragen.")
    return parts.hostname, parts.port or 631, parts.path or "/ipp/print"


async def send(kind: str, uri: str, payload: bytes, title: str) -> None:
    host, port, path = parse_uri(kind, uri)
    address = await resolve_private(host, port)
    if kind == "zpl":
        try:
            async with asyncio.timeout(20):
                _, writer = await asyncio.open_connection(address, port)
                writer.write(payload)
                await writer.drain()
                writer.close()
                await writer.wait_closed()
        except (OSError, TimeoutError) as exc:
            raise PrintError("Der Drucker antwortet nicht. Ist er eingeschaltet und im Netz?") from exc
        return
    secure = uri.startswith(("ipps://", "https://"))
    literal = f"[{address}]" if ":" in address else address
    try:
        # Drucker nutzen fast immer selbst signierte Zertifikate; das Ziel ist auf private Adressen begrenzt.
        async with httpx.AsyncClient(timeout=30, verify=False) as client:  # noqa: S501
            response = await client.post(f"{'https' if secure else 'http'}://{literal}:{port}{path}", headers={"Content-Type": "application/ipp", "Host": f"{host}:{port}"},
                                         content=ipp_print_job(f"{'ipps' if secure else 'ipp'}://{host}:{port}{path}", payload, title))
    except httpx.HTTPError as exc:
        raise PrintError("Der Drucker antwortet nicht. Ist er eingeschaltet und im Netz?") from exc
    if response.status_code != 200 or len(response.content) < 8:
        raise PrintError(f"Der Drucker hat den Auftrag abgelehnt (HTTP {response.status_code}).")
    status = struct.unpack(">H", response.content[2:4])[0]
    if status >= 0x0400:
        hint = " Das PDF-Format wird vermutlich nicht unterstützt; nutze in diesem Fall CUPS." if status == 0x040A else ""
        raise PrintError(f"Der Drucker hat den Auftrag abgelehnt (IPP-Status 0x{status:04x}).{hint}")
