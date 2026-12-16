import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any
from urllib.parse import urlsplit

import requests
from flask import Blueprint, current_app, jsonify, request, session
from prisma import Json, Prisma


PAYMONGO_PAYMENT_INTENTS_URL = "https://api.paymongo.com/v1/payment_intents"
PAYMONGO_CHECKOUT_SESSIONS_URL = "https://api.paymongo.com/v1/checkout_sessions"
XENDIT_INVOICES_URL = "https://api.xendit.co/v2/invoices"
BOTH_GATEWAYS_UNAVAILABLE_MSG = (
    "Online payment is temporarily unavailable. Both our primary and backup payment gateways "
    "could not process your request right now. Please try again in a few moments or contact "
    "Angeliz Cakes support for assistance."
)
payment_webhook = Blueprint("payment_webhook", __name__)


def _xendit_mode() -> str:
    default_mode = "live" if os.getenv("APP_ENV") == "production" else "test"
    raw = (os.getenv("XENDIT_MODE") or os.getenv("PAYMONGO_MODE") or default_mode).strip().lower()
    if raw not in {"test", "live"}:
        raise RuntimeError("XENDIT_MODE must be either test or live")
    return raw


def _xendit_secret_key(mode: str) -> str:
    mode_key = os.getenv(f"XENDIT_{mode.upper()}_SECRET_KEY", "").strip()
    generic_key = os.getenv("XENDIT_SECRET_KEY", "").strip()
    secret_key = mode_key or generic_key
    if not secret_key:
        raise RuntimeError(f"XENDIT_{mode.upper()}_SECRET_KEY or XENDIT_SECRET_KEY must be configured")
    expected_prefix = "xnd_development_" if mode == "test" else "xnd_production_"
    if mode_key and not mode_key.startswith(expected_prefix):
        raise RuntimeError(f"XENDIT_{mode.upper()}_SECRET_KEY must start with {expected_prefix}")
    if not secret_key.startswith(("xnd_development_", "xnd_production_")):
        raise RuntimeError("Xendit secret key must start with xnd_development_ or xnd_production_")
    return secret_key


def _xendit_headers(mode: str) -> dict[str, str]:
    secret_key = _xendit_secret_key(mode)
    credentials = base64.b64encode(f"{secret_key}:".encode("utf-8")).decode("ascii")
    return {
        "Authorization": f"Basic {credentials}",
        "Content-Type": "application/json",
    }


def _xendit_webhook_token(mode: str) -> str:
    token = (
        os.getenv(f"XENDIT_{mode.upper()}_WEBHOOK_TOKEN", "").strip()
        or os.getenv("XENDIT_WEBHOOK_TOKEN", "").strip()
    )
    if not token:
        raise RuntimeError(f"XENDIT_{mode.upper()}_WEBHOOK_TOKEN or XENDIT_WEBHOOK_TOKEN must be configured")
    return token


def _xendit_method_types_for(label: str) -> list[str]:
    norm = str(label or "").strip().lower()
    if "gcash" in norm:
        return ["GCASH", "QRPH", "PAYMAYA", "CREDIT_CARD"]
    if "maya" in norm:
        return ["PAYMAYA", "GCASH", "QRPH", "CREDIT_CARD"]
    if "qrph" in norm or "qr" in norm or "gotyme" in norm or "tonik" in norm or "maribank" in norm:
        return ["QRPH", "GCASH", "PAYMAYA", "CREDIT_CARD"]
    if "bpi" in norm or "bank" in norm:
        return ["DD_BPI", "QRPH", "GCASH", "CREDIT_CARD"]
    if "card" in norm or "credit" in norm or "debit" in norm:
        return ["CREDIT_CARD", "GCASH", "PAYMAYA"]
    return ["GCASH", "PAYMAYA", "QRPH", "CREDIT_CARD"]


def _is_xendit_ref(ref_id: str | None, stored_blob: dict[str, Any] | None = None) -> bool:
    ref_str = str(ref_id or "").strip()
    if ref_str.startswith("xnd_"):
        return True
    if isinstance(stored_blob, dict) and str(stored_blob.get("paymentProvider") or "").strip().lower() == "xendit":
        return True
    return False


def _raw_xendit_invoice_id(ref_id: str) -> str:
    ref_str = str(ref_id or "").strip()
    return ref_str[4:] if ref_str.startswith("xnd_") else ref_str


def _run_shared_db(operation):
    from backend.database.query import _db
    return _db(operation)


async def _get_payment_db_client() -> Prisma:
    from backend.database.query import _get_shared_client
    return await _get_shared_client()


def _payment_mode() -> str:
    default_mode = "live" if os.getenv("APP_ENV") == "production" else "test"
    mode = os.getenv("PAYMONGO_MODE", default_mode).strip().lower()
    if mode not in {"test", "live"}:
        raise RuntimeError("PAYMONGO_MODE must be either test or live")
    return mode


def _mode_setting(mode: str, suffix: str) -> str:
    if mode not in {"test", "live"}:
        raise ValueError("Payment environment must be test or live")
    return f"PAYMONGO_{mode.upper()}_{suffix}"


def _paymongo_headers(mode: str) -> dict[str, str]:
    secret_key = os.getenv(_mode_setting(mode, "SECRET_KEY"), "").strip()
    if not secret_key:
        raise RuntimeError(
            f"{_mode_setting(mode, 'SECRET_KEY')} must be configured"
        )
    if not secret_key.startswith(f"sk_{mode}_"):
        raise RuntimeError(
            f"{_mode_setting(mode, 'SECRET_KEY')} must be a {mode}-mode secret key"
        )

    credentials = base64.b64encode(f"{secret_key}:".encode("utf-8")).decode("ascii")
    return {
        "Authorization": f"Basic {credentials}",
        "Content-Type": "application/json",
    }


def _payment_public_key(mode: str) -> str:
    public_key = os.getenv(_mode_setting(mode, "PUBLIC_KEY"), "").strip()
    if not public_key:
        raise RuntimeError(
            f"{_mode_setting(mode, 'PUBLIC_KEY')} must be configured"
        )
    if not public_key.startswith(f"pk_{mode}_"):
        raise RuntimeError(
            f"{_mode_setting(mode, 'PUBLIC_KEY')} must be a {mode}-mode public key"
        )
    return public_key


def _is_allowed_return_url(value: str) -> bool:
    parsed = urlsplit(value)
    if not parsed.scheme or not parsed.netloc or parsed.username or parsed.password:
        return False
    app_environment = os.getenv("APP_ENV", "").strip().lower()
    if parsed.scheme != "https" and not (
        app_environment == "development"
        and parsed.scheme == "http"
        and parsed.hostname in {"localhost", "127.0.0.1"}
    ):
        return False
    default_origins = (
        "http://localhost:5500,http://127.0.0.1:5500"
        if app_environment == "development"
        else ""
    )
    configured_origins = os.getenv("FRONTEND_ORIGINS", "").strip() or default_origins
    origins = {
        origin.strip().rstrip("/").lower()
        for origin in configured_origins.split(",")
        if origin.strip()
    }
    req_host = (request.host or "").strip().lower()
    if req_host:
        req_scheme = (
            request.headers.get("X-Forwarded-Proto", "").split(",")[0].strip().lower()
            or (request.scheme or "https").lower()
        )
        origins.add(f"{req_scheme}://{req_host}")
        origins.add(f"https://{req_host}")
        if app_environment == "development" and parsed.hostname in {"localhost", "127.0.0.1"}:
            origins.add(f"http://{req_host}")
    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}" in origins


async def _create_payment_notification(
    db: Prisma,
    *,
    branch_id: int | None,
    title: str,
    message: str,
    priority: str = "high",
) -> None:
    try:
        await db.notification.create(
            data={
                "id": f"notif-{secrets.token_hex(8)}",
                "branchId": branch_id,
                "category": "Payment",
                "categoryKey": "payment",
                "priority": priority,
                "iconType": "payment",
                "title": title[:140],
                "message": message[:400],
                "isRead": False,
                "isReadByOwner": False,
                "isReadByBranch": False,
            }
        )
    except Exception:
        pass


async def _mark_order_paid(
    db: Prisma,
    order: Any,
    authenticated_customer_id: int,
) -> None:
    if order.paymentStatus == "completed":
        return

    result = await db.order.update_many(
        where={
            "id": order.id,
            "customerId": authenticated_customer_id,
            "paymentStatus": {"in": ["unpaid", "pending", "failed", "partial_paid"]},
            "status": {"not": "cancelled"},
        },
        data={"paymentStatus": "completed"},
    )
    if result == 0:
        current_order = await db.order.find_first(
            where={
                "id": order.id,
                "customerId": authenticated_customer_id,
            }
        )
        if current_order is None or current_order.paymentStatus != "completed":
            raise ValueError("Order is no longer eligible to be marked as paid")


def _payment_intent_id_from_event(event: Any) -> str | None:
    if not isinstance(event, dict):
        return None
    event_data = event.get("data")
    if not isinstance(event_data, dict):
        return None
    event_attributes = event_data.get("attributes")
    if not isinstance(event_attributes, dict):
        return None

    payment_intent_id = event_attributes.get("payment_intent_id")
    if not payment_intent_id:
        payment = event_attributes.get("data")
        if isinstance(payment, dict):
            payment_attributes = payment.get("attributes")
            if isinstance(payment_attributes, dict):
                payment_intent_id = payment_attributes.get("payment_intent_id")

    if not isinstance(payment_intent_id, str) or not re.fullmatch(
        r"[A-Za-z0-9_-]+",
        payment_intent_id,
    ):
        return None
    return payment_intent_id


