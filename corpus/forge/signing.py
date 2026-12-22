"""Deterministic PAdES-style signing with the bundled TEST certificates.

The keys in corpus/keys are throwaway test material, self-signed and named as
such. They are created on the first build and kept on disk, so signed samples
rebuild byte-for-byte on the same machine.
"""

from __future__ import annotations

import io
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyhanko.pdf_utils import generic
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.metadata.model import VENDOR
from pyhanko.sign import fields, signers
from pyhanko.sign.signers.pdf_signer import PdfSigner

from ..core.seeding import derive_bytes

KEY_DIR = Path(__file__).resolve().parent.parent / "keys"

IDENTITIES = {
    "issuer": ("Erstwhile TEST Issuer Signing Key (not for production use)", 0x1A01),
    "countersigner": ("Erstwhile TEST Countersigner (not for production use)", 0x1A02),
}


def ensure_keys() -> None:
    """Create the TEST key pairs once; afterwards they are read from disk."""
    KEY_DIR.mkdir(exist_ok=True)
    for name, (common_name, serial) in IDENTITIES.items():
        key_path, cert_path = KEY_DIR / f"{name}.key.pem", KEY_DIR / f"{name}.cert.pem"
        if key_path.exists() and cert_path.exists():
            continue
        key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        subject = x509.Name([
            x509.NameAttribute(NameOID.COMMON_NAME, common_name),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Erstwhile Test Corpus"),
            x509.NameAttribute(NameOID.COUNTRY_NAME, "IN"),
        ])
        start = datetime(2024, 1, 1, tzinfo=timezone.utc)
        cert = (
            x509.CertificateBuilder()
            .subject_name(subject)
            .issuer_name(subject)
            .public_key(key.public_key())
            .serial_number(serial)
            .not_valid_before(start)
            .not_valid_after(start + timedelta(days=3650))
            .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
            .add_extension(
                x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False,
                              data_encipherment=False, key_agreement=False, key_cert_sign=True, crl_sign=False,
                              encipher_only=False, decipher_only=False),
                critical=True,
            )
            .sign(key, hashes.SHA384())
        )
        key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                               serialization.NoEncryption()))
        cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))


def _signer(identity: str) -> signers.SimpleSigner:
    ensure_keys()
    return signers.SimpleSigner.load(str(KEY_DIR / f"{identity}.key.pem"), str(KEY_DIR / f"{identity}.cert.pem"))


def certificate_path(identity: str) -> Path:
    ensure_keys()
    return KEY_DIR / f"{identity}.cert.pem"


class _ClockedWriter(IncrementalPdfFileWriter):
    """Incremental writer whose /ID and /ModDate come from the build seed instead of the wall clock."""

    def __init__(self, stream, *, moment: datetime, seed: str):
        super().__init__(stream)
        self._moment = moment
        if "/ID" in self.prev.trailer:
            first = self._document_id[0]
        else:
            first = generic.ByteStringObject(derive_bytes(16, seed, "sig-id1"))
        self._document_id = generic.ArrayObject([first, generic.ByteStringObject(derive_bytes(16, seed, "sig-id"))])

    def _update_meta(self):
        if self._info is None:
            return
        info = self._info.get_object()
        info["/ModDate"] = generic.pdf_date(self._moment)
        producer = str(info.get("/Producer", ""))
        if VENDOR not in producer:
            info["/Producer"] = generic.TextStringObject(f"{producer}; {VENDOR}" if producer else VENDOR)
        self.mark_update(self._info)


class _ClockedSigner(PdfSigner):
    def __init__(self, *args, moment: datetime, **kwargs):
        super().__init__(*args, **kwargs)
        self._moment = moment

    def init_signing_session(self, pdf_out, existing_fields_only=False):
        session = super().init_signing_session(pdf_out, existing_fields_only)
        session.system_time = self._moment
        return session


def sign(data: bytes, *, identity: str, field_name: str, moment: datetime, seed: str,
         reason: str, location: str) -> bytes:
    """Append an approval signature as a new incremental update.

    pyHanko drives its own event loop, so the signing runs on a worker thread
    to stay independent of any loop the caller (e.g. Playwright) is running.
    """
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(_sign, data, identity, field_name, moment, seed, reason, location).result()


def _sign(data: bytes, identity: str, field_name: str, moment: datetime, seed: str, reason: str, location: str) -> bytes:
    writer = _ClockedWriter(io.BytesIO(data), moment=moment, seed=seed)
    meta = signers.PdfSignatureMetadata(field_name=field_name, reason=reason, location=location,
                                        md_algorithm="sha384")
    signer = _ClockedSigner(meta, _signer(identity), moment=moment,
                            new_field_spec=fields.SigFieldSpec(field_name, box=None))
    out = io.BytesIO()
    signer.sign_pdf(writer, output=out)
    return out.getvalue()
