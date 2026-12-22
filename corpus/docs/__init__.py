"""Document types in the corpus and their generators."""

from __future__ import annotations

import random
from datetime import datetime

from . import bank_statement, certificate, invoice, marksheet, salary_slip
from .base import Change, Document, Forgery, Style

MODULES = {
    "bank-statement": bank_statement,
    "salary-slip": salary_slip,
    "marksheet": marksheet,
    "certificate": certificate,
    "invoice": invoice,
}
DOC_TYPES = tuple(MODULES)
CODES = {name: module_doc.code for name, module_doc in (
    ("bank-statement", bank_statement.BankStatement),
    ("salary-slip", salary_slip.SalarySlip),
    ("marksheet", marksheet.Marksheet),
    ("certificate", certificate.Certificate),
    ("invoice", invoice.Invoice),
)}


def accent_of(doc: Document) -> str:
    for attribute in ("bank", "employer", "body", "seller"):
        issuer = getattr(doc, attribute, None)
        if issuer is not None:
            return issuer.accent
    return "#1e3a8a"


def create_document(doc_type: str, rng: random.Random, doc_id: str, issued: datetime | None = None, **options) -> Document:
    from ..render.styles import make_style

    module = MODULES[doc_type]
    issued = issued or module.issued_at(rng)
    doc = module.generate(rng, doc_id, None, issued, **options)
    doc.style = make_style(rng, doc_type, accent_of(doc))
    return doc


__all__ = ["Change", "Document", "Forgery", "Style", "MODULES", "DOC_TYPES", "CODES", "create_document"]