_SEEN_WEBHOOK_EVENTS: dict[str, float] = {}


def _webhook_event_id(event: Any) -> str | None:
    if not isinstance(event, dict):
        return None
    event_data = event.get("data")
    event_id = event_data.get("id") if isinstance(event_data, dict) else None
    if not isinstance(event_id, str) or not event_id.strip():
        return None
    return event_id.strip()


def _is_duplicate_webhook_event(event: Any) -> bool:
    event_id = _webhook_event_id(event)
    if not event_id:
        return False
    now = time.time()
    expired = [k for k, ts in _SEEN_WEBHOOK_EVENTS.items() if now - ts > 600]
    for k in expired:
        _SEEN_WEBHOOK_EVENTS.pop(k, None)
    return event_id in _SEEN_WEBHOOK_EVENTS


def _mark_webhook_event_seen(event: Any) -> None:
    event_id = _webhook_event_id(event)
    if event_id:
        _SEEN_WEBHOOK_EVENTS[event_id] = time.time()


def _is_order_confirmed(order: Any) -> bool:
    st = str(getattr(order, "status", "") or "").strip().lower()
    prod_st = str(getattr(order, "productionStatus", "") or "").strip().lower()
    if st == "cancelled" or prod_st == "cancelled":
        return False
    return st in {"confirmed", "processing", "ready", "completed"} or prod_st in {
        "confirmed", "preparing", "baking", "decorating", "ready", "completed"
    }


def _is_booking_confirmed(booking: Any) -> bool:
    st = str(getattr(booking, "status", "") or "").strip().lower()
    b_stage = str(getattr(booking, "bookingStatus", "") or "").strip().lower()
    if st == "cancelled" or b_stage == "cancelled":
        return False
    if booking.confirmedPrice is not None and Decimal(str(booking.confirmedPrice)) > 0:
        return True
    return b_stage in {"confirmed", "preparing", "ready", "completed"} and booking.total is not None and Decimal(str(booking.total)) > 0


