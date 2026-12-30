"""
Generate a local self-signed TLS certificate (with your laptop's WiFi IP SAN)
and launch ZARA over HTTPS on port 5443 so mobile Chrome / Safari allow
direct phone microphone access (Web Speech API + WAV upload STT) and PWA install.
"""

from __future__ import annotations

import datetime
import ipaddress
import socket
from pathlib import Path

import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID


def get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def ensure_cert(cert_dir: Path, lan_ip: str) -> tuple[Path, Path]:
    cert_dir.mkdir(parents=True, exist_ok=True)
    cert_path = cert_dir / "zara-local.crt"
    key_path = cert_dir / "zara-local.key"

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"ZARA Local ({lan_ip})")])
    san_list = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
    ]
    if lan_ip and lan_ip != "127.0.0.1":
        san_list.append(x509.IPAddress(ipaddress.IPv4Address(lan_ip)))

    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=365))
        .add_extension(x509.SubjectAlternativeName(san_list), critical=False)
        .sign(key, hashes.SHA256())
    )

    key_path.write_bytes(
        key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert_path, key_path


if __name__ == "__main__":
    import sys
    root = Path(__file__).resolve().parent.parent
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    lan_ip = get_lan_ip()
    cert_file, key_file = ensure_cert(root / "data" / "certs", lan_ip)
    print("=" * 60)
    print(f"  ZARA Mobile HTTPS ready!")
    print(f"  Open on phone (same WiFi): https://{lan_ip}:5443")
    print("  (First time: tap Advanced -> Proceed to trust local cert)")
    print("=" * 60)
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=5443,
        ssl_certfile=str(cert_file),
        ssl_keyfile=str(key_file),
    )