def _order_payment_breakdown(order: Any) -> dict[str, Decimal]:
    ret = order.retouches if isinstance(getattr(order, "retouches", None), dict) else {}
    subtotal = Decimal(str(getattr(order, "subtotal", 0) or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    discount = Decimal(str(getattr(order, "discountAmount", 0) or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    estimated_base = max(Decimal("0.00"), (subtotal - discount).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    raw_dep_req = ret.get("depositRequired")
    if raw_dep_req not in (None, ""):
        try:
            deposit_required = max(Decimal("0.00"), Decimal(str(raw_dep_req)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        except (InvalidOperation, ValueError, TypeError):
            deposit_required = (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    else:
        deposit_required = (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if estimated_base > 0 else Decimal("0.00")
    try:
        deposit_paid = max(Decimal("0.00"), Decimal(str(ret.get("depositPaid") or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        deposit_paid = Decimal("0.00")
    total_amount = Decimal(str(getattr(order, "totalAmount", 0) or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    remaining = max(Decimal("0.00"), (total_amount - deposit_paid).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return {
        "estimated_base": estimated_base,
        "deposit_required": deposit_required,
        "deposit_paid": deposit_paid,
        "total_amount": total_amount,
        "remaining": remaining,
    }


def _booking_payment_breakdown(booking: Any) -> dict[str, Decimal]:
    menu = booking.menu if isinstance(getattr(booking, "menu", None), dict) else {}
    raw_est_val = menu.get("estimatedBase") if menu.get("estimatedBase") not in (None, "") else getattr(booking, "total", 0)
    try:
        estimated_base = max(Decimal("0.00"), Decimal(str(raw_est_val or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        estimated_base = Decimal("0.00")
    raw_dep_req = menu.get("depositRequired")
    if raw_dep_req not in (None, ""):
        try:
            deposit_required = max(Decimal("0.00"), Decimal(str(raw_dep_req)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        except (InvalidOperation, ValueError, TypeError):
            deposit_required = (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    else:
        deposit_required = (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if estimated_base > 0 else Decimal("0.00")
    try:
        dep_col = max(Decimal("0.00"), Decimal(str(getattr(booking, "deposit", 0) or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        dep_col = Decimal("0.00")
    try:
        dep_menu = max(Decimal("0.00"), Decimal(str(menu.get("depositPaid") or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        dep_menu = Decimal("0.00")
    deposit_paid = max(dep_col, dep_menu)
    eff_total_raw = booking.confirmedPrice if booking.confirmedPrice is not None else (booking.total or 0)
    try:
        total_amount = max(Decimal("0.00"), Decimal(str(eff_total_raw or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        total_amount = Decimal("0.00")
    remaining = max(Decimal("0.00"), (total_amount - deposit_paid).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return {
        "estimated_base": estimated_base,
        "deposit_required": deposit_required,
        "deposit_paid": deposit_paid,
        "total_amount": total_amount,
        "remaining": remaining,
    }


def _resolve_payment_stage_and_amount(
    entity_type: str,
    record: Any,
    requested_stage: str = "",
) -> tuple[str, Decimal, int]:
    pay_st = str(getattr(record, "paymentStatus", "") or "").strip().lower()
    if pay_st in {"paid", "completed"}:
        return "paid", Decimal("0.00"), 0

    req_stage = str(requested_stage or "").strip().lower()
    if entity_type == "booking":
        if str(getattr(record, "status", "") or "").strip().lower() == "cancelled":
            raise ValueError("Cancelled bookings cannot be paid")
        info = _booking_payment_breakdown(record)
        confirmed = _is_booking_confirmed(record)
    else:
        st = str(getattr(record, "status", "") or "").strip().lower()
        prod_st = str(getattr(record, "productionStatus", "") or "").strip().lower()
        if st == "cancelled" or prod_st == "cancelled":
            raise ValueError("Cancelled orders cannot be paid")
        info = _order_payment_breakdown(record)
        confirmed = _is_order_confirmed(record)

    already_partial = pay_st == "partial_paid" or info["deposit_paid"] > 0

    if req_stage == "deposit" or (not confirmed and not already_partial and info["deposit_required"] > 0):
        if info["deposit_required"] <= 0:
            raise ValueError("This order has no price estimation yet and does not require a 50% downpayment")
        if already_partial:
            raise ValueError("The 50% downpayment has already been paid. Wait for bakery confirmation to pay the remaining balance.")
        amt = info["deposit_required"]
        return "deposit", amt, int((amt * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

    if not confirmed:
        raise ValueError(
            "A quote must be confirmed by the bakery before paying the remaining balance"
            if already_partial
            else "This order must be confirmed by the bakery before payment"
        )
    amt = info["remaining"] if already_partial else info["total_amount"]
    if not amt.is_finite() or amt <= 0:
        raise ValueError("Order total must be confirmed before payment")
    stage = "balance" if already_partial else "full"
    return stage, amt, int((amt * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _expected_amount_for_stage_centavos(entity_type: str, record: Any, stage: str) -> int:
    info = _booking_payment_breakdown(record) if entity_type == "booking" else _order_payment_breakdown(record)
    if stage == "deposit":
        amt = info["deposit_required"]
    elif stage == "balance":
        amt = info["remaining"]
    else:
        amt = info["remaining"] if info["deposit_paid"] > 0 else info["total_amount"]
    if amt <= 0:
        raise ValueError("Payment amount could not be verified")
    return int((amt * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


async def _fetch_and_verify_paymongo_ref(
    ref_id: str,
    entity_type: str,
    record: Any,
    expected_customer_id: int | None,
    mode: str,
    headers: dict[str, str],
) -> tuple[bool, dict[str, Any], str | None, str, Decimal]:
    """Fetch a checkout session or payment intent from PayMongo and verify amount, currency, stage, and metadata."""
    url = (
        f"{PAYMONGO_CHECKOUT_SESSIONS_URL}/{ref_id}"
        if ref_id.startswith("cs_")
        else f"{PAYMONGO_PAYMENT_INTENTS_URL}/{ref_id}"
    )
    response = await asyncio.to_thread(requests.get, url, headers=headers, timeout=30)
    if response.status_code >= 400:
        response.raise_for_status()
    body = response.json()
    attrs = (body.get("data") or {}).get("attributes") or {}
    pi_status = str(attrs.get("status") or "").lower()
    payments = attrs.get("payments") if isinstance(attrs.get("payments"), list) else []
    paid_payments = [
        p for p in payments
        if isinstance(p, dict) and str((p.get("attributes") or {}).get("status") or "").lower() == "paid"
    ]
    any_paid = pi_status == "succeeded" or bool(paid_payments)
    if not any_paid:
        return False, attrs, None, "", Decimal("0.00")

    metadata = attrs.get("metadata") if isinstance(attrs.get("metadata"), dict) else {}
    stored_blob = (
        (record.menu if isinstance(getattr(record, "menu", None), dict) else {})
        if entity_type == "booking"
        else (record.retouches if isinstance(getattr(record, "retouches", None), dict) else {})
    )
    known_deposit_refs = {
        str(stored_blob.get("depositPaymentRef") or "").strip(),
        str(stored_blob.get("depositSessionId") or "").strip(),
    } - {""}
    if ref_id in known_deposit_refs:
        payment_stage = "deposit"
    else:
        payment_stage = str(
            metadata.get("payment_stage")
            or stored_blob.get("pendingPaymentStage")
            or ("balance" if str(getattr(record, "paymentStatus", "") or "").strip().lower() == "partial_paid" else "full")
        ).strip().lower()
    if payment_stage not in {"deposit", "balance", "full"}:
        payment_stage = "full"

    expected_centavos = _expected_amount_for_stage_centavos(entity_type, record, payment_stage)

    verified_amount = None
    verified_currency = None
    provider_payment_id = None
    if paid_payments:
        p_obj = paid_payments[0]
        provider_payment_id = p_obj.get("id")
        p_attrs = p_obj.get("attributes") or {}
        verified_amount = p_attrs.get("amount")
        verified_currency = p_attrs.get("currency")
    else:
        verified_amount = attrs.get("amount")
        verified_currency = attrs.get("currency")
        if verified_amount is None and isinstance(attrs.get("line_items"), list):
            line_items = attrs["line_items"]
            verified_amount = sum(
                int(li.get("amount") or 0) * int(li.get("quantity") or 1)
                for li in line_items
                if isinstance(li, dict)
            )
            if line_items and isinstance(line_items[0], dict):
                verified_currency = line_items[0].get("currency")

    if str(verified_currency or "").upper() != "PHP":
        raise ValueError("Online payment currency does not match PHP.")
    if verified_amount is None or int(verified_amount) < expected_centavos:
        raise ValueError("The online payment amount does not cover the required payment.")

    if metadata:
        meta_mode = str(metadata.get("payment_mode") or "").strip().lower()
        if meta_mode and meta_mode != mode:
            raise ValueError("Online payment environment does not match this order.")
        meta_entity_type = str(metadata.get("entity_type") or "").strip().lower()
        if meta_entity_type and meta_entity_type != entity_type:
            raise ValueError("Online payment record type does not match this order.")
        meta_entity_id = str(metadata.get("entity_id") or metadata.get("order_id") or "").strip()
        if meta_entity_id and meta_entity_id != str(record.id):
            raise ValueError("Online payment reference does not match this order.")
        meta_customer_id = str(metadata.get("customer_id") or "").strip()
        if expected_customer_id is not None and meta_customer_id and meta_customer_id != str(expected_customer_id):
            raise ValueError("Online payment customer does not match this order.")

    verified_decimal = (Decimal(int(verified_amount)) / Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return True, attrs, provider_payment_id, payment_stage, verified_decimal


async def _fetch_and_verify_xendit_ref(
    ref_id: str,
    entity_type: str,
    record: Any,
    expected_customer_id: int | None,
    mode: str,
    headers: dict[str, str],
) -> tuple[bool, dict[str, Any], str | None, str, Decimal]:
    """Fetch an invoice from Xendit and verify status, amount, currency, stage, and metadata."""
    invoice_id = _raw_xendit_invoice_id(ref_id)
    if not invoice_id or not re.fullmatch(r"[A-Za-z0-9_-]+", invoice_id):
        raise ValueError("Invalid Xendit invoice reference.")
    response = await asyncio.to_thread(
        requests.get,
        f"{XENDIT_INVOICES_URL}/{invoice_id}",
        headers=headers,
        timeout=30,
    )
    if response.status_code >= 400:
        response.raise_for_status()
    inv = response.json()
    if not isinstance(inv, dict):
        raise ValueError("Xendit returned an invalid invoice response.")

    inv_status = str(inv.get("status") or "").strip().upper()
    if inv_status not in {"PAID", "SETTLED"}:
        return False, inv, None, "", Decimal("0.00")

    metadata = inv.get("metadata") if isinstance(inv.get("metadata"), dict) else {}
    stored_blob = (
        (record.menu if isinstance(getattr(record, "menu", None), dict) else {})
        if entity_type == "booking"
        else (record.retouches if isinstance(getattr(record, "retouches", None), dict) else {})
    )
    known_deposit_refs = {
        str(stored_blob.get("depositPaymentRef") or "").strip(),
        str(stored_blob.get("depositSessionId") or "").strip(),
    } - {""}
    if ref_id in known_deposit_refs or invoice_id in known_deposit_refs:
        payment_stage = "deposit"
    else:
        payment_stage = str(
            metadata.get("payment_stage")
            or stored_blob.get("pendingPaymentStage")
            or ("balance" if str(getattr(record, "paymentStatus", "") or "").strip().lower() == "partial_paid" else "full")
        ).strip().lower()
    if payment_stage not in {"deposit", "balance", "full"}:
        payment_stage = "full"

    expected_centavos = _expected_amount_for_stage_centavos(entity_type, record, payment_stage)
    expected_pesos = (Decimal(expected_centavos) / Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    currency = str(inv.get("currency") or "").strip().upper()
    if currency != "PHP":
        raise ValueError("Online payment currency does not match PHP.")

    raw_paid = inv.get("paid_amount") if inv.get("paid_amount") is not None else inv.get("amount")
    try:
        verified_decimal = Decimal(str(raw_paid)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError) as err:
        raise ValueError("Xendit returned an invalid paid amount.") from err
    if verified_decimal < expected_pesos:
        raise ValueError("The online payment amount does not cover the required payment.")

    ext_id = str(inv.get("external_id") or "").strip()
    expected_ext_prefix = f"{entity_type}-{record.id}-"
    if ext_id and not ext_id.startswith(expected_ext_prefix):
        raise ValueError("Online payment reference does not match this order.")

    if metadata:
        meta_mode = str(metadata.get("payment_mode") or "").strip().lower()
        if meta_mode and meta_mode != mode:
            raise ValueError("Online payment environment does not match this order.")
        meta_entity_type = str(metadata.get("entity_type") or "").strip().lower()
        if meta_entity_type and meta_entity_type != entity_type:
            raise ValueError("Online payment record type does not match this order.")
        meta_entity_id = str(metadata.get("entity_id") or metadata.get("order_id") or "").strip()
        if meta_entity_id and meta_entity_id != str(record.id):
            raise ValueError("Online payment reference does not match this order.")
        meta_customer_id = str(metadata.get("customer_id") or "").strip()
        if expected_customer_id is not None and meta_customer_id and meta_customer_id != str(expected_customer_id):
            raise ValueError("Online payment customer does not match this order.")

    provider_payment_id = str(inv.get("payment_id") or inv.get("id") or invoice_id)
    return True, inv, provider_payment_id, payment_stage, verified_decimal


async def _apply_verified_payment_to_record(
    db: Prisma,
    entity_type: str,
    record: Any,
    ref_id: str,
    mode: str,
    provider_payment_id: str | None,
    payment_stage: str,
    verified_decimal: Decimal,
    event_type: str | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    if entity_type == "booking":
        cur_menu = dict(record.menu) if isinstance(getattr(record, "menu", None), dict) else {}
        known_dep_refs = {
            str(cur_menu.get("depositPaymentRef") or "").strip(),
            str(cur_menu.get("depositSessionId") or "").strip(),
        } - {""}
        if payment_stage != "deposit" and ref_id in known_dep_refs:
            eff_total = Decimal(str(record.confirmedPrice if record.confirmedPrice is not None else (record.total or 0)))
            dep_now = _booking_payment_breakdown(record)["deposit_paid"]
            rem = max(Decimal("0.00"), (eff_total - dep_now).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            return {
                "paid": True,
                "paymentStatus": "partial_paid",
                "paymentStage": "deposit",
                "depositPaid": float(dep_now),
                "remainingBalance": float(rem),
            }
        cur_menu.pop("pendingPaymentStage", None)
        if payment_stage == "deposit":
            cur_st_lc = str(record.paymentStatus or "").strip().lower()
            if cur_st_lc == "paid":
                return {"paid": True, "paymentStatus": "paid", "paymentStage": "full", "remainingBalance": 0.0}
            was_already_partial = cur_st_lc in {"partial_paid", "paid"}
            new_deposit = max(Decimal(str(getattr(record, "deposit", 0) or 0)), verified_decimal).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            cur_menu["depositPaid"] = str(new_deposit)
            cur_menu["depositPaidAt"] = cur_menu.get("depositPaidAt") or now_iso
            cur_menu["depositPaymentRef"] = ref_id
            if cur_menu.get("lastCheckoutSessionId"):
                cur_menu["depositSessionId"] = cur_menu["lastCheckoutSessionId"]
            updated_dep = await db.cateringbooking.update_many(
                where={
                    "id": record.id,
                    "paymentStatus": {"not": "paid"},
                    "status": {"not": "cancelled"},
                },
                data={
                    "deposit": new_deposit,
                    "paymentStatus": "partial_paid",
                    "menu": Json(cur_menu),
                },
            )
            if updated_dep == 0:
                return {"paid": True, "paymentStatus": "paid", "paymentStage": "full", "remainingBalance": 0.0}
            if not was_already_partial:
                await _create_payment_notification(
                    db,
                    branch_id=getattr(record, "branchId", None),
                    title="50% Downpayment Received",
                    message=f"50% downpayment (₱{new_deposit:,.2f}) received for package booking {record.bookingNumber or record.id} ({record.clientName or 'Customer'}).",
                )
            eff_total = Decimal(str(record.confirmedPrice if record.confirmedPrice is not None else (record.total or 0)))
            rem = max(Decimal("0.00"), (eff_total - new_deposit).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            return {
                "paid": True,
                "paymentStatus": "partial_paid",
                "paymentStage": "deposit",
                "depositPaid": float(new_deposit),
                "remainingBalance": float(rem),
            }

        cur_menu["balancePaid"] = str(verified_decimal)
        cur_menu["balancePaidAt"] = now_iso
        cur_menu["balancePaymentRef"] = ref_id
        updated_count = await db.cateringbooking.update_many(
            where={
                "id": record.id,
                "paymentStatus": {"not": "paid"},
                "status": {"not": "cancelled"},
            },
            data={
                "paymentStatus": "paid",
                "menu": Json(cur_menu),
                "status": "confirmed" if str(record.status or "").strip().lower() == "pending" else record.status,
                "bookingStatus": "Confirmed" if str(record.bookingStatus or "").strip().lower() in {"", "booking requested", "pending"} else record.bookingStatus,
            },
        )
        if updated_count > 0:
            await _create_payment_notification(
                db,
                branch_id=getattr(record, "branchId", None),
                title="Booking Payment Completed",
                message=f"Full payment completed for package booking {record.bookingNumber or record.id} ({record.clientName or 'Customer'}).",
            )
        return {"paid": True, "paymentStatus": "paid", "paymentStage": payment_stage, "remainingBalance": 0.0}

    cur_ret = dict(record.retouches) if isinstance(getattr(record, "retouches", None), dict) else {}
    known_ord_dep_refs = {
        str(cur_ret.get("depositPaymentRef") or "").strip(),
        str(cur_ret.get("depositSessionId") or "").strip(),
    } - {""}
    if payment_stage != "deposit" and ref_id in known_ord_dep_refs:
        dep_now = _order_payment_breakdown(record)["deposit_paid"]
        rem = max(Decimal("0.00"), (Decimal(str(record.totalAmount or 0)) - dep_now).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        return {
            "paid": True,
            "paymentStatus": "partial_paid",
            "paymentStage": "deposit",
            "depositPaid": float(dep_now),
            "remainingBalance": float(rem),
        }
    cur_ret.pop("pendingPaymentStage", None)
    attempt_create: dict[str, Any] = {
        "order": {"connect": {"id": record.id}},
        "environment": mode,
        "paymentIntentId": ref_id,
        "providerPaymentId": provider_payment_id,
        "status": "succeeded",
        "amount": verified_decimal,
        "currency": "PHP",
        "paymentMethod": record.paymentMethod,
    }
    attempt_update: dict[str, Any] = {
        "environment": mode,
        "providerPaymentId": provider_payment_id,
        "status": "succeeded",
        "amount": verified_decimal,
    }
    if event_type:
        attempt_create["lastEventType"] = event_type
        attempt_update["lastEventType"] = event_type

    if payment_stage == "deposit":
        cur_st_lc = str(record.paymentStatus or "").strip().lower()
        if cur_st_lc in {"paid", "completed"}:
            return {"paid": True, "paymentStatus": "paid", "paymentStage": "full", "remainingBalance": 0.0}
        was_already_partial = cur_st_lc in {"partial_paid", "paid", "completed"}
        prev_dep = Decimal(str(cur_ret.get("depositPaid") or 0))
        new_deposit = max(prev_dep, verified_decimal).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        cur_ret["depositPaid"] = str(new_deposit)
        cur_ret["depositPaidAt"] = cur_ret.get("depositPaidAt") or now_iso
        cur_ret["depositPaymentRef"] = ref_id
        if cur_ret.get("lastCheckoutSessionId"):
            cur_ret["depositSessionId"] = cur_ret["lastCheckoutSessionId"]
        updated_dep = await db.order.update_many(
            where={
                "id": record.id,
                "paymentStatus": {"notIn": ["paid", "completed"]},
                "status": {"not": "cancelled"},
            },
            data={
                "paymentStatus": "partial_paid",
                "retouches": Json(cur_ret),
            },
        )
        await db.paymentattempt.upsert(
            where={"paymentIntentId": ref_id},
            data={"create": attempt_create, "update": attempt_update},
        )
        if updated_dep == 0:
            return {"paid": True, "paymentStatus": "paid", "paymentStage": "full", "remainingBalance": 0.0}
        if not was_already_partial:
            await _create_payment_notification(
                db,
                branch_id=getattr(record, "branchId", None),
                title="50% Downpayment Received",
                message=f"50% downpayment (₱{new_deposit:,.2f}) received for order {record.orderNumber or record.id}.",
            )
        rem = max(Decimal("0.00"), (Decimal(str(record.totalAmount or 0)) - new_deposit).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        return {
            "paid": True,
            "paymentStatus": "partial_paid",
            "paymentStage": "deposit",
            "depositPaid": float(new_deposit),
            "remainingBalance": float(rem),
        }

    was_already_paid = str(record.paymentStatus or "").strip().lower() in {"paid", "completed"}
    cur_ret["balancePaid"] = str(verified_decimal)
    cur_ret["balancePaidAt"] = now_iso
    cur_ret["balancePaymentRef"] = ref_id
    await db.order.update(
        where={"id": record.id},
        data={"retouches": Json(cur_ret)},
    )
    await _mark_order_paid(db, record, record.customerId)
    await db.paymentattempt.upsert(
        where={"paymentIntentId": ref_id},
        data={"create": attempt_create, "update": attempt_update},
    )
    if not was_already_paid:
        await _create_payment_notification(
            db,
            branch_id=getattr(record, "branchId", None),
            title="Order Payment Completed",
            message=f"Full payment completed for order {record.orderNumber or record.id}.",
        )
    return {"paid": True, "paymentStatus": "paid", "paymentStage": payment_stage, "remainingBalance": 0.0}


async def _handle_payment_webhook(
    event: dict[str, Any],
    mode: str,
) -> dict[str, Any]:
    event_data = event.get("data")
    event_attributes = (
        event_data.get("attributes") if isinstance(event_data, dict) else None
    )
    event_type = (
        event_attributes.get("type")
        if isinstance(event_attributes, dict)
        else None
    )
    if event_type not in {"payment.paid", "payment.failed", "checkout_session.payment.paid"}:
        return {"received": True, "processed": False}

    payment_intent_id = _payment_intent_id_from_event(event)
    checkout_session_id = None
    if event_type == "checkout_session.payment.paid":
        evt_obj = event_attributes.get("data") if isinstance(event_attributes, dict) else None
        if isinstance(evt_obj, dict):
            checkout_session_id = evt_obj.get("id")
            cs_attrs = evt_obj.get("attributes") if isinstance(evt_obj.get("attributes"), dict) else {}
            pi_obj = cs_attrs.get("payment_intent") if isinstance(cs_attrs.get("payment_intent"), dict) else {}
            if not payment_intent_id and isinstance(pi_obj.get("id"), str):
                payment_intent_id = pi_obj.get("id")
    lookup_ids = [x for x in (payment_intent_id, checkout_session_id) if isinstance(x, str) and re.fullmatch(r"[A-Za-z0-9_-]+", x)]
    if not lookup_ids:
        raise ValueError("Webhook event is missing a valid payment intent or checkout session ID")

    if _is_duplicate_webhook_event(event):
        return {"received": True, "processed": False, "reason": "Duplicate webhook event"}

    async def handle_with_client(db: Prisma):
        order = await db.order.find_first(
            where={"paymentIntentId": {"in": lookup_ids}}
        )
        booking = None
        if order is None:
            booking = await db.cateringbooking.find_first(
                where={"paymentIntentId": {"in": lookup_ids}}
            )
        if order is None and booking is None:
            prior_attempt = await db.paymentattempt.find_first(
                where={"paymentIntentId": {"in": lookup_ids}}
            )
            if prior_attempt is not None:
                order = await db.order.find_unique(where={"id": prior_attempt.orderId})
        if order is None and booking is None:
            evt_meta = (
                ((event.get("data") or {}).get("attributes") or {}).get("data", {}).get("attributes", {}).get("metadata")
                if isinstance(event.get("data"), dict)
                else None
            )
            if isinstance(evt_meta, dict):
                m_type = str(evt_meta.get("entity_type") or "").strip().lower()
                m_id = str(evt_meta.get("entity_id") or evt_meta.get("order_id") or "").strip()
                if m_type == "booking" and m_id:
                    booking = await db.cateringbooking.find_unique(where={"id": m_id})
                elif m_id.isdecimal():
                    order = await db.order.find_unique(where={"id": int(m_id)})
        if order is None and booking is None:
            return {"received": True, "processed": False, "reason": "No matching order or booking"}

        if booking is not None:
            if booking.paymentEnvironment and booking.paymentEnvironment != mode:
                raise ValueError("Webhook environment does not match the stored booking payment")
            if str(booking.status or "").strip().lower() == "cancelled":
                return {"received": True, "processed": False, "reason": "Booking is cancelled"}
            if event_type in {"payment.paid", "checkout_session.payment.paid"}:
                verify_ref = booking.paymentIntentId or lookup_ids[0]
                is_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_paymongo_ref(
                    verify_ref,
                    "booking",
                    booking,
                    booking.customerId,
                    mode,
                    _paymongo_headers(mode),
                )
                if not is_paid:
                    raise RuntimeError("PayMongo webhook reported paid but API verification did not confirm payment")
                await _apply_verified_payment_to_record(
                    db, "booking", booking, verify_ref, mode, provider_payment_id, pay_stage, verified_dec, event_type=event_type
                )
            elif event_type == "payment.failed":
                await db.cateringbooking.update_many(
                    where={
                        "id": booking.id,
                        "paymentStatus": {"in": ["pending", "unpaid"]},
                        "status": {"not": "cancelled"},
                    },
                    data={"paymentStatus": "failed"},
                )
            _mark_webhook_event_seen(event)
            return {
                "received": True,
                "processed": True,
                "booking_id": booking.id,
                "event_type": event_type,
            }

        if order.paymentEnvironment and order.paymentEnvironment != mode:
            raise ValueError("Webhook environment does not match the stored payment")
        if str(order.status or "").strip().lower() == "cancelled":
            return {"received": True, "processed": False, "reason": "Order is cancelled"}

        verify_intent_id = order.paymentIntentId or payment_intent_id or checkout_session_id
        if event_type in {"payment.paid", "checkout_session.payment.paid"}:
            if not verify_intent_id:
                raise ValueError("Order webhook is missing a verifiable PayMongo reference")
            is_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_paymongo_ref(
                verify_intent_id,
                "order",
                order,
                order.customerId,
                mode,
                _paymongo_headers(mode),
            )
            if not is_paid:
                raise RuntimeError("PayMongo webhook reported paid but API verification did not confirm payment")
            await _apply_verified_payment_to_record(
                db, "order", order, verify_intent_id, mode, provider_payment_id, pay_stage, verified_dec, event_type=event_type
            )
        elif event_type == "payment.failed":
            await db.order.update_many(
                where={
                    "id": order.id,
                    "paymentStatus": {"in": ["pending", "unpaid"]},
                    "status": {"not": "cancelled"},
                },
                data={"paymentStatus": "failed"},
            )
        _mark_webhook_event_seen(event)
        return {
            "received": True,
            "processed": True,
            "order_id": order.id,
            "event_type": event_type,
        }

    return await handle_with_client(await _get_payment_db_client())


def _verify_webhook_signature(raw_body: bytes, mode: str) -> bool:
    webhook_secret = os.getenv(_mode_setting(mode, "WEBHOOK_SECRET"))
    if not webhook_secret:
        raise RuntimeError(
            f"{_mode_setting(mode, 'WEBHOOK_SECRET')} must be configured"
        )
    signature_parts = {}
    for part in request.headers.get("X-Paymongo-Signature", "").split(","):
        key, separator, value = part.strip().partition("=")
        if separator:
            signature_parts[key] = value
    timestamp = signature_parts.get("t")
    signature = signature_parts.get("te" if mode == "test" else "li")
    if not timestamp or not signature or not timestamp.isdecimal():
        return False
    if abs(time.time() - int(timestamp)) > 300:
        return False
    expected_signature = hmac.new(
        webhook_secret.encode("utf-8"),
        timestamp.encode("ascii") + b"." + raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(signature, expected_signature)


@payment_webhook.route("/webhooks/paymongo", methods=["POST"])
def paymongo_webhook():
    try:
        mode = _payment_mode()
    except RuntimeError as error:
        current_app.logger.error("PayMongo webhook mode error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    return _receive_paymongo_webhook(mode)


@payment_webhook.route("/webhooks/paymongo/<mode>", methods=["POST"])
def paymongo_webhook_for_mode(mode: str):
    if mode not in {"test", "live"}:
        return jsonify({"error": "Payment environment must be test or live"}), 404
    try:
        active_mode = _payment_mode()
    except RuntimeError as error:
        current_app.logger.error("PayMongo webhook mode error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    if mode != active_mode:
        return jsonify({"error": "Webhook mode does not match active payment environment"}), 404
    return _receive_paymongo_webhook(mode)


def _receive_paymongo_webhook(mode: str):
    raw_body = request.get_data(cache=False)
    try:
        signature_valid = _verify_webhook_signature(raw_body, mode)
    except RuntimeError as error:
        current_app.logger.error("PayMongo webhook secret configuration error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    if not signature_valid:
        return jsonify({"error": "Invalid webhook signature"}), 401

    try:
        event = json.loads(raw_body)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return jsonify({"error": "Invalid JSON payload"}), 400
    if not isinstance(event, dict):
        return jsonify({"error": "Invalid webhook event"}), 400

    try:
        result = _run_shared_db(lambda _client: _handle_payment_webhook(event, mode))
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except requests.RequestException:
        current_app.logger.exception("Could not verify PayMongo webhook payment")
        return jsonify({"error": "Could not verify payment with PayMongo"}), 502
    except Exception:
        current_app.logger.exception("Could not persist PayMongo webhook payment")
        return jsonify({"error": "Could not record PayMongo payment"}), 500

    return jsonify(result), 200


async def _handle_xendit_webhook(
    event: dict[str, Any],
    mode: str,
) -> dict[str, Any]:
    invoice_id = str(event.get("id") or "").strip()
    inv_status = str(event.get("status") or "").strip().upper()
    if not invoice_id or not re.fullmatch(r"[A-Za-z0-9_-]+", invoice_id):
        raise ValueError("Xendit webhook is missing a valid invoice ID")
    if inv_status not in {"PAID", "SETTLED", "EXPIRED"}:
        return {"received": True, "processed": False}

    dedup_key = f"xnd:{invoice_id}:{inv_status}"
    if _is_duplicate_webhook_event({"data": {"id": dedup_key}}):
        return {"received": True, "processed": False, "reason": "Duplicate webhook event"}

    lookup_ids = [f"xnd_{invoice_id}", invoice_id]

    async def handle_with_client(db: Prisma):
        order = await db.order.find_first(where={"paymentIntentId": {"in": lookup_ids}})
        booking = None
        if order is None:
            booking = await db.cateringbooking.find_first(where={"paymentIntentId": {"in": lookup_ids}})
        if order is None and booking is None:
            prior_attempt = await db.paymentattempt.find_first(
                where={"paymentIntentId": {"in": lookup_ids}}
            )
            if prior_attempt is not None:
                order = await db.order.find_unique(where={"id": prior_attempt.orderId})
        if order is None and booking is None:
            ext_id = str(event.get("external_id") or "").strip()
            ext_match = re.match(r"^(order|booking)-([^-]+)-", ext_id)
            if ext_match:
                m_type, m_id = ext_match.group(1), ext_match.group(2)
                if m_type == "booking" and m_id:
                    booking = await db.cateringbooking.find_unique(where={"id": m_id})
                elif m_type == "order" and m_id.isdecimal():
                    order = await db.order.find_unique(where={"id": int(m_id)})
        if order is None and booking is None:
            return {"received": True, "processed": False, "reason": "No matching order or booking"}

        if booking is not None:
            if booking.paymentEnvironment and booking.paymentEnvironment != mode:
                raise ValueError("Webhook environment does not match the stored booking payment")
            if str(booking.status or "").strip().lower() == "cancelled":
                return {"received": True, "processed": False, "reason": "Booking is cancelled"}
            if inv_status in {"PAID", "SETTLED"}:
                verify_ref = booking.paymentIntentId or f"xnd_{invoice_id}"
                is_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_xendit_ref(
                    verify_ref, "booking", booking, booking.customerId, mode, _xendit_headers(mode)
                )
                if not is_paid:
                    raise RuntimeError("Xendit webhook reported paid but API verification did not confirm payment")
                await _apply_verified_payment_to_record(
                    db, "booking", booking, verify_ref, mode, provider_payment_id, pay_stage, verified_dec, event_type=f"xendit.invoice.{inv_status.lower()}"
                )
            elif inv_status == "EXPIRED":
                await db.cateringbooking.update_many(
                    where={
                        "id": booking.id,
                        "paymentStatus": {"in": ["pending", "unpaid"]},
                        "status": {"not": "cancelled"},
                    },
                    data={"paymentStatus": "failed"},
                )
            _mark_webhook_event_seen({"data": {"id": dedup_key}})
            return {"received": True, "processed": True, "booking_id": booking.id, "provider": "xendit", "status": inv_status}

        if order.paymentEnvironment and order.paymentEnvironment != mode:
            raise ValueError("Webhook environment does not match the stored payment")
        if str(order.status or "").strip().lower() == "cancelled":
            return {"received": True, "processed": False, "reason": "Order is cancelled"}
        if inv_status in {"PAID", "SETTLED"}:
            verify_ref = order.paymentIntentId or f"xnd_{invoice_id}"
            is_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_xendit_ref(
                verify_ref, "order", order, order.customerId, mode, _xendit_headers(mode)
            )
            if not is_paid:
                raise RuntimeError("Xendit webhook reported paid but API verification did not confirm payment")
            await _apply_verified_payment_to_record(
                db, "order", order, verify_ref, mode, provider_payment_id, pay_stage, verified_dec, event_type=f"xendit.invoice.{inv_status.lower()}"
            )
        elif inv_status == "EXPIRED":
            await db.order.update_many(
                where={
                    "id": order.id,
                    "paymentStatus": {"in": ["pending", "unpaid"]},
                    "status": {"not": "cancelled"},
                },
                data={"paymentStatus": "failed"},
            )
        _mark_webhook_event_seen({"data": {"id": dedup_key}})
        return {"received": True, "processed": True, "order_id": order.id, "provider": "xendit", "status": inv_status}

    return await handle_with_client(await _get_payment_db_client())


def _receive_xendit_webhook(mode: str):
    try:
        expected_token = _xendit_webhook_token(mode)
    except RuntimeError as error:
        current_app.logger.error("Xendit webhook token configuration error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    provided_token = request.headers.get("X-CALLBACK-TOKEN", "").strip()
    if not provided_token or not hmac.compare_digest(provided_token, expected_token):
        return jsonify({"error": "Invalid webhook signature"}), 401

    event = request.get_json(silent=True)
    if not isinstance(event, dict):
        return jsonify({"error": "Invalid JSON payload"}), 400

    try:
        result = _run_shared_db(lambda _client: _handle_xendit_webhook(event, mode))
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except requests.RequestException:
        current_app.logger.exception("Could not verify Xendit webhook payment")
        return jsonify({"error": "Could not verify payment with Xendit"}), 502
    except Exception:
        current_app.logger.exception("Could not persist Xendit webhook payment")
        return jsonify({"error": "Could not record Xendit payment"}), 500

    return jsonify(result), 200


@payment_webhook.route("/webhooks/xendit", methods=["POST"])
def xendit_webhook():
    try:
        mode = _xendit_mode()
    except RuntimeError as error:
        current_app.logger.error("Xendit webhook mode error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    return _receive_xendit_webhook(mode)


@payment_webhook.route("/webhooks/xendit/<mode>", methods=["POST"])
def xendit_webhook_for_mode(mode: str):
    if mode not in {"test", "live"}:
        return jsonify({"error": "Payment environment must be test or live"}), 404
    try:
        active_mode = _xendit_mode()
    except RuntimeError as error:
        current_app.logger.error("Xendit webhook mode error: %s", error)
        return jsonify({"error": "Payment webhook is not configured"}), 500
    if mode != active_mode:
        return jsonify({"error": "Webhook mode does not match active payment environment"}), 404
    return _receive_xendit_webhook(mode)


def _customer_identity(write: bool = False):
    identity = session.get("identity")
    if not isinstance(identity, dict) or identity.get("role") != "customer" or identity.get("id") is None:
        return None, (jsonify({"error": "Customer authentication required"}), 401)
    if write:
        expected = session.get("csrf_token")
        provided = request.headers.get("X-CSRF-Token")
        if (
            not isinstance(expected, str)
            or not isinstance(provided, str)
            or not hmac.compare_digest(expected, provided)
        ):
            return None, (jsonify({"error": "Invalid CSRF token"}), 403)
    try:
        async def _check_customer_active(db: Prisma):
            return await db.customer.find_unique(where={"id": int(identity["id"])})
        customer = _run_shared_db(_check_customer_active)
    except Exception:
        current_app.logger.exception("Could not verify customer account status")
        return None, (jsonify({"error": "Service temporarily unavailable"}), 503)
    if customer is None or not getattr(customer, "isActive", True) or getattr(customer, "isBlocked", False):
        session.clear()
        return None, (jsonify({"error": "Account is inactive or suspended"}), 403)
    return identity, None


@payment_webhook.get("/api/v1/customer/payment-config")
def customer_payment_config():
    _, error = _customer_identity()
    if error:
        return error
    xendit_ready = False
    xendit_env = None
    try:
        xendit_env = _xendit_mode()
        _xendit_secret_key(xendit_env)
        xendit_ready = True
    except RuntimeError:
        xendit_ready = False

    paymongo_ready = False
    paymongo_env = None
    paymongo_pk = None
    try:
        paymongo_env = _payment_mode()
        paymongo_pk = _payment_public_key(paymongo_env)
        _paymongo_headers(paymongo_env)
        paymongo_ready = True
    except RuntimeError:
        paymongo_ready = False

    if not xendit_ready and not paymongo_ready:
        return jsonify({"error": BOTH_GATEWAYS_UNAVAILABLE_MSG}), 503
    return jsonify({
        "environment": xendit_env if xendit_ready else paymongo_env,
        "primaryProvider": "xendit" if xendit_ready else "paymongo",
        "fallbackProvider": "paymongo" if (xendit_ready and paymongo_ready) else None,
        "providers": {
            "xendit": xendit_ready,
            "paymongo": paymongo_ready,
        },
        **({"publicKey": paymongo_pk} if paymongo_pk else {}),
    })


def _paymongo_method_types_for(label: str) -> list[str]:
    norm = str(label or "").strip().lower()
    if "gcash" in norm:
        return ["gcash", "qrph", "paymaya", "card"]
    if "maya" in norm:
        return ["paymaya", "gcash", "qrph", "card"]
    if "qrph" in norm or "qr" in norm or "gotyme" in norm or "tonik" in norm or "maribank" in norm:
        return ["qrph", "gcash", "paymaya", "card"]
    if "bpi" in norm or "bank" in norm:
        return ["dob", "qrph", "gcash", "card"]
    if "card" in norm or "credit" in norm or "debit" in norm:
        return ["card", "gcash", "paymaya"]
    return ["gcash", "paymaya", "qrph", "card"]


@payment_webhook.post("/api/v1/customer/paymongo/checkout")
@payment_webhook.post("/api/v1/customer/payment/checkout")
def customer_paymongo_checkout():
    identity, error = _customer_identity(write=True)
    if error:
        return error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "A JSON object is required"}), 400

    entity_type = str(data.get("entityType") or "order").strip().lower()
    if entity_type not in {"order", "booking"}:
        return jsonify({"error": "entityType must be order or booking"}), 400
    entity_id = data.get("entityId")
    if entity_id is None or str(entity_id).strip() == "":
        return jsonify({"error": "entityId is required"}), 400
    if entity_type == "order":
        try:
            entity_id = int(entity_id)
        except (TypeError, ValueError):
            return jsonify({"error": "entityId must be a valid order ID"}), 400
    else:
        entity_id = str(entity_id).strip()
    payment_method = str(data.get("paymentMethod") or "").strip()[:64]
    if not payment_method:
        return jsonify({"error": "Please choose a payment method"}), 400
    requested_stage = str(data.get("paymentStage") or "").strip().lower()
    if requested_stage and requested_stage not in {"deposit", "balance", "full"}:
        return jsonify({"error": "paymentStage must be deposit, balance, or full"}), 400
    return_url = str(data.get("returnUrl") or "").strip()
    if return_url and not _is_allowed_return_url(return_url):
        return jsonify({"error": "returnUrl must use this site's origin"}), 400

    # Cash on pickup / delivery does not go through PayMongo online checkout.
    if re.search(r"\bcash\b", payment_method, re.IGNORECASE):
        async def record_cash(db: Prisma):
            if entity_type == "booking":
                booking = await db.cateringbooking.find_first(
                    where={
                        "id": str(entity_id),
                        "customerId": identity["id"],
                    }
                )
                if booking is None:
                    raise ValueError("Booking not found")
                stage, _, _ = _resolve_payment_stage_and_amount("booking", booking, requested_stage)
                if stage == "paid":
                    return {"alreadyPaid": True, "paymentStatus": "paid"}
                if stage == "deposit":
                    raise ValueError("The 50% downpayment must be settled through secure online payment.")
                cur_status = str(booking.paymentStatus or "").strip().lower()
                next_status = "partial_paid" if cur_status == "partial_paid" else "pending"
                cur_menu = dict(booking.menu) if isinstance(getattr(booking, "menu", None), dict) else {}
                cur_menu["balancePaymentMethod"] = payment_method
                await db.cateringbooking.update(
                    where={"id": booking.id},
                    data={"paymentMethod": payment_method, "paymentStatus": next_status, "menu": Json(cur_menu)},
                )
                return {"cashSelected": True, "paymentMethod": payment_method, "paymentStatus": next_status}
            if not str(entity_id).isdecimal():
                raise ValueError("Invalid order ID")
            order = await db.order.find_first(
                where={"id": int(entity_id), "customerId": identity["id"]}
            )
            if order is None:
                raise ValueError("Order not found")
            stage, _, _ = _resolve_payment_stage_and_amount("order", order, requested_stage)
            if stage == "paid":
                return {"alreadyPaid": True, "paymentStatus": str(order.paymentStatus)}
            if stage == "deposit":
                raise ValueError("The 50% downpayment must be settled through secure online payment.")
            cur_status = str(order.paymentStatus or "").strip().lower()
            next_status = "partial_paid" if cur_status == "partial_paid" else "pending"
            cur_ret = dict(order.retouches) if isinstance(getattr(order, "retouches", None), dict) else {}
            cur_ret["balancePaymentMethod"] = payment_method
            await db.order.update(
                where={"id": order.id},
                data={"paymentMethod": payment_method, "paymentStatus": next_status, "retouches": Json(cur_ret)},
            )
            return {"cashSelected": True, "paymentMethod": payment_method, "paymentStatus": next_status}

        try:
            res = _run_shared_db(record_cash)
            return jsonify(res), 200
        except ValueError as err:
            return jsonify({"error": str(err)}), 400
        except Exception:
            current_app.logger.exception("Could not record cash payment method")
            return jsonify({"error": "Could not update payment method"}), 500

    async def create_checkout(db: Prisma):
        if entity_type == "booking":
            booking = await db.cateringbooking.find_first(
                where={
                    "id": str(entity_id),
                    "customerId": identity["id"],
                }
            )
            if booking is None:
                raise ValueError("Booking not found")
            payment_stage, amount_dec, amount_centavos = _resolve_payment_stage_and_amount("booking", booking, requested_stage)
            if payment_stage == "paid":
                return {"alreadyPaid": True}
            stage_label = (
                "50% Downpayment (excl. delivery fee)"
                if payment_stage == "deposit"
                else ("Remaining Balance" if payment_stage == "balance" else "Full Payment")
            )
            item_name = f"{stage_label} — Angeliz Cakes Booking {booking.bookingNumber or booking.id}"
            description = f"{stage_label} for booking {booking.bookingNumber or booking.id}"
            billing_name = booking.clientName or "Customer"
            billing_email = booking.email or identity.get("email") or ""
            billing_phone = booking.phone or ""
            meta_id = str(booking.id)
            record_ref = booking
        else:
            if not str(entity_id).isdecimal():
                raise ValueError("Invalid order ID")
            order = await db.order.find_first(
                where={"id": int(entity_id), "customerId": identity["id"]},
                include={"customer": True},
            )
            if order is None:
                raise ValueError("Order not found")
            payment_stage, amount_dec, amount_centavos = _resolve_payment_stage_and_amount("order", order, requested_stage)
            if payment_stage == "paid":
                return {"alreadyPaid": True}
            stage_label = (
                "50% Downpayment (excl. delivery fee)"
                if payment_stage == "deposit"
                else ("Remaining Balance" if payment_stage == "balance" else "Full Payment")
            )
            item_name = f"{stage_label} — Angeliz Cakes Order {order.orderNumber or order.id}"
            description = f"{stage_label} for order {order.orderNumber or order.id}"
            billing_name = (order.customer.name if order.customer else None) or "Customer"
            billing_email = (order.customer.email if order.customer else None) or identity.get("email") or ""
            billing_phone = (order.customer.phone if order.customer else None) or ""
            meta_id = str(order.id)
            record_ref = order

        if amount_centavos < 2000:
            raise ValueError("Online payment requires a minimum amount of ₱20.00")

        base_return = return_url or f"{request.url_root.rstrip('/')}/store-front/"
        sep = "&" if "?" in base_return else "?"

        async def _try_xendit() -> dict[str, Any]:
            x_mode = _xendit_mode()
            x_headers = _xendit_headers(x_mode)
            x_success = f"{base_return}{sep}paymongo=success&provider=xendit&entityType={entity_type}&entityId={meta_id}&stage={payment_stage}#profile"
            x_cancel = f"{base_return}{sep}paymongo=cancelled&provider=xendit&entityType={entity_type}&entityId={meta_id}&stage={payment_stage}#profile"
            ext_id = f"{entity_type}-{meta_id}-{payment_stage}-{secrets.token_hex(4)}"
            x_methods = _xendit_method_types_for(payment_method)
            x_customer: dict[str, Any] = {"given_names": billing_name}
            if billing_email:
                x_customer["email"] = billing_email
            if billing_phone:
                x_customer["mobile_number"] = billing_phone

            def _build_xendit_payload(methods: list[str] | None) -> dict[str, Any]:
                body_out: dict[str, Any] = {
                    "external_id": ext_id,
                    "amount": float(amount_dec),
                    "currency": "PHP",
                    "description": description,
                    "customer": x_customer,
                    "success_redirect_url": x_success,
                    "failure_redirect_url": x_cancel,
                    "items": [
                        {
                            "name": item_name[:255],
                            "quantity": 1,
                            "price": float(amount_dec),
                        }
                    ],
                    "metadata": {
                        "entity_type": entity_type,
                        "entity_id": meta_id,
                        **({"order_id": meta_id} if entity_type == "order" else {}),
                        "customer_id": str(identity["id"]),
                        "payment_mode": x_mode,
                        "payment_stage": payment_stage,
                    },
                }
                if billing_email:
                    body_out["payer_email"] = billing_email
                if methods:
                    body_out["payment_methods"] = methods
                return body_out

            x_resp = await asyncio.to_thread(
                requests.post,
                XENDIT_INVOICES_URL,
                headers=x_headers,
                json=_build_xendit_payload(x_methods),
                timeout=20,
            )
            if x_resp.status_code == 400:
                x_resp = await asyncio.to_thread(
                    requests.post,
                    XENDIT_INVOICES_URL,
                    headers=x_headers,
                    json=_build_xendit_payload(None),
                    timeout=20,
                )
            if x_resp.status_code >= 400:
                current_app.logger.warning("Xendit invoice creation error %s: %s", x_resp.status_code, x_resp.text[:400])
                x_resp.raise_for_status()
            x_body = x_resp.json() if x_resp.content else {}
            inv_id = str(x_body.get("id") or "").strip() if isinstance(x_body, dict) else ""
            inv_url = str(x_body.get("invoice_url") or "").strip() if isinstance(x_body, dict) else ""
            if not inv_id or not inv_url:
                raise RuntimeError("Xendit did not return a valid invoice URL")
            return {
                "provider": "xendit",
                "mode": x_mode,
                "checkout_url": inv_url,
                "session_id": inv_id,
                "stored_ref_id": f"xnd_{inv_id}",
            }

        async def _try_paymongo() -> dict[str, Any]:
            pm_mode = _payment_mode()
            pm_headers = _paymongo_headers(pm_mode)
            pm_success = f"{base_return}{sep}paymongo=success&provider=paymongo&entityType={entity_type}&entityId={meta_id}&stage={payment_stage}#profile"
            pm_cancel = f"{base_return}{sep}paymongo=cancelled&provider=paymongo&entityType={entity_type}&entityId={meta_id}&stage={payment_stage}#profile"
            method_types = _paymongo_method_types_for(payment_method)
            billing = {"name": billing_name, "email": billing_email}
            if billing_phone:
                billing["phone"] = billing_phone

            def _build_payload(methods: list[str]) -> dict[str, Any]:
                return {
                    "data": {
                        "attributes": {
                            "billing": billing,
                            "send_email_receipt": True,
                            "show_description": True,
                            "show_line_items": True,
                            "description": description,
                            "line_items": [
                                {
                                    "currency": "PHP",
                                    "amount": amount_centavos,
                                    "name": item_name,
                                    "quantity": 1,
                                }
                            ],
                            "payment_method_types": methods,
                            "success_url": pm_success,
                            "cancel_url": pm_cancel,
                            "metadata": {
                                "entity_type": entity_type,
                                "entity_id": meta_id,
                                **({"order_id": meta_id} if entity_type == "order" else {}),
                                "customer_id": str(identity["id"]),
                                "payment_mode": pm_mode,
                                "payment_stage": payment_stage,
                            },
                        }
                    }
                }

            response = await asyncio.to_thread(
                requests.post,
                PAYMONGO_CHECKOUT_SESSIONS_URL,
                headers=pm_headers,
                json=_build_payload(method_types),
                timeout=20,
            )
            if response.status_code == 400 and method_types != ["gcash", "paymaya", "card"]:
                response = await asyncio.to_thread(
                    requests.post,
                    PAYMONGO_CHECKOUT_SESSIONS_URL,
                    headers=pm_headers,
                    json=_build_payload(["gcash", "paymaya", "card"]),
                    timeout=20,
                )
            if response.status_code >= 400:
                current_app.logger.warning("PayMongo checkout session error %s: %s", response.status_code, response.text[:400])
                response.raise_for_status()

            body = response.json()
            cs_data = body.get("data") if isinstance(body, dict) else None
            cs_attrs = cs_data.get("attributes") if isinstance(cs_data, dict) else None
            checkout_url = cs_attrs.get("checkout_url") if isinstance(cs_attrs, dict) else None
            session_id = cs_data.get("id") if isinstance(cs_data, dict) else None
            pi_obj = cs_attrs.get("payment_intent") if isinstance(cs_attrs, dict) and isinstance(cs_attrs.get("payment_intent"), dict) else {}
            stored_ref_id = pi_obj.get("id") or session_id
            if not checkout_url or not stored_ref_id:
                raise RuntimeError("PayMongo did not return a valid checkout URL")
            return {
                "provider": "paymongo",
                "mode": pm_mode,
                "checkout_url": checkout_url,
                "session_id": session_id,
                "stored_ref_id": stored_ref_id,
            }

        gateway_result: dict[str, Any] | None = None
        fallback_used = False
        xendit_err: Exception | None = None
        paymongo_err: Exception | None = None

        try:
            gateway_result = await _try_xendit()
        except Exception as err:
            xendit_err = err
            current_app.logger.warning(
                "Primary payment gateway (Xendit) failed for %s %s (%s); falling back to PayMongo.",
                entity_type,
                meta_id,
                err,
            )

        if gateway_result is None:
            try:
                gateway_result = await _try_paymongo()
                fallback_used = True
            except Exception as err:
                paymongo_err = err
                current_app.logger.error(
                    "Both payment gateways failed for %s %s — Xendit: %s | PayMongo: %s",
                    entity_type,
                    meta_id,
                    xendit_err,
                    paymongo_err,
                )
                raise RuntimeError(BOTH_GATEWAYS_UNAVAILABLE_MSG) from err

        provider_name = gateway_result["provider"]
        mode = gateway_result["mode"]
        checkout_url = gateway_result["checkout_url"]
        session_id = gateway_result["session_id"]
        stored_ref_id = gateway_result["stored_ref_id"]

        cur_pay_status = str(getattr(record_ref, "paymentStatus", "") or "").strip().lower()
        preserved_status = "partial_paid" if cur_pay_status == "partial_paid" else "pending"

        if entity_type == "booking":
            cur_menu = dict(record_ref.menu) if isinstance(getattr(record_ref, "menu", None), dict) else {}
            cur_menu["pendingPaymentStage"] = payment_stage
            cur_menu["paymentProvider"] = provider_name
            if session_id:
                cur_menu["lastCheckoutSessionId"] = session_id
            updated_count = await db.cateringbooking.update_many(
                where={
                    "id": str(entity_id),
                    "paymentStatus": {"not": "paid"},
                    "status": {"not": "cancelled"},
                },
                data={
                    "paymentIntentId": stored_ref_id,
                    "paymentEnvironment": mode,
                    "paymentMethod": payment_method,
                    "paymentStatus": preserved_status,
                    "menu": Json(cur_menu),
                },
            )
            if updated_count == 0:
                return {"alreadyPaid": True}
            try:
                await db.paymentattempt.upsert(
                    where={"paymentIntentId": stored_ref_id},
                    data={
                        "create": {
                            "order": {"connect": {"id": int(entity_id)}},
                            "environment": mode,
                            "paymentIntentId": stored_ref_id,
                            "status": "pending",
                            "amount": amount_dec,
                            "currency": "PHP",
                            "paymentMethod": payment_method,
                        },
                        "update": {
                            "environment": mode,
                            "amount": amount_dec,
                            "paymentMethod": payment_method,
                        },
                    },
                )
            except Exception:
                current_app.logger.debug("Could not pre-log payment attempt for order %s", entity_id, exc_info=True)
        else:
            cur_ret = dict(record_ref.retouches) if isinstance(getattr(record_ref, "retouches", None), dict) else {}
            cur_ret["pendingPaymentStage"] = payment_stage
            cur_ret["paymentProvider"] = provider_name
            if session_id:
                cur_ret["lastCheckoutSessionId"] = session_id
            updated_count = await db.order.update_many(
                where={
                    "id": int(entity_id),
                    "paymentStatus": {"notIn": ["paid", "completed"]},
                    "status": {"not": "cancelled"},
                },
                data={
                    "paymentIntentId": stored_ref_id,
                    "paymentEnvironment": mode,
                    "paymentMethod": payment_method,
                    "paymentStatus": preserved_status,
                    "retouches": Json(cur_ret),
                },
            )
            if updated_count == 0:
                return {"alreadyPaid": True}
            try:
                await db.paymentattempt.upsert(
                    where={"paymentIntentId": stored_ref_id},
                    data={
                        "create": {
                            "order": {"connect": {"id": int(entity_id)}},
                            "environment": mode,
                            "paymentIntentId": stored_ref_id,
                            "status": "pending",
                            "amount": amount_dec,
                            "currency": "PHP",
                            "paymentMethod": payment_method,
                        },
                        "update": {
                            "environment": mode,
                            "amount": amount_dec,
                            "paymentMethod": payment_method,
                        },
                    },
                )
            except Exception:
                current_app.logger.debug("Could not pre-log payment attempt for order %s", entity_id, exc_info=True)

        return {
            "checkoutUrl": checkout_url,
            "sessionId": session_id,
            "paymentIntentId": stored_ref_id,
            "paymentStage": payment_stage,
            "amount": float(amount_dec),
            "environment": mode,
            "provider": provider_name,
            "fallbackUsed": fallback_used,
        }

    try:
        result = _run_shared_db(create_checkout)
        return jsonify(result), 201
    except ValueError as err:
        return jsonify({"error": str(err)}), 400
    except RuntimeError as err:
        msg = str(err)
        if msg == BOTH_GATEWAYS_UNAVAILABLE_MSG:
            return jsonify({"error": msg, "gatewaysAttempted": ["xendit", "paymongo"]}), 503
        current_app.logger.error("Payment gateway configuration error: %s", err)
        return jsonify({"error": BOTH_GATEWAYS_UNAVAILABLE_MSG, "gatewaysAttempted": ["xendit", "paymongo"]}), 503
    except requests.RequestException:
        current_app.logger.exception("Online payment checkout request failed")
        return jsonify({"error": BOTH_GATEWAYS_UNAVAILABLE_MSG, "gatewaysAttempted": ["xendit", "paymongo"]}), 502
    except Exception:
        current_app.logger.exception("Could not start online payment checkout")
        return jsonify({"error": BOTH_GATEWAYS_UNAVAILABLE_MSG, "gatewaysAttempted": ["xendit", "paymongo"]}), 500


@payment_webhook.post("/api/v1/customer/paymongo/verify")
@payment_webhook.post("/api/v1/customer/payment/verify")
def customer_paymongo_verify():
    identity, error = _customer_identity(write=True)
    if error:
        return error
    payload = request.get_json(silent=True) if request.is_json else None
    if not isinstance(payload, dict):
        payload = {}
    entity_type = str(payload.get("entityType") or request.args.get("entityType") or "order").strip().lower()
    entity_id = str(payload.get("entityId") or request.args.get("entityId") or "").strip()
    if entity_type not in {"order", "booking"} or not entity_id:
        return jsonify({"error": "entityType and entityId are required"}), 400
    if entity_type == "order" and not entity_id.isdecimal():
        return jsonify({"error": "Invalid order ID"}), 400

    async def verify_payment(db: Prisma):
        if entity_type == "booking":
            record = await db.cateringbooking.find_first(
                where={
                    "id": entity_id,
                    "customerId": identity["id"],
                }
            )
            if record is None:
                raise ValueError("Booking not found")
            if str(record.status or "").strip().lower() == "cancelled":
                raise ValueError("Cancelled bookings cannot be marked paid")
            if str(record.paymentStatus or "").strip().lower() == "paid":
                return {"paid": True, "paymentStatus": "paid"}
            ref_id = record.paymentIntentId
            mode = record.paymentEnvironment or _payment_mode()
        else:
            record = await db.order.find_first(
                where={"id": int(entity_id), "customerId": identity["id"]}
            )
            if record is None:
                raise ValueError("Order not found")
            if str(record.status or "").strip().lower() == "cancelled":
                raise ValueError("Cancelled orders cannot be marked paid")
            if str(record.paymentStatus or "").strip().lower() in {"paid", "completed"}:
                return {"paid": True, "paymentStatus": "paid"}
            ref_id = record.paymentIntentId
            mode = record.paymentEnvironment or _payment_mode()

        if not ref_id:
            return {"paid": False, "paymentStatus": str(record.paymentStatus or "unpaid")}

        stored_blob = (
            (record.menu if isinstance(getattr(record, "menu", None), dict) else {})
            if entity_type == "booking"
            else (record.retouches if isinstance(getattr(record, "retouches", None), dict) else {})
        )
        known_dep_refs = {
            str(stored_blob.get("depositPaymentRef") or "").strip(),
            str(stored_blob.get("depositSessionId") or "").strip(),
        } - {""}
        if ref_id in known_dep_refs and str(record.paymentStatus or "").strip().lower() == "partial_paid":
            bd = _booking_payment_breakdown(record) if entity_type == "booking" else _order_payment_breakdown(record)
            return {
                "paid": True,
                "paymentStatus": "partial_paid",
                "paymentStage": "deposit",
                "depositPaid": float(bd["deposit_paid"]),
                "remainingBalance": float(bd["remaining"]),
            }

        if _is_xendit_ref(ref_id, stored_blob):
            x_mode = record.paymentEnvironment or _xendit_mode()
            headers = _xendit_headers(x_mode)
            any_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_xendit_ref(
                ref_id,
                entity_type,
                record,
                identity["id"],
                x_mode,
                headers,
            )
            if any_paid:
                return await _apply_verified_payment_to_record(
                    db, entity_type, record, ref_id, x_mode, provider_payment_id, pay_stage, verified_dec
                )
            return {"paid": False, "paymentStatus": str(record.paymentStatus or "pending")}

        headers = _paymongo_headers(mode)
        any_paid, _, provider_payment_id, pay_stage, verified_dec = await _fetch_and_verify_paymongo_ref(
            ref_id,
            entity_type,
            record,
            identity["id"],
            mode,
            headers,
        )
        if any_paid:
            return await _apply_verified_payment_to_record(
                db, entity_type, record, ref_id, mode, provider_payment_id, pay_stage, verified_dec
            )
        return {"paid": False, "paymentStatus": str(record.paymentStatus or "pending")}

    try:
        res = _run_shared_db(verify_payment)
        return jsonify(res), 200
    except ValueError as err:
        return jsonify({"error": str(err)}), 400
    except Exception:
        current_app.logger.exception("Could not verify online payment")
        return jsonify({"error": "Could not verify payment status right now."}), 502
