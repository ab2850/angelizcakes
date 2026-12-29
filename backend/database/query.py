import asyncio
import base64
import binascii
import hashlib
import hmac
import json
import logging
import math
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from functools import wraps
from typing import Any, Callable

from flask import Blueprint, Response, current_app, jsonify, request, session
from prisma import Json, Prisma, errors as prisma_errors
from werkzeug.security import check_password_hash, generate_password_hash
from backend.authentication.email_service import (
    EmailConfigurationError,
    EmailDeliveryError,
    send_password_reset_code,
    send_email_message,
    send_verification_code,
)


api = Blueprint("database_api", __name__, url_prefix="/api/v1")
logger = logging.getLogger(__name__)
POS_VAT_RATE = Decimal("0.12")

RESOURCES: dict[str, dict[str, Any]] = {
    "branches": {
        "model": "branch",
        "id_type": int,
        "fields": {"name", "location", "description", "operatingHours", "imageUrl", "mapUrl", "phone", "email", "isActive", "canControlProductionStatus", "latitude", "longitude"},
        "permission": None,
    },
    "customers": {
        "model": "customer",
        "id_type": int,
        "fields": {
            "email", "phone", "name", "address", "city",
            "postalCode", "preferredContactMethod", "isActive", "isBlocked",
            "blockedReason", "totalSpent", "orderCount", "customerSince",
            "lastOrderDate", "favoriteProducts", "specialRequests", "tags",
            "channel", "preferences",
        },
        "permission": "manage_customers",
    },
    "products": {
        "model": "product",
        "id_type": int,
        "fields": {
            "sku", "name", "description", "basePrice", "category",
            "subCategory", "imageUrl", "categoryId", "isActive", "cost",
            "classification", "tag", "ingredients", "allergens", "flavors",
            "showPOS", "showOnline", "allowCustomization",
        },
        "permission": "manage_inventory",
    },
    "portfolio-images": {
        "model": "portfolioimage",
        "id_type": int,
        "fields": {"title", "altText", "imageUrl", "sortOrder", "isActive"},
        "permission": None,
        "no_create": True,
    },
    "product-categories": {
        "model": "productcategory",
        "id_type": int,
        "fields": {
            "branchId", "name", "description", "color", "iconType",
            "sortOrder", "isActive",
        },
        "permission": "manage_inventory",
    },
    "branch-inventory": {
        "model": "branchinventory",
        "id_type": int,
        "fields": {"branchId", "productId", "quantity", "price", "lowStockThreshold"},
        "permission": "manage_inventory",
    },
    "inventory-lots": {
        "model": "inventorylot",
        "id_type": str,
        "fields": {
            "branchId", "productId", "itemName", "category", "batchCode",
            "quantity", "minStock", "unit", "receivedAt", "expiresAt", "unitPrice",
        },
        "permission": "manage_inventory",
    },
    "promotions": {
        "model": "promotion",
        "id_type": int,
        "fields": {
            "name", "description", "code", "discountType", "discountValue",
            "applicableProducts", "applicableBranches", "maxUses", "usedCount",
            "maxUsesPerCustomer", "startDate", "endDate", "isActive",
            "minOrderValue", "createdBy", "updatedBy",
        },
        "permission": "manage_promotions",
    },
    "orders": {
        "model": "order",
        "id_type": int,
        "fields": {
            "orderNumber", "referenceNumber", "orderType",
            "customerId", "branchId", "status", "productionStatus",
            "orderDate", "deliveryDate", "deliveryTime", "deliveryAddress",
            "deliveryCity", "deliveryPostalCode", "isPickup", "isForSomeoneElse",
            "recipientName", "recipientPhone", "recipientAddress", "giftMessage",
            "subtotal", "discountAmount", "promotionCode", "taxAmount",
            "totalAmount", "paymentMethod", "paymentStatus",
            "specialInstructions", "additionalInformation", "retouches",
            "rating", "feedback", "channel", "createdBy", "updatedBy",
        },
        "permission": "manage_orders",
        "no_create": True,
        "delete_read_only": True,
    },
    "order-items": {
        "model": "orderitem",
        "id_type": int,
        "fields": {
            "orderId", "productId", "customCakeRequestId", "quantity",
            "pricePerUnit", "subtotal", "customizations",
        },
        "permission": "manage_orders",
        "read_only": True,
    },
    "customization-options": {
        "model": "customizationoption",
        "id_type": str,
        "fields": {
            "step", "field", "value", "displayName", "description", "price",
            "count", "fulfillmentType",
            "location", "fee", "sortOrder", "isActive",
        },
        "permission": None,
    },
    "custom-cake-requests": {
        "model": "customcakerequest",
        "id_type": int,
        "fields": {
            "requestNumber", "customerId", "branchId", "contactName",
            "contactPhone", "contactEmail", "occasion", "theme", "structureType",
            "size", "sizePrice", "tierDimensions", "selectionBasePrice",
            "layers", "layersCount", "tiers", "tiersCount", "flavor",
            "baseFrosting", "outerFinish", "addOns", "stepNotes", "dedication",
            "requestedDate", "requestedTime", "fulfillmentMethod", "fulfillmentFee",
            "deliveryAddress", "isForSomeoneElse", "recipientName",
            "recipientContact", "recipientAddress", "giftMessage", "notes",
            "dueTime", "productionStage", "priority", "assignedStaffId",
            "internalNotes", "quotedTotal",
        },
        "permission": "manage_orders",
    },
    "inquiries": {
        "model": "inquiry",
        "id_type": str,
        "fields": {
            "customerId", "branchId", "customerName", "phone", "email",
            "eventDate", "summary", "type", "estimatedBudget", "status",
            "details", "notes",
        },
        "permission": "manage_orders",
    },
    "catering-bookings": {
        "model": "cateringbooking",
        "id_type": str,
        "fields": {
            "bookingNumber", "referenceNumber", "customerId", "branchId",
            "clientName", "phone", "email", "eventDate", "eventTime",
            "eventType", "packageId", "packageTitle", "venue", "guestCount",
            "fulfillmentMethod", "deliveryAddress", "isForSomeoneElse",
            "recipientName", "recipientContact", "recipientAddress",
            "giftMessage", "additionalInformation", "total", "confirmedPrice",
            "priceStatus", "deposit", "paymentMethod", "paymentStatus",
            "status", "bookingStatus", "notes", "menu", "inclusions",
            "unselectedInclusions", "staff", "checklist", "setupTime",
            "updatedBy",
        },
        "permission": "manage_orders",
    },
    "catering-packages": {
        "model": "cateringpackage",
        "id_type": str,
        "fields": {
            "category", "categoryLabel", "title", "description", "imageUrl",
            "pax", "price", "bookingOnly", "allowQuantityChanges", "itemIds",
            "includes", "priceOptions", "sortOrder", "isActive",
        },
        "permission": "manage_orders",
    },
    "staff": {
        "model": "staffmember",
        "id_type": str,
        "fields": {
            "branchId", "name", "role", "email", "phone",
            "emergencyContactName", "emergencyContactPhone", "access", "duty",
            "status", "lastLogin",
        },
        "permission": "manage_orders",
    },
    "staff-shifts": {
        "model": "staffshift",
        "id_type": str,
        "fields": {
            "staffId", "branchId", "date", "shiftType", "scheduledIn",
            "scheduledOut", "timeIn", "timeOut", "status", "isLate",
            "hours", "duty", "tasks", "notes", "overtimeApproved",
        },
        "permission": "manage_orders",
    },
    "branch-settings": {
        "model": "branchsettings",
        "id_type": int,
        "fields": {
            "branchId", "branchOpen", "operatingHours", "cutoffTime",
            "sameDayOrders", "capacities", "utilization", "announcement",
            "currentSlotId",
        },
        "permission": "manage_inventory",
    },
    "time-slots": {
        "model": "branchtimeslot",
        "id_type": str,
        "fields": {
            "branchId", "settingsId", "label", "startTime", "endTime",
            "capacity", "utilization", "isActive",
        },
        "permission": "manage_inventory",
    },
    "conversations": {
        "model": "conversation",
        "id_type": str,
        "fields": {
            "customerId", "branchId", "contactName", "contact", "email",
            "channel", "topic", "status", "isOnline", "isVip", "unreadCount",
            "filterType", "tag", "customerSince", "recentOrders", "internalNote",
        },
        "permission": "manage_orders",
    },
    "conversation-messages": {
        "model": "conversationmessage",
        "id_type": int,
        "fields": {"conversationId", "direction", "content", "sentAt"},
        "permission": "manage_orders",
    },
    "feedback": {
        "model": "customerfeedback",
        "id_type": str,
        "fields": {
            "customerId", "orderId", "branchId", "customerName", "rating",
            "message", "source", "status", "submittedAt",
        },
        "permission": "manage_customers",
    },
    "support-tickets": {
        "model": "supportticket",
        "id_type": str,
        "fields": {
            "customerId", "branchId", "author", "category", "priority",
            "subject", "description", "status", "submittedAt",
        },
        "permission": "manage_orders",
    },
    "support-replies": {
        "model": "supportticketreply",
        "id_type": int,
        "fields": {"ticketId", "author", "message"},
        "permission": "manage_orders",
    },
    "notifications": {
        "model": "notification",
        "id_type": str,
        "fields": {
            "branchId", "category", "categoryKey", "priority", "iconType",
            "title", "message", "isRead", "details", "actions", "createdAt",
        },
        "order_by": {"createdAt": "desc"},
        "permission": "manage_orders",
    },
    "branch-reports": {
        "model": "branchdailyreport",
        "id_type": int,
        "fields": {"branchId", "reportDate", "managerName", "reportData"},
        "order_by": {"reportDate": "desc"},
        "permission": "view_reports",
    },
    "audit-logs": {
        "model": "auditlog",
        "id_type": int,
        "fields": {"action", "entity", "entityId", "changedBy", "branchId", "details"},
        "permission": "view_audit_logs",
        "read_only": True,
    },
    "custom-cake-reference-images": {
        "model": "customcakereferenceimage",
        "id_type": int,
        "fields": {"requestId", "storageKey", "fileName", "contentType"},
        "permission": "manage_orders",
    },
    "support-attachments": {
        "model": "supportticketattachment",
        "id_type": int,
        "fields": {"ticketId", "fileName", "storageKey", "contentType"},
        "permission": "manage_orders",
        "no_create": True,
        "delete_read_only": True,
    },
}

RELATION_FIELDS: dict[str, dict[str, tuple[str, str, bool]]] = {
    "branchinventory": {
        "branchId": ("branch", "id", False),
        "productId": ("product", "id", False),
    },
    "product": {"categoryId": ("catalogCategory", "id", True)},
    "productcategory": {"branchId": ("branch", "id", True)},
    "inventorylot": {
        "branchId": ("branch", "id", False),
        "productId": ("product", "id", True),
    },
    "order": {
        "customerId": ("customer", "id", False),
        "branchId": ("branch", "id", False),
    },
    "orderitem": {
        "orderId": ("order", "id", False),
        "productId": ("product", "id", True),
        "customCakeRequestId": ("customCakeRequest", "id", True),
    },
    "customcakerequest": {
        "customerId": ("customer", "id", True),
        "branchId": ("branch", "id", True),
        "assignedStaffId": ("assignedStaff", "id", True),
    },
    "customcakereferenceimage": {"requestId": ("request", "id", False)},
    "inquiry": {
        "customerId": ("customer", "id", True),
        "branchId": ("branch", "id", True),
    },
    "cateringbooking": {
        "customerId": ("customer", "id", True),
        "branchId": ("branch", "id", True),
    },
    "staffmember": {"branchId": ("branch", "id", True)},
    "staffshift": {
        "staffId": ("staff", "id", False),
        "branchId": ("branch", "id", True),
    },
    "branchsettings": {"branchId": ("branch", "id", False)},
    "branchtimeslot": {
        "branchId": ("branch", "id", False),
        "settingsId": ("settings", "id", True),
    },
    "conversation": {
        "customerId": ("customer", "id", True),
        "branchId": ("branch", "id", True),
    },
    "conversationmessage": {"conversationId": ("conversation", "id", False)},
    "customerfeedback": {
        "customerId": ("customer", "id", True),
        "orderId": ("order", "id", True),
        "branchId": ("branch", "id", True),
    },
    "supportticket": {
        "customerId": ("customer", "id", True),
        "branchId": ("branch", "id", True),
    },
    "supportticketreply": {"ticketId": ("ticket", "id", False)},
    "supportticketattachment": {"ticketId": ("ticket", "id", False)},
    "notification": {"branchId": ("branch", "id", True)},
    "branchdailyreport": {"branchId": ("branch", "id", False)},
}

JSON_FIELDS: dict[str, set[str]] = {
    "customer": {"preferences"},
    "branchsettings": {"operatingHours", "capacities", "utilization"},
    "order": {"retouches"},
    "cateringbooking": {"menu", "inclusions", "unselectedInclusions", "staff", "checklist"},
    "cateringpackage": {"includes", "priceOptions", "itemIds"},
    "inquiry": {"details"},
    "staffmember": {"access"},
    "staffshift": {"tasks"},
    "conversation": {"recentOrders"},
    "notification": {"details", "actions"},
    "branchdailyreport": {"reportData"},
    "product": {"classification", "ingredients", "flavors"},
    "customcakerequest": {"tierDimensions", "stepNotes"},
}

INT_FIELDS: dict[str, dict[str, bool]] = {
    "customer": {"orderCount": False},
    "branchinventory": {"branchId": False, "productId": False, "quantity": False, "lowStockThreshold": False},
    "product": {"categoryId": True},
    "portfolioimage": {"sortOrder": False},
    "productcategory": {"branchId": True, "sortOrder": False},
    "inventorylot": {"branchId": False, "productId": True, "quantity": False, "minStock": False},
    "promotion": {"maxUses": True, "usedCount": False, "maxUsesPerCustomer": True},
    "order": {"customerId": False, "branchId": False, "rating": True},
    "orderitem": {"orderId": False, "productId": True, "customCakeRequestId": True, "quantity": False},
    "customizationoption": {"step": False, "count": True, "sortOrder": False},
    "customcakerequest": {"customerId": True, "branchId": True, "layersCount": True, "tiersCount": True},
    "customcakereferenceimage": {"requestId": False},
    "inquiry": {"customerId": True, "branchId": True},
    "cateringbooking": {"customerId": True, "branchId": True, "guestCount": True},
    "cateringpackage": {"sortOrder": False},
    "staffmember": {"branchId": True},
    "staffshift": {"branchId": True},
    "branchsettings": {"branchId": False},
    "branchtimeslot": {"branchId": False, "settingsId": True, "capacity": False, "utilization": False},
    "conversation": {"customerId": True, "branchId": True, "unreadCount": False},
    "customerfeedback": {"customerId": True, "orderId": True, "branchId": True, "rating": True},
    "supportticket": {"customerId": True, "branchId": True},
    "notification": {"branchId": True},
    "branchdailyreport": {"branchId": False},
    "auditlog": {"branchId": True},
}

INT_LIST_FIELDS: dict[str, set[str]] = {
    "promotion": {"applicableProducts", "applicableBranches"},
    "customer": {"favoriteProducts"},
}

DECIMAL_FIELDS: dict[str, dict[str, bool]] = {
    "customer": {"totalSpent": False},
    "branchinventory": {"price": False},
    "product": {"basePrice": False, "cost": True},
    "inventorylot": {"unitPrice": False},
    "promotion": {"discountValue": False, "minOrderValue": True},
    "order": {"subtotal": False, "discountAmount": False, "taxAmount": False, "totalAmount": False},
    "orderitem": {"pricePerUnit": False, "subtotal": False},
    "customizationoption": {"price": True, "fee": True},
    "customcakerequest": {"sizePrice": False, "selectionBasePrice": False, "fulfillmentFee": False, "quotedTotal": True},
    "inquiry": {"estimatedBudget": True},
    "cateringbooking": {"total": False, "confirmedPrice": True, "deposit": False},
    "cateringpackage": {"price": True},
    "staffshift": {"hours": True},
}

BOOL_FIELDS: dict[str, set[str]] = {
    "branch": {"isActive"},
    "product": {"isActive", "showPOS", "showOnline", "allowCustomization"},
    "portfolioimage": {"isActive"},
    "productcategory": {"isActive"},
    "promotion": {"isActive"},
    "order": {"isPickup", "isForSomeoneElse"},
    "customizationoption": {"isActive"},
    "customcakerequest": {"isForSomeoneElse"},
    "cateringbooking": {"isForSomeoneElse"},
    "cateringpackage": {"bookingOnly", "allowQuantityChanges", "isActive"},
    "staffshift": {"isLate", "overtimeApproved"},
    "branchsettings": {"branchOpen", "sameDayOrders"},
    "branchtimeslot": {"isActive"},
    "conversation": {"isOnline", "isVip"},
    "notification": {"isRead"},
}

CATALOG_CACHE_MODELS = {
    "product",
    "productcategory",
    "cateringpackage",
    "promotion",
    "portfolioimage",
    "customizationoption",
    "branch",
    "branchsettings",
    "branchinventory",
}

CUID_DEFAULT_MODELS = {
    "customizationoption",
    "inventorylot",
    "branchtimeslot",
    "customerfeedback",
}

AUTO_STRING_ID_PREFIXES = {
    "notification": "notif",
    "inquiry": "inq",
    "staffshift": "shift",
    "cateringpackage": "pkg",
    "staffmember": "staff",
    "conversation": "conv",
    "supportticket": "tkt",
}

BRANCH_WHERE: dict[str, Callable[[int], dict[str, Any]]] = {
    "branch": lambda branch_id: {"id": branch_id},
    "branchinventory": lambda branch_id: {"branchId": branch_id},
    "productcategory": lambda branch_id: {"OR": [
        {"branchId": branch_id},
        {"branchId": None},
    ]},
    "inventorylot": lambda branch_id: {"branchId": branch_id},
    "product": lambda branch_id: {
        "branchInventories": {"some": {"branchId": branch_id}},
    },
    "order": lambda branch_id: {"branchId": branch_id},
    "orderitem": lambda branch_id: {"order": {"is": {"branchId": branch_id}}},
    "customcakerequest": lambda branch_id: {"branchId": branch_id},
    "customcakereferenceimage": lambda branch_id: {
        "request": {"is": {"branchId": branch_id}},
    },
    "inquiry": lambda branch_id: {"branchId": branch_id},
    "cateringbooking": lambda branch_id: {"branchId": branch_id},
    "staffmember": lambda branch_id: {"branchId": branch_id},
    "staffshift": lambda branch_id: {"branchId": branch_id},
    "branchsettings": lambda branch_id: {"branchId": branch_id},
    "branchtimeslot": lambda branch_id: {"branchId": branch_id},
    "conversation": lambda branch_id: {"branchId": branch_id},
    "conversationmessage": lambda branch_id: {
        "conversation": {"is": {"branchId": branch_id}},
    },
    "customerfeedback": lambda branch_id: {"branchId": branch_id},
    "supportticket": lambda branch_id: {"branchId": branch_id},
    "supportticketreply": lambda branch_id: {
        "ticket": {"is": {"branchId": branch_id}},
    },
    "supportticketattachment": lambda branch_id: {
        "ticket": {"is": {"branchId": branch_id}},
    },
    "notification": lambda branch_id: {"OR": [
        {"branchId": branch_id},
        {"branchId": None},
    ]},
    "branchdailyreport": lambda branch_id: {"branchId": branch_id},
    "auditlog": lambda branch_id: {"branchId": branch_id},
    "customer": lambda branch_id: {
        "orders": {"some": {"branchId": branch_id}},
    },
    "promotion": lambda branch_id: {
        "applicableBranches": {"has": branch_id},
    },
}


def _prepare_model_data(
    model_name: str,
    data: dict[str, Any],
    *,
    creating: bool,
) -> dict[str, Any]:
    prepared = dict(data)
    date_fields = {
        "receivedAt", "expiresAt", "date", "reportDate",
        "requestedDate", "eventDate",
    }
    datetime_fields = {
        "deliveryDate", "submittedAt", "heldAt", "resumedAt", "lastOrderDate",
        "sentAt", "startDate", "endDate",
    }
    if model_name == "customer":
        datetime_fields.add("customerSince")
    if model_name == "cateringbooking":
        for field in ("eventTime", "setupTime"):
            if field in prepared:
                prepared[field] = _normalize_catering_time(prepared[field], field)
    for field in (date_fields | datetime_fields) & prepared.keys():
        value = prepared[field]
        if value is None:
            continue
        if isinstance(value, datetime):
            continue
        if isinstance(value, date):
            prepared[field] = datetime.combine(value, datetime.min.time(), tzinfo=timezone.utc)
            continue
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{field} must be a valid date")
        try:
            if field in date_fields:
                parsed_date = date.fromisoformat(value.strip()[:10])
                prepared[field] = datetime.combine(parsed_date, datetime.min.time(), tzinfo=timezone.utc)
            else:
                try:
                    prepared[field] = datetime.fromisoformat(value.replace("Z", "+00:00"))
                except ValueError:
                    prepared[field] = datetime.combine(
                        date.fromisoformat(value.strip()[:10]),
                        datetime.min.time(),
                        tzinfo=timezone.utc,
                    )
        except ValueError as error:
            raise ValueError(f"{field} must be a valid ISO date") from error
    for field, is_optional in INT_FIELDS.get(model_name, {}).items():
        if field not in prepared:
            continue
        value = prepared[field]
        if value is None or (isinstance(value, str) and not value.strip()):
            if is_optional:
                prepared[field] = None
                continue
            raise ValueError(f"{field} must be a whole number")
        if isinstance(value, bool):
            raise ValueError(f"{field} must be a whole number")
        if isinstance(value, int):
            prepared[field] = value
        elif isinstance(value, float):
            if not math.isfinite(value) or not value.is_integer():
                raise ValueError(f"{field} must be a whole number")
            prepared[field] = int(value)
        elif isinstance(value, str):
            try:
                prepared[field] = int(value.strip())
            except ValueError as error:
                raise ValueError(f"{field} must be a whole number") from error
        else:
            raise ValueError(f"{field} must be a whole number")

    for field in INT_LIST_FIELDS.get(model_name, set()):
        if field not in prepared or prepared[field] is None:
            continue
        value = prepared[field]
        if not isinstance(value, list):
            raise ValueError(f"{field} must be a list of whole numbers")
        coerced_list: list[int] = []
        for entry in value:
            if isinstance(entry, bool):
                raise ValueError(f"{field} must contain only whole numbers")
            try:
                coerced_list.append(int(str(entry).strip()))
            except (TypeError, ValueError) as error:
                raise ValueError(f"{field} must contain only whole numbers") from error
        prepared[field] = coerced_list

    for field, is_optional in DECIMAL_FIELDS.get(model_name, {}).items():
        if field not in prepared:
            continue
        value = prepared[field]
        if value is None or (isinstance(value, str) and not value.strip()):
            if is_optional:
                prepared[field] = None
                continue
            raise ValueError(f"{field} must be a valid amount")
        if isinstance(value, bool):
            raise ValueError(f"{field} must be a valid amount")
        try:
            dec_val = Decimal(str(value).strip())
        except (InvalidOperation, TypeError, ValueError) as error:
            raise ValueError(f"{field} must be a valid amount") from error
        if not dec_val.is_finite() or dec_val < Decimal("0"):
            raise ValueError(f"{field} must be a non-negative amount")
        prepared[field] = dec_val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    for field in BOOL_FIELDS.get(model_name, set()):
        if field not in prepared or prepared[field] is None:
            continue
        value = prepared[field]
        if isinstance(value, bool):
            continue
        if isinstance(value, str):
            lowered = value.strip().lower()
            if lowered in {"true", "1", "yes"}:
                prepared[field] = True
                continue
            if lowered in {"false", "0", "no"}:
                prepared[field] = False
                continue
        raise ValueError(f"{field} must be a boolean")

    for foreign_key, (relation, id_field, optional) in RELATION_FIELDS.get(model_name, {}).items():
        if foreign_key not in prepared:
            continue
        related_id = prepared.pop(foreign_key)
        if related_id is None:
            if creating:
                continue
            if not optional:
                raise ValueError(f"{foreign_key} cannot be cleared")
            prepared[relation] = {"disconnect": True}
        else:
            prepared[relation] = {"connect": {id_field: related_id}}

    for field in JSON_FIELDS.get(model_name, set()):
        if field in prepared and prepared[field] is not None:
            if not isinstance(prepared[field], Json):
                prepared[field] = Json(prepared[field])
        elif field in prepared and creating:
            prepared.pop(field)
    return prepared


def _normalize_catering_time(value: Any, field: str) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a valid time")

    text = value.strip()
    twelve_hour = re.fullmatch(
        r"(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)",
        text,
        flags=re.IGNORECASE,
    )
    if twelve_hour:
        hour = int(twelve_hour.group(1)) % 12
        if twelve_hour.group(3).upper() == "PM":
            hour += 12
        minute = twelve_hour.group(2)
    else:
        twenty_four_hour = re.fullmatch(r"([01]\d|2[0-3]):([0-5]\d)", text)
        if not twenty_four_hour:
            raise ValueError(f"{field} must use h:mm AM/PM format")
        hour = int(twenty_four_hour.group(1))
        minute = twenty_four_hour.group(2)

    meridiem = "PM" if hour >= 12 else "AM"
    display_hour = hour % 12 or 12
    return f"{display_hour}:{minute} {meridiem}"


def _branch_id_for_identity(identity: dict[str, Any]) -> int | None:
    if identity["role"] == "admin":
        branch_id = identity.get("branchId")
        if not isinstance(branch_id, int):
            raise ValueError("This admin account has no assigned branch")
        return branch_id
    selected_branch = session.get("selected_branch_id")
    return selected_branch if isinstance(selected_branch, int) else None


def _refresh_admin_identity(identity: dict[str, Any]) -> bool:
    role = identity.get("role")
    if role == "super_admin":
        async def load_super(client: Prisma):
            return await client.superadmin.find_unique(where={"id": identity["id"]})
        sa = _db(load_super)
        if sa is None:
            session.clear()
            return False
        identity["email"] = sa.email
        identity["mustChangePassword"] = bool(getattr(sa, "mustChangePassword", False))
        session["identity"] = identity
        return True
    if role != "admin":
        return True

    async def load_admin(client: Prisma):
        account = await client.admin.find_unique(where={"id": identity["id"]})
        branch_obj = None
        if account is not None and account.assignedBranchId is not None:
            branch_obj = await client.branch.find_unique(where={"id": account.assignedBranchId})
        return account, branch_obj

    account, branch_obj = _db(load_admin)
    if (
        account is None
        or not account.isActive
        or account.assignedBranchId is None
        or (branch_obj is not None and not branch_obj.isActive)
    ):
        session.clear()
        return False
    identity["email"] = account.email
    identity["branchId"] = account.assignedBranchId
    identity["permissions"] = account.permissions
    identity["mustChangePassword"] = account.mustChangePassword
    session["identity"] = identity
    return True


def _branch_filter_for_model(
    model_name: str,
    branch_id: int | None,
) -> dict[str, Any]:
    if branch_id is None:
        return {}
    filter_factory = BRANCH_WHERE.get(model_name)
    if filter_factory is None:
        return {}
    return filter_factory(branch_id)


BRANCH_RELATION_FIELDS: dict[str, dict[str, str]] = {
    "staffshift": {"staffId": "staffmember"},
    "branchtimeslot": {"settingsId": "branchsettings"},
    "conversationmessage": {"conversationId": "conversation"},
    "supportticketreply": {"ticketId": "supportticket"},
    "supportticketattachment": {"ticketId": "supportticket"},
    "customcakereferenceimage": {"requestId": "customcakerequest"},
    "customcakerequest": {"assignedStaffId": "staffmember"},
    "customerfeedback": {"orderId": "order"},
}


async def _validate_branch_relations(
    client: Prisma,
    model_name: str,
    data: dict[str, Any],
    branch_id: int | None,
) -> None:
    if branch_id is None:
        return
    for field, related_model_name in BRANCH_RELATION_FIELDS.get(model_name, {}).items():
        related_id = data.get(field)
        if related_id is None:
            continue
        related = await getattr(client, related_model_name).find_first(
            where={"id": related_id, "branchId": branch_id}
        )
        if related is None:
            raise ValueError(f"{field} must reference a record in the selected branch")


async def _write_audit_log(
    client: Prisma,
    identity: dict[str, Any],
    action: str,
    entity: str,
    entity_id: int | str,
    branch_id: int | None,
    details: dict[str, Any],
) -> None:
    audit_details = {
        **details,
        "actorRole": identity["role"],
        "ipAddress": request.remote_addr,
        "userAgent": request.user_agent.string[:512],
        "recordedAt": datetime.now().astimezone().isoformat(),
    }
    await client.auditlog.create(data={
        "action": action,
        "entity": entity,
        "entityId": str(entity_id),
        "changedBy": identity.get("email", "unknown"),
        "branchId": branch_id,
        "details": json.dumps(audit_details, separators=(",", ":"), default=str),
    })


import threading

_DB_LOOP: asyncio.AbstractEventLoop | None = None
_DB_THREAD: threading.Thread | None = None
_DB_INIT_LOCK = threading.Lock()
_DB_CLIENT: Prisma | None = None
_DB_CLIENT_LOCK: asyncio.Lock | None = None


def _ensure_db_loop() -> asyncio.AbstractEventLoop:
    global _DB_LOOP, _DB_THREAD
    if _DB_LOOP is not None and _DB_LOOP.is_running():
        return _DB_LOOP
    with _DB_INIT_LOCK:
        if _DB_LOOP is not None and _DB_LOOP.is_running():
            return _DB_LOOP
        loop = asyncio.new_event_loop()
        ready = threading.Event()

        def _runner() -> None:
            asyncio.set_event_loop(loop)
            ready.set()
            loop.run_forever()

        thread = threading.Thread(target=_runner, name="prisma-db-loop", daemon=True)
        thread.start()
        ready.wait()
        _DB_LOOP = loop
        _DB_THREAD = thread
        return loop


def _bounded_database_url() -> str | None:
    raw = os.environ.get("DATABASE_URL", "").strip()
    if not raw or "connection_limit=" in raw.lower():
        return None
    if not os.environ.get("VERCEL"):
        return None
    sep = "&" if "?" in raw else "?"
    return f"{raw}{sep}connection_limit=1&pool_timeout=20"


async def _get_shared_client() -> Prisma:
    global _DB_CLIENT, _DB_CLIENT_LOCK
    if _DB_CLIENT_LOCK is None:
        _DB_CLIENT_LOCK = asyncio.Lock()
    async with _DB_CLIENT_LOCK:
        if _DB_CLIENT is None or not _DB_CLIENT.is_connected():
            bounded_url = _bounded_database_url()
            client = Prisma(datasource={"url": bounded_url}) if bounded_url else Prisma()
            await client.connect()
            _DB_CLIENT = client
        return _DB_CLIENT


async def _reset_shared_client() -> None:
    global _DB_CLIENT, _DB_CLIENT_LOCK
    if _DB_CLIENT_LOCK is None:
        return
    async with _DB_CLIENT_LOCK:
        if _DB_CLIENT is not None:
            try:
                if _DB_CLIENT.is_connected():
                    await _DB_CLIENT.disconnect()
            except Exception:
                pass
            _DB_CLIENT = None


def _is_transient_db_error(exc: BaseException) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return any(
        token in name or token in msg
        for token in (
            "engineconnectionerror",
            "clientnotconnected",
            "connecterror",
            "connection pool",
            "can't reach database",
            "closed",
            "broken pipe",
            "timed out fetching",
        )
    )


async def _run_db(operation: Callable[[Prisma], Any]) -> Any:
    last_exc: BaseException | None = None
    for attempt in range(2):
        try:
            client = await _get_shared_client()
            return await operation(client)
        except Exception as exc:
            last_exc = exc
            if attempt == 0 and _is_transient_db_error(exc):
                logger.warning("Transient Prisma connection error (%s); reconnecting once", type(exc).__name__)
                await _reset_shared_client()
                continue
            raise
    assert last_exc is not None
    raise last_exc


def _db(operation: Callable[[Prisma], Any]) -> Any:
    loop = _ensure_db_loop()
    return asyncio.run_coroutine_threadsafe(_run_db(operation), loop).result()


def _serialize(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, list):
        return [_serialize(item) for item in value]
    if isinstance(value, dict):
        return {key: _serialize(item) for key, item in value.items()}
    if hasattr(value, "dict"):
        return _serialize(value.dict())
    return value


def _add_product_image_urls(
    products: list[dict[str, Any]],
    product_images: list[dict[str, Any]] | None = None,
) -> None:
    images_by_product_id: dict[int, list[dict[str, Any]]] = {}
    if product_images is not None:
        for image in product_images:
            images_by_product_id.setdefault(image["productId"], []).append(image)

    for product in products:
        image_urls = []
        if product.get("imageUrl"):
            image_urls.append(product["imageUrl"])
        images = sorted(
            (
                images_by_product_id.get(product["id"], [])
                if product_images is not None
                else product.pop("productImages", []) or []
            ),
            key=lambda image: (image.get("sortOrder", 0), image.get("id", 0)),
        )
        for image in images:
            image_url = f"/api/v1/product-images/{image['id']}/image"
            if not any(
                existing == image_url or existing.endswith(image_url)
                for existing in image_urls
            ):
                image_urls.append(image_url)
        product["imageUrls"] = image_urls


async def _load_product_images(
    client: Prisma,
    product_ids: list[int],
) -> list[dict[str, Any]]:
    if not product_ids:
        return []
    placeholders = ", ".join(
        f"${index}" for index in range(1, len(product_ids) + 1)
    )
    return await client.query_raw(
        'SELECT "id", "productId", "sortOrder" FROM "ProductImage" '
        f'WHERE "productId" IN ({placeholders})',
        *product_ids,
    )


def _strip_customer_secrets(customer: dict[str, Any]) -> None:
    for field in (
        "passwordHash",
        "emailVerificationCodeHash",
        "emailVerificationExpiresAt",
        "emailVerificationSentAt",
        "emailVerificationAttempts",
        "passwordResetCodeHash",
        "passwordResetExpiresAt",
        "passwordResetSentAt",
        "passwordResetAttempts",
    ):
        customer.pop(field, None)


def _json_error(message: str, status: int):
    return jsonify({"error": message}), status


def _password_reset_code_hash(customer_id: int, code: str) -> str:
    secret_key = current_app.secret_key
    if not secret_key:
        raise RuntimeError("Password reset requires a configured session key")
    if isinstance(secret_key, str):
        secret_key = secret_key.encode("utf-8")
    return hmac.new(
        secret_key,
        f"password-reset:{customer_id}:{code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _require_csrf():
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return None
    expected = session.get("csrf_token")
    provided = request.headers.get("X-CSRF-Token")
    if not expected or not provided or not secrets.compare_digest(expected, provided):
        return _json_error("Invalid CSRF token", 403)
    return None


def _current_identity() -> dict[str, Any] | None:
    identity = session.get("identity")
    return identity if isinstance(identity, dict) else None


def _authenticated(roles: set[str] | None = None):
    def decorate(handler):
        @wraps(handler)
        def wrapped(*args, **kwargs):
            identity = _current_identity()
            if identity is None:
                return _json_error("Authentication required", 401)
            if roles is not None and identity.get("role") not in roles:
                return _json_error("Insufficient permissions", 403)
            if identity.get("role") == "customer" and identity.get("id"):
                try:
                    async def _check_active(client: Prisma):
                        return await client.customer.find_unique(
                            where={"id": int(identity["id"])},
                        )
                    cust = _db(_check_active)
                    if cust is None or not cust.isActive or cust.isBlocked:
                        session.clear()
                        return _json_error("Your account has been suspended. Please contact us.", 403)
                except Exception:
                    logger.exception("Could not verify customer account status")
                    return _json_error("Service temporarily unavailable", 503)
            elif identity.get("role") == "admin" and identity.get("id"):
                try:
                    async def _check_admin_active(client: Prisma):
                        adm = await client.admin.find_unique(where={"id": int(identity["id"])})
                        if adm is None or not adm.isActive:
                            return False
                        if adm.assignedBranchId is not None:
                            br = await client.branch.find_unique(where={"id": int(adm.assignedBranchId)})
                            if br is None or not br.isActive:
                                return False
                        return True
                    if not _db(_check_admin_active):
                        session.clear()
                        return _json_error("Your branch admin account or branch is no longer active.", 401)
                except Exception:
                    logger.exception("Could not verify admin account status")
                    return _json_error("Service temporarily unavailable", 503)
            csrf_error = _require_csrf()
            if csrf_error:
                return csrf_error
            return handler(*args, **kwargs)
        return wrapped
    return decorate


def _login_result(identity: dict[str, Any]):
    session.clear()
    session["identity"] = identity
    session["csrf_token"] = secrets.token_urlsafe(32)
    return jsonify({"user": identity, "csrfToken": session["csrf_token"]})


@api.get("/healthz")
def healthcheck():
    try:
        _db(lambda client: client.query_raw("SELECT 1"))
    except Exception:
        logger.exception("Database health check failed")
        return _json_error("Database is unavailable", 503)
    return jsonify({"status": "ok", "database": "ok"})


def _public_review_data(
    reviews: list[Any],
    bookings_by_id: dict[str, Any] | None = None,
    packages_by_id: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    result = []
    bookings_map = bookings_by_id or {}
    packages_map = packages_by_id or {}
    for review in reviews:
        if review.rating is None or not (review.message or "").strip():
            continue
        order = getattr(review, "order", None)
        product_ids = []
        product_name = None
        product_image = None
        if order and getattr(order, "items", None):
            for it in order.items:
                prod = getattr(it, "product", None)
                if prod:
                    product_ids.append(str(prod.sku or prod.id))
                    if product_name is None:
                        product_name = prod.name
                        product_image = prod.imageUrl
                else:
                    ccr = getattr(it, "customCakeRequest", None)
                    if ccr and product_name is None:
                        occ = str(getattr(ccr, "occasion", "") or "").strip()
                        product_name = f"Custom Cake ({occ})" if occ else "Custom Cake"
                        ref_imgs = getattr(ccr, "referenceImages", None) or []
                        if ref_imgs:
                            first_img = ref_imgs[0]
                            if getattr(first_img, "id", None):
                                product_image = f"/api/v1/customer/custom-cake-reference-images/{first_img.id}/image"
        booking_id = getattr(review, "bookingId", None)
        if product_name is None and booking_id and str(booking_id) in bookings_map:
            bk = bookings_map[str(booking_id)]
            product_name = str(getattr(bk, "packageTitle", None) or getattr(bk, "eventType", None) or "Event Package").strip()
            pkg_id = str(getattr(bk, "packageId", None) or "").strip()
            if pkg_id and pkg_id in packages_map:
                product_image = getattr(packages_map[pkg_id], "imageUrl", None) or ""
        result.append({
            "id": review.id,
            "orderId": review.orderId,
            "bookingId": booking_id,
            "productIds": product_ids,
            "productId": product_ids[0] if product_ids else "",
            "productName": product_name or "",
            "productImage": product_image or "",
            "name": (review.customerName or "").strip().split()[0]
            if (review.customerName or "").strip()
            else "Customer",
            "rating": review.rating,
            "message": review.message,
            "submittedAt": review.submittedAt,
        })
    return result


def _is_promo_active_now(promo, now_utc: datetime) -> bool:
    if not getattr(promo, "isActive", True):
        return False
    s_dt = getattr(promo, "startDate", None)
    e_dt = getattr(promo, "endDate", None)
    if s_dt is not None:
        s_cmp = s_dt.replace(tzinfo=timezone.utc) if s_dt.tzinfo is None else s_dt
        if now_utc < s_cmp:
            return False
    if e_dt is not None:
        e_cmp = e_dt.replace(tzinfo=timezone.utc) if e_dt.tzinfo is None else e_dt
        if e_cmp.hour == 0 and e_cmp.minute == 0 and e_cmp.second == 0:
            e_cmp = e_cmp + timedelta(days=1) - timedelta(seconds=1)
        if now_utc > e_cmp:
            return False
    return True


def _promo_targets_from_record(promo) -> list[str]:
    desc = str(getattr(promo, "description", "") or "").strip()
    if desc:
        return [part.strip().lower() for part in desc.split(",") if part.strip()]
    return []


def _compute_best_promo_discount(
    promos,
    subtotal: Decimal,
    candidate_targets: list[str],
    now_utc: datetime,
) -> Decimal:
    norm_candidates = {str(c).strip().lower() for c in candidate_targets if str(c or "").strip()}
    best_discount = Decimal("0.00")
    for promo in promos:
        if not _is_promo_active_now(promo, now_utc):
            continue
        targets = _promo_targets_from_record(promo)
        if targets and "all offerings" not in targets:
            if not (norm_candidates & set(targets)):
                continue
        val = Decimal(str(getattr(promo, "discountValue", 0) or 0))
        if val <= 0:
            continue
        d_type = str(getattr(promo, "discountType", "percentage") or "percentage").strip().lower()
        if d_type in {"fixed", "fixed_amount", "amount", "flat"}:
            disc = min(subtotal, val)
        else:
            pct = min(Decimal("100"), val)
            disc = subtotal * pct / Decimal("100")
        disc = disc.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if disc > best_discount:
            best_discount = disc
    return best_discount


@api.get("/public/feedback")
def public_feedback():
    try:
        limit = min(200, max(1, int(request.args.get("limit", "60"))))
        offset = max(0, int(request.args.get("offset", "0")))
    except ValueError:
        return _json_error("limit and offset must be integers", 400)

    async def load_feedback(client: Prisma):
        return await client.customerfeedback.find_many(
            where={
                "rating": {"not": None},
                "NOT": {"status": {"in": ["hidden", "rejected"]}},
            },
            include={"order": {"include": {"items": {"include": {"product": True}}}}},
            order=[{"rating": "desc"}, {"submittedAt": "desc"}],
            take=limit,
            skip=offset,
        )

    try:
        reviews = _db(load_feedback)
        resp = jsonify({
            "reviews": _serialize(_public_review_data(reviews)),
            "limit": limit,
            "offset": offset,
        })
        resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
        return resp
    except Exception:
        logger.exception("Could not load customer reviews")
        return _json_error("Could not load customer reviews", 500)


@api.get("/customer/reviews")
@_authenticated({"customer"})
def customer_reviews():
    identity = _current_identity()

    async def load_customer_reviews(client: Prisma):
        reviews = await client.customerfeedback.find_many(
            where={"customerId": identity["id"], "rating": {"not": None}},
            include={
                "order": {
                    "include": {
                        "items": {
                            "include": {
                                "product": True,
                                "customCakeRequest": {"include": {"referenceImages": True}},
                            }
                        }
                    }
                }
            },
            order={"submittedAt": "desc"},
        )
        booking_ids = list({
            str(r.bookingId).strip()
            for r in reviews
            if getattr(r, "bookingId", None) and str(r.bookingId).strip()
        })
        bookings_by_id: dict[str, Any] = {}
        packages_by_id: dict[str, Any] = {}
        if booking_ids:
            bks = await client.cateringbooking.find_many(where={"id": {"in": booking_ids}})
            bookings_by_id = {str(b.id): b for b in bks}
            pkg_ids = list({
                str(b.packageId).strip()
                for b in bks
                if getattr(b, "packageId", None) and str(b.packageId).strip()
            })
            if pkg_ids:
                pkgs = await client.cateringpackage.find_many(where={"id": {"in": pkg_ids}})
                packages_by_id = {str(p.id): p for p in pkgs}
        return reviews, bookings_by_id, packages_by_id

    try:
        reviews, bookings_by_id, packages_by_id = _db(load_customer_reviews)
        return jsonify({"reviews": _serialize(_public_review_data(reviews, bookings_by_id, packages_by_id))})
    except Exception:
        logger.exception("Could not load customer's own reviews")
        return _json_error("Could not load your reviews", 500)


_CATALOG_CACHE: dict[int | None, tuple[float, dict[str, Any], str]] = {}
_CATALOG_CACHE_TTL_SECONDS = 30.0
_IMAGE_CACHE: OrderedDict[tuple[str, int], tuple[bytes, str, str]] = OrderedDict()
_IMAGE_CACHE_MAX_ITEMS = 96


def _clear_catalog_and_image_caches() -> None:
    _CATALOG_CACHE.clear()
    _IMAGE_CACHE.clear()


def _get_cached_image(kind: str, image_id: int) -> tuple[bytes, str, str] | None:
    key = (kind, image_id)
    entry = _IMAGE_CACHE.get(key)
    if entry is not None:
        _IMAGE_CACHE.move_to_end(key)
    return entry


def _put_cached_image(kind: str, image_id: int, raw_bytes: bytes, mime: str) -> str:
    etag = f'"{hashlib.sha1(raw_bytes).hexdigest()[:16]}"'
    key = (kind, image_id)
    _IMAGE_CACHE[key] = (raw_bytes, mime, etag)
    _IMAGE_CACHE.move_to_end(key)
    while len(_IMAGE_CACHE) > _IMAGE_CACHE_MAX_ITEMS:
        _IMAGE_CACHE.popitem(last=False)
    return etag


def _etag_matches(etag: str) -> bool:
    inm = request.headers.get("If-None-Match", "")
    if not inm:
        return False
    return etag in [part.strip() for part in inm.split(",")] or inm.strip() == "*"
_BOOKED_DATES_CACHE: tuple[float, dict[str, int]] | None = None


@api.get("/catalog/version")
def public_catalog_version():
    """Lightweight fingerprint of public storefront catalog tables for instant live updates."""
    async def fetch_fingerprint(client: Prisma):
        rows = await client.query_raw(
            'SELECT '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "Product") AS "p", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "CateringPackage") AS "pkg", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "Promotion") AS "pr", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "CustomizationOption") AS "co", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "PortfolioImage") AS "pi", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("updatedAt")::text, \'\') FROM "Branch") AS "br", '
            '(SELECT COUNT(*)::text || \':\' || COALESCE(MAX("submittedAt")::text, \'\') FROM "CustomerFeedback") AS "fb", '
            '(SELECT COALESCE(MAX("updatedAt")::text, \'\') FROM "SystemSetting") AS "ss"'
        )
        row = rows[0] if rows else {}
        raw = "|".join(str(row.get(k) or "") for k in ("p", "pkg", "pr", "co", "pi", "br", "fb", "ss"))
        return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]

    try:
        version = _db(fetch_fingerprint)
    except Exception:
        logger.exception("Could not compute catalog version")
        return _json_error("Could not check catalog version", 500)
    resp = jsonify({"version": version})
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    return resp


@api.get("/catalog")
def public_catalog():
    requested_branch_id = request.args.get("branchId")
    branch_id = None
    if requested_branch_id is not None:
        try:
            branch_id = int(requested_branch_id)
        except ValueError:
            return _json_error("branchId must be an integer", 400)
        if branch_id <= 0:
            return _json_error("branchId must be a positive integer", 400)

    bypass_cache = bool(request.args.get("v") or request.args.get("fresh"))
    cached_entry = _CATALOG_CACHE.get(branch_id)
    now_mono = time.monotonic()
    if not bypass_cache and cached_entry is not None and (now_mono - cached_entry[0]) < _CATALOG_CACHE_TTL_SECONDS:
        _, cached_payload, cached_etag = cached_entry
        if _etag_matches(cached_etag):
            resp = Response(status=304)
            resp.headers["ETag"] = cached_etag
            resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
            return resp
        resp = jsonify(cached_payload)
        resp.headers["ETag"] = cached_etag
        resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
        return resp

    async def load_catalog(client: Prisma):
        product_where: dict[str, Any] = {"isActive": True, "showOnline": True}
        (
            products,
            categories,
            portfolio_rows,
            options,
            branches,
            catering_packages,
            sold_count_rows,
            customer_feedback,
            promotions,
        ) = await asyncio.gather(
            client.product.find_many(where=product_where),
            client.productcategory.find_many(where={"isActive": True}),
            client.query_raw(
                'SELECT "id", "title", "altText", "imageUrl", "sortOrder", "isActive", '
                '("imageData" IS NOT NULL AND "imageData" <> \'\') AS "hasImageData" '
                'FROM "PortfolioImage" '
                'WHERE "isActive" = TRUE '
                'ORDER BY "sortOrder" ASC'
            ),
            client.customizationoption.find_many(
                where={"isActive": True},
            ),
            client.branch.find_many(where={"isActive": True}, include={"settings": True}, order={"id": "asc"}),
            client.cateringpackage.find_many(
                where={"isActive": True},
            ),
            client.query_raw(
                'SELECT oi."productId", COALESCE(SUM(oi."quantity"), 0)::int AS "soldCount" '
                'FROM "OrderItem" oi '
                'JOIN "Order" o ON o."id" = oi."orderId" '
                'WHERE oi."productId" IS NOT NULL AND o."status" = \'completed\' '
                'GROUP BY oi."productId"'
            ),
            client.customerfeedback.find_many(
                where={
                    "rating": {"not": None},
                    "NOT": {"status": {"in": ["hidden", "rejected"]}},
                },
                order=[{"rating": "desc"}, {"submittedAt": "desc"}],
                take=60,
            ),
            client.promotion.find_many(
                where={"isActive": True},
            ),
        )
        inventory_rows = []
        product_images = []
        if products:
            product_ids = [product.id for product in products]
            placeholders = ", ".join(
                f"${index}" for index in range(1, len(product_ids) + 1)
            )
            inventory_rows, product_images = await asyncio.gather(
                client.query_raw(
                    'SELECT "productId", "branchId", "quantity" '
                    'FROM "BranchInventory" '
                    f'WHERE "productId" IN ({placeholders})',
                    *product_ids,
                ),
                client.query_raw(
                    'SELECT "id", "productId", "sortOrder" FROM "ProductImage" '
                    f'WHERE "productId" IN ({placeholders})',
                    *product_ids,
                ),
            )
        inventory_by_product: dict[int, dict[int, int]] = {}
        for inventory in inventory_rows:
            inventory_by_product.setdefault(inventory["productId"], {})[
                inventory["branchId"]
            ] = inventory["quantity"]

        options.sort(key=lambda option: (option.step, option.sortOrder))
        catering_packages.sort(key=lambda package: package.sortOrder)
        sold_counts: dict[int, int] = {
            int(row["productId"]): int(row["soldCount"] or 0)
            for row in sold_count_rows
            if row.get("productId") is not None
        }
        product_data = _serialize(products)
        active_branches = [
            {"id": branch.id, "name": branch.name}
            for branch in branches
        ]
        if branch_id is not None:
            product_data = [
                product
                for product in product_data
                if product["id"] not in inventory_by_product
                or inventory_by_product[product["id"]].get(branch_id, 0) > 0
            ]
        for product in product_data:
            inventory_by_branch = inventory_by_product.get(product["id"], {})
            product["branchAvailability"] = (
                [
                    {
                        "branchId": branch["id"],
                        "branchName": branch["name"],
                        "quantity": inventory_by_branch.get(branch["id"], 0),
                        "available": inventory_by_branch.get(branch["id"], 0) > 0,
                    }
                    for branch in active_branches
                ]
                if product["id"] in inventory_by_product
                else None
            )
        _add_product_image_urls(product_data, _serialize(product_images))
        portfolio_data = []
        for row in portfolio_rows:
            has_img = bool(row.get("hasImageData"))
            portfolio_data.append({
                "id": row["id"],
                "title": row.get("title"),
                "altText": row.get("altText"),
                "imageUrl": f"/api/v1/portfolio-images/{row['id']}/image" if has_img else row.get("imageUrl"),
                "sortOrder": row.get("sortOrder", 0),
                "isActive": bool(row.get("isActive", True)),
            })
        if branch_id is not None and not any(
            branch.id == branch_id for branch in branches
        ):
            return None
        for product in product_data:
            product["soldCount"] = sold_counts.get(product["id"], 0)
            product["tags"] = [product["tag"]] if product.get("tag") else []
        now_utc = datetime.now(timezone.utc)
        active_promotions = [p for p in promotions if _is_promo_active_now(p, now_utc)]
        return {
            "products": product_data,
            "categories": categories,
            "portfolioImages": portfolio_data,
            "customizationOptions": options,
            "branches": branches,
            "cateringPackages": catering_packages,
            "promotions": active_promotions,
            "reviews": _public_review_data(customer_feedback),
        }

    try:
        catalog = _db(load_catalog)
        if catalog is None:
            return _json_error("Selected branch is unavailable", 404)
        payload = _serialize(catalog)
        payload_etag = f'"{hashlib.sha1(json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")).hexdigest()[:16]}"'
        _CATALOG_CACHE[branch_id] = (time.monotonic(), payload, payload_etag)
        if not bypass_cache and _etag_matches(payload_etag):
            resp = Response(status=304)
            resp.headers["ETag"] = payload_etag
            resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
            return resp
        resp = jsonify(payload)
        resp.headers["ETag"] = payload_etag
        resp.headers["Cache-Control"] = (
            "no-store, no-cache, must-revalidate"
            if bypass_cache
            else "public, max-age=30, stale-while-revalidate=60"
        )
        return resp
    except Exception:
        logger.exception("Could not load the customer catalog")
        return _json_error("Could not load catalog data", 500)


@api.get("/portfolio-images/<int:image_id>/image")
def public_portfolio_image(image_id: int):
    cached = _get_cached_image("portfolio", image_id)
    if cached is not None:
        image_bytes, safe_mime, etag = cached
        if _etag_matches(etag):
            resp = Response(status=304)
            resp.headers["ETag"] = etag
            resp.headers["Cache-Control"] = "public, max-age=86400, immutable"
            return resp
        response = Response(image_bytes, mimetype=safe_mime)
        response.headers["ETag"] = etag
        response.headers["Cache-Control"] = "public, max-age=86400, immutable"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    async def load_image(client: Prisma):
        image = await client.portfolioimage.find_first(
            where={"id": image_id, "isActive": True}
        )
        return image

    try:
        image = _db(load_image)
    except Exception:
        logger.exception("Could not load portfolio image %s", image_id)
        return _json_error("Could not load portfolio image", 500)
    if image is None or not image.imageData or not image.contentType:
        return _json_error("Portfolio image not found", 404)
    allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    safe_mime = str(image.contentType).strip().lower()
    if safe_mime not in allowed_mimes:
        return _json_error("Unsupported portfolio image type", 415)
    try:
        image_bytes = base64.b64decode(image.imageData, validate=True)
    except (binascii.Error, ValueError):
        logger.error("Stored portfolio image %s has invalid image data", image_id)
        return _json_error("Portfolio image is unavailable", 500)
    etag = _put_cached_image("portfolio", image_id, image_bytes, safe_mime)
    if _etag_matches(etag):
        resp = Response(status=304)
        resp.headers["ETag"] = etag
        resp.headers["Cache-Control"] = "public, max-age=86400, immutable"
        return resp
    response = Response(image_bytes, mimetype=safe_mime)
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "public, max-age=86400, immutable"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@api.get("/product-images/<int:image_id>/image")
def public_product_image(image_id: int):
    cached = _get_cached_image("product", image_id)
    if cached is not None:
        image_bytes, safe_mime, etag = cached
        if _etag_matches(etag):
            resp = Response(status=304)
            resp.headers["ETag"] = etag
            resp.headers["Cache-Control"] = "public, max-age=86400, immutable"
            return resp
        response = Response(image_bytes, mimetype=safe_mime)
        response.headers["ETag"] = etag
        response.headers["Cache-Control"] = "public, max-age=86400, immutable"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    async def load_image(client: Prisma):
        return await client.productimage.find_first(
            where={"id": image_id, "product": {"is": {"isActive": True}}}
        )

    try:
        image = _db(load_image)
    except Exception:
        logger.exception("Could not load product image %s", image_id)
        return _json_error("Could not load product image", 500)
    if image is None or not image.imageData or not image.contentType:
        return _json_error("Product image not found", 404)
    allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    safe_mime = str(image.contentType).strip().lower()
    if safe_mime not in allowed_mimes:
        return _json_error("Unsupported product image type", 415)
    try:
        image_bytes = base64.b64decode(image.imageData, validate=True)
    except (binascii.Error, ValueError):
        logger.error("Stored product image %s has invalid image data", image_id)
        return _json_error("Product image is unavailable", 500)
    etag = _put_cached_image("product", image_id, image_bytes, safe_mime)
    if _etag_matches(etag):
        resp = Response(status=304)
        resp.headers["ETag"] = etag
        resp.headers["Cache-Control"] = "public, max-age=86400, immutable"
        return resp
    response = Response(image_bytes, mimetype=safe_mime)
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "public, max-age=86400, immutable"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@api.post("/admin/stock-requests")
def create_stock_request():
    permission_error = _authorize_resource(RESOURCES["inventory-lots"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A valid stock request payload is required", 400)

    product_name = str(data.get("productName") or "").strip()
    if not product_name or len(product_name) > 200:
        return _json_error("A valid product name is required", 400)
    try:
        qty = int(data.get("qty"))
    except (TypeError, ValueError):
        return _json_error("Requested quantity must be a positive integer", 400)
    if qty < 1 or qty > 10000:
        return _json_error("Requested quantity must be between 1 and 10,000", 400)

    target_branch_id: int | None = None

    ref = str(data.get("ref") or "").strip()[:60]
    product_id = str(data.get("productId") or "").strip()[:80]
    needed_by = str(data.get("date") or "ASAP").strip()[:40] or "ASAP"
    reason = str(data.get("reason") or "").strip()[:500] or "Restock requested by branch manager."

    identity = _current_identity()
    try:
        source_branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)

    async def save_request(client: Prisma):
        source_branch = (
            await client.branch.find_unique(where={"id": source_branch_id})
            if source_branch_id is not None
            else None
        )
        source_name = source_branch.name if source_branch else "Branch"

        target_branch = None
        target_name = "Owner / Main Supply"

        notif_branch_id = target_branch.id if target_branch else source_branch_id
        notif_id = f"stock-req-{int(datetime.now().timestamp() * 1000)}-{secrets.token_hex(3)}"
        created = await client.notification.create(data=_prepare_model_data(
            "notification",
            {
                "id": notif_id,
                "branchId": notif_branch_id,
                "category": "Inventory",
                "categoryKey": "inventory",
                "priority": "normal",
                "iconType": "inventory",
                "title": f"Stock Request ({source_name} → {target_name}): {product_name} ({qty} units)",
                "message": f"From: {source_name} | Request From: {target_name} | Needed by: {needed_by} | {reason}",
                "details": {
                    "ref": ref,
                    "productId": product_id,
                    "productName": product_name,
                    "qty": qty,
                    "sourceBranchId": source_branch_id,
                    "sourceBranchName": source_name,
                    "targetBranchId": target_branch.id if target_branch else None,
                    "targetBranchName": target_name,
                    "preferredDate": needed_by,
                    "reason": reason,
                },
            },
            creating=True,
        ))
        if target_branch is None:
            await _ensure_notification_role_read_columns(client)
            await client.execute_raw(
                'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                False,
                True,
                str(created.id),
            )
        await _write_audit_log(
            client,
            identity,
            "stock_request_created",
            "Notification",
            created.id,
            source_branch_id,
            {
                "productName": product_name,
                "qty": qty,
                "sourceBranchId": source_branch_id,
                "targetBranchId": target_branch.id if target_branch else None,
                "targetBranchName": target_name,
            },
        )
        return created, target_name

    try:
        created, target_name = _db(save_request)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not submit branch stock request")
        return _json_error("Could not submit stock request", 500)
    return jsonify({"item": _serialize(created), "targetBranchName": target_name}), 201


@api.post("/admin/branch-inventory/receive")
def receive_branch_inventory():
    permission_error = _authorize_resource(RESOURCES["inventory-lots"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    supported_fields = {
        "productId", "newProduct", "batchCode", "quantity", "minStock",
        "unit", "receivedAt", "expiresAt", "unitPrice", "stockRequestId",
        "missingReason", "missingReasonLabel",
        "wasteReason", "wasteReasonLabel",
    }
    if not isinstance(data, dict) or set(data) - supported_fields:
        return _json_error("A valid product delivery is required", 400)
    product_id = data.get("productId")
    new_product = data.get("newProduct")
    if (product_id is None) == (new_product is None):
        return _json_error("Select an existing product or provide a new product", 400)
    if product_id is not None and (
        type(product_id) is not int or product_id <= 0
    ):
        return _json_error("productId must be a positive integer", 400)
    if new_product is not None:
        product_fields = {"sku", "name", "category", "basePrice", "description"}
        if (
            not isinstance(new_product, dict)
            or set(new_product) - product_fields
            or not {"sku", "name", "category", "basePrice"} <= set(new_product)
        ):
            return _json_error("New product details are invalid", 400)
        sku = new_product["sku"]
        name = new_product["name"]
        category = new_product["category"]
        description = new_product.get("description", "")
        if (
            not isinstance(sku, str)
            or not re.fullmatch(r"[A-Za-z0-9._-]{1,40}", sku.strip())
            or not isinstance(name, str)
            or not name.strip()
            or len(name.strip()) > 120
            or not isinstance(category, str)
            or not category.strip()
            or len(category.strip()) > 60
            or not isinstance(description, str)
            or len(description) > 1000
        ):
            return _json_error("Enter a valid product SKU, name, category, and description", 400)
        try:
            base_price = Decimal(str(new_product["basePrice"]))
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("Product price must be a valid amount", 400)
        if not base_price.is_finite() or not Decimal("0") < base_price <= Decimal("1000000"):
            return _json_error("Product price must be between 0 and 1,000,000", 400)
        new_product_data = {
            "sku": sku.strip(),
            "name": name.strip(),
            "category": category.strip(),
            "description": description.strip() or None,
            "basePrice": base_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            "isActive": True,
            "showOnline": True,
            "showPOS": True,
        }
    else:
        new_product_data = None

    quantity = data.get("quantity")
    raw_min_stock = data.get("minStock")
    min_stock_provided = raw_min_stock is not None
    min_stock = raw_min_stock if min_stock_provided else 5
    if type(quantity) is not int or not 1 <= quantity <= 100000:
        return _json_error("Quantity must be an integer between 1 and 100,000", 400)
    if type(min_stock) is not int or not 0 <= min_stock <= 100000:
        return _json_error("Minimum stock must be an integer between 0 and 100,000", 400)
    batch_code = data.get("batchCode")
    unit = data.get("unit") or "pcs"
    received_at = data.get("receivedAt")
    expires_at = data.get("expiresAt")
    if not isinstance(batch_code, str) or not batch_code.strip() or len(batch_code.strip()) > 80:
        return _json_error("Batch code must be between 1 and 80 characters", 400)
    if not isinstance(unit, str) or not unit.strip() or len(unit.strip()) > 20:
        return _json_error("A valid inventory unit is required", 400)
    if not isinstance(received_at, str):
        return _json_error("Received date must be a valid ISO date", 400)
    try:
        date.fromisoformat(received_at)
        if expires_at:
            date.fromisoformat(expires_at)
    except (TypeError, ValueError):
        return _json_error("Received and expiry dates must be valid ISO dates", 400)
    if expires_at and expires_at < received_at:
        return _json_error("Expiry date cannot be before the received date", 400)
    today_iso = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    if received_at > today_iso:
        return _json_error("Delivery received date cannot be in the future", 400)
    if expires_at and expires_at < today_iso:
        return _json_error("Expiry date cannot be in the past", 400)
    raw_unit_price = data.get("unitPrice")
    if raw_unit_price is None or raw_unit_price == "":
        unit_price = None
    else:
        try:
            unit_price = Decimal(str(raw_unit_price))
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("Unit cost must be a valid amount", 400)
        if not unit_price.is_finite() or not Decimal("0") <= unit_price <= Decimal("1000000"):
            return _json_error("Unit cost must be between 0 and 1,000,000", 400)

    raw_stock_req_id = data.get("stockRequestId")
    stock_request_id = str(raw_stock_req_id).strip()[:120] if isinstance(raw_stock_req_id, str) and raw_stock_req_id.strip() else None
    allowed_missing_reasons = {
        "expired": "Expired (past sell-by date)",
        "spoiled": "Spoiled / Damaged",
        "broken": "Dropped / Broken",
        "quality": "Quality defect",
        "return": "Customer return",
        "overproduction": "Overproduction",
        "storage": "Storage / temperature issue",
        "theft": "Theft / Loss",
        "missing": "Missing",
        "other": "Other (specify in notes)",
    }
    raw_missing_reason = str(data.get("missingReason") or data.get("wasteReason") or "").strip().lower()[:60]
    missing_reason = raw_missing_reason if raw_missing_reason in allowed_missing_reasons else ""
    raw_missing_reason_label = str(data.get("missingReasonLabel") or data.get("wasteReasonLabel") or "").strip()[:120]
    missing_reason_label = allowed_missing_reasons.get(missing_reason) or raw_missing_reason_label

    identity = _current_identity()
    if identity.get("role") == "admin" and new_product_data is not None:
        return _json_error("Only owner administrators can create new catalog products", 403)
    try:
        branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    if branch_id is None:
        return _json_error("Select a branch before receiving inventory", 400)

    async def receive(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            branch = await transaction.branch.find_unique(where={"id": branch_id})
            if branch is None or not branch.isActive:
                raise ValueError("Selected branch is unavailable")
            if new_product_data is not None:
                if await transaction.product.find_unique(
                    where={"sku": new_product_data["sku"]}
                ):
                    raise ValueError("That product SKU is already in use")
                product = await transaction.product.create(data=_prepare_model_data(
                    "product",
                    new_product_data,
                    creating=True,
                ))
            else:
                product = await transaction.product.find_unique(where={"id": product_id})
                if product is None or not product.isActive:
                    raise ValueError("Select an active product")

            if identity.get("role") == "admin":
                req_notifs = await transaction.notification.find_many(
                    where={
                        "id": {"startswith": "stock-req-"},
                    },
                    order={"createdAt": "desc"},
                    take=200,
                )
                prod_name_lc = str(product.name or "").strip().lower()
                prod_sku_lc = str(product.sku or "").strip().lower()
                approved_candidates: list[tuple[int, Any, dict[str, Any]]] = []
                for rn in req_notifs:
                    det = rn.details if isinstance(rn.details, dict) else {}
                    src_id = det.get("sourceBranchId")
                    try:
                        src_id_int = int(src_id) if src_id not in (None, "") else None
                    except (TypeError, ValueError):
                        src_id_int = None
                    if src_id_int is not None:
                        if src_id_int != branch_id:
                            continue
                    elif rn.branchId != branch_id:
                        continue
                    if str(det.get("status") or "").strip().lower() != "approved":
                        continue
                    det_pid = det.get("productId")
                    det_pid_str = str(det_pid).strip() if det_pid is not None else ""
                    det_pname = str(det.get("productName") or "").strip().lower()
                    pid_match = bool(
                        det_pid_str
                        and (
                            det_pid_str == str(product.id)
                            or (prod_sku_lc and det_pid_str.lower() == prod_sku_lc)
                        )
                    )
                    name_match = bool(prod_name_lc and det_pname == prod_name_lc)
                    if pid_match or name_match:
                        try:
                            q_val = int(det.get("approvedQty") or det.get("qty") or 0)
                        except (TypeError, ValueError):
                            q_val = 0
                        if q_val > 0:
                            approved_candidates.append((q_val, rn, dict(det)))
                if not approved_candidates:
                    raise ValueError(
                        f"No approved stock request found for {product.name}. Submit a stock request and wait for Owner approval first."
                    )
                chosen = None
                if stock_request_id:
                    chosen = next((c for c in approved_candidates if str(c[1].id) == stock_request_id), None)
                if chosen is None:
                    chosen = max(approved_candidates, key=lambda c: c[0])
                matched_approved_qty, matched_stock_req, matched_stock_req_det = chosen
                if quantity > matched_approved_qty:
                    raise ValueError(
                        f"Logged quantity ({quantity}) exceeds the approved requested stock ({matched_approved_qty}) for {product.name}."
                    )
                missing_qty = max(0, matched_approved_qty - quantity)
                if missing_qty > 0 and not missing_reason:
                    raise ValueError(
                        f"Logged quantity ({quantity}) is below approved stock ({matched_approved_qty}). Please select a reason for the missing units."
                    )
                now_iso = datetime.now(timezone.utc).isoformat()
                matched_stock_req_det["status"] = "Received"
                matched_stock_req_det["receivedQty"] = quantity
                matched_stock_req_det["missingQty"] = missing_qty
                if missing_qty > 0:
                    matched_stock_req_det["missingReason"] = missing_reason
                    matched_stock_req_det["missingReasonLabel"] = missing_reason_label or allowed_missing_reasons[missing_reason]
                matched_stock_req_det["receivedAt"] = now_iso
                matched_stock_req_det["receivedBy"] = identity.get("name") or identity.get("email") or "Branch Admin"
                await transaction.notification.update(
                    where={"id": matched_stock_req.id},
                    data={"details": Json(matched_stock_req_det), "isRead": True},
                )
                reason_suffix = f" — {matched_stock_req_det.get('missingReasonLabel')}" if missing_qty > 0 and matched_stock_req_det.get("missingReasonLabel") else ""
                await _create_admin_notification(
                    transaction,
                    branch_id=None,
                    category="Inventory",
                    priority="low",
                    title=f"Stock Received — {branch.name}",
                    message=(
                        f"{branch.name} received {quantity} of {matched_approved_qty} approved units of {product.name}"
                        + (f" ({missing_qty} missing{reason_suffix})." if missing_qty > 0 else ".")
                    ),
                )

            branch_inventory = await transaction.branchinventory.find_first(
                where={"branchId": branch_id, "productId": product.id}
            )
            if branch_inventory is None:
                await transaction.branchinventory.create(data=_prepare_model_data(
                    "branchinventory",
                    {
                        "branchId": branch_id,
                        "productId": product.id,
                        "quantity": quantity,
                        "price": product.basePrice,
                        "lowStockThreshold": min_stock,
                    },
                    creating=True,
                ))
            else:
                inv_update: dict[str, Any] = {"quantity": {"increment": quantity}}
                if min_stock_provided:
                    inv_update["lowStockThreshold"] = min_stock
                await transaction.branchinventory.update(
                    where={"id": branch_inventory.id},
                    data=inv_update,
                )
            effective_unit_price = (
                unit_price
                if unit_price is not None
                else Decimal(str(product.cost if product.cost is not None else product.basePrice or 0))
            )
            lot = await transaction.inventorylot.create(data=_prepare_model_data(
                "inventorylot",
                {
                    "branchId": branch_id,
                    "productId": product.id,
                    "itemName": product.name,
                    "category": product.category or (new_product_data or {}).get("category") or "Uncategorized",
                    "batchCode": batch_code.strip(),
                    "quantity": quantity,
                    "minStock": min_stock,
                    "unit": unit.strip(),
                    "receivedAt": received_at,
                    "expiresAt": expires_at or None,
                    "unitPrice": effective_unit_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                },
                creating=True,
            ))
            await _write_audit_log(
                transaction,
                identity,
                "inventory_delivery_received",
                "Product",
                product.id,
                branch_id,
                {"sku": product.sku, "lotId": lot.id, "quantity": quantity},
            )
            return lot, product

    try:
        lot, product = _db(receive)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not receive product inventory at branch %s", branch_id)
        return _json_error("Could not save product delivery", 500)
    _CATALOG_CACHE.clear()
    return jsonify({"item": _serialize(lot), "product": _serialize(product)}), 201


@api.get("/admin/branch-inventory/products")
def receivable_branch_products():
    permission_error = _authorize_resource(RESOURCES["inventory-lots"])
    if permission_error:
        return permission_error
    identity = _current_identity()
    try:
        branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    if branch_id is None:
        return _json_error("Select a branch before viewing receivable products", 400)

    async def load_products(client: Prisma):
        products = await client.product.find_many(
            where={
                "isActive": True,
                "showPOS": True,
                "allowCustomization": False,
            },
            order={"name": "asc"},
            include={
                "branchInventories": True,
            },
        )
        product_ids = [product.id for product in products]
        inventory_lots = await client.inventorylot.find_many(
            where={
                "branchId": branch_id,
                "productId": {"in": product_ids},
            },
        ) if product_ids else []
        today_iso = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
        available_lots_by_product: dict[int, int] = {}
        tracked_products: set[int] = set()
        for lot in inventory_lots:
            if lot.productId is None:
                continue
            tracked_products.add(lot.productId)
            expiry_iso = str(lot.expiresAt or "")[:10]
            if not expiry_iso or expiry_iso >= today_iso:
                available_lots_by_product[lot.productId] = (
                    available_lots_by_product.get(lot.productId, 0)
                    + max(0, int(lot.quantity or 0))
                )

        product_images = await _load_product_images(
            client,
            [product.id for product in products],
        )
        images_by_product_id: dict[int, list[dict[str, Any]]] = {}
        for image in product_images:
            images_by_product_id.setdefault(image["productId"], []).append(image)

        result = []
        for product in products:
            all_invs = product.branchInventories or []
            branch_invs = [
                {
                    "id": inv.id,
                    "branchId": inv.branchId,
                    "productId": inv.productId,
                    "quantity": int(inv.quantity or 0),
                    "price": str(inv.price if inv.price is not None else product.basePrice),
                    "lowStockThreshold": int(inv.lowStockThreshold if inv.lowStockThreshold is not None else 5),
                }
                for inv in all_invs
                if inv.branchId == branch_id
            ]
            if not branch_invs:
                branch_invs = [{
                    "branchId": branch_id,
                    "productId": product.id,
                    "quantity": 0,
                    "price": str(product.basePrice),
                    "lowStockThreshold": 5,
                }]
            pos_available_quantity = (
                available_lots_by_product.get(product.id, 0)
                if product.id in tracked_products
                else branch_invs[0]["quantity"]
            )
            p_imgs = images_by_product_id.get(product.id, [])
            img_urls = [f"/api/v1/product-images/{img['id']}/image" for img in p_imgs]
            if product.imageUrl and product.imageUrl not in img_urls:
                img_urls.insert(0, product.imageUrl)
            result.append({
                "id": product.id,
                "sku": product.sku,
                "name": product.name,
                "category": product.category,
                "subCategory": product.subCategory,
                "basePrice": str(product.basePrice),
                "unitCost": str(product.cost or product.basePrice),
                "isActive": bool(product.isActive),
                "showPOS": bool(product.showPOS),
                "showOnline": bool(product.showOnline),
                "allowCustomization": bool(product.allowCustomization),
                "imageUrl": product.imageUrl or (img_urls[0] if img_urls else None),
                "imageUrls": img_urls,
                "branchInventories": branch_invs,
                "quantity": branch_invs[0]["quantity"],
                "posAvailableQuantity": pos_available_quantity,
                "imageCount": len(p_imgs) + int(
                    bool(product.imageUrl)
                    and not any(
                        str(product.imageUrl).endswith(f"/product-images/{image['id']}/image")
                        for image in p_imgs
                    )
                ),
                "canUploadImages": all(item.branchId == branch_id for item in all_invs),
            })
        return result

    try:
        items = _db(load_products)
        return jsonify({"items": items, "products": items})
    except Exception:
        logger.exception("Could not load products available for branch receiving")
        return _json_error("Could not load receivable products", 500)


@api.get("/admin/custom-cake-reference-images/<int:image_id>/image")
def admin_custom_cake_reference_image(image_id: int):
    resource = RESOURCES["custom-cake-reference-images"]
    permission_error = _authorize_resource(resource)
    if permission_error:
        return permission_error
    identity = _current_identity()
    try:
        branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    where: dict[str, Any] = {"id": image_id}
    if branch_id is not None:
        where["request"] = {"is": {"branchId": branch_id}}

    async def find_image(client: Prisma):
        return await client.customcakereferenceimage.find_first(where=where)

    try:
        image = _db(find_image)
    except Exception:
        logger.exception("Could not load custom cake reference image %s", image_id)
        return _json_error("Could not load reference image", 500)
    if image is None or not image.imageData or not image.contentType:
        return _json_error("Reference image not found", 404)
    allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    safe_mime = str(image.contentType).strip().lower()
    if safe_mime not in allowed_mimes:
        return _json_error("Unsupported reference image type", 415)
    try:
        image_bytes = base64.b64decode(image.imageData, validate=True)
    except (binascii.Error, ValueError):
        logger.error("Stored custom cake reference image %s is invalid", image_id)
        return _json_error("Reference image is unavailable", 500)
    response = Response(image_bytes, mimetype=safe_mime)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@api.get("/customer/custom-cake-reference-images/<int:image_id>/image")
@_authenticated({"customer"})
def customer_custom_cake_reference_image(image_id: int):
    identity = _current_identity()

    async def find_image(client: Prisma):
        return await client.customcakereferenceimage.find_first(
            where={
                "id": image_id,
                "request": {
                    "is": {
                        "OR": [
                            {"customerId": identity["id"]},
                            {"orderItems": {"some": {"order": {"is": {"customerId": identity["id"]}}}}},
                        ]
                    }
                },
            }
        )

    try:
        image = _db(find_image)
    except Exception:
        logger.exception("Could not load customer reference image %s", image_id)
        return _json_error("Could not load reference image", 500)
    if image is None or not image.imageData or not image.contentType:
        return _json_error("Reference image not found", 404)
    allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    safe_mime = str(image.contentType).strip().lower()
    if safe_mime not in allowed_mimes:
        return _json_error("Unsupported reference image type", 415)
    try:
        image_bytes = base64.b64decode(image.imageData, validate=True)
    except (binascii.Error, ValueError):
        logger.error("Stored custom cake reference image %s is invalid", image_id)
        return _json_error("Reference image is unavailable", 500)
    response = Response(image_bytes, mimetype=safe_mime)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@api.get("/admin/support-attachments/<int:attachment_id>/file")
def admin_support_ticket_attachment_file(attachment_id: int):
    resource = RESOURCES["support-attachments"]
    permission_error = _authorize_resource(resource)
    if permission_error:
        return permission_error

    async def find_attachment(client: Prisma):
        return await client.supportticketattachment.find_unique(
            where={"id": attachment_id},
            include={"ticket": True},
        )

    try:
        attachment = _db(find_attachment)
    except Exception:
        logger.exception("Could not load support attachment %s", attachment_id)
        return _json_error("Could not load the support attachment", 500)
    identity = _current_identity()
    if (
        attachment is None
        or (
            identity
            and identity.get("role") == "admin"
            and (
                attachment.ticket is None
                or attachment.ticket.branchId != _branch_id_for_identity(identity)
            )
        )
        or not attachment.fileData
    ):
        return _json_error("Support attachment not found", 404)
    try:
        file_bytes = base64.b64decode(attachment.fileData, validate=True)
    except (binascii.Error, ValueError):
        logger.error("Stored support attachment %s has invalid file data", attachment_id)
        return _json_error("Support attachment is unavailable", 500)

    allowed_types = {
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
    }
    content_type = attachment.contentType
    if content_type not in allowed_types:
        content_type = "application/octet-stream"
    file_name = re.sub(
        r"[^A-Za-z0-9._ -]",
        "_",
        os.path.basename(attachment.fileName.replace("\\", "/")),
    ).strip()[:180] or "support-attachment"
    response = Response(file_bytes, mimetype=content_type)
    response.headers["Content-Disposition"] = f'attachment; filename="{file_name}"'
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@api.get("/auth/csrf")
def csrf_token():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    return jsonify({"csrfToken": session["csrf_token"]})


@api.post("/auth/register")
def register_customer():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    name = data.get("name")
    email = data.get("email")
    password = data.get("password")
    if not all(isinstance(value, str) and value.strip() for value in (name, email, password)):
        return _json_error("name, email, and password are required", 400)
    if len(password) < 12:
        return _json_error("Password must contain at least 12 characters", 400)

    async def create_customer(client: Prisma):
        return await client.customer.create(data={
            "name": name.strip(),
            "email": email.strip().lower(),
            "phone": data.get("phone"),
            "passwordHash": generate_password_hash(password),
        })

    try:
        customer = _db(create_customer)
    except Exception:
        logger.exception("Customer registration failed")
        return _json_error("Could not register customer; the email may already be in use", 409)

    identity = {
        "id": customer.id,
        "role": "customer",
        "name": customer.name,
        "email": customer.email,
    }
    try:
        mfa_roles = _get_system_settings_row().get("mfaRoles") or []
    except Exception:
        logger.exception("Could not read system MFA policy during customer registration")
        return _json_error("Authentication policy service is temporarily unavailable. Please try again.", 503)

    if "customer" in mfa_roles:
        code = f"{secrets.randbelow(1000000):06d}"
        try:
            mfa_token = _create_mfa_challenge(
                identity=identity,
                code=code,
                trust_device=False,
                mark_email_verified=True,
                login_location=None,
            )
            session["pending_mfa"] = {"token": mfa_token}
        except Exception:
            logger.exception("Could not create registration MFA challenge")
            return _json_error("Account created, but verification could not be initialized. Please sign in to retry.", 503)
        try:
            send_email_message(
                recipient=customer.email,
                subject="Angeliz Cakes — Verify Your New Account",
                body=(
                    f"Welcome to Angeliz Cakes, {customer.name}!\n\n"
                    f"Your 6-digit verification code is: {code}\n\n"
                    "This code expires in 10 minutes. Enter it to complete your sign up."
                ),
            )
        except Exception:
            session.pop("pending_mfa", None)
            _delete_mfa_challenge(mfa_token)
            logger.exception("Could not send registration verification email")
            return _json_error("Account created, but we could not send the verification code email. Please sign in to retry.", 503)
        return jsonify({
            "mfaRequired": True,
            "role": "customer",
            "email": customer.email,
            "message": "Account created! Enter the 6-digit verification code sent to your email.",
        }), 202

    return _login_result(identity), 201


@api.post("/auth/email-verification/send")
@_authenticated({"customer"})
def send_customer_email_verification():
    identity = _current_identity()
    data = request.get_json(silent=True)
    raw_new_email = data.get("email") if isinstance(data, dict) else None
    requested_email = str(raw_new_email).strip().lower() if isinstance(raw_new_email, str) else ""

    async def find_customer(client: Prisma):
        return await client.customer.find_unique(where={"id": identity["id"]})

    try:
        customer = _db(find_customer)
    except Exception:
        logger.exception("Could not load customer for email verification")
        return _json_error("Could not start email verification", 503)
    if customer is None:
        return _json_error("Customer account not found", 404)

    current_email = (customer.email or "").strip().lower()
    is_email_change = bool(requested_email and requested_email != current_email)
    target_email = requested_email if is_email_change else current_email

    if is_email_change:
        if (
            len(target_email) > 254
            or " " in target_email
            or target_email.count("@") != 1
            or "." not in target_email.split("@")[1]
            or target_email.startswith("@")
            or target_email.endswith(".")
        ):
            return _json_error("Enter a valid email address", 400)

        async def check_email_taken(client: Prisma):
            return await client.customer.find_unique(where={"email": target_email})

        try:
            existing = _db(check_email_taken)
        except Exception:
            logger.exception("Could not check email availability")
            return _json_error("Could not start email verification", 503)
        if existing is not None and existing.id != customer.id:
            return _json_error("That email address is already in use", 409)
    elif customer.emailVerified:
        return jsonify({"emailVerified": True, "email": customer.email})

    now = datetime.now(timezone.utc)
    if customer.emailVerificationSentAt:
        sent_at = customer.emailVerificationSentAt
        if sent_at.tzinfo is None:
            sent_at = sent_at.replace(tzinfo=timezone.utc)
        wait_seconds = 60 - int((now - sent_at).total_seconds())
        if wait_seconds > 0:
            return _json_error(
                f"Please wait {wait_seconds} seconds before requesting another code",
                429,
            )

    code = f"{secrets.randbelow(1_000_000):06d}"
    secret_key = current_app.secret_key
    if not secret_key:
        logger.error("Email verification requires a configured session key")
        return _json_error("Email verification is not configured", 503)
    if isinstance(secret_key, str):
        secret_key = secret_key.encode("utf-8")
    hash_payload = (
        f"{customer.id}:{target_email}:{code}"
        if is_email_change
        else f"{customer.id}:{code}"
    )
    code_hash = hmac.new(
        secret_key,
        hash_payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    async def save_code(client: Prisma):
        return await client.customer.update(
            where={"id": customer.id},
            data={
                "emailVerificationCodeHash": code_hash,
                "emailVerificationExpiresAt": now + timedelta(minutes=10),
                "emailVerificationSentAt": now,
                "emailVerificationAttempts": 0,
            },
        )

    try:
        _db(save_code)
    except Exception:
        logger.exception("Could not save customer email verification code")
        return _json_error("Could not start email verification", 503)

    try:
        send_verification_code(target_email, code)
    except (EmailConfigurationError, OSError, TimeoutError):
        logger.exception("Could not send customer email verification code")

        async def clear_code(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "emailVerificationCodeHash": None,
                    "emailVerificationExpiresAt": None,
                    "emailVerificationAttempts": 0,
                },
            )

        try:
            _db(clear_code)
        except Exception:
            logger.exception("Could not clear unsent email verification code")
        return _json_error("Could not send a verification email", 503)

    if is_email_change:
        session["pending_email_change"] = target_email
    else:
        session.pop("pending_email_change", None)

    return jsonify({"message": f"A verification code was sent to {target_email}"})


@api.post("/auth/email-verification/verify")
@_authenticated({"customer"})
def verify_customer_email():
    data = request.get_json(silent=True)
    code = data.get("code") if isinstance(data, dict) else None
    raw_new_email = data.get("email") if isinstance(data, dict) else None
    if not isinstance(code, str) or len(code) != 6 or not code.isdigit():
        return _json_error("Enter the six-digit verification code", 400)

    identity = _current_identity()

    async def find_customer(client: Prisma):
        return await client.customer.find_unique(where={"id": identity["id"]})

    try:
        customer = _db(find_customer)
    except Exception:
        logger.exception("Could not load customer for email verification")
        return _json_error("Could not verify email", 503)
    if customer is None:
        return _json_error("Customer account not found", 404)

    current_email = (customer.email or "").strip().lower()
    requested_email = (
        str(raw_new_email).strip().lower()
        if isinstance(raw_new_email, str) and raw_new_email.strip()
        else str(session.get("pending_email_change") or "").strip().lower()
    )
    is_email_change = bool(requested_email and requested_email != current_email)
    target_email = requested_email if is_email_change else current_email

    if not is_email_change and customer.emailVerified:
        return jsonify({"emailVerified": True, "email": customer.email})
    if not customer.emailVerificationCodeHash or not customer.emailVerificationExpiresAt:
        return _json_error("Request a new verification code first", 400)

    now = datetime.now(timezone.utc)
    expires_at = customer.emailVerificationExpiresAt
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        async def clear_expired_code(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "emailVerificationCodeHash": None,
                    "emailVerificationExpiresAt": None,
                    "emailVerificationAttempts": 0,
                },
            )

        try:
            _db(clear_expired_code)
        except Exception:
            logger.exception("Could not clear expired email verification code")
            return _json_error("Could not verify email", 503)
        session.pop("pending_email_change", None)
        return _json_error("The verification code expired; request a new one", 400)

    attempts = customer.emailVerificationAttempts or 0
    if attempts >= 5:
        return _json_error("Too many incorrect codes; request a new one", 429)

    secret_key = current_app.secret_key
    if isinstance(secret_key, str):
        secret_key = secret_key.encode("utf-8")
    hash_payload = (
        f"{customer.id}:{target_email}:{code}"
        if is_email_change
        else f"{customer.id}:{code}"
    )
    expected_hash = hmac.new(
        secret_key,
        hash_payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(customer.emailVerificationCodeHash, expected_hash):
        new_attempts = attempts + 1

        async def record_failed_attempt(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "emailVerificationAttempts": new_attempts,
                    **(
                        {
                            "emailVerificationCodeHash": None,
                            "emailVerificationExpiresAt": None,
                            "emailVerificationAttempts": 0,
                        }
                        if new_attempts >= 5
                        else {}
                    ),
                },
            )

        try:
            _db(record_failed_attempt)
        except Exception:
            logger.exception("Could not record email verification attempt")
            return _json_error("Could not verify email", 503)
        if new_attempts >= 5:
            return _json_error("Too many incorrect codes; request a new one", 429)
        return _json_error("The verification code is incorrect", 400)

    if is_email_change:
        async def check_email_taken_verify(client: Prisma):
            return await client.customer.find_unique(where={"email": target_email})

        try:
            existing = _db(check_email_taken_verify)
        except Exception:
            logger.exception("Could not check email availability")
            return _json_error("Could not verify email", 503)
        if existing is not None and existing.id != customer.id:
            return _json_error("That email address is already in use", 409)

    async def mark_verified(client: Prisma):
        update_data: dict[str, Any] = {
            "emailVerified": True,
            "emailVerificationCodeHash": None,
            "emailVerificationExpiresAt": None,
            "emailVerificationSentAt": None,
            "emailVerificationAttempts": 0,
        }
        if is_email_change:
            update_data["email"] = target_email
        return await client.customer.update(
            where={"id": customer.id},
            data=update_data,
        )

    try:
        updated_customer = _db(mark_verified)
    except Exception:
        logger.exception("Could not mark customer email as verified")
        return _json_error("Could not verify email", 503)

    session.pop("pending_email_change", None)
    if is_email_change and isinstance(session.get("identity"), dict):
        session["identity"] = {**session["identity"], "email": updated_customer.email}
    return jsonify({"emailVerified": True, "email": updated_customer.email})


@api.post("/auth/password-reset/send")
def send_password_reset():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    email = data.get("email") if isinstance(data, dict) else None
    if not isinstance(email, str):
        return _json_error("Enter a valid email address", 400)
    email = email.strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return _json_error("Enter a valid email address", 400)

    generic_response = jsonify({
        "message": "If an account exists for that email, a reset code will be sent."
    })

    async def find_customer(client: Prisma):
        return await client.customer.find_unique(where={"email": email})

    try:
        customer = _db(find_customer)
    except Exception:
        logger.exception("Could not look up account for password reset")
        return _json_error("Password reset is temporarily unavailable", 503)
    if customer is None or not customer.passwordHash:
        return generic_response, 202

    now = datetime.now(timezone.utc)
    if customer.passwordResetSentAt:
        sent_at = customer.passwordResetSentAt
        if sent_at.tzinfo is None:
            sent_at = sent_at.replace(tzinfo=timezone.utc)
        if (now - sent_at).total_seconds() < 60:
            return generic_response, 202

    code = f"{secrets.randbelow(1_000_000):06d}"
    try:
        code_hash = _password_reset_code_hash(customer.id, code)
    except RuntimeError:
        logger.exception("Password reset is missing its signing secret")
        return _json_error("Password reset is temporarily unavailable", 503)

    async def save_code(client: Prisma):
        return await client.customer.update(
            where={"id": customer.id},
            data={
                "passwordResetCodeHash": code_hash,
                "passwordResetExpiresAt": now + timedelta(minutes=10),
                "passwordResetSentAt": now,
                "passwordResetAttempts": 0,
            },
        )

    try:
        _db(save_code)
    except Exception:
        logger.exception("Could not save customer password reset code")
        return _json_error("Password reset is temporarily unavailable", 503)

    try:
        send_password_reset_code(customer.email, code)
    except Exception as error:
        logger.exception("Could not send customer password reset email")

        async def clear_unsent_code(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "passwordResetCodeHash": None,
                    "passwordResetExpiresAt": None,
                    "passwordResetSentAt": None,
                    "passwordResetAttempts": 0,
                },
            )

        try:
            _db(clear_unsent_code)
        except Exception:
            logger.exception("Could not clear unsent password reset code")
        debug_email_errors = (
            os.getenv("APP_ENV", "").strip().lower() == "development"
            and os.getenv("EMAIL_DEBUG_ERRORS", "").strip().lower()
            in {"1", "true", "yes"}
        )
        if debug_email_errors:
            diagnostic = getattr(error, "diagnostic", type(error).__name__)
            return _json_error(f"Password reset email failed: {diagnostic}", 503)
    return generic_response, 202


@api.post("/auth/password-reset/confirm")
def confirm_password_reset():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    email = data.get("email")
    code = data.get("code")
    new_password = data.get("newPassword")
    if not isinstance(email, str):
        return _json_error("Enter a valid email address", 400)
    email = email.strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return _json_error("Enter a valid email address", 400)
    if not isinstance(code, str) or len(code) != 6 or not code.isdigit():
        return _json_error("Enter the six-digit reset code", 400)
    if not isinstance(new_password, str) or len(new_password) < 12:
        return _json_error("Password must contain at least 12 characters", 400)

    async def find_customer(client: Prisma):
        return await client.customer.find_unique(where={"email": email})

    try:
        customer = _db(find_customer)
    except Exception:
        logger.exception("Could not look up account for password reset")
        return _json_error("Password reset is temporarily unavailable", 503)
    if customer is None or not customer.passwordHash:
        return _json_error("The reset code is invalid or expired", 400)
    if not customer.passwordResetCodeHash or not customer.passwordResetExpiresAt:
        return _json_error("Request a new password reset code", 400)

    expires_at = customer.passwordResetExpiresAt
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= datetime.now(timezone.utc):
        async def clear_expired_code(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "passwordResetCodeHash": None,
                    "passwordResetExpiresAt": None,
                    "passwordResetAttempts": 0,
                },
            )

        try:
            _db(clear_expired_code)
        except Exception:
            logger.exception("Could not clear expired password reset code")
            return _json_error("Password reset is temporarily unavailable", 503)
        return _json_error("The reset code expired; request a new one", 400)

    attempts = customer.passwordResetAttempts or 0
    if attempts >= 5:
        return _json_error("Too many incorrect codes; request a new one", 429)

    expected_hash = _password_reset_code_hash(customer.id, code)
    if not hmac.compare_digest(customer.passwordResetCodeHash, expected_hash):
        new_attempts = attempts + 1
        async def record_failed_attempt(client: Prisma):
            return await client.customer.update(
                where={"id": customer.id},
                data={
                    "passwordResetAttempts": (
                        0 if new_attempts >= 5 else new_attempts
                    ),
                    **(
                        {
                            "passwordResetCodeHash": None,
                            "passwordResetExpiresAt": None,
                        }
                        if new_attempts >= 5
                        else {}
                    ),
                },
            )

        try:
            _db(record_failed_attempt)
        except Exception:
            logger.exception("Could not record password reset attempt")
            return _json_error("Password reset is temporarily unavailable", 503)
        if new_attempts >= 5:
            return _json_error("Too many incorrect codes; request a new one", 429)
        return _json_error("The reset code is incorrect", 400)

    async def reset_customer_password(client: Prisma):
        return await client.customer.update(
            where={"id": customer.id},
            data={
                "passwordHash": generate_password_hash(new_password),
                "passwordResetCodeHash": None,
                "passwordResetExpiresAt": None,
                "passwordResetSentAt": None,
                "passwordResetAttempts": 0,
            },
        )

    try:
        _db(reset_customer_password)
    except Exception:
        logger.exception("Could not reset customer password")
        return _json_error("Password reset is temporarily unavailable", 503)
    return jsonify({"message": "Password reset successfully. You can now sign in."})


_AUTH_RATE_WINDOW_SECONDS = 15 * 60
_AUTH_MAX_FAILURES = 5
_auth_failure_buckets: dict[str, list[float]] = {}


def _auth_rate_key(identifier: str) -> str:
    remote_ip = (request.remote_addr or "unknown").strip()
    return f"{remote_ip}:{identifier.strip().lower()}"


def _prune_auth_buckets(cutoff: float) -> None:
    if len(_auth_failure_buckets) <= 1024:
        return
    expired = [k for k, timestamps in _auth_failure_buckets.items() if not any(ts > cutoff for ts in timestamps)]
    for k in expired:
        _auth_failure_buckets.pop(k, None)


def _check_auth_rate_limit(identifier: str):
    key = _auth_rate_key(identifier)
    now = datetime.now().timestamp()
    cutoff = now - _AUTH_RATE_WINDOW_SECONDS
    _prune_auth_buckets(cutoff)
    recent = [ts for ts in _auth_failure_buckets.get(key, []) if ts > cutoff]
    if recent:
        _auth_failure_buckets[key] = recent
    else:
        _auth_failure_buckets.pop(key, None)
    if len(recent) >= _AUTH_MAX_FAILURES:
        retry_after = max(1, int(_AUTH_RATE_WINDOW_SECONDS - (now - recent[0])))
        response = _json_error("Too many failed attempts. Please try again later.", 429)
        response.headers["Retry-After"] = str(retry_after)
        return response
    return None


def _record_auth_failure(identifier: str) -> None:
    key = _auth_rate_key(identifier)
    now = datetime.now().timestamp()
    cutoff = now - _AUTH_RATE_WINDOW_SECONDS
    recent = [ts for ts in _auth_failure_buckets.get(key, []) if ts > cutoff]
    recent.append(now)
    _auth_failure_buckets[key] = recent


def _clear_auth_failures(identifier: str) -> None:
    _auth_failure_buckets.pop(_auth_rate_key(identifier), None)


@api.post("/auth/login")
def login():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    email = data.get("email", data.get("username"))
    password = data.get("password")
    requested_role = data.get("role")
    if not isinstance(email, str) or not isinstance(password, str) or not email.strip() or not password:
        return _json_error("email and password are required", 400)
    rate_error = _check_auth_rate_limit(email)
    if rate_error:
        return rate_error
    if requested_role is not None and (
        not isinstance(requested_role, str)
        or requested_role not in {"customer", "admin", "super_admin"}
    ):
        return _json_error("Unsupported account role", 400)

    async def find_account(client: Prisma):
        normalized_email = email.strip().lower()
        roles = (
            [requested_role]
            if requested_role is not None
            else ["customer", "admin", "super_admin"]
        )
        finders = {
            "customer": client.customer.find_unique,
            "admin": client.admin.find_unique,
            "super_admin": client.superadmin.find_unique,
        }
        accounts = await asyncio.gather(*(
            finders[account_role](where={"email": normalized_email})
            for account_role in roles
        ))
        matching_accounts = []
        for account_role, account in zip(roles, accounts):
            if account is None:
                continue
            if account_role == "admin" and not account.isActive:
                continue
            if account_role == "customer" and (not account.isActive or account.isBlocked):
                continue
            password_field = "passwordHash" if account_role == "customer" else "password"
            password_hash = getattr(account, password_field, None)
            try:
                valid_password = bool(password_hash) and check_password_hash(
                    password_hash,
                    password,
                )
            except (ValueError, TypeError):
                valid_password = False
            if valid_password:
                matching_accounts.append((account_role, account))

        if len(matching_accounts) != 1:
            return None, None

        account_role, account = matching_accounts[0]
        if account_role == "admin":
            account = await client.admin.update(
                where={"id": account.id},
                data={"lastLogin": datetime.now().astimezone()},
            )
        return account_role, account

    try:
        role, account = _db(find_account)
    except Exception:
        logger.exception("Authentication lookup failed")
        return _json_error("Authentication service unavailable", 503)

    if account is None:
        _record_auth_failure(email)
        try:
            async def log_failed_login(client: Prisma):
                await _write_audit_log(
                    client,
                    {"role": requested_role or "unknown", "email": email.strip().lower()},
                    "login_failed",
                    "Session",
                    "0",
                    None,
                    {
                        "accountName": email.strip().lower(),
                        "email": email.strip().lower(),
                        "result": "Failed",
                        "device": (request.user_agent.string or "Unknown device")[:200],
                    },
                )
            _db(log_failed_login)
        except Exception:
            logger.exception("Could not record failed login audit")
        return _json_error("Invalid email or password", 401)
    _clear_auth_failures(email)

    identity = {"id": account.id, "role": role, "email": account.email}
    if role == "customer":
        identity["name"] = account.name
    elif role == "admin":
        identity["branchId"] = account.assignedBranchId
        identity["permissions"] = account.permissions
        identity["mustChangePassword"] = account.mustChangePassword
    else:
        identity["permissions"] = account.permissions
        identity["mustChangePassword"] = account.mustChangePassword

    login_loc = _extract_login_location(data)

    # Check SystemSetting MFA requirements & SuperAdmin/Branch Admin trusted device cookie (fail closed on DB error)
    try:
        mfa_roles = _get_system_settings_row().get("mfaRoles") or []
    except Exception:
        logger.exception("Could not read system MFA policy during login")
        return _json_error("Authentication policy service is temporarily unavailable. Please try again.", 503)
    if role in mfa_roles:
        is_trusted_device = False
        trusted_cookie_name = (
            "angeliz_trusted_device"
            if role == "super_admin"
            else ("angeliz_branch_trusted_device" if role == "admin" else "")
        )
        trusted_cookie = request.cookies.get(trusted_cookie_name, "").strip() if trusted_cookie_name else ""
        if role in {"super_admin", "admin"} and trusted_cookie:
            token_hash = hashlib.sha256(trusted_cookie.encode("utf-8")).hexdigest()
            owner_col = '"superAdminId"' if role == "super_admin" else '"adminId"'
            try:
                async def check_trusted(client: Prisma):
                    rows = await client.query_raw(
                        f'SELECT "id" FROM "TrustedDevice" WHERE {owner_col} = $1 AND "deviceTokenHash" = $2 LIMIT 1',
                        account.id,
                        token_hash,
                    )
                    if rows:
                        client_ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()
                        await client.execute_raw(
                            'UPDATE "TrustedDevice" SET "lastUsedAt" = NOW(), "ipAddress" = $1 WHERE "id" = $2',
                            client_ip,
                            rows[0]["id"],
                        )
                        return True
                    return False
                is_trusted_device = bool(_db(check_trusted))
            except Exception:
                is_trusted_device = False

        if not is_trusted_device:
            code = f"{secrets.randbelow(1000000):06d}"
            supports_trust = role in {"super_admin", "admin"}
            try:
                mfa_token = _create_mfa_challenge(
                    identity=identity,
                    code=code,
                    trust_device=supports_trust,
                    mark_email_verified=False,
                    login_location=login_loc,
                )
                session["pending_mfa"] = {"token": mfa_token}
            except Exception:
                logger.exception("Could not create login MFA challenge")
                return _json_error("Could not initialize login verification. Please try again.", 503)
            try:
                send_email_message(
                    recipient=account.email,
                    subject="Angeliz Cakes — Login Verification Code",
                    body=(
                        f"Your one-time login verification code is: {code}\n\n"
                        "This code expires in 10 minutes. "
                        + ("Once verified, this device will be remembered as a trusted device." if supports_trust else "")
                    ),
                )
            except Exception:
                session.pop("pending_mfa", None)
                _delete_mfa_challenge(mfa_token)
                logger.exception("Could not send MFA verification email")
                return _json_error("Could not send verification code email. Please try again.", 503)
            return jsonify({
                "mfaRequired": True,
                "role": role,
                "email": account.email,
                "message": "A 6-digit verification code has been sent to your email.",
            }), 202

    try:
        async def log_successful_login(client: Prisma):
            await _write_audit_log(
                client,
                identity,
                "login_success",
                "Session",
                str(account.id),
                identity.get("branchId"),
                {
                    "accountName": identity.get("name") or account.email,
                    "email": account.email,
                    "role": role,
                    "result": "Successful",
                    "device": (request.user_agent.string or "Unknown device")[:200],
                    "location": login_loc["location"],
                    "latitude": login_loc["latitude"],
                    "longitude": login_loc["longitude"],
                    "ipAddress": login_loc["ipAddress"],
                },
            )
        _db(log_successful_login)
    except Exception:
        logger.exception("Could not record successful login audit")

    return _login_result(identity)


@api.post("/auth/logout")
@_authenticated()
def logout():
    identity = _current_identity()
    if identity:
        try:
            async def log_logout(client: Prisma):
                await _write_audit_log(
                    client,
                    identity,
                    "logout",
                    "Session",
                    str(identity.get("id", "0")),
                    identity.get("branchId"),
                    {
                        "accountName": identity.get("name") or identity.get("email", "Unknown"),
                        "email": identity.get("email", "unknown"),
                        "result": "Logged Out",
                        "device": (request.user_agent.string or "Unknown device")[:200],
                    },
                )
            _db(log_logout)
        except Exception:
            logger.exception("Could not record logout audit")
    session.clear()
    return jsonify({"status": "signed_out"})


@api.get("/auth/me")
def current_user():
    identity = _current_identity()
    if identity is None:
        return jsonify({"authenticated": False, "user": None})
    if identity.get("role") == "customer" and identity.get("id"):
        try:
            async def _check_active(client: Prisma):
                return await client.customer.find_unique(
                    where={"id": int(identity["id"])},
                )
            cust = _db(_check_active)
            if cust is None or not cust.isActive or cust.isBlocked:
                session.clear()
                return _json_error("Your account has been suspended. Please contact us.", 403)
        except Exception:
            logger.exception("Could not verify customer account status")
            return _json_error("Service temporarily unavailable", 503)
    elif identity.get("role") == "admin" and identity.get("id"):
        try:
            async def _check_admin_active(client: Prisma):
                adm = await client.admin.find_unique(where={"id": int(identity["id"])})
                if adm is None or not adm.isActive:
                    return None
                if adm.assignedBranchId is not None:
                    br = await client.branch.find_unique(where={"id": int(adm.assignedBranchId)})
                    if br is None or not br.isActive:
                        return None
                return adm
            adm = _db(_check_admin_active)
            if adm is None:
                session.clear()
                return _json_error("Your branch admin account or branch is no longer active.", 401)
            identity["mustChangePassword"] = bool(adm.mustChangePassword)
            identity["branchId"] = adm.assignedBranchId
            session["identity"] = identity
        except Exception:
            logger.exception("Could not verify admin account status")
            return _json_error("Service temporarily unavailable", 503)
    elif identity.get("role") == "super_admin" and identity.get("id"):
        try:
            async def _check_superadmin_active(client: Prisma):
                return await client.superadmin.find_unique(where={"id": int(identity["id"])})
            sa = _db(_check_superadmin_active)
            if sa is None or not getattr(sa, "isActive", True):
                session.clear()
                return _json_error("Administrator account is no longer active.", 401)
            identity["mustChangePassword"] = bool(sa.mustChangePassword)
            session["identity"] = identity
        except Exception:
            logger.exception("Could not verify super admin account status")
            return _json_error("Service temporarily unavailable", 503)
    return jsonify({"authenticated": True, "user": identity})


@api.get("/admin/profile")
def admin_profile():
    identity = _current_identity()
    if identity is None or identity.get("role") not in {"admin", "super_admin"}:
        return _json_error("Administrator authentication required", 401)
    try:
        if not _refresh_admin_identity(identity):
            return _json_error("Administrator account is unavailable", 401)
    except Exception:
        logger.exception("Could not verify administrator profile access")
        return _json_error("Could not verify administrator access", 503)
    if identity.get("mustChangePassword"):
        return _json_error("Change the temporary password before continuing", 403)

    async def load_profile(client: Prisma):
        if identity["role"] == "admin":
            account = await client.admin.find_unique(where={"id": identity["id"]})
            if account is None:
                return None
            branch_id = account.assignedBranchId
            branch = await client.branch.find_unique(where={"id": branch_id})
            staff = await client.staffmember.find_first(
                where={"email": account.email, "branchId": branch_id}
            )
            return {
                "id": account.id,
                "email": account.email,
                "role": account.role,
                "permissions": account.permissions,
                "branchId": branch_id,
                "branchName": branch.name if branch else None,
                "accountStatus": "Active" if account.isActive else "Disabled",
                "lastLogin": account.lastLogin,
                "staffId": staff.id if staff else None,
                "name": staff.name if staff else None,
                "phone": staff.phone if staff else None,
                "staffRole": staff.role if staff else None,
            }

        account = await client.superadmin.find_unique(where={"id": identity["id"]})
        if account is None:
            return None
        branch_id = session.get("selected_branch_id")
        branch = (
            await client.branch.find_unique(where={"id": branch_id})
            if isinstance(branch_id, int)
            else None
        )
        return {
            "id": account.id,
            "email": account.email,
            "role": account.role,
            "permissions": account.permissions,
            "branchId": branch_id,
            "branchName": branch.name if branch else "All branches",
            "accountStatus": "Active",
            "lastLogin": None,
            "staffId": None,
            "name": None,
            "phone": None,
            "staffRole": None,
        }

    try:
        profile = _db(load_profile)
    except Exception:
        logger.exception("Could not load administrator profile")
        return _json_error("Could not load administrator profile", 500)
    if profile is None:
        return _json_error("Administrator account is unavailable", 404)
    return jsonify({"profile": _serialize(profile)})


@api.post("/auth/change-password")
@_authenticated({"admin", "super_admin", "customer"})
def change_password():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    current_password = data.get("currentPassword")
    new_password = data.get("newPassword")
    if not isinstance(current_password, str) or not isinstance(new_password, str) or not current_password:
        return _json_error("Current and new passwords are required", 400)
    if not 12 <= len(new_password) <= 128:
        return _json_error("New password must be between 12 and 128 characters", 400)
    if new_password == current_password:
        return _json_error("New password must be different from your temporary password", 400)
    identity = _current_identity()
    model_name = {
        "customer": "customer",
        "admin": "admin",
        "super_admin": "superadmin",
    }[identity["role"]]
    password_field = "passwordHash" if identity["role"] == "customer" else "password"

    async def update_password(client: Prisma):
        model = getattr(client, model_name)
        account = await model.find_unique(where={"id": identity["id"]})
        stored_hash = getattr(account, password_field, None) if account is not None else None
        if account is None or not stored_hash or not check_password_hash(
            stored_hash,
            current_password,
        ):
            raise ValueError("Current password is incorrect")
        await model.update(
            where={"id": identity["id"]},
            data={
                password_field: generate_password_hash(new_password),
                **(
                    {"mustChangePassword": False}
                    if identity["role"] in {"admin", "super_admin"}
                    else {}
                ),
            },
        )
        if identity["role"] in {"admin", "super_admin"}:
            await _write_audit_log(
                client,
                identity,
                "password_changed",
                "Admin" if identity["role"] == "admin" else "SuperAdmin",
                str(identity["id"]),
                identity.get("branchId"),
                {"email": identity.get("email"), "forcedTemporaryPasswordChange": bool(identity.get("mustChangePassword"))},
            )
        return account

    try:
        _db(update_password)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not update account password")
        return _json_error("Could not update password", 500)
    identity["mustChangePassword"] = False
    session["identity"] = identity
    return jsonify({"status": "password_updated", "user": identity})


@api.route("/admin/branch-context", methods=["GET", "POST"])
def admin_branch_context():
    identity = _current_identity()
    if identity is None or identity.get("role") not in {"admin", "super_admin"}:
        return _json_error("Administrator authentication required", 401)
    try:
        if not _refresh_admin_identity(identity):
            return _json_error("Administrator account is unavailable", 401)
    except Exception:
        logger.exception("Could not verify administrator branch access")
        return _json_error("Could not verify administrator access", 503)
    if identity.get("mustChangePassword"):
        return _json_error("Change the temporary password before continuing", 403)
    if request.method == "POST":
        csrf_error = _require_csrf()
        if csrf_error:
            return csrf_error
    if identity["role"] == "admin":
        if request.method == "POST":
            return _json_error("Branch administrators cannot change their assigned branch", 403)
        branch_id = identity.get("branchId")
        if not isinstance(branch_id, int):
            return _json_error("This admin account has no assigned branch", 403)
        async def load_assigned_branch(client: Prisma):
            branch = await client.branch.find_unique(where={"id": branch_id})
            return [branch] if branch and branch.isActive else []

        try:
            branches = _db(load_assigned_branch)
        except Exception:
            logger.exception("Could not load assigned admin branch")
            return _json_error("Could not load branch access", 500)
        if not branches:
            return _json_error("Assigned branch is unavailable", 403)
        return jsonify({
            "branches": _serialize(branches),
            "activeBranchId": branch_id,
            "canSelectBranch": False,
        })

    if request.method == "POST":
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or set(data) != {"branchId"}:
            return _json_error("branchId is required (null selects all branches)", 400)
        branch_id = data["branchId"]
        if branch_id is not None and (
            not isinstance(branch_id, int) or isinstance(branch_id, bool)
        ):
            return _json_error("branchId must be an integer or null", 400)

        async def select_branch(client: Prisma):
            if branch_id is not None:
                branch = await client.branch.find_unique(where={"id": branch_id})
                if branch is None or not branch.isActive:
                    raise ValueError("Selected branch is unavailable")
            await _write_audit_log(
                client,
                identity,
                "branch_context_changed",
                "Branch",
                branch_id or 0,
                branch_id,
                {"selectedBranchId": branch_id},
            )

        try:
            _db(select_branch)
        except ValueError as error:
            return _json_error(str(error), 400)
        except Exception:
            logger.exception("Could not update selected branch")
            return _json_error("Could not update branch context", 500)
        if branch_id is None:
            session.pop("selected_branch_id", None)
        else:
            session["selected_branch_id"] = branch_id

    async def load_branches(client: Prisma):
        return await client.branch.find_many(where={"isActive": True})

    try:
        branches = _db(load_branches)
    except Exception:
        logger.exception("Could not load branch choices")
        return _json_error("Could not load branches", 500)
    return jsonify({
        "branches": _serialize(branches),
        "activeBranchId": session.get("selected_branch_id"),
        "canSelectBranch": True,
    })


class AdminAccountConflict(Exception):
    pass


def _require_super_admin():
    identity = _current_identity()
    if identity is None:
        return None, _json_error("Administrator authentication required", 401)
    if identity.get("role") != "super_admin":
        return None, _json_error("This operation is restricted to super administrators", 403)
    if identity.get("mustChangePassword"):
        return None, _json_error("Change the temporary password before continuing", 403)
    return identity, None


def _authorize_resource(resource: dict[str, Any], write: bool = False):
    identity = _current_identity()
    if identity is None:
        return _json_error("Administrator authentication required", 401)
    if identity.get("role") not in {"admin", "super_admin"}:
        return _json_error("Administrator permissions required", 403)
    try:
        if not _refresh_admin_identity(identity):
            return _json_error("Administrator account is unavailable", 401)
    except Exception:
        logger.exception("Could not verify administrator access")
        return _json_error("Could not verify administrator access", 503)
    if identity.get("mustChangePassword"):
        return _json_error("Change the temporary password before continuing", 403)
    if identity["role"] == "super_admin":
        if write and resource.get("read_only"):
            return _json_error("This resource is read-only", 405)
        return None
    if write and resource.get("read_only"):
        return _json_error("This resource is read-only", 405)
    permission = resource.get("permission")
    if identity["role"] == "admin" and not isinstance(identity.get("branchId"), int):
        return _json_error("This admin account has no assigned branch", 403)
    if write and resource["model"] == "customcakerequest":
        return _json_error("Only super administrators can update custom cake requests", 403)
    if permission is None:
        return _json_error("This operation is restricted to super administrators", 403)
    permissions = set(identity.get("permissions") or [])
    can_read_customer_data = (
        identity["role"] == "admin"
        and resource["model"] in {"customer", "customerfeedback"}
        and not write
        and bool(permissions.intersection({"view_customers", "manage_orders", "manage_customers"}))
    )
    if permission not in permissions and not can_read_customer_data:
        return _json_error("Insufficient permissions", 403)
    if write and resource["model"] in {
        "customer", "product", "promotion", "cateringpackage", "branchdailyreport",
    }:
        if resource["model"] == "customer" and request.method == "PATCH":
            return None
        if resource["model"] == "branchdailyreport" and request.method == "POST":
            return None
        return _json_error("This operation is restricted to super administrators", 403)
    return None


def _validated_data(resource: dict[str, Any], *, include_id: bool = False):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return None, _json_error("A JSON object is required", 400)
    identity = _current_identity() or {}
    is_super = identity.get("role") == "super_admin"
    if resource["model"] == "order":
        protected_order_fields = {"paymentStatus"}
        if request.method == "PATCH":
            protected_order_fields.update({
                "customerId",
                "branchId",
                "subtotal",
                "discountAmount",
                "taxAmount",
                "totalAmount",
                "paymentMethod",
                "promotionCode",
                "orderNumber",
                "referenceNumber",
                "createdBy",
                "rating",
                "feedback",
            })
        protected = set(data) & protected_order_fields
        if protected:
            return None, _json_error(
                "Payment status cannot be set through this endpoint"
                if protected == {"paymentStatus"}
                else "Payment status, order ownership, and totals cannot be changed through this endpoint",
                400,
            )
    if resource["model"] == "cateringbooking" and request.method == "PATCH" and not is_super:
        protected_booking = set(data) & {
            "paymentStatus",
            "total",
            "confirmedPrice",
            "deposit",
            "branchId",
            "customerId",
        }
        if protected_booking:
            return None, _json_error("Financial and ownership fields on bookings cannot be modified here", 403)
    if resource["model"] == "customer" and request.method == "PATCH" and not is_super:
        protected_customer = set(data) & {
            "totalSpent",
            "orderCount",
            "email",
            "customerSince",
            "lastOrderDate",
        }
        if protected_customer:
            return None, _json_error("Protected customer fields cannot be modified by branch administrators", 403)
    allowed = resource["fields"] | ({"id"} if include_id else set())
    unknown = set(data) - allowed
    if unknown:
        return None, _json_error(
            "Unsupported fields: " + ", ".join(sorted(unknown)), 400
        )
    if resource["model"] == "portfolioimage" and "imageUrl" in data:
        image_url = data["imageUrl"]
        if not isinstance(image_url, str) or len(image_url) > 2_800_000:
            return None, _json_error("Portfolio images must be no larger than 2 MB", 400)
        if not image_url.startswith(("https://", "http://", "/", "./", "../", "assets/")):
            return None, _json_error("Portfolio image URLs must use a supported image path", 400)
    if resource["model"] == "customizationoption" and data.get("price") is not None:
        try:
            price = Decimal(str(data["price"]))
        except (InvalidOperation, TypeError, ValueError):
            return None, _json_error("Base price must be a valid amount", 400)
        if not price.is_finite() or not Decimal("0") <= price <= Decimal("1000000"):
            return None, _json_error("Base price must be between 0 and 1,000,000", 400)
        data["price"] = price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return data, None


@api.post("/admin/pos-sales")
def create_pos_sale():
    order_permission_error = _authorize_resource(RESOURCES["orders"], write=True)
    if order_permission_error:
        return order_permission_error
    inventory_permission_error = _authorize_resource(
        RESOURCES["branch-inventory"], write=True
    )
    if inventory_permission_error:
        return inventory_permission_error
    customer_permission_error = _authorize_resource(RESOURCES["customers"])
    if customer_permission_error:
        return customer_permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    supported_fields = {
        "branchId", "customerId", "paymentMethod", "cashierConfirmed",
        "discountType", "discountValue", "items", "receiptEmail",
    }
    if not isinstance(data, dict) or set(data) - supported_fields:
        return _json_error("A valid POS sale is required", 400)
    branch_id = data.get("branchId")
    if not isinstance(branch_id, int) or isinstance(branch_id, bool):
        return _json_error("Select a branch before checkout", 400)
    identity = _current_identity()
    try:
        session_branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    if identity["role"] == "admin" and branch_id != session_branch_id:
        return _json_error("You can only sell from your assigned branch", 403)
    if identity["role"] == "super_admin" and session_branch_id != branch_id:
        return _json_error("Select this branch before completing a sale", 403)
    if data.get("cashierConfirmed") is not True:
        return _json_error("Confirm that payment was received before checkout", 400)

    payment_method = str(data.get("paymentMethod") or "").strip().lower()
    if payment_method not in {"cash", "card", "gcash"}:
        return _json_error("Choose a supported payment method", 400)
    discount_type = str(data.get("discountType") or "none").strip().lower()
    if discount_type not in {"none", "senior", "pwd", "custom"}:
        return _json_error("Choose a supported discount type", 400)
    try:
        discount_value = Decimal(str(data.get("discountValue", 0)))
    except (TypeError, ValueError, InvalidOperation):
        return _json_error("Discount must be a percentage from 0 to 100", 400)
    if not discount_value.is_finite() or not Decimal("0") <= discount_value <= Decimal("100"):
        return _json_error("Discount must be a percentage from 0 to 100", 400)

    customer_id = data.get("customerId")
    if customer_id is not None and (
        not isinstance(customer_id, int) or isinstance(customer_id, bool)
    ):
        return _json_error("Customer id must be an integer", 400)
    raw_receipt_email = data.get("receiptEmail")
    receipt_email = ""
    if raw_receipt_email is not None:
        if not isinstance(raw_receipt_email, str):
            return _json_error("Receipt email must be a valid email address", 400)
        receipt_email = raw_receipt_email.strip().lower()
        if receipt_email and (len(receipt_email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", receipt_email)):
            return _json_error("Please enter a valid receipt email address", 400)
    items = data.get("items")
    if not isinstance(items, list) or not items or len(items) > 100:
        return _json_error("A sale must contain between 1 and 100 items", 400)

    normalized_items: list[dict[str, Any]] = []
    product_quantities: dict[int, int] = {}
    for item in items:
        if not isinstance(item, dict):
            return _json_error("Each sale item must be an object", 400)
        quantity = item.get("quantity")
        if (
            not isinstance(quantity, int)
            or isinstance(quantity, bool)
            or quantity < 1
            or quantity > 100
        ):
            return _json_error("Item quantities must be between 1 and 100", 400)
        product_id = item.get("productId")
        custom = item.get("custom")
        if product_id is not None:
            if (
                not isinstance(product_id, int)
                or isinstance(product_id, bool)
                or set(item) != {"productId", "quantity"}
            ):
                return _json_error("Product sale items are invalid", 400)
            product_quantities[product_id] = product_quantities.get(product_id, 0) + quantity
            normalized_items.append({"productId": product_id, "quantity": quantity})
            continue
        if set(item) != {"custom", "quantity"} or not isinstance(custom, dict):
            return _json_error("Custom sale items are invalid", 400)
        if set(custom) != {"name", "price", "details"}:
            return _json_error("Custom sale item details are invalid", 400)
        name = custom.get("name")
        details = custom.get("details")
        if (
            not isinstance(name, str)
            or not name.strip()
            or len(name.strip()) > 200
            or not isinstance(details, dict)
            or set(details) - {
                "cakeType", "size", "flavor", "theme", "instructions", "pickupDate",
            }
            or any(not isinstance(value, str) or len(value) > 500 for value in details.values())
        ):
            return _json_error("Custom sale item details are invalid", 400)
        if details.get("pickupDate"):
            try:
                date.fromisoformat(details["pickupDate"])
            except ValueError:
                return _json_error("Custom cake pickup date must be a valid ISO date", 400)
        try:
            price = Decimal(str(custom.get("price"))).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("Custom item price must be a valid amount", 400)
        if not price.is_finite() or not Decimal("0") < price <= Decimal("1000000"):
            return _json_error("Custom item price must be greater than zero", 400)
        normalized_items.append({
            "custom": {
                "name": name.strip(),
                "price": price,
                "details": details,
            },
            "quantity": quantity,
        })

    now = datetime.now(timezone(timedelta(hours=8)))
    walk_in_email = "walk-in@angelizcakes.invalid"

    async def create_sale(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            branch = await transaction.branch.find_unique(where={"id": branch_id})
            if branch is None or not branch.isActive:
                raise ValueError("Selected branch is unavailable")

            if customer_id is None:
                customer = await transaction.customer.find_unique(
                    where={"email": walk_in_email}
                )
                if customer is None:
                    customer = await transaction.customer.create(data={
                        "email": walk_in_email,
                        "name": "Walk-in Customer",
                        "channel": "Walk-in",
                    })
                elif customer.name != "Walk-in Customer" or customer.channel != "Walk-in":
                    raise ValueError("The reserved walk-in customer profile is unavailable")
            else:
                customer = await transaction.customer.find_unique(
                    where={"id": customer_id}
                )
                if customer is not None and customer.email != walk_in_email:
                    customer_branch = await transaction.customer.find_first(
                        where={
                            "id": customer.id,
                            **_branch_filter_for_model("customer", branch_id),
                        }
                    )
                    if customer_branch is None:
                        raise ValueError("Selected customer is unavailable at this branch")
            if customer is None or not customer.isActive or customer.isBlocked:
                raise ValueError("Selected customer is unavailable")

            line_items = []
            receipt_items = []
            subtotal = Decimal("0.00")
            for item in normalized_items:
                quantity = item["quantity"]
                product_id = item.get("productId")
                if product_id is not None:
                    inventory = await transaction.branchinventory.find_first(
                        where={"branchId": branch_id, "productId": product_id}
                    )
                    product = await transaction.product.find_unique(
                        where={"id": product_id}
                    )
                    if (
                        inventory is None
                        or product is None
                        or not product.isActive
                        or not product.showPOS
                        or product.allowCustomization
                    ):
                        raise ValueError("A selected product is unavailable for POS at this branch")
                    if inventory.quantity < product_quantities[product_id]:
                        raise ValueError(
                            f"Not enough stock for {product.name}; refresh inventory and try again"
                        )
                    price = Decimal(str(inventory.price)).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    )
                    line_total = (price * quantity).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    )
                    line_items.append({
                        "productId": product_id,
                        "quantity": quantity,
                        "pricePerUnit": price,
                        "subtotal": line_total,
                        "customizations": None,
                    })
                    receipt_items.append({
                        "name": product.name,
                        "quantity": quantity,
                        "pricePerUnit": str(price),
                        "subtotal": str(line_total),
                    })
                else:
                    custom = item["custom"]
                    price = custom["price"]
                    line_total = (price * quantity).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    )
                    line_items.append({
                        "productId": None,
                        "quantity": quantity,
                        "pricePerUnit": price,
                        "subtotal": line_total,
                        "customizations": " · ".join([
                            custom["name"],
                            *(
                                f"{key}: {value}"
                                for key, value in custom["details"].items()
                                if value
                            ),
                        ]),
                    })
                    receipt_items.append({
                        "name": custom["name"],
                        "quantity": quantity,
                        "pricePerUnit": str(price),
                        "subtotal": str(line_total),
                    })
                subtotal += line_total

            subtotal = subtotal.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            discount_percent = (
                Decimal("20")
                if discount_type in {"senior", "pwd"}
                else discount_value
                if discount_type == "custom"
                else Decimal("0")
            )
            discount_amount = (subtotal * discount_percent / Decimal("100")).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            total = subtotal - discount_amount
            tax_amount = (
                total * POS_VAT_RATE / (Decimal("1") + POS_VAT_RATE)
            ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            order = await transaction.order.create(data=_prepare_model_data(
                "order",
                {
                    "orderNumber": f"POS-{secrets.token_hex(3).upper()}",
                    "orderType": "pos",
                    "customerId": customer.id,
                    "branchId": branch_id,
                    "status": "completed",
                    "productionStatus": "Completed",
                    "orderDate": now,
                    "isPickup": True,
                    "subtotal": subtotal,
                    "discountAmount": discount_amount,
                    "taxAmount": tax_amount,
                    "totalAmount": total,
                    "paymentMethod": payment_method,
                    "paymentStatus": "completed",
                    "specialInstructions": (
                        f"POS discount: {discount_type}"
                        if discount_type != "none"
                        else None
                    ),
                    "channel": "pos",
                    "createdBy": identity.get("email"),
                },
                creating=True,
            ))
            for line_item in line_items:
                await transaction.orderitem.create(data=_prepare_model_data(
                    "orderitem",
                    {"orderId": order.id, **line_item},
                    creating=True,
                ))

            for product_id, quantity in product_quantities.items():
                inventory = await transaction.branchinventory.find_first(
                    where={"branchId": branch_id, "productId": product_id}
                )
                if inventory is None:
                    raise ValueError("A selected product is unavailable at this branch")
                result = await transaction.branchinventory.update_many(
                    where={"id": inventory.id, "quantity": {"gte": quantity}},
                    data={"quantity": {"decrement": quantity}},
                )
                if result != 1:
                    raise ValueError(
                        "Stock changed during checkout; refresh inventory and try again"
                    )
                remaining_to_deduct = int(quantity)
                today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
                all_product_lots = await transaction.inventorylot.find_many(
                    where={
                        "branchId": branch_id,
                        "productId": product_id,
                        "quantity": {"gt": 0},
                    },
                    order=[{"expiresAt": "asc"}, {"receivedAt": "asc"}, {"id": "asc"}],
                )
                lots = [
                    lt for lt in all_product_lots
                    if lt.expiresAt is None or lt.expiresAt.replace(tzinfo=None) >= today_start.replace(tzinfo=None)
                ]
                if all_product_lots:
                    unexpired_available = sum(int(lt.quantity or 0) for lt in lots)
                    if unexpired_available < remaining_to_deduct:
                        raise ValueError(
                            f"Insufficient non-expired stock ({unexpired_available} available, {remaining_to_deduct} requested)."
                        )
                for lot in lots:
                    if remaining_to_deduct <= 0:
                        break
                    deduct = min(int(lot.quantity or 0), remaining_to_deduct)
                    if deduct > 0:
                        await transaction.inventorylot.update(
                            where={"id": lot.id},
                            data={"quantity": {"decrement": deduct}},
                        )
                        remaining_to_deduct -= deduct

            await transaction.customer.update(
                where={"id": customer.id},
                data={
                    "totalSpent": {"increment": total},
                    "orderCount": {"increment": 1},
                    "lastOrderDate": now,
                },
            )
            await _write_audit_log(
                transaction,
                identity,
                "pos_sale_completed",
                "Order",
                order.id,
                branch_id,
                {
                    "paymentMethod": payment_method,
                    "itemCount": sum(item["quantity"] for item in normalized_items),
                    "total": str(total),
                },
            )
            return {
                "id": order.id,
                "orderNumber": order.orderNumber,
                "branchId": branch_id,
                "branchName": branch.name,
                "customerId": customer.id,
                "customerName": customer.name,
                "subtotal": str(subtotal),
                "discountAmount": str(discount_amount),
                "taxAmount": str(tax_amount),
                "totalAmount": str(total),
                "paymentMethod": payment_method,
                "paymentStatus": "completed",
                "items": receipt_items,
            }

    try:
        result = _db(create_sale)
        _CATALOG_CACHE.clear()
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not complete POS sale for branch %s", branch_id)
        return _json_error("Could not complete the sale; no changes were saved", 500)

    receipt_email_sent = False
    receipt_email_error = None
    if receipt_email:
        item_lines = [
            f"  - {it['name']} x{it['quantity']}  PHP {Decimal(it['subtotal']):,.2f}"
            for it in (result.get("items") or [])
        ]
        discount_dec = Decimal(result.get("discountAmount") or "0")
        discount_line = (
            f"Discount ({discount_type}): -PHP {discount_dec:,.2f}\n"
            if discount_dec > Decimal("0")
            else ""
        )
        body = (
            "ANGELIZ CAKES\n"
            f"{result.get('branchName') or 'Angeliz Cakes Branch'}\n"
            "----------------------------------------\n"
            f"Receipt / Txn ID: {result['orderNumber']}\n"
            f"Date: {now.strftime('%B %d, %Y %I:%M %p')}\n"
            f"Customer: {result.get('customerName') or 'Walk-in Customer'}\n"
            f"Payment Method: {payment_method.capitalize()}\n"
            "----------------------------------------\n"
            "Items:\n"
            + "\n".join(item_lines)
            + "\n----------------------------------------\n"
            f"Subtotal: PHP {Decimal(result['subtotal']):,.2f}\n"
            f"{discount_line}"
            f"VAT (12% included): PHP {Decimal(result['taxAmount']):,.2f}\n"
            f"TOTAL PAID: PHP {Decimal(result['totalAmount']):,.2f}\n"
            "----------------------------------------\n\n"
            "Thank you for choosing Angeliz Cakes!\n"
        )
        try:
            send_email_message(
                recipient=receipt_email,
                subject=f"Angeliz Cakes — POS Receipt ({result['orderNumber']})",
                body=body,
            )
            receipt_email_sent = True
        except Exception:
            logger.exception("Could not send POS receipt email to %s for %s", receipt_email, result.get("orderNumber"))
            receipt_email_error = "Sale recorded, but the receipt email could not be sent."

    payload_out: dict[str, Any] = {
        "item": result,
        "receiptEmail": receipt_email or None,
        "receiptEmailSent": receipt_email_sent,
    }
    if receipt_email_error:
        payload_out["receiptEmailError"] = receipt_email_error
    return jsonify(payload_out), 201


@api.get("/admin/pos-summary")
def get_pos_summary():
    permission_error = _authorize_resource(RESOURCES["orders"])
    if permission_error:
        return permission_error
    try:
        branch_id = int(request.args.get("branchId", ""))
    except ValueError:
        return _json_error("Select a branch to view POS totals", 400)
    identity = _current_identity()
    try:
        session_branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    if session_branch_id != branch_id:
        return _json_error("Select this branch before viewing POS totals", 403)

    manila_timezone = timezone(timedelta(hours=8))
    today = datetime.now(manila_timezone).date()
    start = datetime.combine(today, datetime.min.time()).replace(tzinfo=manila_timezone)
    end = start + timedelta(days=1)

    async def load_summary(client: Prisma):
        orders = await client.order.find_many(
            where={
                "branchId": branch_id,
                "channel": "pos",
                "paymentStatus": "completed",
                "orderDate": {"gte": start, "lt": end},
            },
            include={"items": True},
        )
        total_sales = sum(
            (Decimal(str(order.totalAmount)) for order in orders),
            Decimal("0.00"),
        )
        cash_sales = sum(
            (
                Decimal(str(order.totalAmount))
                for order in orders
                if str(order.paymentMethod or "").lower() == "cash"
            ),
            Decimal("0.00"),
        )
        items_sold = sum(
            int(it.quantity or 0)
            for order in orders
            for it in (order.items or [])
        )
        return {
            "sales": str(total_sales),
            "transactions": len(orders),
            "cashSales": str(cash_sales),
            "itemsSold": items_sold,
        }

    try:
        summary = _db(load_summary)
    except Exception:
        logger.exception("Could not load POS totals for branch %s", branch_id)
        return _json_error("Could not load POS totals", 500)
    return jsonify({"summary": summary})


@api.get("/admin/branch-reports/summary")
def branch_daily_report_summary():
    permission_error = _authorize_resource(RESOURCES["branch-reports"])
    if permission_error:
        return permission_error

    report_date_value = request.args.get("reportDate")
    if not report_date_value:
        return _json_error("reportDate is required", 400)
    try:
        report_date = date.fromisoformat(report_date_value)
    except ValueError:
        return _json_error("reportDate must be an ISO date", 400)

    identity = _current_identity()
    try:
        branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    if branch_id is None:
        return _json_error("Select a branch before viewing its daily summary", 400)

    manila_timezone = timezone(timedelta(hours=8))
    start = datetime.combine(report_date, datetime.min.time()).replace(tzinfo=manila_timezone)
    end = start + timedelta(days=1)

    async def load_daily_orders(client: Prisma):
        branch = await client.branch.find_unique(where={"id": branch_id})
        if branch is None or not branch.isActive:
            raise ValueError("Selected branch is unavailable")
        return await client.order.find_many(
            where={
                "branchId": branch_id,
                "orderDate": {"gte": start, "lt": end},
            },
            include={"items": {"include": {"product": True}}},
        )

    try:
        orders = _db(load_daily_orders)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not load daily order summary for branch %s", branch_id)
        return _json_error("Could not load the daily order summary", 500)

    pending_orders = [
        order for order in orders
        if order.status in {"pending", "confirmed", "processing", "ready"}
    ]
    cancelled_orders = [
        order for order in orders if order.status in {"cancelled", "canceled"}
    ]
    paid_orders = [order for order in orders if order.paymentStatus == "completed"]
    pos_orders = [
        o for o in paid_orders
        if str(o.channel or "").lower() == "pos" or str(o.orderType or "").lower() == "pos"
    ]
    pos_sales = sum((Decimal(str(o.totalAmount)) for o in pos_orders), Decimal("0.00"))
    sales = pos_sales
    payment_totals = {
        "cash": Decimal("0.00"),
        "ewallet": Decimal("0.00"),
        "card": Decimal("0.00"),
    }
    pos_sold_by_key: dict[str, dict[str, Any]] = {}
    for order in pos_orders:
        raw_pm = str(order.paymentMethod or "").strip()
        payment_method = (
            raw_pm.lower()
            .replace("-", "")
            .replace("_", "")
            .replace(" ", "")
        )
        if re.search(r"\bcash\b", raw_pm, re.IGNORECASE):
            payment_totals["cash"] += Decimal(str(order.totalAmount))
        elif "card" in payment_method:
            payment_totals["card"] += Decimal(str(order.totalAmount))
        elif payment_method:
            payment_totals["ewallet"] += Decimal(str(order.totalAmount))
        for it in (getattr(order, "items", None) or []):
            prod_obj = getattr(it, "product", None)
            pname = str((prod_obj.name if prod_obj else None) or f"Product #{it.productId}" if it.productId else "").strip()
            if not pname:
                continue
            key = pname.lower()
            cur = pos_sold_by_key.get(key) or {"productName": pname, "unit": "pcs", "sold": 0}
            cur["sold"] += int(getattr(it, "quantity", 0) or 0)
            pos_sold_by_key[key] = cur

    deliveries_list = []
    active_inventory_list = []
    auto_products_list = []
    auto_waste_list = []
    auto_others_list = []
    report_date_iso = report_date.isoformat()
    date_start_utc = datetime(report_date.year, report_date.month, report_date.day, tzinfo=timezone.utc)
    date_end_utc = date_start_utc + timedelta(days=1)
    try:
        async def load_day_deliveries_and_inventory(client: Prisma):
            last_report = await client.branchdailyreport.find_first(
                where={"branchId": branch_id},
                order={"submittedAt": "desc"},
            )
            delivery_audit_where = {
                "action": "inventory_delivery_received",
                "branchId": branch_id,
            }
            if last_report is not None:
                delivery_audit_where["createdAt"] = {"gt": last_report.submittedAt}
            delivery_audits = await client.auditlog.find_many(
                where=delivery_audit_where,
                order={"createdAt": "asc"},
            )
            logged_deliveries = []
            product_ids = set()
            lot_ids = set()
            for audit in delivery_audits:
                try:
                    details = json.loads(audit.details or "{}")
                    if not isinstance(details, dict):
                        continue
                    quantity = int(details.get("quantity") or 0)
                    product_id = int(audit.entityId)
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
                if quantity <= 0 or product_id <= 0:
                    continue
                lot_id = str(details.get("lotId") or "").strip()
                logged_deliveries.append((product_id, lot_id, quantity))
                product_ids.add(product_id)
                if lot_id:
                    lot_ids.add(lot_id)

            products_by_id = {}
            if product_ids:
                products = await client.product.find_many(
                    where={"id": {"in": list(product_ids)}},
                )
                products_by_id = {product.id: product for product in products}
            lots_by_id = {}
            if lot_ids:
                delivery_lots = await client.inventorylot.find_many(
                    where={"id": {"in": list(lot_ids)}},
                    include={"product": True},
                )
                lots_by_id = {lot.id: lot for lot in delivery_lots}

            delivery_entries = []
            for product_id, lot_id, quantity in logged_deliveries:
                lot = lots_by_id.get(lot_id)
                product = products_by_id.get(product_id)
                delivery_entries.append({
                    "id": lot_id,
                    "productName": (
                        (lot.product.name if lot and lot.product else None)
                        or (product.name if product else None)
                        or (lot.itemName if lot else None)
                        or f"Product #{product_id}"
                    ),
                    "unit": ((lot.unit if lot else None) or "pcs").strip() or "pcs",
                    "quantity": quantity,
                    "batchCode": lot.batchCode if lot else "",
                })

            all_branch_lots = await client.inventorylot.find_many(
                where={
                    **({"branchId": branch_id} if branch_id is not None else {}),
                },
                include={"product": True},
                order={"receivedAt": "desc"},
            )
            stock_lots = [lot for lot in all_branch_lots if int(lot.quantity or 0) > 0]
            branch_invs = await client.branchinventory.find_many(
                where={"branchId": branch_id},
                include={"product": True},
            )
            stock_reqs = await client.notification.find_many(
                where={"id": {"startswith": "stock-req-"}},
                order={"createdAt": "desc"},
                take=100,
            )
            return delivery_entries, stock_lots, all_branch_lots, branch_invs, stock_reqs, last_report
        deliveries_list, stock_lots, all_branch_lots, branch_invs, stock_reqs, last_report = _db(load_day_deliveries_and_inventory)
        active_inventory_list = [
            {
                "id": lot.id,
                "productName": (lot.product.name if lot.product else None) or lot.itemName or f"Product #{lot.productId}",
                "unit": (lot.unit or "pcs").strip() or "pcs",
                "quantity": int(lot.quantity or 0),
            }
            for lot in stock_lots
        ]
        delivered_by_key: dict[str, dict[str, Any]] = {}
        for d_item in deliveries_list:
            k = d_item["productName"].strip().lower()
            cur = delivered_by_key.get(k) or {"productName": d_item["productName"], "unit": d_item["unit"], "delivered": 0}
            cur["delivered"] += int(d_item["quantity"] or 0)
            delivered_by_key[k] = cur

        tracked_lot_keys: set[str] = set()
        available_lots_by_key: dict[str, int] = {}
        lot_meta_by_key: dict[str, dict[str, Any]] = {}
        for lot in all_branch_lots:
            pname = str((lot.product.name if lot.product else None) or lot.itemName or (f"Product #{lot.productId}" if lot.productId else "")).strip()
            if not pname:
                continue
            k = pname.lower()
            tracked_lot_keys.add(k)
            if k not in lot_meta_by_key:
                lot_meta_by_key[k] = {
                    "productId": lot.productId,
                    "productName": pname,
                    "unit": (lot.unit or "pcs").strip() or "pcs",
                }
            exp_str = str(lot.expiresAt or "")[:10]
            if not exp_str or exp_str >= report_date_iso:
                available_lots_by_key[k] = available_lots_by_key.get(k, 0) + max(0, int(lot.quantity or 0))

        current_stock_by_key: dict[str, dict[str, Any]] = {}
        for bi in branch_invs:
            if bi.product is None or not bi.product.showPOS or bi.product.allowCustomization or not bi.product.isActive:
                continue
            pname = str(bi.product.name or "").strip()
            if not pname:
                continue
            k = pname.lower()
            unit_val = (lot_meta_by_key.get(k) or {}).get("unit") or "pcs"
            synced_stock = (
                available_lots_by_key.get(k, 0)
                if k in tracked_lot_keys
                else max(0, int(bi.quantity or 0))
            )
            current_stock_by_key[k] = {
                "productId": bi.productId,
                "productName": pname,
                "unit": unit_val,
                "currentStock": synced_stock,
            }
        for k, meta in lot_meta_by_key.items():
            if k not in current_stock_by_key:
                current_stock_by_key[k] = {
                    "productId": meta.get("productId"),
                    "productName": meta["productName"],
                    "unit": meta["unit"],
                    "currentStock": available_lots_by_key.get(k, 0),
                }

        def _to_manila_date_str(raw_ts: Any) -> str:
            s = str(raw_ts or "").strip()
            if not s:
                return ""
            if len(s) == 10 and s[4] == "-" and s[7] == "-":
                return s
            try:
                dt_obj = datetime.fromisoformat(s.replace("Z", "+00:00"))
                if dt_obj.tzinfo is None:
                    dt_obj = dt_obj.replace(tzinfo=timezone.utc)
                return dt_obj.astimezone(manila_timezone).date().isoformat()
            except ValueError:
                return s[:10]

        def _to_utc_dt(raw_ts: Any) -> datetime | None:
            if isinstance(raw_ts, datetime):
                return raw_ts.replace(tzinfo=timezone.utc) if raw_ts.tzinfo is None else raw_ts.astimezone(timezone.utc)
            s = str(raw_ts or "").strip()
            if not s:
                return None
            try:
                dt_obj = datetime.fromisoformat(s.replace("Z", "+00:00"))
                return dt_obj.replace(tzinfo=timezone.utc) if dt_obj.tzinfo is None else dt_obj.astimezone(timezone.utc)
            except ValueError:
                return None

        last_report_date_iso = (
            str(last_report.reportDate)[:10]
            if last_report is not None and getattr(last_report, "reportDate", None)
            else ""
        )
        last_report_submitted_at = (
            _to_utc_dt(getattr(last_report, "submittedAt", None))
            if last_report is not None
            else None
        )

        expired_by_key: dict[str, dict[str, Any]] = {}
        expiring_soon_notes: list[str] = []
        tomorrow_iso = (report_date + timedelta(days=1)).isoformat()
        for lot in stock_lots:
            exp_str = str(lot.expiresAt or "")[:10]
            lot_qty = int(lot.quantity or 0)
            if exp_str and lot_qty > 0:
                pname = (lot.product.name if lot.product else None) or lot.itemName or f"Product #{lot.productId}"
                if exp_str <= report_date_iso:
                    lot_received_dt = _to_utc_dt(getattr(lot, "receivedAt", None))
                    received_after_report = bool(
                        last_report_submitted_at is not None
                        and lot_received_dt is not None
                        and lot_received_dt > last_report_submitted_at
                    )
                    if last_report_date_iso and exp_str <= last_report_date_iso and not received_after_report:
                        continue
                    k = pname.strip().lower()
                    cur = expired_by_key.get(k) or {
                        "productId": lot.productId,
                        "product": pname,
                        "quantity": 0,
                        "reason": "expired",
                        "source": "expired_lot",
                    }
                    cur["quantity"] += lot_qty
                    expired_by_key[k] = cur
                elif exp_str == tomorrow_iso:
                    expiring_soon_notes.append(f"{pname} ({lot_qty} pcs expiring {exp_str})")
        auto_waste_list.extend(expired_by_key.values())

        missing_by_key: dict[str, int] = {}
        missing_notes: list[str] = []
        for rn in stock_reqs:
            det = rn.details if isinstance(rn.details, dict) else {}
            src_id = det.get("sourceBranchId")
            try:
                src_int = int(src_id) if src_id not in (None, "") else rn.branchId
            except (TypeError, ValueError):
                src_int = rn.branchId
            if src_int != branch_id:
                continue
            if str(det.get("status") or "").strip().lower() != "received":
                continue
            rcv_dt_utc = _to_utc_dt(det.get("receivedAt"))
            if last_report_submitted_at is not None and rcv_dt_utc is not None and rcv_dt_utc <= last_report_submitted_at:
                continue
            rcv_date_ph = _to_manila_date_str(det.get("receivedAt"))
            if rcv_date_ph and rcv_date_ph != report_date_iso:
                continue
            raw_missing_qty = det.get("missingQty")
            missing_qty = int(raw_missing_qty if raw_missing_qty is not None else (det.get("wasteQty") or 0))
            if missing_qty > 0:
                missing_product = str(det.get("productName") or "Product").strip()
                missing_reason = str(
                    det.get("missingReason") or det.get("wasteReason") or "missing"
                ).strip().lower() or "missing"
                missing_reason_label = str(
                    det.get("missingReasonLabel") or det.get("wasteReasonLabel") or "Missing"
                ).strip()
                missing_key = missing_product.lower()
                missing_by_key[missing_key] = missing_by_key.get(missing_key, 0) + missing_qty
                auto_others_list.append({
                    "productId": det.get("productId"),
                    "product": missing_product,
                    "quantity": missing_qty,
                    "reason": missing_reason,
                    "reasonLabel": missing_reason_label,
                    "source": "delivery_shortage",
                })
                missing_notes.append(f"{missing_product}: {missing_qty} unit(s) missing ({missing_reason_label})")

        low_stock_notes: list[str] = []
        for bi in branch_invs:
            if bi.product is None or not bi.product.showPOS or bi.product.allowCustomization or not bi.product.isActive:
                continue
            pname_lc = str(bi.product.name or "").strip().lower()
            cur_q = (current_stock_by_key.get(pname_lc) or {}).get("currentStock", max(0, int(bi.quantity or 0)))
            thresh = max(1, int(bi.lowStockThreshold or 5))
            if cur_q <= thresh:
                low_stock_notes.append(f"{bi.product.name} ({cur_q} pcs left)")

        auto_notes_lines: list[str] = []
        if missing_notes:
            auto_notes_lines.append("Delivery shortages tracked under Others: " + "; ".join(missing_notes) + ".")
        if expired_by_key:
            exp_txt = "; ".join(f"{v['product']} ({v['quantity']} pcs)" for v in expired_by_key.values())
            auto_notes_lines.append("Expired stock logged: " + exp_txt + ".")
        if expiring_soon_notes:
            auto_notes_lines.append("Expiring tomorrow: " + "; ".join(expiring_soon_notes) + ".")
        if low_stock_notes:
            auto_notes_lines.append("Low stock / restock needed: " + "; ".join(low_stock_notes) + ".")
        auto_notes_text = "\n".join(auto_notes_lines)

        all_keys = list(dict.fromkeys(
            list(delivered_by_key.keys()) + list(pos_sold_by_key.keys()) + list(current_stock_by_key.keys()) + list(missing_by_key.keys()) + list(expired_by_key.keys())
        ))
        for k in all_keys:
            d_rec = delivered_by_key.get(k)
            s_rec = pos_sold_by_key.get(k)
            c_rec = current_stock_by_key.get(k)
            exp_rec = expired_by_key.get(k)
            pname = (d_rec or s_rec or c_rec or {}).get("productName") or (exp_rec or {}).get("product") or next(
                (entry["product"] for entry in auto_others_list if entry["product"].strip().lower() == k),
                "Product",
            )
            unit = (d_rec or c_rec or s_rec or {}).get("unit") or "pcs"
            received_q = int((d_rec or {}).get("delivered") or 0)
            delivered_q = received_q
            sold_q = int((s_rec or {}).get("sold") or 0)
            cur_stock_q = int((c_rec or {}).get("currentStock") or 0)
            if delivered_q == 0 and sold_q == 0 and cur_stock_q == 0 and k not in missing_by_key and k not in expired_by_key:
                continue
            opening_q = cur_stock_q
            auto_products_list.append({
                "productId": (c_rec or exp_rec or {}).get("productId"),
                "productName": pname,
                "unit": unit,
                "onHandOpening": opening_q,
                "delivered": delivered_q,
                "sold": sold_q,
            })
    except Exception:
        logger.exception("Could not load daily delivery lots for branch report summary")
        auto_notes_text = ""

    summary_payload = {
        "totalOrders": len(pos_orders),
        "completedOrders": len([o for o in pos_orders if o.status == "completed"]),
        "pendingOrders": len(pending_orders),
        "cancelledOrders": len(cancelled_orders),
        "totalSales": float(sales),
        "posTransactions": len(pos_orders),
        "posSales": float(pos_sales),
        "cashPayments": float(payment_totals["cash"]),
        "ewalletPayments": float(payment_totals["ewallet"]),
        "cardPayments": float(payment_totals["card"]),
        "totalTransactions": len(pos_orders),
        "deliveries": deliveries_list,
        "activeInventory": active_inventory_list,
        "autoProducts": auto_products_list,
        "autoWaste": auto_waste_list,
        "autoOthers": auto_others_list,
        "autoNotes": auto_notes_text,
    }
    return jsonify({
        "summary": summary_payload,
        "posTransactions": len(pos_orders),
        "posSales": float(pos_sales),
        "deliveries": deliveries_list,
        "activeInventory": active_inventory_list,
        "autoProducts": auto_products_list,
        "autoWaste": auto_waste_list,
        "autoOthers": auto_others_list,
        "autoNotes": auto_notes_text,
    })


@api.post("/admin/branch-reports")
def create_branch_daily_report():
    resource = RESOURCES["branch-reports"]
    permission_error = _authorize_resource(resource, write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    allowed_fields = {"branchId", "reportDate", "reportData"}
    if not isinstance(data, dict) or set(data) - allowed_fields:
        return _json_error("A valid daily branch report is required", 400)
    if not isinstance(data.get("reportDate"), str):
        return _json_error("reportDate must be an ISO date", 400)
    try:
        report_date = date.fromisoformat(data["reportDate"])
    except ValueError:
        return _json_error("reportDate must be an ISO date", 400)

    report_data = data.get("reportData")
    if not isinstance(report_data, dict):
        return _json_error("Daily report data is required", 400)
    raw_orders = report_data.get("orders") if isinstance(report_data.get("orders"), dict) else {}
    raw_sales = report_data.get("sales") if isinstance(report_data.get("sales"), dict) else {}
    raw_cash = report_data.get("cashChecking") if isinstance(report_data.get("cashChecking"), dict) else {}
    raw_notes = report_data.get("notes")
    raw_deliveries = report_data.get("deliveryLog") if isinstance(report_data.get("deliveryLog"), list) else []
    raw_products = report_data.get("products") if isinstance(report_data.get("products"), list) else []
    raw_waste = report_data.get("waste") if isinstance(report_data.get("waste"), list) else []
    raw_others = report_data.get("others") if isinstance(report_data.get("others"), list) else []
    raw_totals = report_data.get("totals") if isinstance(report_data.get("totals"), dict) else {}
    raw_branch_name = str(report_data.get("branchName") or "").strip()[:160]
    raw_branch_manager = str(report_data.get("branchManager") or "").strip()[:160]

    def _safe_nonneg_int(val: Any) -> int:
        if isinstance(val, bool) or val is None or val == "":
            return 0
        n = int(val)
        if n < 0:
            raise ValueError("Counts must be non-negative")
        return n

    def _safe_amount(val: Any, *, signed: bool = False) -> float:
        if isinstance(val, bool) or val is None or val == "":
            return 0.0
        dec = Decimal(str(val))
        if not dec.is_finite() or (not signed and dec < 0):
            raise ValueError("Amounts must be valid numbers")
        return float(dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

    try:
        success_cake = _safe_nonneg_int(raw_orders.get("successCake") or raw_orders.get("customCakes"))
        success_grazing = _safe_nonneg_int(raw_orders.get("successGrazing") or raw_orders.get("grazingTables"))
        success_buffet = _safe_nonneg_int(raw_orders.get("successBuffet") or raw_orders.get("pastryBuffets"))
        success_bundles = _safe_nonneg_int(raw_orders.get("successBundles") or raw_orders.get("foodBundles"))
        success_packages = _safe_nonneg_int(raw_orders.get("successPackages") or raw_orders.get("partyPackages"))
        completed_sum = success_cake + success_grazing + success_buffet + success_bundles + success_packages
        total_orders = _safe_nonneg_int(raw_orders.get("total")) or completed_sum
        completed_orders = _safe_nonneg_int(raw_orders.get("completed")) or completed_sum
        pending_orders = _safe_nonneg_int(raw_orders.get("pending"))
        cancelled_orders = _safe_nonneg_int(raw_orders.get("cancelled"))

        total_sales_val = _safe_amount(raw_sales.get("totalSales"))
        pos_tx_val = _safe_nonneg_int(raw_sales.get("posTransactions") or raw_sales.get("totalTransactions"))
        pos_sales_val = _safe_amount(raw_sales.get("posSales"))
        actual_cash_val = _safe_amount(raw_cash.get("actualCash"))
        cash_variance_val = _safe_amount(
            raw_cash.get("cashVariance") if "cashVariance" in raw_cash else (actual_cash_val - total_sales_val),
            signed=True,
        )

        sanitized_products: list[dict[str, Any]] = []
        for item in raw_products[:200]:
            if not isinstance(item, dict):
                continue
            p_name = str(item.get("name") or "").strip()[:160]
            if not p_name:
                continue
            p_unit = str(item.get("unit") or "pcs").strip()[:40] or "pcs"
            p_onhand = _safe_amount(item.get("onHandOpening"))
            p_delivered = _safe_amount(item.get("delivered"))
            p_sold = _safe_amount(item.get("sold"))
            p_waste = _safe_amount(item.get("waste"))
            p_closing = p_onhand
            sanitized_products.append({
                "name": p_name,
                "unit": p_unit,
                "onHandOpening": p_onhand,
                "delivered": p_delivered,
                "sold": p_sold,
                "waste": p_waste,
                "closingOnHand": p_closing,
            })

        sanitized_waste: list[dict[str, Any]] = []
        sanitized_others: list[dict[str, Any]] = []
        migrated_shortages_by_product: dict[str, float] = {}
        for entry in raw_others[:200]:
            if not isinstance(entry, dict):
                continue
            other_product = str(entry.get("product") or "").strip()[:160]
            raw_other_pid = entry.get("productId")
            try:
                other_product_id = int(raw_other_pid) if raw_other_pid not in (None, "") and not isinstance(raw_other_pid, bool) else None
            except (TypeError, ValueError):
                other_product_id = None
            other_qty = _safe_amount(entry.get("quantity"))
            if not other_product or other_qty <= 0:
                continue
            other_reason = str(entry.get("reason") or "missing").strip()[:60] or "missing"
            other_label = str(entry.get("reasonLabel") or "Missing").strip()[:120] or "Missing"
            other_source = str(entry.get("source") or "").strip().lower()[:40]
            sanitized_others.append({
                **({"productId": other_product_id} if other_product_id and other_product_id > 0 else {}),
                "product": other_product,
                "quantity": other_qty,
                "reason": other_reason,
                "reasonLabel": other_label,
                **({"source": other_source} if other_source else {}),
            })

        for entry in raw_waste[:200]:
            if not isinstance(entry, dict):
                continue
            w_product = str(entry.get("product") or "").strip()[:160]
            raw_w_pid = entry.get("productId")
            try:
                w_product_id = int(raw_w_pid) if raw_w_pid not in (None, "") and not isinstance(raw_w_pid, bool) else None
            except (TypeError, ValueError):
                w_product_id = None
            w_qty = _safe_amount(entry.get("quantity"))
            w_reason = str(entry.get("reason") or "").strip()[:60]
            w_label = str(entry.get("reasonLabel") or w_reason).strip()[:120]
            if not w_product or w_qty <= 0:
                continue
            w_source = str(entry.get("source") or "").strip().lower()[:40]
            if w_source == "delivery_shortage" or w_reason.lower() == "missing":
                sanitized_others.append({
                    **({"productId": w_product_id} if w_product_id and w_product_id > 0 else {}),
                    "product": w_product,
                    "quantity": w_qty,
                    "reason": w_reason or "missing",
                    "reasonLabel": w_label or "Missing",
                    "source": "delivery_shortage",
                })
                product_key = w_product.lower()
                migrated_shortages_by_product[product_key] = (
                    migrated_shortages_by_product.get(product_key, 0) + w_qty
                )
                continue
            sanitized_waste.append({
                **({"productId": w_product_id} if w_product_id and w_product_id > 0 else {}),
                "product": w_product,
                "quantity": w_qty,
                "reason": w_reason,
                "reasonLabel": w_label,
                "isExpired": bool(entry.get("isExpired", w_reason.lower() == "expired")),
                **({"source": w_source} if w_source else {}),
            })

        for product in sanitized_products:
            missing_qty = migrated_shortages_by_product.get(product["name"].lower(), 0)
            if missing_qty <= 0:
                continue
            product["delivered"] = round(max(0, product["delivered"] - missing_qty), 2)
            product["waste"] = round(max(0, product["waste"] - missing_qty), 2)
            product["closingOnHand"] = product["onHandOpening"]

        total_onhand_val = round(sum(p["onHandOpening"] for p in sanitized_products), 2)
        total_delivered_val = round(sum(p["delivered"] for p in sanitized_products), 2)
        total_sold_val = round(sum(p["sold"] for p in sanitized_products), 2)
        total_waste_val = round(sum(w["quantity"] for w in sanitized_waste), 2) or round(sum(p["waste"] for p in sanitized_products), 2)
        total_expired_val = round(sum(w["quantity"] for w in sanitized_waste if w["isExpired"]), 2)
        total_others_val = round(sum(entry["quantity"] for entry in sanitized_others), 2)
        total_closing_val = round(sum(p["closingOnHand"] for p in sanitized_products), 2)
        sanitized_totals = {
            "productsTracked": len(sanitized_products),
            "totalOnHand": _safe_amount(raw_totals.get("totalOnHand")) if "totalOnHand" in raw_totals else total_onhand_val,
            "totalDelivered": total_delivered_val,
            "totalSold": _safe_amount(raw_totals.get("totalSold")) if "totalSold" in raw_totals else total_sold_val,
            "totalWaste": total_waste_val,
            "totalExpired": total_expired_val,
            "totalOthers": total_others_val,
            "totalClosing": total_closing_val,
        }
    except (ValueError, InvalidOperation, TypeError) as err:
        return _json_error(str(err), 400)

    if isinstance(raw_notes, dict):
        notes_text = " ".join(str(v or "").strip() for v in raw_notes.values() if str(v or "").strip())
    elif isinstance(raw_notes, str):
        notes_text = raw_notes.strip()
    else:
        notes_text = ""
    if len(notes_text) > 4000:
        return _json_error("Report notes must be no longer than 4,000 characters", 400)

    report_data = {
        "reportType": "inventory" if sanitized_products else "legacy",
        "branchName": raw_branch_name,
        "branchManager": raw_branch_manager,
        "reportDate": report_date.isoformat(),
        "products": sanitized_products,
        "waste": sanitized_waste,
        "others": sanitized_others,
        "totals": sanitized_totals,
        "confirmed": bool(report_data.get("confirmed", True)),
        "submittedAt": str(report_data.get("submittedAt") or datetime.now(timezone.utc).isoformat()),
        "orders": {
            "total": total_orders,
            "completed": completed_orders,
            "pending": pending_orders,
            "cancelled": cancelled_orders,
            "successCake": success_cake,
            "successGrazing": success_grazing,
            "successBuffet": success_buffet,
            "successBundles": success_bundles,
            "successPackages": success_packages,
        },
        "successfulOrders": {
            "customCakes": success_cake,
            "grazingTables": success_grazing,
            "pastryBuffets": success_buffet,
            "foodBundles": success_bundles,
            "partyPackages": success_packages,
        },
        "sales": {
            "totalSales": total_sales_val,
            "posTransactions": pos_tx_val,
            "posSales": pos_sales_val,
            "actualCash": actual_cash_val,
            "cashVariance": cash_variance_val,
            "totalTransactions": pos_tx_val,
        },
        "cashChecking": {
            "actualCash": actual_cash_val,
            "cashVariance": cash_variance_val,
            "verified": bool(raw_cash.get("verified", True)),
        },
        "deliveryLog": raw_deliveries[:100],
        "notes": notes_text,
    }

    identity = _current_identity()
    try:
        branch_id = _branch_id_for_identity(identity)
    except ValueError as error:
        return _json_error(str(error), 403)
    requested_branch_id = data.get("branchId")
    if identity["role"] == "admin":
        if requested_branch_id is not None and requested_branch_id != branch_id:
            return _json_error("You can only submit a report for your assigned branch", 403)
    elif branch_id is None:
        if type(requested_branch_id) is not int or requested_branch_id <= 0:
            return _json_error("Select a branch before submitting the report", 400)
        branch_id = requested_branch_id
    elif requested_branch_id is not None and requested_branch_id != branch_id:
        return _json_error("Select a different branch using the branch selector", 403)

    report_record = {
        "branchId": branch_id,
        "reportDate": report_date.isoformat(),
        "managerName": str(identity.get("email") or "Administrator"),
        "reportData": report_data,
    }

    async def create_report(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            branch = await transaction.branch.find_unique(where={"id": branch_id})
            if branch is None or not branch.isActive:
                raise ValueError("Selected branch is unavailable")
            prepared = _prepare_model_data(
                "branchdailyreport",
                report_record,
                creating=True,
            )
            existing = await transaction.branchdailyreport.find_first(where={
                "branchId": branch_id,
                "reportDate": prepared["reportDate"],
            })
            if existing is not None:
                return None

            report_record_created = await transaction.branchdailyreport.create(data=prepared)

            if sanitized_waste:
                branch_invs = await transaction.branchinventory.find_many(
                    where={"branchId": branch_id},
                    include={"product": True},
                )
                inv_by_pid = {bi.productId: bi for bi in branch_invs if bi.productId is not None}
                inv_by_name = {
                    str(bi.product.name or "").strip().lower(): bi
                    for bi in branch_invs
                    if bi.product is not None and str(bi.product.name or "").strip()
                }
                all_branch_lots = await transaction.inventorylot.find_many(
                    where={"branchId": branch_id, "quantity": {"gt": 0}},
                    include={"product": True},
                    order=[{"expiresAt": "asc"}, {"receivedAt": "asc"}, {"id": "asc"}],
                )
                report_date_iso = report_date.isoformat()
                deduction_summary: list[dict[str, Any]] = []

                for w_entry in sanitized_waste:
                    reported_qty = int(round(float(w_entry.get("quantity") or 0)))
                    if reported_qty <= 0:
                        continue
                    w_pid = w_entry.get("productId")
                    w_name_lc = str(w_entry.get("product") or "").strip().lower()
                    is_expired_waste = bool(w_entry.get("isExpired"))
                    deduct_qty = reported_qty

                    matched_inv = inv_by_pid.get(w_pid) if w_pid else None
                    if matched_inv is None and w_name_lc:
                        matched_inv = inv_by_name.get(w_name_lc)
                    resolved_pid = matched_inv.productId if matched_inv is not None else w_pid

                    matching_lots = [
                        lt for lt in all_branch_lots
                        if int(lt.quantity or 0) > 0 and (
                            (resolved_pid is not None and lt.productId == resolved_pid)
                            or (
                                w_name_lc
                                and (
                                    str((lt.product.name if lt.product else None) or lt.itemName or "").strip().lower() == w_name_lc
                                )
                            )
                        )
                    ]
                    if is_expired_waste:
                        expired_lots = [
                            lt for lt in matching_lots
                            if lt.expiresAt is not None and str(lt.expiresAt)[:10] <= report_date_iso
                        ]
                        other_lots = [lt for lt in matching_lots if lt not in expired_lots]
                        ordered_lots = expired_lots + other_lots
                    else:
                        active_lots = [
                            lt for lt in matching_lots
                            if lt.expiresAt is None or str(lt.expiresAt)[:10] > report_date_iso
                        ]
                        expired_lots = [lt for lt in matching_lots if lt not in active_lots]
                        ordered_lots = active_lots + expired_lots

                    remaining_lot_deduct = deduct_qty
                    total_lot_deducted = 0
                    for lt in ordered_lots:
                        if remaining_lot_deduct <= 0:
                            break
                        cur_lt_qty = int(lt.quantity or 0)
                        take_qty = min(cur_lt_qty, remaining_lot_deduct)
                        if take_qty > 0:
                            await transaction.inventorylot.update(
                                where={"id": lt.id},
                                data={"quantity": {"decrement": take_qty}},
                            )
                            lt.quantity = cur_lt_qty - take_qty
                            remaining_lot_deduct -= take_qty
                            total_lot_deducted += take_qty

                    inv_deducted = 0
                    if matched_inv is not None:
                        cur_inv_qty = int(matched_inv.quantity or 0)
                        inv_deducted = min(cur_inv_qty, deduct_qty)
                        if inv_deducted > 0:
                            await transaction.branchinventory.update(
                                where={"id": matched_inv.id},
                                data={"quantity": {"decrement": inv_deducted}},
                            )
                            matched_inv.quantity = cur_inv_qty - inv_deducted

                    if total_lot_deducted > 0 or inv_deducted > 0:
                        deduction_summary.append({
                            "product": w_entry.get("product"),
                            "productId": resolved_pid,
                            "reportedQty": deduct_qty,
                            "inventoryDeducted": inv_deducted,
                            "lotsDeducted": total_lot_deducted,
                            "reason": w_entry.get("reason"),
                        })

                if deduction_summary:
                    await _write_audit_log(
                        transaction,
                        identity,
                        "inventory_waste_deducted",
                        "BranchDailyReport",
                        str(report_record_created.id),
                        branch_id,
                        {"reportDate": report_date_iso, "deductions": deduction_summary},
                    )

            return report_record_created

    try:
        record = _db(create_report)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not submit daily report for branch %s", branch_id)
        return _json_error("Could not save the daily branch report", 500)
    if record is None:
        return _json_error("A report already exists for this branch and date", 409)
    if sanitized_waste:
        _CATALOG_CACHE.clear()
    return jsonify({"item": _serialize(record)}), 201


@api.patch("/admin/branch-reports/<int:report_id>/acknowledge")
def acknowledge_branch_daily_report(report_id: int):
    """SuperAdmin acknowledges a branch daily report and creates an in-app notification for that branch (no email)."""
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    ack_time = datetime.now(timezone.utc).isoformat()
    ack_by = str(identity.get("email") or "Super Admin")

    async def do_ack(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as tx:
            existing = await tx.branchdailyreport.find_unique(
                where={"id": report_id},
                include={"branch": True},
            )
            if existing is None:
                return None
            base_data = existing.reportData if isinstance(existing.reportData, dict) else {}
            prev_status = str(base_data.get("status") or "").strip().lower()
            updated_data = {
                **base_data,
                "status": "Acknowledged",
                "acknowledgedAt": base_data.get("acknowledgedAt") or ack_time,
                "acknowledgedBy": base_data.get("acknowledgedBy") or ack_by,
            }
            updated = await tx.branchdailyreport.update(
                where={"id": report_id},
                data=_prepare_model_data(
                    "branchdailyreport",
                    {"reportData": updated_data},
                    creating=False,
                ),
            )
            if prev_status not in {"acknowledged", "reviewed"} and existing.branchId:
                report_date_str = str(existing.reportDate)[:10] if existing.reportDate else str(base_data.get("reportDate") or "")
                branch_name = (existing.branch.name if existing.branch else None) or str(base_data.get("branchName") or f"Branch #{existing.branchId}")
                notif_id = f"report-ack-{report_id}-{int(datetime.now().timestamp() * 1000)}-{secrets.token_hex(2)}"
                await tx.notification.create(data=_prepare_model_data(
                    "notification",
                    {
                        "id": notif_id,
                        "branchId": int(existing.branchId),
                        "category": "Reports",
                        "categoryKey": "reports",
                        "priority": "normal",
                        "iconType": "inventory",
                        "title": f"Daily Report Acknowledged ({report_date_str})",
                        "message": f"Owner Admin acknowledged your daily inventory report for {branch_name} ({report_date_str}).",
                        "details": {
                            "reportId": report_id,
                            "reportDate": report_date_str,
                            "status": "Acknowledged",
                            "acknowledgedAt": updated_data["acknowledgedAt"],
                        },
                    },
                    creating=True,
                ))
                await tx.execute_raw(
                    'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                    True,
                    False,
                    notif_id,
                )
            return updated

    try:
        updated_record = _db(do_ack)
    except Exception:
        logger.exception("Could not acknowledge daily report %s", report_id)
        return _json_error("Could not acknowledge the branch report", 500)
    if updated_record is None:
        return _json_error("Branch report not found", 404)
    return jsonify({"item": _serialize(updated_record)}), 200


_BRANCH_PROD_CONTROL_COL_READY = False


async def _ensure_branch_production_control_column(client: Prisma) -> None:
    global _BRANCH_PROD_CONTROL_COL_READY
    if _BRANCH_PROD_CONTROL_COL_READY:
        return
    await client.execute_raw(
        'ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "canControlProductionStatus" BOOLEAN NOT NULL DEFAULT FALSE'
    )
    _BRANCH_PROD_CONTROL_COL_READY = True


async def _get_branch_production_control_map(client: Prisma) -> dict[int, bool]:
    await _ensure_branch_production_control_column(client)
    rows = await client.query_raw(
        'SELECT "id", "canControlProductionStatus" FROM "Branch"'
    )
    return {
        int(r["id"]): bool(r.get("canControlProductionStatus"))
        for r in (rows or [])
        if r.get("id") is not None
    }


async def _branch_can_control_production(client: Prisma, branch_id: int | None) -> bool:
    if branch_id is None:
        return False
    await _ensure_branch_production_control_column(client)
    rows = await client.query_raw(
        'SELECT "canControlProductionStatus" FROM "Branch" WHERE "id" = $1 LIMIT 1',
        int(branch_id),
    )
    if not rows:
        return False
    return bool(rows[0].get("canControlProductionStatus"))


async def _set_branch_production_control(client: Prisma, branch_id: int, enabled: bool) -> None:
    await _ensure_branch_production_control_column(client)
    await client.execute_raw(
        'UPDATE "Branch" SET "canControlProductionStatus" = $1 WHERE "id" = $2',
        bool(enabled),
        int(branch_id),
    )


DEFAULT_MAIN_BRANCH_LAT = 13.139053
DEFAULT_MAIN_BRANCH_LNG = 123.742628
SHIPPING_RATE_PER_KM = Decimal("29.00")
OUT_OF_RANGE_DELIVERY_MESSAGE = (
    "We’re sorry! This address is currently outside our delivery range "
    "(Sorsogon City Centro to Tiwi Centro). You may still choose Branch Pick-up "
    "or message us for special arrangements."
)
_DELIVERY_CORRIDOR_SPINE: list[tuple[float, float]] = [
    (12.9742, 124.0058),
    (12.9760, 123.8800),
    (13.1483, 123.7124),
    (13.139053, 123.742628),
    (13.2358, 123.7764),
    (13.3168, 123.7393),
    (13.3586, 123.7336),
    (13.4005, 123.7042),
    (13.4585, 123.6798),
]


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _point_to_segment_km(
    lat: float, lng: float, a: tuple[float, float], b: tuple[float, float]
) -> float:
    cos_lat = math.cos(math.radians(13.2))
    px, py = lng * 111.32 * cos_lat, lat * 110.574
    ax, ay = a[1] * 111.32 * cos_lat, a[0] * 110.574
    bx, by = b[1] * 111.32 * cos_lat, b[0] * 110.574
    dx, dy = bx - ax, by - ay
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq <= 1e-9:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg_len_sq))
    proj_x, proj_y = ax + t * dx, ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def _is_within_delivery_corridor(lat: float, lng: float) -> bool:
    if not (12.940 <= lat <= 13.495 and 123.590 <= lng <= 124.070):
        return False
    min_dist_km = min(
        _point_to_segment_km(lat, lng, _DELIVERY_CORRIDOR_SPINE[i], _DELIVERY_CORRIDOR_SPINE[i + 1])
        for i in range(len(_DELIVERY_CORRIDOR_SPINE) - 1)
    )
    return min_dist_km <= 18.0


def _parse_coord(value: Any, min_val: float, max_val: float, label: str) -> tuple[float | None, str | None]:
    if value is None or value == "":
        return None, None
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None, f"Branch {label} must be a valid number"
    if not math.isfinite(parsed) or parsed < min_val or parsed > max_val:
        return None, f"Branch {label} must be between {min_val} and {max_val}"
    return parsed, None


_BRANCH_COORDS_ENSURED = False
_NOTIF_ROLE_COLS_ENSURED = False
_INTERNAL_MSG_TABLE_ENSURED = False
_SYSTEM_SETTINGS_TABLES_ENSURED = False


async def _ensure_branch_coordinates_columns(client: Prisma) -> None:
    global _BRANCH_COORDS_ENSURED
    if _BRANCH_COORDS_ENSURED:
        return
    await client.execute_raw(
        'ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION'
    )
    await client.execute_raw(
        'ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION'
    )
    _BRANCH_COORDS_ENSURED = True


async def _get_branch_coordinates_map(client: Prisma) -> dict[int, tuple[float | None, float | None]]:
    await _ensure_branch_coordinates_columns(client)
    rows = await client.query_raw(
        'SELECT "id", "latitude", "longitude" FROM "Branch" ORDER BY "id" ASC'
    )
    coords: dict[int, tuple[float | None, float | None]] = {}
    for idx, row in enumerate(rows):
        bid = int(row["id"])
        lat = row.get("latitude")
        lng = row.get("longitude")
        if idx == 0 and (lat is None or lng is None):
            lat = DEFAULT_MAIN_BRANCH_LAT
            lng = DEFAULT_MAIN_BRANCH_LNG
            try:
                await client.execute_raw(
                    'UPDATE "Branch" SET "latitude" = $1, "longitude" = $2 WHERE "id" = $3 AND "latitude" IS NULL',
                    lat,
                    lng,
                    bid,
                )
            except Exception:
                pass
        coords[bid] = (
            float(lat) if lat is not None else None,
            float(lng) if lng is not None else None,
        )
    return coords


async def _set_branch_coordinates(
    client: Prisma,
    branch_id: int,
    latitude: float | None,
    longitude: float | None,
    *,
    update_lat: bool = True,
    update_lng: bool = True,
) -> None:
    await _ensure_branch_coordinates_columns(client)
    if update_lat and update_lng:
        await client.execute_raw(
            'UPDATE "Branch" SET "latitude" = $1, "longitude" = $2 WHERE "id" = $3',
            latitude,
            longitude,
            int(branch_id),
        )
    elif update_lat:
        await client.execute_raw(
            'UPDATE "Branch" SET "latitude" = $1 WHERE "id" = $2',
            latitude,
            int(branch_id),
        )
    elif update_lng:
        await client.execute_raw(
            'UPDATE "Branch" SET "longitude" = $1 WHERE "id" = $2',
            longitude,
            int(branch_id),
        )


async def _ensure_notification_role_read_columns(client: Prisma) -> None:
    global _NOTIF_ROLE_COLS_ENSURED
    if _NOTIF_ROLE_COLS_ENSURED:
        return
    await client.execute_raw(
        'ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "isReadByOwner" BOOLEAN'
    )
    await client.execute_raw(
        'ALTER TABLE "Notification" ADD COLUMN IF NOT EXISTS "isReadByBranch" BOOLEAN'
    )
    _NOTIF_ROLE_COLS_ENSURED = True


async def _create_admin_notification(
    client: Any,
    *,
    branch_id: int | None,
    category: str,
    title: str,
    message: str,
    priority: str = "medium",
    icon_type: str | None = None,
    details: Any = None,
) -> None:
    try:
        payload: dict[str, Any] = {
            "id": f"notif-{secrets.token_hex(8)}",
            "branchId": branch_id,
            "category": str(category or "System")[:60],
            "categoryKey": str(category or "system").strip().lower().replace(" ", "_")[:40],
            "priority": str(priority or "medium").lower()[:20],
            "iconType": (icon_type or str(category or "system").strip().lower())[:32],
            "title": str(title or "Notification")[:140],
            "message": str(message or "")[:400],
            "isRead": False,
            "isReadByOwner": False,
            "isReadByBranch": False,
        }
        if details is not None:
            payload["details"] = Json(details)
        await client.notification.create(data=payload)
    except Exception:
        logger.debug("Could not persist admin notification", exc_info=True)


async def _get_notification_role_read_map(
    client: Prisma, notification_ids: list[str]
) -> dict[str, tuple[bool | None, bool | None]]:
    if not notification_ids:
        return {}
    await _ensure_notification_role_read_columns(client)
    rows = await client.query_raw(
        'SELECT "id", "isRead", "isReadByOwner", "isReadByBranch" FROM "Notification" WHERE "id" = ANY($1::text[])',
        notification_ids,
    )
    out: dict[str, tuple[bool | None, bool | None]] = {}
    for row in rows:
        nid = str(row["id"])
        fallback = bool(row.get("isRead"))
        owner_read = row.get("isReadByOwner")
        branch_read = row.get("isReadByBranch")
        out[nid] = (
            bool(owner_read) if owner_read is not None else fallback,
            bool(branch_read) if branch_read is not None else fallback,
        )
    return out


async def _set_notification_role_read(
    client: Prisma, notification_id: str, role: str, is_read: bool
) -> None:
    await _ensure_notification_role_read_columns(client)
    if role == "super_admin":
        await client.execute_raw(
            'UPDATE "Notification" SET "isReadByOwner" = $1 WHERE "id" = $2',
            bool(is_read),
            str(notification_id),
        )
    else:
        await client.execute_raw(
            'UPDATE "Notification" SET "isReadByBranch" = $1 WHERE "id" = $2',
            bool(is_read),
            str(notification_id),
        )


def _http_get_json(url: str, timeout: float = 6.0) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "AngelizCakesStorefront/1.0 (https://angelizcakes.local)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _format_photon_feature(feat: dict[str, Any]) -> dict[str, Any] | None:
    geom = feat.get("geometry") or {}
    coords = geom.get("coordinates") or []
    if len(coords) < 2:
        return None
    lng, lat = float(coords[0]), float(coords[1])
    props = feat.get("properties") or {}
    parts = []
    for key in ("name", "street", "district", "locality", "city", "county", "state"):
        val = str(props.get(key) or "").strip()
        if val and val not in parts:
            parts.append(val)
    label = ", ".join(parts) if parts else f"{lat:.5f}, {lng:.5f}"
    subtitle_parts = [
        str(props.get(k) or "").strip()
        for k in ("city", "county", "state")
        if str(props.get(k) or "").strip()
    ]
    subtitle = ", ".join(dict.fromkeys(subtitle_parts))
    return {
        "label": label,
        "subtitle": subtitle or "Philippines",
        "lat": round(lat, 6),
        "lng": round(lng, 6),
        "inRange": _is_within_delivery_corridor(lat, lng),
    }


def _search_addresses_osm(query: str) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _add(item: dict[str, Any] | None) -> None:
        if not item:
            return
        key = item["label"].lower()
        if key in seen:
            return
        seen.add(key)
        results.append(item)

    try:
        params = urllib.parse.urlencode({
            "q": query,
            "bbox": "123.590,12.940,124.070,13.495",
            "lat": str(DEFAULT_MAIN_BRANCH_LAT),
            "lon": str(DEFAULT_MAIN_BRANCH_LNG),
            "limit": "7",
            "lang": "en",
        })
        payload = _http_get_json(f"https://photon.komoot.io/api/?{params}", timeout=5.0)
        for feat in payload.get("features") or []:
            _add(_format_photon_feature(feat))
    except Exception:
        logger.debug("Corridor Photon autocomplete lookup failed for %r", query)

    if len(results) < 3:
        try:
            params = urllib.parse.urlencode({
                "q": query,
                "format": "json",
                "addressdetails": "1",
                "countrycodes": "ph",
                "limit": "6",
            })
            rows = _http_get_json(f"https://nominatim.openstreetmap.org/search?{params}", timeout=5.0)
            if isinstance(rows, list):
                for row in rows:
                    try:
                        lat = float(row["lat"])
                        lng = float(row["lon"])
                    except (KeyError, TypeError, ValueError):
                        continue
                    disp = str(row.get("display_name") or "").strip()
                    short_parts = [p.strip() for p in disp.split(",") if p.strip()][:4]
                    _add({
                        "label": ", ".join(short_parts) or disp,
                        "subtitle": ", ".join(short_parts[1:]) or "Philippines",
                        "lat": round(lat, 6),
                        "lng": round(lng, 6),
                        "inRange": _is_within_delivery_corridor(lat, lng),
                    })
        except Exception:
            logger.debug("Nominatim fallback lookup failed for %r", query)

    results.sort(key=lambda item: (0 if item["inRange"] else 1))
    return results[:7]


@api.get("/public/shipping/autocomplete")
def public_shipping_autocomplete():
    q = str(request.args.get("q") or "").strip()
    if len(q) < 2:
        return jsonify({"items": []})
    items = _search_addresses_osm(q)
    return jsonify({
        "items": items,
        "coverage": "Sorsogon City Centro to Tiwi Centro",
        "ratePerKm": float(SHIPPING_RATE_PER_KM),
    })


@api.post("/public/shipping/quote")
def public_shipping_quote():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    address = str(data.get("address") or "").strip()
    dest_lat, lat_err = _parse_coord(data.get("lat"), -90.0, 90.0, "latitude")
    dest_lng, lng_err = _parse_coord(data.get("lng"), -180.0, 180.0, "longitude")
    if lat_err or lng_err:
        return _json_error(lat_err or lng_err, 400)

    requested_branch_id = data.get("branchId")

    async def load_origin(client: Prisma):
        settings = _default_system_settings()
        try:
            s_rows = await client.query_raw(
                'SELECT "mainBranchName" FROM "SystemSetting" WHERE "id" = 1 LIMIT 1'
            )
            if s_rows and s_rows[0].get("mainBranchName"):
                settings["mainBranchName"] = str(s_rows[0]["mainBranchName"]).strip()
        except Exception:
            pass
        main_branch_name = settings.get("mainBranchName") or DEFAULT_MAIN_BRANCH_NAME

        coords_map = await _get_branch_coordinates_map(client)
        branches = await client.branch.find_many(order={"id": "asc"})
        chosen_branch = None
        if requested_branch_id is not None:
            try:
                req_bid = int(requested_branch_id)
                chosen_branch = next((b for b in branches if b.id == req_bid), None)
            except (TypeError, ValueError):
                chosen_branch = None
            if chosen_branch is not None:
                olat, olng = coords_map.get(chosen_branch.id, (None, None))
                if olat is not None and olng is not None:
                    return olat, olng, chosen_branch.name
                return DEFAULT_MAIN_BRANCH_LAT, DEFAULT_MAIN_BRANCH_LNG, chosen_branch.name

        main_lc = main_branch_name.lower()
        main_match = next(
            (b for b in branches if str(b.name or "").strip().lower() == main_lc),
            None,
        )
        if main_match is not None:
            olat, olng = coords_map.get(main_match.id, (None, None))
            if olat is not None and olng is not None:
                return olat, olng, main_branch_name
        return DEFAULT_MAIN_BRANCH_LAT, DEFAULT_MAIN_BRANCH_LNG, main_branch_name

    try:
        origin_lat, origin_lng, origin_name = _db(load_origin)
    except Exception:
        origin_lat, origin_lng, origin_name = DEFAULT_MAIN_BRANCH_LAT, DEFAULT_MAIN_BRANCH_LNG, DEFAULT_MAIN_BRANCH_NAME

    if dest_lat is None or dest_lng is None:
        if len(address) < 2:
            return jsonify({
                "found": False,
                "inRange": False,
                "message": "Please enter a delivery address between Sorsogon City Centro and Tiwi Centro.",
            })
        candidates = _search_addresses_osm(address)
        if not candidates:
            return jsonify({
                "found": False,
                "inRange": False,
                "message": "We couldn’t locate that address on the map. Please pick a suggested address between Sorsogon City Centro and Tiwi Centro, or include the barangay and city.",
            })
        top = candidates[0]
        dest_lat, dest_lng = float(top["lat"]), float(top["lng"])
        if not address:
            address = top["label"]

    if not _is_within_delivery_corridor(dest_lat, dest_lng):
        return jsonify({
            "found": True,
            "inRange": False,
            "message": OUT_OF_RANGE_DELIVERY_MESSAGE,
            "coverage": "Sorsogon City Centro to Tiwi Centro",
            "destination": {"lat": dest_lat, "lng": dest_lng, "address": address},
        })

    routing_source = "osrm"
    distance_meters: float | None = None
    duration_minutes: int | None = None
    try:
        osrm_url = (
            f"https://router.project-osrm.org/route/v1/driving/"
            f"{origin_lng:.6f},{origin_lat:.6f};{dest_lng:.6f},{dest_lat:.6f}?overview=false"
        )
        osrm_res = _http_get_json(osrm_url, timeout=6.0)
        routes = osrm_res.get("routes") if isinstance(osrm_res, dict) else None
        if routes and isinstance(routes[0], dict) and routes[0].get("distance") is not None:
            distance_meters = max(0.0, float(routes[0]["distance"]))
            if routes[0].get("duration") is not None:
                duration_minutes = max(1, int(round(float(routes[0]["duration"]) / 60.0)))
    except Exception:
        logger.debug("OSRM routing failed; falling back to road-adjusted haversine")

    if distance_meters is None:
        routing_source = "estimate"
        straight_m = _haversine_meters(origin_lat, origin_lng, dest_lat, dest_lng)
        distance_meters = round(straight_m * 1.25, 1)

    fee_decimal = (
        Decimal(str(distance_meters)) / Decimal("1000") * SHIPPING_RATE_PER_KM
    ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    return jsonify({
        "found": True,
        "inRange": True,
        "distanceMeters": int(round(distance_meters)),
        "distanceKm": round(distance_meters / 1000.0, 3),
        "durationMinutes": duration_minutes,
        "ratePerKm": float(SHIPPING_RATE_PER_KM),
        "shippingFee": float(fee_decimal),
        "routingSource": routing_source,
        "origin": {
            "lat": origin_lat,
            "lng": origin_lng,
            "branchName": origin_name,
        },
        "destination": {
            "lat": dest_lat,
            "lng": dest_lng,
            "address": address,
        },
    })


@api.get("/admin/branch-management")
def branch_management():
    permission_error = _authorize_resource(RESOURCES["branches"])
    if permission_error:
        return permission_error
    try:
        limit = min(max(int(request.args.get("limit", 100)), 1), 500)
        offset = int(request.args.get("offset", 0))
    except ValueError:
        return _json_error("limit and offset must be integers", 400)
    if offset < 0:
        return _json_error("offset cannot be negative", 400)

    async def find_branches(client: Prisma):
        branches, total, orders, bookings, admins, staff = await asyncio.gather(
            client.branch.find_many(
                take=limit,
                skip=offset,
                order={"name": "asc"},
            ),
            client.branch.count(),
            client.order.find_many(),
            client.cateringbooking.find_many(),
            client.admin.find_many(where={"isActive": True}),
            client.staffmember.find_many(),
        )
        staff_by_email = {
            str(s.email or "").strip().lower(): s.name
            for s in staff
            if s.email and s.name
        }
        manager_by_branch: dict[int, str] = {}
        for adm in admins:
            if adm.assignedBranchId and adm.assignedBranchId not in manager_by_branch:
                email_key = str(adm.email or "").strip().lower()
                manager_by_branch[adm.assignedBranchId] = staff_by_email.get(email_key) or adm.email
        for s in staff:
            if s.branchId and s.branchId not in manager_by_branch and "manager" in str(s.role or "").lower():
                manager_by_branch[s.branchId] = s.name

        sales_by_branch: dict[int, Decimal] = {}
        orders_by_branch: dict[int, int] = {}
        for o in orders:
            bid = o.branchId
            if not bid:
                continue
            st = str(o.status or "").lower()
            prod_st = str(o.productionStatus or "").lower()
            pay_st = str(o.paymentStatus or "").lower()
            if st == "cancelled" or prod_st == "cancelled":
                continue
            orders_by_branch[bid] = orders_by_branch.get(bid, 0) + 1
            if st == "completed" or prod_st == "completed" or pay_st in {"paid", "completed"}:
                sales_by_branch[bid] = sales_by_branch.get(bid, Decimal("0.00")) + Decimal(str(o.totalAmount or 0))
        for b in bookings:
            bid = b.branchId
            if not bid:
                continue
            st = str(b.status or "").lower()
            b_st = str(b.bookingStatus or "").lower()
            pay_st = str(b.paymentStatus or "").lower()
            if st == "cancelled" or b_st == "cancelled":
                continue
            orders_by_branch[bid] = orders_by_branch.get(bid, 0) + 1
            if st == "completed" or b_st == "completed" or pay_st in {"paid", "completed"}:
                amt = b.confirmedPrice if b.confirmedPrice is not None else b.total
                sales_by_branch[bid] = sales_by_branch.get(bid, Decimal("0.00")) + Decimal(str(amt or 0))

        prod_control_map = await _get_branch_production_control_map(client)
        coords_map = await _get_branch_coordinates_map(client)
        serialized = _serialize(branches)
        for item in serialized:
            bid = item.get("id")
            item["totalSales"] = float(sales_by_branch.get(bid, Decimal("0.00")))
            item["orderCount"] = int(orders_by_branch.get(bid, 0))
            item["managerName"] = manager_by_branch.get(bid) or "Unassigned"
            item["canControlProductionStatus"] = bool(prod_control_map.get(bid, False))
            lat, lng = coords_map.get(bid, (None, None))
            item["latitude"] = lat
            item["longitude"] = lng
        return serialized, total

    try:
        branches, total = _db(find_branches)
    except Exception:
        logger.exception("Could not load branches for management")
        return _json_error("Could not load branches", 500)
    return jsonify({
        "items": branches,
        "total": total,
        "offset": offset,
        "limit": limit,
    })


@api.patch("/admin/branch-management/<int:branch_id>")
def update_managed_branch(branch_id: int):
    permission_error = _authorize_resource(RESOURCES["branches"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    raw_payload = request.get_json(silent=True)
    if not isinstance(raw_payload, dict):
        return _json_error("A JSON object is required", 400)
    has_prod_control = "canControlProductionStatus" in raw_payload
    can_control_prod = raw_payload.get("canControlProductionStatus")
    if has_prod_control and type(can_control_prod) is not bool:
        return _json_error("canControlProductionStatus must be a boolean", 400)
    has_coords = ("latitude" in raw_payload) or ("longitude" in raw_payload)
    parsed_lat, lat_err = _parse_coord(raw_payload.get("latitude"), -90.0, 90.0, "latitude")
    parsed_lng, lng_err = _parse_coord(raw_payload.get("longitude"), -180.0, 180.0, "longitude")
    if has_coords and (lat_err or lng_err):
        return _json_error(lat_err or lng_err, 400)

    data, validation_error = _validated_data(RESOURCES["branches"])
    if validation_error:
        return validation_error
    data.pop("canControlProductionStatus", None)
    data.pop("latitude", None)
    data.pop("longitude", None)
    if not data and not has_prod_control and not has_coords:
        return _json_error("At least one branch field is required", 400)
    if "name" in data:
        if (
            not isinstance(data["name"], str)
            or not data["name"].strip()
            or len(data["name"].strip()) > 120
        ):
            return _json_error("Branch name must be between 1 and 120 characters", 400)
        data["name"] = data["name"].strip()
    for field, maximum_length in (("location", 255), ("phone", 40), ("email", 255)):
        if field in data and data[field] is not None:
            if not isinstance(data[field], str) or len(data[field].strip()) > maximum_length:
                return _json_error(f"Branch {field} is invalid", 400)
            data[field] = data[field].strip() or None
    if (
        "email" in data
        and data["email"]
        and not re.fullmatch(
            r"[^@\s]+@[^@\s]+\.[^@\s]+",
            data["email"],
        )
    ):
        return _json_error("Branch email must be valid", 400)
    if "isActive" in data and type(data["isActive"]) is not bool:
        return _json_error("isActive must be a boolean", 400)

    async def update_branch(client: Prisma):
        existing = await client.branch.find_unique(where={"id": branch_id})
        if existing is None:
            return None
        if "name" in data:
            duplicate = await client.branch.find_first(where={
                "name": data["name"],
                "id": {"not": branch_id},
            })
            if duplicate is not None:
                raise ValueError("A branch with this name already exists")
        if data:
            prepared = _prepare_model_data("branch", data, creating=False)
            updated = await client.branch.update(
                where={"id": branch_id},
                data=prepared,
            )
        else:
            updated = existing
        if has_prod_control:
            await _set_branch_production_control(client, branch_id, bool(can_control_prod))
        if has_coords:
            await _set_branch_coordinates(
                client,
                branch_id,
                parsed_lat,
                parsed_lng,
                update_lat=("latitude" in raw_payload),
                update_lng=("longitude" in raw_payload),
            )
        current_flag = await _branch_can_control_production(client, branch_id)
        coords_map = await _get_branch_coordinates_map(client)
        return updated, current_flag, coords_map.get(branch_id, (None, None))

    try:
        result = _db(update_branch)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not update branch %s", branch_id)
        return _json_error("Could not update branch", 500)
    if result is None:
        return _json_error("Branch not found", 404)
    branch, current_flag, (branch_lat, branch_lng) = result
    serialized_branch = _serialize(branch)
    serialized_branch["canControlProductionStatus"] = bool(current_flag)
    serialized_branch["latitude"] = branch_lat
    serialized_branch["longitude"] = branch_lng
    _CATALOG_CACHE.clear()
    return jsonify({"item": serialized_branch})


@api.route("/admin/<resource_name>", methods=["GET", "POST"])
def collection(resource_name: str):
    resource = RESOURCES.get(resource_name)
    if resource is None:
        return _json_error("Unknown resource", 404)
    permission_error = _authorize_resource(resource, write=request.method == "POST")
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    if (
        request.method == "POST"
        and resource.get("no_create")
        and resource["model"] != "portfolioimage"
    ):
        return _json_error("Records in this collection cannot be created directly", 405)
    identity = _current_identity()

    if request.method == "GET":
        try:
            limit = min(max(int(request.args.get("limit", 100)), 1), 500)
            offset = int(request.args.get("offset", 0))
        except ValueError:
            return _json_error("limit and offset must be integers", 400)
        if offset < 0:
            return _json_error("offset cannot be negative", 400)
        where: dict[str, Any] = {}
        branch_id = _branch_id_for_identity(identity)
        requested_branch = request.args.get("branchId")
        if requested_branch:
            try:
                requested_branch_id = int(requested_branch)
            except ValueError:
                return _json_error("branchId must be an integer", 400)
            if identity["role"] == "admin" and requested_branch_id != identity["branchId"]:
                return _json_error("You can only access your assigned branch", 403)
            if branch_id is not None and requested_branch_id != branch_id:
                return _json_error("Select a different branch using the branch selector", 403)
            branch_id = requested_branch_id
        if resource["model"] == "customer":
            branch_filter = {}
        else:
            branch_filter = _branch_filter_for_model(resource["model"], branch_id)
            if branch_id is not None and not branch_filter and identity["role"] == "admin":
                return _json_error("This resource is not available in a branch context", 403)
            where.update(branch_filter)
        registered_only_customers = (
            resource["model"] == "customer"
            and request.args.get("registeredOnly") == "true"
        )
        if resource["model"] == "customer":
            where["email"] = {"not": "walk-in@angelizcakes.invalid"}
        if registered_only_customers:
            where["OR"] = [{"passwordHash": {"not": None}}, {"googleAccount": {"isNot": None}}]

        async def find_many(client: Prisma):
            include = None
            if resource["model"] == "order":
                include = {
                    "paymentAttempts": True,
                    "customer": True,
                    "branch": True,
                    "items": {"include": {"product": True, "customCakeRequest": True}},
                }
            elif resource["model"] == "cateringbooking":
                include = {"customer": True, "branch": True}
            elif resource["model"] == "branchdailyreport":
                include = {"branch": True}
            elif resource["model"] == "staffshift":
                include = {"staff": True, "branch": True}
            elif resource["model"] == "customcakerequest":
                include = {
                    "customer": True,
                    "branch": True,
                    "assignedStaff": True,
                    "referenceImages": True,
                }
            elif resource["model"] in {"branchinventory", "inventorylot"}:
                include = {"product": True}
            elif resource["model"] == "customer":
                include = {
                    "orders": {
                        "take": 5,
                        "order_by": {"createdAt": "desc"},
                        "include": {
                            "items": {
                                "include": {"product": True, "customCakeRequest": True},
                            },
                        },
                    },
                }
            elif resource["model"] == "conversation":
                include = {
                    "customer": True,
                    "branch": True,
                    "messages": {"order_by": {"createdAt": "asc"}},
                }
            model = getattr(client, resource["model"])
            if resource["model"] == "portfolioimage":
                where_sql = ""
                params: list[Any] = []
                if "isActive" in where:
                    where_sql = 'WHERE "isActive" = $1'
                    params.append(bool(where["isActive"]))
                lim_idx = len(params) + 1
                off_idx = len(params) + 2
                rows = await client.query_raw(
                    f'SELECT "id", "title", "altText", "imageUrl", "sortOrder", "isActive", '
                    f'"createdAt", "updatedAt", ("imageData" IS NOT NULL) AS "hasImageData" '
                    f'FROM "PortfolioImage" {where_sql} '
                    f'ORDER BY "createdAt" DESC, "id" DESC LIMIT ${lim_idx} OFFSET ${off_idx}',
                    *params,
                    int(limit),
                    int(offset),
                )
                total = await model.count(where=where or None)
                return rows, total, [], {}
            items, total = await asyncio.gather(
                model.find_many(
                    where=where or None,
                    take=limit,
                    skip=offset,
                    order=resource.get("order_by", {"createdAt": "desc"}),
                    include=None if registered_only_customers else include,
                ),
                model.count(where=where or None),
            )
            customer_stats_map: dict[int, dict[str, Any]] = {}
            if resource["model"] == "customer" and items and identity["role"] == "super_admin":
                cust_ids = [item.id for item in items if getattr(item, "id", None) is not None]
                email_to_cid = {
                    str(item.email).strip().lower(): item.id
                    for item in items
                    if getattr(item, "email", None)
                }
                for cid in cust_ids:
                    customer_stats_map[cid] = {"orderCount": 0, "totalSpent": Decimal("0.00"), "lastOrderDate": None}
                orders_task = (
                    client.order.find_many(where={"customerId": {"in": cust_ids}})
                    if cust_ids else asyncio.sleep(0, result=[])
                )
                bookings_task = (
                    client.cateringbooking.find_many(where={"email": {"in": list(email_to_cid.keys())}})
                    if email_to_cid else asyncio.sleep(0, result=[])
                )
                cust_orders, cust_bookings = await asyncio.gather(orders_task, bookings_task)
                for o in cust_orders:
                    st_lc = str(getattr(o, "status", "") or "").strip().lower()
                    if st_lc in {"cancelled", "canceled"}:
                        continue
                    st_rec = customer_stats_map.get(o.customerId)
                    if st_rec is None:
                        continue
                    st_rec["orderCount"] += 1
                    st_rec["totalSpent"] += Decimal(str(getattr(o, "totalAmount", 0) or 0))
                    odt = getattr(o, "createdAt", None) or getattr(o, "orderDate", None)
                    if odt is not None and (st_rec["lastOrderDate"] is None or str(odt) > str(st_rec["lastOrderDate"])):
                        st_rec["lastOrderDate"] = odt
                for b in cust_bookings:
                    st_lc = str(getattr(b, "status", "") or "").strip().lower()
                    bst_lc = str(getattr(b, "bookingStatus", "") or "").strip().lower()
                    if st_lc in {"cancelled", "canceled"} or bst_lc in {"cancelled", "canceled"}:
                        continue
                    cid = getattr(b, "customerId", None) or email_to_cid.get(str(getattr(b, "email", "") or "").strip().lower())
                    st_rec = customer_stats_map.get(cid)
                    if st_rec is None:
                        continue
                    st_rec["orderCount"] += 1
                    amt = getattr(b, "confirmedPrice", None)
                    if amt is None:
                        amt = getattr(b, "total", 0)
                    st_rec["totalSpent"] += Decimal(str(amt or 0))
                    bdt = getattr(b, "createdAt", None) or getattr(b, "eventDate", None)
                    if bdt is not None and (st_rec["lastOrderDate"] is None or str(bdt) > str(st_rec["lastOrderDate"])):
                        st_rec["lastOrderDate"] = bdt
            product_images = (
                await _load_product_images(client, [item.id for item in items])
                if resource["model"] == "product"
                else []
            )
            return items, total, product_images, customer_stats_map

        try:
            items, total, product_images, customer_stats_map = _db(find_many)
            serialized_items = _serialize(items)
            if resource["model"] == "product":
                _add_product_image_urls(
                    serialized_items,
                    _serialize(product_images),
                )
            elif resource["model"] == "customer":
                for item in serialized_items:
                    _strip_customer_secrets(item)
                    live_st = customer_stats_map.get(item.get("id"))
                    if live_st is not None:
                        item["orderCount"] = int(live_st["orderCount"])
                        item["totalSpent"] = float(live_st["totalSpent"].quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
                        if live_st["lastOrderDate"] is not None:
                            item["lastOrderDate"] = _serialize(live_st["lastOrderDate"])
            elif resource["model"] in {"order", "customcakerequest", "cateringbooking"}:
                for item in serialized_items:
                    customer = item.get("customer")
                    if isinstance(customer, dict):
                        _strip_customer_secrets(customer)
            elif resource["model"] == "conversation":
                for item in serialized_items:
                    customer = item.pop("customer", None)
                    branch = item.pop("branch", None)
                    if isinstance(branch, dict):
                        item["branchName"] = branch.get("name") or ""
                    if isinstance(customer, dict):
                        if not item.get("contact"):
                            item["contact"] = customer.get("phone") or ""
                        if not item.get("email"):
                            item["email"] = customer.get("email") or ""
            elif resource["model"] == "notification" and serialized_items:
                notif_ids = [str(item["id"]) for item in serialized_items if item.get("id")]
                role_read_map = _db(lambda c: _get_notification_role_read_map(c, notif_ids))
                caller_role = identity.get("role")
                for item in serialized_items:
                    nid = str(item.get("id") or "")
                    if nid in role_read_map:
                        owner_r, branch_r = role_read_map[nid]
                        item["isRead"] = bool(owner_r if caller_role == "super_admin" else branch_r)
            if resource["model"] == "portfolioimage":
                for item in serialized_items:
                    has_img = bool(item.pop("hasImageData", False) or item.get("imageData"))
                    item["imageUrl"] = (
                        f"/api/v1/portfolio-images/{item['id']}/image"
                        if has_img
                        else item.get("imageUrl")
                    )
                    item.pop("imageData", None)
                    item.pop("contentType", None)
            if resource["model"] == "customcakerequest":
                for item in serialized_items:
                    for image in item.get("referenceImages", []):
                        image["imageUrl"] = (
                            f"/api/v1/admin/custom-cake-reference-images/{image['id']}/image"
                        )
                        image.pop("imageData", None)
            if resource["model"] == "supportticketattachment":
                for item in serialized_items:
                    has_file_data = bool(item.pop("fileData", None))
                    if has_file_data:
                        item["fileUrl"] = (
                            f"/api/v1/admin/support-attachments/{item['id']}/file"
                        )
            return jsonify({
                "items": serialized_items,
                "total": total,
                "offset": offset,
                "limit": limit,
            })
        except Exception:
            logger.exception("Could not list resource %s", resource_name)
            return _json_error("Could not load records", 500)

    if resource["model"] == "portfolioimage" and request.method == "POST":
        if request.content_length is not None and request.content_length > 3 * 1024 * 1024:
            return _json_error("Portfolio images must be no larger than 2 MB", 413)
        title = request.form.get("title", "").strip()
        alt_text = request.form.get("altText", "").strip()
        upload = request.files.get("image")
        if not title or len(title) > 100:
            return _json_error("Image title must be between 1 and 100 characters", 400)
        if len(alt_text) > 160:
            return _json_error("Image description must be no more than 160 characters", 400)
        if upload is None:
            return _json_error("Choose an image to upload", 400)
        content_type = upload.mimetype.lower()
        allowed_types = {"image/jpeg", "image/png", "image/gif", "image/webp"}
        if content_type not in allowed_types:
            return _json_error("Upload a JPEG, PNG, GIF, or WebP image", 400)
        image_bytes = upload.stream.read(2 * 1024 * 1024 + 1)
        if not image_bytes or len(image_bytes) > 2 * 1024 * 1024:
            return _json_error("Portfolio images must be no larger than 2 MB", 400)
        signature_matches = {
            "image/jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
            "image/png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
            "image/gif": image_bytes.startswith((b"GIF87a", b"GIF89a")),
            "image/webp": image_bytes.startswith(b"RIFF") and image_bytes[8:12] == b"WEBP",
        }
        if not signature_matches[content_type]:
            return _json_error("The uploaded file does not match its image type", 400)

        async def create_portfolio_image(client: Prisma):
            latest = await client.portfolioimage.find_first(
                order={"sortOrder": "desc"}
            )
            next_sort_order = (latest.sortOrder + 1) if latest is not None else 0
            return await client.portfolioimage.create(data={
                "title": title,
                "altText": alt_text or title,
                "imageData": base64.b64encode(image_bytes).decode("ascii"),
                "contentType": content_type,
                "sortOrder": next_sort_order,
                "isActive": True,
            })

        try:
            record = _db(create_portfolio_image)
        except Exception:
            logger.exception("Could not save uploaded portfolio image")
            return _json_error("Could not save portfolio image", 500)
        item = _serialize(record)
        item["imageUrl"] = f"/api/v1/portfolio-images/{item['id']}/image"
        item.pop("imageData", None)
        item.pop("contentType", None)
        _clear_catalog_and_image_caches()
        return jsonify({"item": item}), 201

    data, error = _validated_data(resource, include_id=resource["id_type"] is str)
    if error:
        return error
    if resource["id_type"] is str and not data.get("id"):
        if resource["model"] in CUID_DEFAULT_MODELS:
            data.pop("id", None)
        elif resource["model"] in AUTO_STRING_ID_PREFIXES:
            data["id"] = f"{AUTO_STRING_ID_PREFIXES[resource['model']]}-{secrets.token_hex(6)}"
        else:
            return _json_error("id is required for this resource", 400)
    if identity["role"] == "admin" and "branchId" in resource["fields"]:
        data["branchId"] = identity.get("branchId")
    elif identity["role"] == "super_admin":
        selected_branch_id = _branch_id_for_identity(identity)
        if selected_branch_id is not None and "branchId" in resource["fields"]:
            data["branchId"] = selected_branch_id
    if request.method == "POST" and resource["model"] == "cateringbooking":
        branch_id = data.get("branchId")
        if not isinstance(branch_id, int) or isinstance(branch_id, bool):
            return _json_error("A branch is required for a catering booking", 400)

    if request.method == "POST" and resource["model"] == "branch":
        if "latitude" in data:
            _, lat_err = _parse_coord(data.get("latitude"), -90.0, 90.0, "latitude")
            if lat_err:
                return _json_error(lat_err, 400)
        if "longitude" in data:
            _, lng_err = _parse_coord(data.get("longitude"), -180.0, 180.0, "longitude")
            if lng_err:
                return _json_error(lng_err, 400)

    async def create(client: Prisma):
        branch_id = _branch_id_for_identity(identity)
        await _validate_branch_relations(client, resource["model"], data, branch_id)
        if resource["model"] == "cateringbooking" and identity["role"] == "admin":
            raise PermissionError("Package bookings are strictly for registered customer accounts on the Storefront.")
        if resource["model"] == "orderitem" and branch_id is not None:
            order_id = data.get("orderId")
            order = await client.order.find_first(
                where={"id": order_id, "branchId": branch_id}
            )
            if order is None:
                raise ValueError("Selected order is outside the accessible branch")
        branch_prod_control = data.pop("canControlProductionStatus", None) if resource["model"] == "branch" else None
        has_branch_lat = resource["model"] == "branch" and "latitude" in data
        has_branch_lng = resource["model"] == "branch" and "longitude" in data
        branch_lat = data.pop("latitude", None) if has_branch_lat else None
        branch_lng = data.pop("longitude", None) if has_branch_lng else None
        prepared_data = _prepare_model_data(
            resource["model"],
            data,
            creating=True,
        )
        created = await getattr(client, resource["model"]).create(data=prepared_data)
        if resource["model"] == "branch" and type(branch_prod_control) is bool:
            await _set_branch_production_control(client, created.id, branch_prod_control)
        if resource["model"] == "branch" and (has_branch_lat or has_branch_lng):
            plat, _ = _parse_coord(branch_lat, -90.0, 90.0, "latitude")
            plng, _ = _parse_coord(branch_lng, -180.0, 180.0, "longitude")
            await _set_branch_coordinates(
                client,
                created.id,
                plat,
                plng,
                update_lat=has_branch_lat,
                update_lng=has_branch_lng,
            )
        if resource["model"] == "notification":
            await _ensure_notification_role_read_columns(client)
            is_owner_creator = identity.get("role") == "super_admin"
            await client.execute_raw(
                'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                is_owner_creator,
                not is_owner_creator,
                str(created.id),
            )
        return created

    try:
        record = _db(create)
    except PermissionError as perm_err:
        return _json_error(str(perm_err), 403)
    except ValueError as val_err:
        return _json_error(str(val_err), 400)
    except Exception:
        logger.exception("Could not create resource %s", resource_name)
        return _json_error("Could not create record; verify its fields and references", 400)
    if resource["model"] in CATALOG_CACHE_MODELS:
        _clear_catalog_and_image_caches()
    serialized = _serialize(record)
    if resource["model"] == "branch":
        raw_body = request.get_json(silent=True) or {}
        serialized["canControlProductionStatus"] = bool(
            isinstance(raw_body, dict) and raw_body.get("canControlProductionStatus") is True
        )
        plat, _ = _parse_coord(raw_body.get("latitude") if isinstance(raw_body, dict) else None, -90.0, 90.0, "latitude")
        plng, _ = _parse_coord(raw_body.get("longitude") if isinstance(raw_body, dict) else None, -180.0, 180.0, "longitude")
        serialized["latitude"] = plat
        serialized["longitude"] = plng
    if resource["model"] == "customer":
        _strip_customer_secrets(serialized)
    return jsonify({"item": serialized}), 201


@api.route("/admin/<resource_name>/<record_id>", methods=["GET", "PATCH", "DELETE"])
def record(resource_name: str, record_id: str):
    resource = RESOURCES.get(resource_name)
    if resource is None:
        return _json_error("Unknown resource", 404)
    if request.method == "DELETE" and resource.get("delete_read_only"):
        return _json_error("Records in this collection cannot be deleted", 405)
    permission_error = _authorize_resource(
        resource, write=request.method in {"PATCH", "DELETE"}
    )
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    try:
        parsed_id = resource["id_type"](record_id)
    except (TypeError, ValueError):
        return _json_error("Invalid record id", 400)

    async def operation(client: Prisma):
        model = getattr(client, resource["model"])
        where: dict[str, Any] = {"id": parsed_id}
        identity = _current_identity()
        branch_id = _branch_id_for_identity(identity)
        where.update(_branch_filter_for_model(resource["model"], branch_id))
        if branch_id is not None and not _branch_filter_for_model(
            resource["model"], branch_id
        ) and identity["role"] == "admin":
            return None
        if request.method == "GET":
            item = await model.find_first(
                where=where,
                include=(
                    {
                        "paymentAttempts": True,
                        "customer": True,
                        "items": {"include": {"product": True, "customCakeRequest": True}},
                    }
                    if resource["model"] == "order"
                    else {"product": True}
                    if resource["model"] in {"branchinventory", "inventorylot"}
                    else None
                ),
            )
            if item is None:
                return None
            serialized = _serialize(item)
            if resource["model"] == "product":
                product_images = await _load_product_images(client, [item.id])
                _add_product_image_urls(
                    [serialized],
                    _serialize(product_images),
                )
            elif resource["model"] == "customer":
                _strip_customer_secrets(serialized)
            elif resource["model"] in {"order", "customcakerequest"}:
                customer = serialized.get("customer")
                if isinstance(customer, dict):
                    _strip_customer_secrets(customer)
            if resource["model"] == "portfolioimage":
                serialized["imageUrl"] = (
                    f"/api/v1/portfolio-images/{serialized['id']}/image"
                    if serialized.get("imageData")
                    else serialized.get("imageUrl")
                )
                serialized.pop("imageData", None)
                serialized.pop("contentType", None)
            elif resource["model"] == "supportticketattachment":
                has_file_data = bool(serialized.pop("fileData", None))
                if has_file_data:
                    serialized["fileUrl"] = (
                        f"/api/v1/admin/support-attachments/{serialized['id']}/file"
                    )
            return {"item": serialized}
        if request.method == "DELETE":
            if identity["role"] == "admin" and resource["model"] == "cateringbooking":
                raise PermissionError("Only the Owner Admin can delete package bookings")
            if identity["role"] == "admin" and resource["model"] == "productcategory":
                where = {"id": parsed_id, "branchId": branch_id}
            elif identity["role"] == "admin" and resource["model"] == "notification":
                if str(parsed_id).startswith("stock-req-"):
                    raise PermissionError("Stock request audit records cannot be deleted by branch administrators")
                where = {
                    "id": parsed_id,
                    "branchId": branch_id,
                }
            item = await model.find_first(where=where)
            if item is None:
                return None
            if resource["model"] == "inventorylot":
                async with client.tx() as transaction:
                    lot = await transaction.inventorylot.find_first(where=where)
                    if lot is None:
                        return None
                    if lot.productId is None:
                        return _json_error(
                            "This inventory lot has no linked product and cannot change branch totals",
                            409,
                        )
                    stock = await transaction.branchinventory.find_first(
                        where={"branchId": lot.branchId, "productId": lot.productId}
                    )
                    if stock is None or stock.quantity < lot.quantity:
                        return _json_error(
                            "Inventory totals are inconsistent; the lot cannot be deleted",
                            409,
                        )
                    await transaction.branchinventory.update(
                        where={"id": stock.id},
                        data={"quantity": stock.quantity - lot.quantity},
                    )
                    await transaction.inventorylot.delete(where={"id": parsed_id})
                    await _write_audit_log(
                        transaction,
                        identity,
                        "inventory_lot_deleted",
                        "InventoryLot",
                        str(lot.id),
                        lot.branchId,
                        {"productId": lot.productId, "quantity": lot.quantity},
                    )
                return {"deleted": True}
            await model.delete(where={"id": parsed_id})
            return {"deleted": True}
        product = None
        if identity["role"] == "admin" and resource["model"] == "product":
            product = await model.find_first(where=where)
            if product is None:
                return None
        data, validation_error = _validated_data(resource)
        if validation_error:
            return validation_error
        if (
            identity["role"] == "admin"
            and resource["model"] in {"order", "cateringbooking"}
        ):
            return _json_error(
                "Orders and package bookings are read-only for branch administrators",
                403,
            )
        if identity["role"] == "admin" and resource["model"] == "customer":
            editable_fields = {
                "name", "phone", "address", "city", "postalCode",
                "preferredContactMethod", "specialRequests", "preferences",
            }
            if not data or set(data) - editable_fields:
                return _json_error(
                    "Branch administrators may only update customer contact details and preferences",
                    403,
                )
        if identity["role"] == "admin" and resource["model"] == "product":
            return _json_error("Only owner administrators can update catalog products", 403)
        if identity["role"] == "admin" and "branchId" in resource["fields"]:
            data["branchId"] = identity["branchId"]
        elif identity["role"] == "super_admin" and branch_id is not None and "branchId" in resource["fields"]:
            data["branchId"] = branch_id
        if resource["model"] == "inventorylot":
            allowed_fields = {
                "branchId", "batchCode", "quantity", "minStock", "unit",
                "receivedAt", "expiresAt", "unitPrice",
            }
            if set(data) - allowed_fields:
                return _json_error(
                    "Inventory lot product and branch assignments cannot be changed here",
                    400,
                )
            for field in ("quantity", "minStock"):
                if field in data and (
                    not isinstance(data[field], int)
                    or isinstance(data[field], bool)
                    or data[field] < 0
                    or data[field] > 100000
                ):
                    return _json_error(
                        f"{field} must be a non-negative whole number no greater than 100000",
                        400,
                    )
            for field in ("batchCode", "unit"):
                if field in data and (
                    not isinstance(data[field], str)
                    or not data[field].strip()
                    or len(data[field].strip()) > (80 if field == "batchCode" else 40)
                ):
                    return _json_error(f"{field} is invalid", 400)
            if "unitPrice" in data:
                try:
                    unit_price = Decimal(str(data["unitPrice"]))
                except (InvalidOperation, TypeError, ValueError):
                    return _json_error("unitPrice must be a valid amount", 400)
                if not unit_price.is_finite() or not Decimal("0") <= unit_price <= Decimal("1000000"):
                    return _json_error("unitPrice must be between 0 and 1000000", 400)
            prepared_data = _prepare_model_data(
                resource["model"],
                data,
                creating=False,
            )
            prepared_data.pop("branchId", None)
            async with client.tx() as transaction:
                lot = await transaction.inventorylot.find_first(where=where)
                if lot is None:
                    return None
                if lot.productId is None:
                    return _json_error(
                        "This inventory lot has no linked product and cannot change branch totals",
                        409,
                    )
                stock = await transaction.branchinventory.find_first(
                    where={"branchId": lot.branchId, "productId": lot.productId}
                )
                if stock is None:
                    return _json_error(
                        "Branch inventory totals are missing for this lot",
                        409,
                    )
                next_quantity = int(data.get("quantity", lot.quantity))
                quantity_delta = next_quantity - lot.quantity
                if stock.quantity + quantity_delta < 0:
                    return _json_error(
                        "The lot quantity exceeds the available branch inventory total",
                        409,
                    )
                updated_lot = await transaction.inventorylot.update(
                    where={"id": lot.id},
                    data=prepared_data,
                )
                stock_changes: dict[str, Any] = {}
                if quantity_delta:
                    stock_changes["quantity"] = stock.quantity + quantity_delta
                if "minStock" in data:
                    stock_changes["lowStockThreshold"] = data["minStock"]
                if stock_changes:
                    await transaction.branchinventory.update(
                        where={"id": stock.id},
                        data=stock_changes,
                    )
                await _write_audit_log(
                    transaction,
                    identity,
                    "inventory_lot_updated",
                    "InventoryLot",
                    str(lot.id),
                    lot.branchId,
                    {
                        "quantityChange": quantity_delta,
                        "updatedFields": sorted(data.keys() - {"branchId"}),
                    },
                )
            return {"item": _serialize(updated_lot)}
        await _validate_branch_relations(client, resource["model"], data, branch_id)
        if resource["model"] == "orderitem" and branch_id is not None and "orderId" in data:
            order = await client.order.find_first(
                where={"id": data["orderId"], "branchId": branch_id}
            )
            if order is None:
                raise ValueError("Selected order is outside the accessible branch")
        branch_extra_prod = data.pop("canControlProductionStatus", None) if resource["model"] == "branch" else None
        has_branch_lat_upd = resource["model"] == "branch" and "latitude" in data
        has_branch_lng_upd = resource["model"] == "branch" and "longitude" in data
        branch_lat_upd = data.pop("latitude", None) if has_branch_lat_upd else None
        branch_lng_upd = data.pop("longitude", None) if has_branch_lng_upd else None
        notif_is_read_upd = data.pop("isRead", None) if (resource["model"] == "notification" and "isRead" in data) else None
        if resource["model"] == "notification" and identity.get("role") != "super_admin" and data:
            raise PermissionError("Branch administrators can only update notification read status")
        prepared_data = _prepare_model_data(
            resource["model"],
            data,
            creating=False,
        )
        if resource["model"] == "customcakerequest" and "productionStage" in data:
            async with client.tx() as transaction:
                existing_cake_request = await transaction.customcakerequest.find_first(where=where)
                if existing_cake_request is None:
                    return None
                cake_request = await transaction.customcakerequest.update(
                    where={"id": existing_cake_request.id},
                    data=prepared_data,
                )
                ready_orders_to_notify = []
                if data["productionStage"] == "ready":
                    linked_items = await transaction.orderitem.find_many(
                        where={"customCakeRequestId": cake_request.id},
                        include={"order": {"include": {"customer": True, "branch": True}}},
                    )
                    for linked_item in linked_items:
                        if linked_item.order and linked_item.order.status not in {"completed", "cancelled"}:
                            prev_ord_st = str(linked_item.order.status or "").strip().lower()
                            updated_ord = await transaction.order.update(
                                where={"id": linked_item.orderId},
                                data={"status": "ready", "productionStatus": "Ready"},
                                include={"customer": True, "branch": True},
                            )
                            if prev_ord_st != "ready":
                                ready_orders_to_notify.append(updated_ord)
            for ready_ord in ready_orders_to_notify:
                ready_cust = getattr(ready_ord, "customer", None)
                ready_branch = getattr(ready_ord, "branch", None)
                _send_order_ready_email(
                    getattr(ready_cust, "email", None) or getattr(cake_request, "contactEmail", None),
                    getattr(ready_cust, "name", None) or getattr(cake_request, "contactName", None),
                    str(getattr(ready_ord, "orderNumber", None) or f"ORD-{ready_ord.id}"),
                    f"Custom Cake ({cake_request.occasion})" if getattr(cake_request, "occasion", None) else "Custom Cake Order",
                    branch_name=str(getattr(ready_branch, "name", "") or ""),
                    fulfillment="Pickup" if getattr(ready_ord, "isPickup", False) else "Delivery",
                    requested_date=str(getattr(ready_ord, "deliveryDate", "") or "")[:10],
                    requested_time=str(getattr(ready_ord, "deliveryTime", "") or ""),
                    is_package=False,
                )
            return {"item": _serialize(cake_request)}
        patch_include = {"customer": True, "branch": True} if resource["model"] == "cateringbooking" else None
        existing_record = await model.find_first(where=where, include=patch_include) if patch_include else await model.find_first(where=where)
        if existing_record is None:
            return None
        if prepared_data:
            item = (
                await model.update(where={"id": parsed_id}, data=prepared_data, include=patch_include)
                if patch_include
                else await model.update(where={"id": parsed_id}, data=prepared_data)
            )
        else:
            item = existing_record
        if resource["model"] == "branch":
            if type(branch_extra_prod) is bool:
                await _set_branch_production_control(client, int(parsed_id), branch_extra_prod)
            if has_branch_lat_upd or has_branch_lng_upd:
                plat, _ = _parse_coord(branch_lat_upd, -90.0, 90.0, "latitude")
                plng, _ = _parse_coord(branch_lng_upd, -180.0, 180.0, "longitude")
                await _set_branch_coordinates(
                    client, int(parsed_id), plat, plng,
                    update_lat=has_branch_lat_upd, update_lng=has_branch_lng_upd,
                )
        if resource["model"] == "notification" and notif_is_read_upd is not None:
            await _set_notification_role_read(client, str(parsed_id), str(identity.get("role") or ""), bool(notif_is_read_upd))
        if resource["model"] == "product" and "basePrice" in prepared_data:
            await client.branchinventory.update_many(
                where={"productId": int(parsed_id)},
                data={"price": prepared_data["basePrice"]},
            )
        serialized = _serialize(item)
        if resource["model"] == "notification" and notif_is_read_upd is not None:
            serialized["isRead"] = bool(notif_is_read_upd)
        email_sent = None
        if resource["model"] == "cateringbooking" and (
            "confirmedPrice" in data or str(data.get("priceStatus") or "").lower() == "confirmed"
        ):
            email_sent = _send_quote_confirmation_email(
                serialized.get("email"),
                serialized.get("clientName"),
                str(serialized.get("bookingNumber") or serialized.get("id") or parsed_id),
                str(serialized.get("packageTitle") or serialized.get("eventType") or "Event Package"),
                serialized.get("confirmedPrice") if serialized.get("confirmedPrice") is not None else serialized.get("total"),
                requested_date=str(serialized.get("eventDate") or "")[:10],
                requested_time=str(serialized.get("eventTime") or ""),
                fulfillment=str(serialized.get("fulfillmentMethod") or ""),
                is_package=True,
            )
        if resource["model"] == "customer":
            _strip_customer_secrets(serialized)
        elif isinstance(serialized.get("customer"), dict):
            _strip_customer_secrets(serialized["customer"])
        if email_sent is not None:
            return {"item": serialized, "emailSent": email_sent}
        return {"item": serialized}

    try:
        result = _db(operation)
    except PermissionError as perm_err:
        return _json_error(str(perm_err), 403)
    except ValueError as val_err:
        return _json_error(str(val_err), 400)
    except Exception:
        logger.exception("Could not access resource %s record %s", resource_name, record_id)
        return _json_error("Could not access record; verify its fields and references", 400)
    if result is None:
        return _json_error("Record not found", 404)
    if isinstance(result, tuple):
        return result
    if request.method in {"PATCH", "DELETE"} and resource["model"] in CATALOG_CACHE_MODELS:
        _clear_catalog_and_image_caches()
    return jsonify(result)


ORDER_PRODUCTION_STATUS_MAP = {
    "Pending": "pending",
    "Confirmed": "confirmed",
    "Preparing": "processing",
    "Ready": "ready",
    "Completed": "completed",
    "Cancelled": "cancelled",
}

BOOKING_STATUS_MAP = {
    "Pending": "pending",
    "Confirmed": "confirmed",
    "Preparing": "processing",
    "Ready": "ready",
    "Completed": "completed",
    "Cancelled": "cancelled",
}


@api.get("/admin/orders-and-bookings")
def list_orders_and_bookings():
    order_permission_error = _authorize_resource(RESOURCES["orders"], write=False)
    if order_permission_error:
        return order_permission_error
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    branch_id = _branch_id_for_identity(identity)
    requested_branch = request.args.get("branchId")
    if requested_branch:
        try:
            requested_branch_id = int(requested_branch)
        except ValueError:
            return _json_error("branchId must be an integer", 400)
        if identity["role"] == "admin" and requested_branch_id != identity["branchId"]:
            return _json_error("You can only access your assigned branch", 403)
        branch_id = requested_branch_id

    where_branch = {"branchId": branch_id} if branch_id is not None else None

    async def load_all(client: Prisma):
        if is_super_admin:
            order_where = where_branch
        else:
            order_where = {
                "OR": [
                    {"branchId": branch_id},
                    {
                        "NOT": {
                            "OR": [
                                {"channel": "pos"},
                                {"orderType": {"in": ["pos", "walk-in", "walk_in"]}},
                            ]
                        }
                    },
                ]
            }
        orders_coro = client.order.find_many(
            where=order_where,
            order={"createdAt": "desc"},
            take=250,
            include={
                "customer": True,
                "branch": True,
                "paymentAttempts": True,
                "items": {
                    "include": {
                        "product": True,
                        "customCakeRequest": {"include": {"referenceImages": True}},
                    }
                },
            },
        )
        bookings_coro = client.cateringbooking.find_many(
            where=where_branch if is_super_admin else None,
            order={"createdAt": "desc"},
            take=250,
            include={
                "customer": True,
                "branch": True,
            },
        )
        control_coro = (
            asyncio.sleep(0, result=True)
            if is_super_admin
            else _branch_can_control_production(client, branch_id)
        )
        orders, bookings, branch_can_control = await asyncio.gather(
            orders_coro, bookings_coro, control_coro
        )
        pkg_ids = list({
            str(b.packageId).strip()
            for b in bookings
            if getattr(b, "packageId", None) and str(b.packageId).strip()
        })
        packages_by_id = {}
        if pkg_ids:
            pkgs = await client.cateringpackage.find_many(
                where={"id": {"in": pkg_ids}}
            )
            packages_by_id = {str(p.id): _serialize(p) for p in pkgs}
        return orders, bookings, branch_can_control, packages_by_id

    try:
        orders, bookings, branch_can_control, packages_by_id = _db(load_all)
    except Exception:
        logger.exception("Could not load orders and bookings")
        return _json_error("Could not load orders and bookings", 500)

    serialized_orders = _serialize(orders)
    for item in serialized_orders:
        if isinstance(item.get("customer"), dict):
            _strip_customer_secrets(item["customer"])
        for order_item in item.get("items", []):
            cake_req = order_item.get("customCakeRequest")
            if isinstance(cake_req, dict):
                for img in cake_req.get("referenceImages", []):
                    img["imageUrl"] = (
                        f"/api/v1/admin/custom-cake-reference-images/{img['id']}/image"
                    )
                    img.pop("imageData", None)

    serialized_bookings = _serialize(bookings)
    for booking in serialized_bookings:
        if isinstance(booking.get("customer"), dict):
            _strip_customer_secrets(booking["customer"])
        pkg_id = str(booking.get("packageId") or "").strip()
        if pkg_id and pkg_id in packages_by_id:
            pkg = packages_by_id[pkg_id]
            booking["packageDetails"] = {
                "id": pkg.get("id"),
                "title": pkg.get("title"),
                "category": pkg.get("category"),
                "categoryLabel": pkg.get("categoryLabel"),
                "description": pkg.get("description"),
                "pax": pkg.get("pax"),
                "price": pkg.get("price"),
            }

    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    orders_in_progress = sum(
        1 for o in serialized_orders
        if str(o.get("status", "")).lower() in {"pending", "confirmed", "processing"}
    )
    ready_for_handover = sum(
        1 for o in serialized_orders
        if str(o.get("status", "")).lower() == "ready"
        or str(o.get("productionStatus", "")).lower() == "ready"
    )
    completed_today = sum(
        1 for o in serialized_orders
        if (
            str(o.get("status", "")).lower() == "completed"
            or str(o.get("productionStatus", "")).lower() == "completed"
        )
        and str(o.get("updatedAt") or o.get("createdAt") or "").startswith(today)
    )
    pending_bookings = sum(
        1 for b in serialized_bookings
        if str(b.get("bookingStatus") or "").lower() not in {"completed", "cancelled"}
    )

    return jsonify({
        "orders": serialized_orders,
        "bookings": serialized_bookings,
        "kpis": {
            "ordersInProgress": orders_in_progress,
            "readyForHandover": ready_for_handover,
            "completedToday": completed_today,
            "totalOrders": len(serialized_orders),
            "totalBookings": len(serialized_bookings),
            "pendingBookings": pending_bookings,
        },
        "permissions": {
            "role": identity["role"],
            "canControlProductionStatus": bool(branch_can_control),
            "canUpdateOrderStatus": bool(branch_can_control),
            "canUpdateBookingStatus": bool(branch_can_control),
            "canConfirmPrice": is_super_admin,
        },
    })


@api.patch("/admin/orders/<int:order_id>/status")
def update_owner_order_status(order_id: int):
    auth_error = _authorize_resource(RESOURCES["orders"], write=True)
    if auth_error:
        return auth_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    if not is_super_admin and identity["role"] != "admin":
        return _json_error("You do not have permission to update order status", 403)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    production_status = data.get("productionStatus")
    status = data.get("status")
    has_price_update = any(
        k in data and data.get(k) not in (None, "")
        for k in ("basePrice", "totalAmount", "confirmedAmount", "remainingBalance", "shippingFee", "deliveryFee")
    )
    has_fulfillment_update = "isPickup" in data or "deliveryAddress" in data
    has_eta_update = "estimatedArrivalTime" in data
    has_note_update = "priceChangeNote" in data
    if not is_super_admin and has_price_update:
        return _json_error("Only owner administrators can update order prices", 403)
    if (
        production_status is None
        and status is None
        and not has_price_update
        and not has_fulfillment_update
        and not has_eta_update
        and not has_note_update
    ):
        return _json_error("At least one field to update is required", 400)
    if production_status is not None and production_status not in ORDER_PRODUCTION_STATUS_MAP:
        return _json_error("Invalid productionStatus value", 400)
    if status is not None and status not in {
        "pending", "confirmed", "processing", "ready", "completed", "cancelled"
    }:
        return _json_error("Invalid status value", 400)

    update_payload: dict[str, Any] = {"updatedBy": identity.get("email")}
    if production_status is not None:
        update_payload["productionStatus"] = production_status
        update_payload["status"] = status or ORDER_PRODUCTION_STATUS_MAP[production_status]
    elif status is not None:
        update_payload["status"] = status

    parsed_shipping_fee = None
    if data.get("shippingFee") not in (None, ""):
        try:
            parsed_shipping_fee = Decimal(str(data.get("shippingFee"))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_shipping_fee.is_finite() or parsed_shipping_fee < 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("shippingFee must be a valid non-negative number", 400)

    parsed_remaining_balance = None
    if data.get("remainingBalance") not in (None, ""):
        try:
            parsed_remaining_balance = Decimal(str(data.get("remainingBalance"))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_remaining_balance.is_finite() or parsed_remaining_balance < 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("remainingBalance must be a valid non-negative number", 400)

    parsed_base_price = None
    if data.get("basePrice") not in (None, ""):
        try:
            parsed_base_price = Decimal(str(data.get("basePrice"))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_base_price.is_finite() or parsed_base_price <= 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("basePrice must be greater than zero", 400)

    parsed_total_amount = None
    raw_tot = data.get("totalAmount") if "totalAmount" in data else data.get("confirmedAmount")
    if raw_tot not in (None, ""):
        try:
            parsed_total_amount = Decimal(str(raw_tot)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_total_amount.is_finite() or parsed_total_amount <= 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("totalAmount must be greater than zero", 400)

    price_change_note = str(data.get("priceChangeNote") or "").strip()[:1200] if has_note_update else None
    eta_text = str(data.get("estimatedArrivalTime") or "").strip()[:120] if has_eta_update else None

    async def apply_update(client: Prisma):
        if not is_super_admin:
            admin_branch_id = identity.get("branchId")
            allowed = await _branch_can_control_production(client, admin_branch_id)
            if not allowed:
                raise PermissionError("This branch is not permitted to update production status")
        existing = await client.order.find_unique(
            where={"id": order_id},
            include={
                "items": {"include": {"product": True, "customCakeRequest": True}},
                "customer": True,
            },
        )
        if existing is None:
            return None
        if not is_super_admin and existing.branchId != identity.get("branchId"):
            raise PermissionError("You can only update orders assigned to your branch")
        prev_status = str(existing.status or "").strip().lower()
        new_status = str(update_payload.get("status") or prev_status).strip().lower()

        next_is_pickup = bool(existing.isPickup)
        if "isPickup" in data and isinstance(data.get("isPickup"), bool):
            next_is_pickup = data["isPickup"]
            update_payload["isPickup"] = next_is_pickup
            if next_is_pickup:
                update_payload["deliveryAddress"] = None
            else:
                addr_in = str(data.get("deliveryAddress") or "").strip()
                if addr_in:
                    update_payload["deliveryAddress"] = addr_in
                elif existing.deliveryAddress:
                    update_payload["deliveryAddress"] = existing.deliveryAddress
                elif existing.customer and (existing.customer.address or existing.customer.city):
                    cust_addr = ", ".join(p for p in (existing.customer.address, existing.customer.city, existing.customer.postalCode) if p)
                    update_payload["deliveryAddress"] = cust_addr or None
        elif "deliveryAddress" in data and not next_is_pickup:
            addr_in = str(data.get("deliveryAddress") or "").strip()
            if addr_in:
                update_payload["deliveryAddress"] = addr_in

        existing_ship = Decimal("0.00")
        if not next_is_pickup:
            for it in (existing.items or []):
                ccr_obj = getattr(it, "customCakeRequest", None)
                if ccr_obj is not None and getattr(ccr_obj, "fulfillmentFee", None) is not None:
                    existing_ship = max(Decimal("0.00"), Decimal(str(ccr_obj.fulfillmentFee)))
                    break
            if existing_ship == Decimal("0.00"):
                prev_sub = Decimal(str(existing.subtotal or 0))
                prev_disc = Decimal(str(existing.discountAmount or 0))
                prev_tot = Decimal(str(existing.totalAmount or 0))
                inferred_ship = prev_tot - max(Decimal("0.00"), prev_sub - prev_disc)
                if inferred_ship > Decimal("0.00"):
                    existing_ship = inferred_ship.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        effective_ship = Decimal("0.00") if next_is_pickup else (parsed_shipping_fee if parsed_shipping_fee is not None else existing_ship)
        existing_retouches_pre = existing.retouches if isinstance(existing.retouches, dict) else {}
        try:
            pre_deposit_paid = max(Decimal("0.00"), Decimal(str(existing_retouches_pre.get("depositPaid") or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        except Exception:
            pre_deposit_paid = Decimal("0.00")
        if parsed_remaining_balance is not None and pre_deposit_paid > 0:
            prev_disc = max(Decimal("0.00"), Decimal(str(existing.discountAmount or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            new_total = max(
                Decimal("0.00"),
                (pre_deposit_paid + parsed_remaining_balance + effective_ship).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            )
            new_subtotal = max(
                Decimal("0.00"),
                (pre_deposit_paid + parsed_remaining_balance + prev_disc).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            )
            update_payload["subtotal"] = new_subtotal
            update_payload["discountAmount"] = prev_disc
            update_payload["totalAmount"] = new_total
        elif parsed_base_price is not None:
            active_promos = await client.promotion.find_many(where={"isActive": True})
            promo_targets: list[str] = []
            for it in (existing.items or []):
                if getattr(it, "customCakeRequest", None) is not None:
                    promo_targets.extend([
                        str(it.customCakeRequest.occasion or "").strip(),
                        "Custom Cake",
                        "Custom Cakes",
                    ])
                if getattr(it, "product", None) is not None:
                    promo_targets.extend([
                        str(it.product.subCategory or "").strip(),
                        str(it.product.category or "").strip(),
                        str(it.product.name or "").strip(),
                    ])
            if not promo_targets and str(existing.orderType or "").lower() == "custom-cake":
                promo_targets = ["Custom Cake", "Custom Cakes"]
            promo_disc = _compute_best_promo_discount(
                active_promos,
                parsed_base_price,
                promo_targets,
                datetime.now(timezone.utc),
            )
            update_payload["subtotal"] = parsed_base_price
            update_payload["discountAmount"] = promo_disc
            update_payload["totalAmount"] = max(
                Decimal("0.00"),
                (parsed_base_price - promo_disc + effective_ship).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            )
        elif parsed_total_amount is not None:
            update_payload["totalAmount"] = parsed_total_amount
        elif "isPickup" in data and parsed_shipping_fee is not None:
            base_ref = Decimal(str(existing.subtotal or existing.totalAmount or 0))
            disc_ref = Decimal(str(existing.discountAmount or 0))
            if base_ref > 0:
                update_payload["totalAmount"] = max(
                    Decimal("0.00"),
                    (base_ref - disc_ref + effective_ship).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                )

        if has_price_update and new_status == "pending":
            update_payload["status"] = "confirmed"
            if "productionStatus" not in update_payload and str(existing.productionStatus or "").strip().lower() == "pending":
                update_payload["productionStatus"] = "Confirmed"
            new_status = "confirmed"

        if price_change_note is not None or eta_text is not None or "isPickup" in data or parsed_shipping_fee is not None:
            merged_retouches = dict(existing.retouches) if isinstance(existing.retouches, dict) else {}
            if price_change_note is not None:
                if price_change_note:
                    merged_retouches["priceChangeNote"] = price_change_note
                else:
                    merged_retouches.pop("priceChangeNote", None)
            if eta_text is not None:
                if eta_text:
                    merged_retouches["estimatedArrivalTime"] = eta_text
                else:
                    merged_retouches.pop("estimatedArrivalTime", None)
            if "isPickup" in data or parsed_shipping_fee is not None:
                merged_retouches["deliveryFee"] = str(effective_ship)
            update_payload["retouches"] = Json(merged_retouches)

        existing_retouches_cash = existing.retouches if isinstance(existing.retouches, dict) else {}
        try:
            existing_deposit_paid = Decimal(str(existing_retouches_cash.get("depositPaid") or 0))
        except Exception:
            existing_deposit_paid = Decimal("0.00")
        effective_new_total = Decimal(str(update_payload.get("totalAmount") if "totalAmount" in update_payload else (existing.totalAmount or 0)))
        if (
            existing_deposit_paid > 0
            and effective_new_total > 0
            and existing_deposit_paid >= effective_new_total
            and str(existing.paymentStatus or "").strip().lower() == "partial_paid"
            and new_status != "cancelled"
        ):
            update_payload["paymentStatus"] = "completed"
        has_cash_balance_method = bool(
            re.search(r"\bcash\b", str(existing.paymentMethod or ""), re.IGNORECASE)
            or re.search(r"\bcash\b", str(existing_retouches_cash.get("balancePaymentMethod") or ""), re.IGNORECASE)
        )
        if (
            new_status == "completed"
            and has_cash_balance_method
            and str(existing.paymentStatus or "").strip().lower() in {"", "pending", "unpaid", "partial_paid"}
        ):
            update_payload["paymentStatus"] = "completed"
        async with client.tx() as transaction:
            if "isPickup" in data or parsed_shipping_fee is not None:
                for it in (existing.items or []):
                    if getattr(it, "customCakeRequestId", None) is not None:
                        ccr_patch: dict[str, Any] = {
                            "fulfillmentMethod": "pickup" if next_is_pickup else "delivery",
                            "fulfillmentFee": effective_ship,
                        }
                        if "deliveryAddress" in update_payload:
                            ccr_patch["deliveryAddress"] = update_payload["deliveryAddress"]
                        await transaction.customcakerequest.update(
                            where={"id": it.customCakeRequestId},
                            data=ccr_patch,
                        )
            updated = await transaction.order.update(
                where={"id": order_id},
                data=update_payload,
                include={
                    "customer": True,
                    "branch": True,
                    "items": {
                        "include": {
                            "product": True,
                            "customCakeRequest": {"include": {"referenceImages": True}},
                        }
                    },
                },
            )
            if prev_status != "cancelled" and new_status == "cancelled":
                if str(existing.orderType or "").strip().lower() in {"pos", "walk-in", "walk_in"}:
                    for it in (existing.items or []):
                        if it.productId and existing.branchId and it.quantity > 0:
                            await transaction.branchinventory.update_many(
                                where={"branchId": existing.branchId, "productId": it.productId},
                                data={"quantity": {"increment": int(it.quantity)}},
                            )
                if existing.customerId:
                    cust = await transaction.customer.find_unique(where={"id": existing.customerId})
                    if cust is not None:
                        next_count = max(0, int(cust.orderCount or 0) - 1)
                        next_spent = max(
                            Decimal("0.00"),
                            Decimal(str(cust.totalSpent or 0)) - Decimal(str(existing.totalAmount or 0)),
                        )
                        await transaction.customer.update(
                            where={"id": existing.customerId},
                            data={"orderCount": next_count, "totalSpent": next_spent},
                        )
            await _write_audit_log(
                transaction,
                identity,
                "order_status_updated",
                "Order",
                str(order_id),
                updated.branchId,
                {k: str(v) if isinstance(v, (Decimal, Json)) else v for k, v in update_payload.items()},
            )
        prev_prod_status = str(existing.productionStatus or "").strip().lower()
        next_status_final = str(update_payload.get("status") or prev_status).strip().lower()
        next_prod_final = str(update_payload.get("productionStatus") or prev_prod_status).strip().lower()
        became_ready = (
            prev_status != "ready"
            and prev_prod_status != "ready"
            and (next_status_final == "ready" or next_prod_final == "ready")
        )
        became_confirmed = (
            prev_status != "confirmed"
            and prev_prod_status != "confirmed"
            and (next_status_final == "confirmed" or next_prod_final == "confirmed")
        )
        prev_total_num = float(existing.totalAmount or 0)
        new_total_num = float(updated.totalAmount or 0)
        price_changed_now = bool(has_price_update and new_total_num > 0 and abs(new_total_num - prev_total_num) > 0.005)
        quote_confirmed_now = (not became_ready) and (became_confirmed or price_changed_now)
        return updated, became_ready, quote_confirmed_now

    try:
        result = _db(apply_update)
    except PermissionError as perm_err:
        return _json_error(str(perm_err), 403)
    except Exception:
        logger.exception("Could not update order %s status", order_id)
        return _json_error("Could not update order status", 500)
    if result is None:
        return _json_error("Order not found", 404)
    updated_order, became_ready, quote_confirmed_now = result
    serialized = _serialize(updated_order)
    if isinstance(serialized.get("customer"), dict):
        _strip_customer_secrets(serialized["customer"])
    for it in (serialized.get("items") or []):
        ccr = it.get("customCakeRequest") if isinstance(it, dict) else None
        if isinstance(ccr, dict):
            for img in (ccr.get("referenceImages") or []):
                if isinstance(img, dict) and img.get("id"):
                    img["imageUrl"] = f"/api/v1/admin/custom-cake-reference-images/{img['id']}/image"
                    img.pop("imageData", None)
    cust = serialized.get("customer") if isinstance(serialized.get("customer"), dict) else {}
    ccr_contact_email = None
    ccr_contact_name = None
    for it in (serialized.get("items") or []):
        ccr = it.get("customCakeRequest") if isinstance(it, dict) else None
        if isinstance(ccr, dict):
            ccr_contact_email = ccr_contact_email or ccr.get("contactEmail")
            ccr_contact_name = ccr_contact_name or ccr.get("contactName")
    item_names = [
        (it.get("product") or {}).get("name")
        or ((it.get("customCakeRequest") or {}).get("occasion") and f"Custom Cake ({it['customCakeRequest']['occasion']})")
        or "Custom Cake Order"
        for it in (serialized.get("items") or [])
    ]
    item_label = ", ".join(item_names) or str(serialized.get("orderType") or "Cake Order")
    recipient_email = cust.get("email") or ccr_contact_email
    recipient_name = cust.get("name") or ccr_contact_name
    ready_email_sent = False
    if became_ready:
        ready_email_sent = _send_order_ready_email(
            recipient_email,
            recipient_name,
            str(serialized.get("orderNumber") or f"ORD-{order_id}"),
            item_label,
            branch_name=str((serialized.get("branch") or {}).get("name") or ""),
            fulfillment="Pickup" if serialized.get("isPickup") else "Delivery",
            requested_date=str(serialized.get("deliveryDate") or "")[:10],
            requested_time=str(serialized.get("deliveryTime") or ""),
            is_package=False,
        )
    email_sent = False
    if quote_confirmed_now:
        ret_obj = serialized.get("retouches") if isinstance(serialized.get("retouches"), dict) else {}
        email_sent = _send_quote_confirmation_email(
            recipient_email,
            recipient_name,
            str(serialized.get("orderNumber") or f"ORD-{order_id}"),
            item_label,
            serialized.get("totalAmount"),
            requested_date=str(serialized.get("deliveryDate") or "")[:10],
            requested_time=str(serialized.get("deliveryTime") or ""),
            fulfillment="Pickup" if serialized.get("isPickup") else "Delivery",
            deposit_paid=ret_obj.get("depositPaid"),
            delivery_fee=ret_obj.get("deliveryFee"),
            is_package=False,
        )
    return jsonify({"item": serialized, "readyEmailSent": ready_email_sent, "emailSent": email_sent})


def _send_order_ready_email(
    recipient_email: str | None,
    customer_name: str | None,
    ref_number: str,
    item_label: str,
    *,
    branch_name: str = "",
    fulfillment: str = "",
    requested_date: str = "",
    requested_time: str = "",
    is_package: bool = False,
) -> bool:
    email = str(recipient_email or "").strip()
    if not email or "@" not in email:
        return False
    kind_label = "Package Booking" if is_package else "Cake Order"
    greeting_name = str(customer_name or "Valued Customer").strip() or "Valued Customer"
    is_pickup = "pickup" in str(fulfillment or "").lower()
    try:
        sys_settings = _get_system_settings_row()
    except Exception:
        sys_settings = _default_system_settings()
    main_branch_name = sys_settings.get("mainBranchName") or DEFAULT_MAIN_BRANCH_NAME
    main_pickup_addr = sys_settings.get("pickupAddress") or DEFAULT_MAIN_PICKUP_ADDRESS
    clean_branch = str(branch_name or "").strip()
    if clean_branch and clean_branch.lower() != str(main_branch_name).strip().lower():
        pickup_location = f"{clean_branch} (Main Pickup: {main_pickup_addr})"
    else:
        pickup_location = f"{main_branch_name} ({main_pickup_addr})"
    handover_text = (
        f"ready for pickup at {pickup_location}!"
        if is_pickup
        else "ready for delivery / handover!"
    )
    schedule_parts = [p for p in [requested_date, requested_time] if p]
    schedule_line = f"\nScheduled For: {' · '.join(schedule_parts)}" if schedule_parts else ""
    branch_line = f"\nPickup Location: {pickup_location}" if is_pickup else ""
    fulfillment_line = f"\nFulfillment: {fulfillment}" if fulfillment else ""
    subject = f"Angeliz Cakes — Your {kind_label} ({ref_number}) is Ready!"
    body = (
        f"Hi {greeting_name},\n\n"
        f"Good news! Your {kind_label.lower()} from Angeliz Cakes is now {handover_text}\n\n"
        f"Booking Reference: {ref_number}\n"
        f"Item / Package: {item_label}"
        f"{branch_line}"
        f"{fulfillment_line}"
        f"{schedule_line}\n\n"
        "You can view your booking details anytime in your Angeliz Cakes Profile.\n\n"
        "Thank you for celebrating with Angeliz Cakes!\n"
        "— Angeliz Cakes Team"
    )
    try:
        send_email_message(recipient=email, subject=subject, body=body)
        return True
    except (EmailConfigurationError, EmailDeliveryError) as err:
        logger.warning("Order ready email skipped for %s (%s): %s", ref_number, email, err)
        return False
    except Exception:
        logger.exception("Unexpected error sending order ready email for %s", ref_number)
        return False


def _send_quote_confirmation_email(
    recipient_email: str | None,
    customer_name: str | None,
    ref_number: str,
    item_label: str,
    confirmed_amount: Any,
    *,
    requested_date: str = "",
    requested_time: str = "",
    fulfillment: str = "",
    deposit_paid: Any = None,
    delivery_fee: Any = None,
    is_package: bool = False,
) -> bool:
    email = str(recipient_email or "").strip()
    if not email or "@" not in email:
        return False
    try:
        amt_num = float(confirmed_amount or 0)
        amt_text = f"PHP {amt_num:,.2f}"
    except (TypeError, ValueError):
        amt_num = 0.0
        amt_text = str(confirmed_amount or "")
    try:
        dep_num = max(0.0, float(deposit_paid or 0))
    except (TypeError, ValueError):
        dep_num = 0.0
    try:
        deliv_num = max(0.0, float(delivery_fee or 0))
    except (TypeError, ValueError):
        deliv_num = 0.0
    rem_num = max(0.0, round(amt_num - dep_num, 2))
    kind_label = "Package Booking" if is_package else "Cake Order"
    greeting_name = str(customer_name or "Valued Customer").strip() or "Valued Customer"
    schedule_parts = [p for p in [requested_date, requested_time] if p]
    schedule_line = f"\nRequested Schedule: {' · '.join(schedule_parts)}" if schedule_parts else ""
    fulfillment_line = f"\nFulfillment: {fulfillment}" if fulfillment else ""
    delivery_line = f"\nDelivery Fee (included in final total, excluded from 50% downpayment): PHP {deliv_num:,.2f}" if deliv_num > 0 else ""
    balance_lines = (
        f"\n50% Downpayment Paid: -PHP {dep_num:,.2f}\nRemaining Balance Due: PHP {rem_num:,.2f}"
        if dep_num > 0
        else ""
    )
    next_step_text = (
        f"Please sign in to your Angeliz Cakes account, open your Profile -> Active Orders, and click 'Pay Remaining Balance (PHP {rem_num:,.2f})' to complete your payment."
        if dep_num > 0 and rem_num > 0
        else "Please sign in to your Angeliz Cakes account, open your Profile -> Active Orders, and click 'Pay now' to choose your preferred payment method and complete your payment."
    )
    subject = f"Angeliz Cakes — Your {kind_label} ({ref_number}) Quote is Confirmed!"
    body = (
        f"Hi {greeting_name},\n\n"
        f"Great news! Your {kind_label.lower()} with Angeliz Cakes has been reviewed and confirmed by our team.\n\n"
        f"Booking Reference: {ref_number}\n"
        f"Item / Package: {item_label}\n"
        f"Confirmed Final Total: {amt_text}"
        f"{delivery_line}"
        f"{balance_lines}"
        f"{schedule_line}"
        f"{fulfillment_line}\n\n"
        f"Next Step:\n{next_step_text}\n\n"
        "Thank you for choosing Angeliz Cakes!\n"
        "— Angeliz Cakes Team"
    )
    try:
        send_email_message(recipient=email, subject=subject, body=body)
        return True
    except (EmailConfigurationError, EmailDeliveryError) as err:
        logger.warning("Quote confirmation email skipped for %s (%s): %s", ref_number, email, err)
        return False
    except Exception:
        logger.exception("Unexpected error sending quote confirmation email for %s", ref_number)
        return False


def _is_food_bundle_category(category: Any, category_label: Any = "") -> bool:
    cat = str(category or "").strip().lower()
    lbl = str(category_label or "").strip().lower()
    return cat in {"bundle", "bundles"} or "bundle" in cat or "food bundle" in lbl


@api.patch("/admin/bookings/<booking_id>/status")
def update_owner_booking_status(booking_id: str):
    auth_error = _authorize_resource(RESOURCES["catering-bookings"], write=True)
    if auth_error:
        return auth_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    if not is_super_admin and identity["role"] != "admin":
        return _json_error("You do not have permission to update booking status", 403)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    booking_status = data.get("bookingStatus")
    status = data.get("status")
    confirmed_price = data.get("confirmedPrice")
    remaining_balance_raw = data.get("remainingBalance")
    price_status = data.get("priceStatus")
    has_fulfillment_update = "fulfillmentMethod" in data or "deliveryAddress" in data
    has_eta_update = "estimatedArrivalTime" in data
    has_note_update = "priceChangeNote" in data

    if not is_super_admin and (confirmed_price is not None or remaining_balance_raw is not None or price_status is not None):
        return _json_error("Only owner administrators can confirm booking prices", 403)

    if (
        booking_status is None
        and status is None
        and confirmed_price is None
        and remaining_balance_raw is None
        and not has_fulfillment_update
        and not has_eta_update
        and not has_note_update
    ):
        return _json_error("At least one field to update is required", 400)
    if booking_status is not None and booking_status not in BOOKING_STATUS_MAP:
        return _json_error("Invalid bookingStatus value", 400)
    if status is not None and status not in {
        "pending", "confirmed", "processing", "ready", "completed", "cancelled"
    }:
        return _json_error("Invalid status value", 400)

    update_payload: dict[str, Any] = {"updatedBy": identity.get("email")}
    if booking_status is not None:
        update_payload["bookingStatus"] = booking_status
        update_payload["status"] = status or BOOKING_STATUS_MAP[booking_status]
    elif status is not None:
        update_payload["status"] = status
    if confirmed_price is not None and confirmed_price != "":
        try:
            price_dec = Decimal(str(confirmed_price)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            if not price_dec.is_finite() or price_dec < 0:
                raise ValueError
            update_payload["confirmedPrice"] = price_dec
            update_payload["total"] = price_dec
            update_payload["priceStatus"] = price_status or "confirmed"
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("confirmedPrice must be a valid non-negative amount", 400)

    parsed_booking_remaining: Decimal | None = None
    if remaining_balance_raw is not None and remaining_balance_raw != "":
        try:
            parsed_booking_remaining = Decimal(str(remaining_balance_raw)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_booking_remaining.is_finite() or parsed_booking_remaining < 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("remainingBalance must be a valid non-negative amount", 400)

    price_change_note = str(data.get("priceChangeNote") or "").strip()[:1200] if has_note_update else None
    eta_text = str(data.get("estimatedArrivalTime") or "").strip()[:120] if has_eta_update else None
    raw_booking_ship = data.get("shippingFee") if "shippingFee" in data else data.get("deliveryFee")
    parsed_booking_ship: Decimal | None = None
    if raw_booking_ship is not None and raw_booking_ship != "":
        try:
            parsed_booking_ship = Decimal(str(raw_booking_ship)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if not parsed_booking_ship.is_finite() or parsed_booking_ship < 0:
                raise ValueError
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("shippingFee must be a valid non-negative amount", 400)

    async def apply_update(client: Prisma):
        if not is_super_admin:
            admin_branch_id = identity.get("branchId")
            allowed = await _branch_can_control_production(client, admin_branch_id)
            if not allowed:
                raise PermissionError("This branch is not permitted to update booking production status")
        existing = await client.cateringbooking.find_unique(where={"id": booking_id}, include={"customer": True})
        if existing is None:
            return None
        if not is_super_admin and existing.branchId != identity.get("branchId"):
            raise PermissionError("You can only update bookings assigned to your branch")
        prev_status = str(existing.status or "").strip().lower()
        prev_bstatus = str(existing.bookingStatus or "").strip().lower()
        existing_menu_init = existing.menu if isinstance(existing.menu, dict) else {}
        is_venue_only_booking = (
            str(existing.fulfillmentMethod or "").strip().lower() == "venue"
            or existing_menu_init.get("isFoodBundle") is False
            or (
                existing_menu_init.get("packageCategory") not in (None, "")
                and not _is_food_bundle_category(existing_menu_init.get("packageCategory"))
            )
        )
        if not is_venue_only_booking and getattr(existing, "packageId", None):
            try:
                linked_pkg = await client.cateringpackage.find_unique(where={"id": existing.packageId})
                if linked_pkg is not None and not _is_food_bundle_category(linked_pkg.category):
                    is_venue_only_booking = True
            except Exception:
                pass

        if is_venue_only_booking:
            update_payload["fulfillmentMethod"] = "venue"
            if "deliveryAddress" in data:
                addr_in = str(data.get("deliveryAddress") or "").strip()
                if addr_in:
                    update_payload["deliveryAddress"] = addr_in
                    update_payload["venue"] = addr_in
        elif "fulfillmentMethod" in data and isinstance(data.get("fulfillmentMethod"), str):
            fm = data["fulfillmentMethod"].strip().lower()
            if fm in {"pickup", "delivery", "venue"}:
                update_payload["fulfillmentMethod"] = fm
                if fm == "pickup":
                    update_payload["deliveryAddress"] = None
                else:
                    addr_in = str(data.get("deliveryAddress") or "").strip()
                    if addr_in:
                        update_payload["deliveryAddress"] = addr_in
                    elif existing.deliveryAddress:
                        update_payload["deliveryAddress"] = existing.deliveryAddress
                    elif existing.customer and (existing.customer.address or existing.customer.city):
                        cust_addr = ", ".join(p for p in (existing.customer.address, existing.customer.city, existing.customer.postalCode) if p)
                        update_payload["deliveryAddress"] = cust_addr or None
        elif "deliveryAddress" in data:
            addr_in = str(data.get("deliveryAddress") or "").strip()
            if addr_in:
                update_payload["deliveryAddress"] = addr_in

        if price_change_note is not None or eta_text is not None or parsed_booking_ship is not None or "fulfillmentMethod" in data or is_venue_only_booking:
            merged_menu = dict(existing.menu) if isinstance(existing.menu, dict) else {}
            if price_change_note is not None:
                if price_change_note:
                    merged_menu["priceChangeNote"] = price_change_note
                else:
                    merged_menu.pop("priceChangeNote", None)
            if eta_text is not None:
                if eta_text:
                    merged_menu["estimatedArrivalTime"] = eta_text
                else:
                    merged_menu.pop("estimatedArrivalTime", None)
            next_fm_lc = str(update_payload.get("fulfillmentMethod") or existing.fulfillmentMethod or "").strip().lower()
            if is_venue_only_booking or next_fm_lc in {"pickup", "venue"}:
                merged_menu["deliveryFee"] = "0.00"
                if is_venue_only_booking:
                    merged_menu["isFoodBundle"] = False
            elif parsed_booking_ship is not None:
                merged_menu["deliveryFee"] = str(parsed_booking_ship)
            update_payload["menu"] = Json(merged_menu)

        existing_menu_cash = existing.menu if isinstance(existing.menu, dict) else {}
        try:
            booking_dep_paid = max(
                Decimal(str(existing.deposit or 0)),
                Decimal(str(existing_menu_cash.get("depositPaid") or 0)),
            )
        except Exception:
            booking_dep_paid = Decimal("0.00")
        if parsed_booking_remaining is not None and booking_dep_paid > 0:
            next_fm_for_rem = str(update_payload.get("fulfillmentMethod") or existing.fulfillmentMethod or "").strip().lower()
            try:
                prev_book_ship = max(Decimal("0.00"), Decimal(str(existing_menu_cash.get("deliveryFee") or 0)))
            except Exception:
                prev_book_ship = Decimal("0.00")
            eff_book_ship = Decimal("0.00") if (is_venue_only_booking or next_fm_for_rem in {"pickup", "venue"}) else (parsed_booking_ship if parsed_booking_ship is not None else prev_book_ship)
            rem_total_dec = (booking_dep_paid + parsed_booking_remaining + eff_book_ship).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            update_payload["confirmedPrice"] = rem_total_dec
            update_payload["total"] = rem_total_dec
            update_payload["priceStatus"] = price_status or "confirmed"

        if (confirmed_price not in (None, "") or parsed_booking_remaining is not None) and prev_status == "pending" and "status" not in update_payload:
            update_payload["status"] = "confirmed"
            if "bookingStatus" not in update_payload:
                update_payload["bookingStatus"] = "Confirmed"

        next_status_lc = str(update_payload.get("status") or prev_status).strip().lower()
        next_bstatus_lc = str(update_payload.get("bookingStatus") or prev_bstatus).strip().lower()
        eff_booking_total = Decimal(str(
            update_payload.get("confirmedPrice")
            if update_payload.get("confirmedPrice") is not None
            else (existing.confirmedPrice if existing.confirmedPrice is not None else (existing.total or 0))
        ))
        if (
            booking_dep_paid > 0
            and eff_booking_total > 0
            and booking_dep_paid >= eff_booking_total
            and str(existing.paymentStatus or "").strip().lower() == "partial_paid"
            and next_status_lc != "cancelled"
        ):
            update_payload["paymentStatus"] = "paid"
        has_booking_cash_method = bool(
            re.search(r"\bcash\b", str(existing.paymentMethod or ""), re.IGNORECASE)
            or re.search(r"\bcash\b", str(existing_menu_cash.get("balancePaymentMethod") or ""), re.IGNORECASE)
        )
        if (
            (next_status_lc == "completed" or next_bstatus_lc == "completed")
            and has_booking_cash_method
            and str(existing.paymentStatus or "").strip().lower() in {"", "pending", "unpaid", "partial_paid"}
        ):
            update_payload["paymentStatus"] = "paid"
        async with client.tx() as transaction:
            updated = await transaction.cateringbooking.update(
                where={"id": booking_id},
                data=update_payload,
                include={"customer": True, "branch": True},
            )
            await _write_audit_log(
                transaction,
                identity,
                "booking_status_updated",
                "CateringBooking",
                booking_id,
                updated.branchId,
                {k: str(v) if isinstance(v, (Decimal, Json)) else v for k, v in update_payload.items()},
            )
        next_status_final = str(update_payload.get("status") or prev_status).strip().lower()
        next_bstatus_final = str(update_payload.get("bookingStatus") or prev_bstatus).strip().lower()
        became_ready = (
            prev_status != "ready"
            and prev_bstatus != "ready"
            and (next_status_final == "ready" or next_bstatus_final == "ready")
        )
        became_confirmed = (
            prev_status != "confirmed"
            and prev_bstatus != "confirmed"
            and (next_status_final == "confirmed" or next_bstatus_final == "confirmed")
        )
        prev_was_price_confirmed = str(existing.priceStatus or "").strip().lower() == "confirmed"
        prev_confirmed_num = float(existing.confirmedPrice) if existing.confirmedPrice is not None else None
        new_confirmed_num = float(updated.confirmedPrice) if updated.confirmedPrice is not None else None
        price_confirmed_now = (not became_ready) and (
            became_confirmed
            or (
                (confirmed_price not in (None, "") or parsed_booking_remaining is not None)
                and (not prev_was_price_confirmed or prev_confirmed_num != new_confirmed_num)
            )
        )
        return updated, became_ready, price_confirmed_now

    try:
        result = _db(apply_update)
    except PermissionError as perm_err:
        return _json_error(str(perm_err), 403)
    except Exception:
        logger.exception("Could not update booking %s status", booking_id)
        return _json_error("Could not update booking status", 500)
    if result is None:
        return _json_error("Booking not found", 404)
    updated_booking, became_ready, price_confirmed_now = result
    serialized = _serialize(updated_booking)
    if isinstance(serialized.get("customer"), dict):
        _strip_customer_secrets(serialized["customer"])
    cust = serialized.get("customer") if isinstance(serialized.get("customer"), dict) else {}
    b_fm_raw = str(serialized.get("fulfillmentMethod") or "").strip().lower()
    b_menu_out = serialized.get("menu") if isinstance(serialized.get("menu"), dict) else {}
    b_is_venue = b_fm_raw == "venue" or b_menu_out.get("isFoodBundle") is False
    b_fulfillment_email = "Venue Setup" if b_is_venue else str(serialized.get("fulfillmentMethod") or "")
    ready_email_sent = False
    if became_ready:
        ready_email_sent = _send_order_ready_email(
            serialized.get("email") or cust.get("email"),
            serialized.get("clientName") or cust.get("name"),
            str(serialized.get("bookingNumber") or serialized.get("id") or booking_id),
            str(serialized.get("packageTitle") or serialized.get("eventType") or "Event Package"),
            branch_name=str((serialized.get("branch") or {}).get("name") or ""),
            fulfillment=b_fulfillment_email,
            requested_date=str(serialized.get("eventDate") or "")[:10],
            requested_time=str(serialized.get("eventTime") or ""),
            is_package=True,
        )
    email_sent = False
    if price_confirmed_now:
        b_menu = b_menu_out
        b_dep_paid = serialized.get("deposit") if float(serialized.get("deposit") or 0) > 0 else b_menu.get("depositPaid")
        email_sent = _send_quote_confirmation_email(
            serialized.get("email") or cust.get("email"),
            serialized.get("clientName") or cust.get("name"),
            str(serialized.get("bookingNumber") or serialized.get("id") or booking_id),
            str(serialized.get("packageTitle") or serialized.get("eventType") or "Event Package"),
            serialized.get("confirmedPrice") if serialized.get("confirmedPrice") is not None else serialized.get("total"),
            requested_date=str(serialized.get("eventDate") or "")[:10],
            requested_time=str(serialized.get("eventTime") or ""),
            fulfillment=b_fulfillment_email,
            deposit_paid=b_dep_paid,
            delivery_fee=None if b_is_venue else b_menu.get("deliveryFee"),
            is_package=True,
        )
    return jsonify({"item": serialized, "readyEmailSent": ready_email_sent, "emailSent": email_sent})


@api.get("/admin/packages")
def list_admin_packages():
    auth_error = _authorize_resource(RESOURCES["catering-packages"], write=False)
    if auth_error:
        return auth_error
    identity = _current_identity()

    async def load_packages(client: Prisma):
        return await client.cateringpackage.find_many(
            order={"sortOrder": "asc"},
        )

    try:
        packages = _db(load_packages)
    except Exception:
        logger.exception("Could not load storefront packages")
        return _json_error("Could not load storefront packages", 500)

    return jsonify({
        "items": _serialize(packages),
        "canEdit": identity["role"] == "super_admin",
    })


@api.post("/admin/conversations/<conversation_id>/email-reply")
def send_conversation_email_reply(conversation_id: str):
    resource = RESOURCES["conversations"]
    permission_error = _authorize_resource(resource, write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"message"}:
        return _json_error("A message is required", 400)
    message = data["message"]
    if not isinstance(message, str) or not message.strip() or len(message) > 10000:
        return _json_error("Message must be between 1 and 10000 characters", 400)
    message = message.strip()

    identity = _current_identity()
    branch_id = _branch_id_for_identity(identity)
    branch_filter = _branch_filter_for_model("conversation", branch_id)
    if branch_id is not None and not branch_filter and identity["role"] == "admin":
        return _json_error("This resource is not available in a branch context", 403)
    where = {"id": conversation_id, **branch_filter}

    async def find_conversation(client: Prisma):
        return await client.conversation.find_first(
            where=where,
            include={
                "customer": True,
                "messages": {"order_by": {"createdAt": "asc"}},
            },
        )

    try:
        conversation = _db(find_conversation)
    except Exception:
        logger.exception("Could not load conversation %s for email reply", conversation_id)
        return _json_error("Could not load the conversation", 500)
    if conversation is None:
        return _json_error("Conversation not found", 404)

    recipient_email = (
        (conversation.customer.email if getattr(conversation, "customer", None) else None)
        or (conversation.guestEmail if hasattr(conversation, "guestEmail") else None)
        or ""
    ).strip()
    email_sent = False
    if recipient_email and "@" in recipient_email and not recipient_email.endswith(".invalid"):
        try:
            send_email_message(
                recipient=recipient_email,
                subject=f"Angeliz Cakes — Reply to {conversation.subject or 'Your Inquiry'}",
                body=(
                    f"Hi {(conversation.customer.name if getattr(conversation, 'customer', None) else None) or 'Valued Customer'},\n\n"
                    f"{message}\n\n"
                    "— Angeliz Cakes Team"
                ),
            )
            email_sent = True
        except (EmailConfigurationError, EmailDeliveryError) as err:
            logger.warning("Conversation email reply skipped for %s (%s): %s", conversation_id, recipient_email, err)
        except Exception:
            logger.exception("Unexpected error sending conversation email reply for %s", conversation_id)

    async def save_reply(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            saved_msg = await transaction.conversationmessage.create(
                data=_prepare_model_data("conversationmessage", {
                    "conversationId": conversation_id,
                    "direction": "out",
                    "content": message,
                }, creating=True)
            )
            updated_conv = await transaction.conversation.update(
                where={"id": conversation_id},
                data={"status": "open", "unreadCount": 0},
            )
            return saved_msg, updated_conv

    try:
        saved_message, updated_conversation = _db(save_reply)
    except Exception:
        logger.exception(
            "Email reply was sent but could not be saved for conversation %s",
            conversation_id,
        )
        return _json_error(
            "The reply could not be saved to conversation history",
            500,
        )
    return jsonify({
        "item": _serialize(saved_message),
        "conversation": _serialize(updated_conversation),
        "emailSent": email_sent,
        "archived": True,
    }), 201


async def _ensure_internal_message_table(client: Prisma) -> None:
    global _INTERNAL_MSG_TABLE_ENSURED
    if _INTERNAL_MSG_TABLE_ENSURED:
        return
    await client.execute_raw(
        """
        CREATE TABLE IF NOT EXISTS "InternalMessage" (
            "id" SERIAL PRIMARY KEY,
            "branchId" INTEGER NOT NULL,
            "senderRole" TEXT NOT NULL,
            "senderName" TEXT NOT NULL,
            "senderEmail" TEXT NOT NULL,
            "body" TEXT NOT NULL,
            "isReadByOwner" BOOLEAN NOT NULL DEFAULT FALSE,
            "isReadByBranch" BOOLEAN NOT NULL DEFAULT FALSE,
            "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """
    )
    await client.execute_raw(
        """
        CREATE INDEX IF NOT EXISTS "idx_internal_message_branch_created"
        ON "InternalMessage" ("branchId", "createdAt" ASC)
        """
    )
    _INTERNAL_MSG_TABLE_ENSURED = True


@api.get("/admin/internal-messages")
def list_internal_messages():
    permission_error = _authorize_resource(RESOURCES["conversations"])
    if permission_error:
        return permission_error

    identity = _current_identity()
    role = identity.get("role")
    admin_branch_id = identity.get("branchId") if role == "admin" else None
    if role == "admin" and not admin_branch_id:
        return _json_error("Branch assignment is required for internal messaging", 403)

    async def load_threads(client: Prisma):
        await _ensure_internal_message_table(client)
        if role == "super_admin":
            branches = await client.branch.find_many(
                where={"isActive": True},
                order={"id": "asc"},
            )
            rows = await client.query_raw(
                """
                SELECT "id", "branchId", "senderRole", "senderName", "senderEmail",
                       "body", "isReadByOwner", "isReadByBranch", "createdAt"
                FROM "InternalMessage"
                ORDER BY "createdAt" ASC, "id" ASC
                """
            )
        else:
            branches = await client.branch.find_many(
                where={"id": int(admin_branch_id)},
            )
            rows = await client.query_raw(
                """
                SELECT "id", "branchId", "senderRole", "senderName", "senderEmail",
                       "body", "isReadByOwner", "isReadByBranch", "createdAt"
                FROM "InternalMessage"
                WHERE "branchId" = $1
                ORDER BY "createdAt" ASC, "id" ASC
                """,
                int(admin_branch_id),
            )
        return branches, rows

    try:
        branches, rows = _db(load_threads)
    except Exception:
        logger.exception("Could not load internal messages")
        return _json_error("Could not load internal messages", 500)

    by_branch: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        bid = int(row.get("branchId"))
        created_at = row.get("createdAt")
        if isinstance(created_at, datetime):
            created_iso = created_at.isoformat()
        else:
            created_iso = str(created_at or "")
        by_branch.setdefault(bid, []).append({
            "id": int(row.get("id")),
            "branchId": bid,
            "senderRole": str(row.get("senderRole") or ""),
            "senderName": str(row.get("senderName") or ""),
            "senderEmail": str(row.get("senderEmail") or ""),
            "body": str(row.get("body") or ""),
            "isReadByOwner": bool(row.get("isReadByOwner")),
            "isReadByBranch": bool(row.get("isReadByBranch")),
            "createdAt": created_iso,
        })

    threads: list[dict[str, Any]] = []
    total_unread = 0
    for branch in branches:
        msgs = by_branch.get(branch.id, [])
        branch_code = f"BR-{branch.id:03d}"
        if role == "super_admin":
            unread = sum(1 for m in msgs if m["senderRole"] == "admin" and not m["isReadByOwner"])
            counterpart_name = branch.name
            counterpart_subtitle = f"Branch Manager · {branch.location or branch_code}"
        else:
            unread = sum(1 for m in msgs if m["senderRole"] == "super_admin" and not m["isReadByBranch"])
            counterpart_name = "Arch. Maria Mae Angela V. Guiriba"
            counterpart_subtitle = f"Owner · Super Admin ({branch.name})"
        total_unread += unread
        last_msg = msgs[-1] if msgs else None
        threads.append({
            "branchId": branch.id,
            "branchName": branch.name,
            "branchCode": branch_code,
            "counterpartName": counterpart_name,
            "counterpartSubtitle": counterpart_subtitle,
            "unreadCount": unread,
            "lastMessage": last_msg["body"] if last_msg else "",
            "lastAt": last_msg["createdAt"] if last_msg else "",
            "messages": msgs,
        })

    if role == "super_admin":
        threads.sort(key=lambda t: (0 if t["lastAt"] else 1, t["branchName"].lower()))
        with_msgs = [t for t in threads if t["lastAt"]]
        without_msgs = [t for t in threads if not t["lastAt"]]
        with_msgs.sort(key=lambda t: t["lastAt"], reverse=True)
        without_msgs.sort(key=lambda t: t["branchName"].lower())
        threads = with_msgs + without_msgs

    return jsonify({
        "threads": threads,
        "totalUnread": total_unread,
        "role": role,
    })


@api.post("/admin/internal-messages")
def send_internal_message():
    permission_error = _authorize_resource(RESOURCES["conversations"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    body = data.get("body")
    if not isinstance(body, str) or not body.strip() or len(body.strip()) > 4000:
        return _json_error("Message must be between 1 and 4000 characters", 400)
    body = body.strip()

    identity = _current_identity()
    role = identity.get("role")
    if role == "admin":
        branch_id = identity.get("branchId")
        if not branch_id:
            return _json_error("Branch assignment is required for internal messaging", 403)
    else:
        try:
            branch_id = int(data.get("branchId"))
        except (TypeError, ValueError):
            return _json_error("A valid branchId is required", 400)

    sender_email = str(identity.get("email") or "").strip()

    async def insert_message(client: Prisma):
        await _ensure_internal_message_table(client)
        branch = await client.branch.find_first(where={"id": int(branch_id)})
        if branch is None:
            return None
        if role == "super_admin":
            resolved_sender_name = "Arch. Maria Mae Angela V. Guiriba"
        else:
            resolved_sender_name = str(identity.get("name") or "").strip()
            if not resolved_sender_name and sender_email:
                staff_rec = await client.staffmember.find_first(
                    where={"email": sender_email, "branchId": int(branch_id)}
                )
                if staff_rec and staff_rec.name:
                    resolved_sender_name = staff_rec.name.strip()
            if not resolved_sender_name:
                resolved_sender_name = sender_email or branch.name or "Branch Manager"
        rows = await client.query_raw(
            """
            INSERT INTO "InternalMessage" (
                "branchId", "senderRole", "senderName", "senderEmail",
                "body", "isReadByOwner", "isReadByBranch"
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING "id", "branchId", "senderRole", "senderName", "senderEmail",
                      "body", "isReadByOwner", "isReadByBranch", "createdAt"
            """,
            int(branch_id),
            role,
            resolved_sender_name,
            sender_email,
            body,
            role == "super_admin",
            role == "admin",
        )
        return rows[0] if rows else None

    try:
        row = _db(insert_message)
    except Exception:
        logger.exception("Could not send internal message for branch %s", branch_id)
        return _json_error("Could not send internal message", 500)
    if row is None:
        return _json_error("Branch not found", 404)

    created_at = row.get("createdAt")
    return jsonify({
        "item": {
            "id": int(row.get("id")),
            "branchId": int(row.get("branchId")),
            "senderRole": str(row.get("senderRole") or ""),
            "senderName": str(row.get("senderName") or ""),
            "senderEmail": str(row.get("senderEmail") or ""),
            "body": str(row.get("body") or ""),
            "isReadByOwner": bool(row.get("isReadByOwner")),
            "isReadByBranch": bool(row.get("isReadByBranch")),
            "createdAt": created_at.isoformat() if isinstance(created_at, datetime) else str(created_at or ""),
        }
    }), 201


@api.patch("/admin/internal-messages/<int:branch_id>/read")
def mark_internal_messages_read(branch_id: int):
    permission_error = _authorize_resource(RESOURCES["conversations"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    identity = _current_identity()
    role = identity.get("role")
    if role == "admin" and int(identity.get("branchId") or 0) != branch_id:
        return _json_error("Cannot mark another branch's thread as read", 403)

    async def mark_read(client: Prisma):
        await _ensure_internal_message_table(client)
        if role == "super_admin":
            await client.execute_raw(
                """
                UPDATE "InternalMessage"
                SET "isReadByOwner" = TRUE
                WHERE "branchId" = $1 AND "isReadByOwner" = FALSE
                """,
                branch_id,
            )
        else:
            await client.execute_raw(
                """
                UPDATE "InternalMessage"
                SET "isReadByBranch" = TRUE
                WHERE "branchId" = $1 AND "isReadByBranch" = FALSE
                """,
                branch_id,
            )

    try:
        _db(mark_read)
    except Exception:
        logger.exception("Could not mark internal messages read for branch %s", branch_id)
        return _json_error("Could not update read status", 500)
    return jsonify({"ok": True}), 200


@api.post("/admin/customers/<int:customer_id>/email")
def send_customer_email(customer_id: int):
    permission_error = _authorize_resource(RESOURCES["customers"])
    if permission_error:
        return permission_error
    permission_error = _authorize_resource(RESOURCES["conversations"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"message"}:
        return _json_error("A message is required", 400)
    message = data["message"]
    if not isinstance(message, str) or not message.strip() or len(message) > 10000:
        return _json_error("Message must be between 1 and 10000 characters", 400)
    message = message.strip()

    identity = _current_identity()
    branch_id = _branch_id_for_identity(identity)
    customer_where = {
        "id": customer_id,
        "email": {"not": "walk-in@angelizcakes.invalid"},
        **_branch_filter_for_model("customer", branch_id),
    }

    async def find_customer(client: Prisma):
        return await client.customer.find_first(where=customer_where)

    try:
        customer = _db(find_customer)
    except Exception:
        logger.exception("Could not load customer %s for email", customer_id)
        return _json_error("Could not load the customer", 500)
    if customer is None:
        return _json_error("Customer not found", 404)

    recipient = (customer.email or "").strip()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", recipient):
        return _json_error("This customer has no valid email address", 400)

    try:
        send_email_message(recipient, "Message from Angeliz Cakes", message)
    except EmailConfigurationError as error:
        logger.exception("Email is not configured for customer %s", customer_id)
        return _json_error(str(error), 503)
    except EmailDeliveryError:
        logger.exception("Could not send email to customer %s", customer_id)
        return _json_error("Could not send the customer email", 502)

    conversation_where = {
        "customerId": customer_id,
        **_branch_filter_for_model("conversation", branch_id),
    }
    new_conversation_id = f"customer-{customer_id}-{secrets.token_urlsafe(10)}"

    async def persist_message(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            conversation = await transaction.conversation.find_first(
                where=conversation_where
            )
            if conversation is None:
                conversation = await transaction.conversation.create(
                    data=_prepare_model_data("conversation", {
                        "id": new_conversation_id,
                        "customerId": customer_id,
                        "branchId": branch_id,
                        "contactName": customer.name or recipient,
                        "email": recipient,
                        "channel": "Email",
                        "topic": "Admin message",
                        "status": "open",
                        "unreadCount": 0,
                    }, creating=True)
                )
            else:
                conversation = await transaction.conversation.update(
                    where={"id": conversation.id},
                    data=_prepare_model_data("conversation", {
                        "contactName": customer.name or recipient,
                        "email": recipient,
                        "status": "open",
                    }, creating=False)
                )
            saved_message = await transaction.conversationmessage.create(
                data=_prepare_model_data("conversationmessage", {
                    "conversationId": conversation.id,
                    "direction": "out",
                    "content": message,
                }, creating=True)
            )
            return conversation, saved_message

    try:
        conversation, saved_message = _db(persist_message)
    except Exception:
        logger.exception(
            "Email was sent but could not be saved for customer %s",
            customer_id,
        )
        return _json_error(
            "The email was sent, but it could not be saved to conversation history",
            500,
        )
    return jsonify({
        "item": _serialize(saved_message),
        "conversation": _serialize(conversation),
    }), 201


@api.get("/customer/profile")
@_authenticated({"customer"})
def customer_profile():
    identity = _current_identity()

    async def find_profile(client: Prisma):
        return await client.customer.find_unique(where={"id": identity["id"]})

    try:
        customer = _db(find_profile)
    except Exception:
        logger.exception("Could not load customer profile")
        return _json_error("Could not load customer profile", 500)
    if customer is None:
        return _json_error("Customer account not found", 404)
    result = _serialize(customer)
    for private_field in (
        "passwordHash",
        "emailVerificationCodeHash",
        "emailVerificationExpiresAt",
        "emailVerificationSentAt",
        "emailVerificationAttempts",
        "passwordResetCodeHash",
        "passwordResetExpiresAt",
        "passwordResetSentAt",
        "passwordResetAttempts",
    ):
        result.pop(private_field, None)
    return jsonify({"profile": result})


@api.get("/customer/favorites")
@_authenticated({"customer"})
def customer_favorites():
    identity = _current_identity()

    async def find_favorites(client: Prisma):
        customer = await client.customer.find_unique(where={"id": identity["id"]})
        if customer is None:
            return None
        product_ids = list(dict.fromkeys(customer.favoriteProducts or []))
        if not product_ids:
            return []
        return await client.product.find_many(
            where={"id": {"in": product_ids}, "isActive": True}
        )

    try:
        products = _db(find_favorites)
    except Exception:
        logger.exception("Could not load customer favorites")
        return _json_error("Could not load customer favorites", 500)
    if products is None:
        return _json_error("Customer account not found", 404)
    return jsonify({"items": _serialize(products)})


@api.put("/customer/favorites")
@_authenticated({"customer"})
def update_customer_favorites():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"productIds"}:
        return _json_error("productIds must be provided as an array", 400)
    product_ids = data["productIds"]
    if (
        not isinstance(product_ids, list)
        or any(type(product_id) is not int or product_id <= 0 for product_id in product_ids)
    ):
        return _json_error("productIds must be an array of positive integers", 400)
    product_ids = list(dict.fromkeys(product_ids))
    identity = _current_identity()

    async def save_favorites(client: Prisma):
        if product_ids:
            products = await client.product.find_many(
                where={"id": {"in": product_ids}, "isActive": True}
            )
            if {product.id for product in products} != set(product_ids):
                raise ValueError("Favorites must reference active products")
        customer = await client.customer.update(
            where={"id": identity["id"]},
            data={"favoriteProducts": product_ids},
        )
        return customer.favoriteProducts

    try:
        saved_ids = _db(save_favorites)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not save customer favorites")
        return _json_error("Could not save customer favorites", 500)
    return jsonify({"productIds": saved_ids})


@api.get("/customer/orders")
@_authenticated({"customer"})
def customer_orders():
    identity = _current_identity()

    async def find_orders(client: Prisma):
        orders, bookings, booking_feedbacks = await asyncio.gather(
            client.order.find_many(
                where={"customerId": identity["id"]},
                include={
                    "customer": True,
                    "items": {
                        "include": {
                            "product": True,
                            "customCakeRequest": {"include": {"referenceImages": True}},
                        }
                    },
                    "customerFeedback": True,
                    "paymentAttempts": True,
                },
                order={"createdAt": "desc"},
            ),
            client.cateringbooking.find_many(
                where={"customerId": identity["id"]},
                order={"createdAt": "desc"},
            ),
            client.customerfeedback.find_many(
                where={
                    "customerId": identity["id"],
                    "bookingId": {"not": None},
                },
            ),
        )
        pkg_ids = list({
            str(b.packageId).strip()
            for b in bookings
            if getattr(b, "packageId", None) and str(b.packageId).strip()
        })
        pkg_images: dict[str, str] = {}
        if pkg_ids:
            pkgs = await client.cateringpackage.find_many(where={"id": {"in": pkg_ids}})
            pkg_images = {str(p.id): str(p.imageUrl or "") for p in pkgs if getattr(p, "imageUrl", None)}
        return orders, bookings, booking_feedbacks, pkg_images

    try:
        orders, bookings, booking_feedbacks, pkg_images = _db(find_orders)
        items = _serialize(orders)
        for order in items:
            customer = order.get("customer")
            if isinstance(customer, dict):
                _strip_customer_secrets(customer)
            for it in order.get("items") or []:
                req = it.get("customCakeRequest")
                if isinstance(req, dict) and isinstance(req.get("referenceImages"), list):
                    for img in req["referenceImages"]:
                        if isinstance(img, dict):
                            img.pop("imageData", None)
        fb_by_booking: dict[str, list[dict[str, Any]]] = {}
        for fb in _serialize(booking_feedbacks):
            bid = fb.get("bookingId")
            if bid:
                fb_by_booking.setdefault(str(bid), []).append(fb)
        serialized_bookings = _serialize(bookings)
        for bk in serialized_bookings:
            bk["customerFeedback"] = fb_by_booking.get(str(bk.get("id")), [])
            pid = str(bk.get("packageId") or "").strip()
            if pid and pid in pkg_images:
                bk["packageImage"] = pkg_images[pid]
        return jsonify({"items": items, "bookings": serialized_bookings})
    except Exception:
        logger.exception("Could not load customer orders")
        return _json_error("Could not load customer orders", 500)


@api.post("/customer/orders/<int:order_id>/received")
@_authenticated({"customer"})
def mark_customer_order_received(order_id: int):
    identity = _current_identity()

    async def mark_received(client: Prisma):
        order = await client.order.find_first(
            where={"id": order_id, "customerId": identity["id"]}
        )
        if order is None:
            return None
        order_status = str(order.status or "").strip().lower()
        prod_status = str(order.productionStatus or "").strip().lower()
        if order_status == "completed" or prod_status == "completed":
            return order
        pay_status = str(order.paymentStatus or "").strip().lower()
        if pay_status not in {"paid", "completed"}:
            raise ValueError("Payment must be confirmed before marking this order as received")
        if order_status != "ready" and prod_status != "ready":
            raise ValueError("Only ready orders can be marked as received")
        update_fields = {"status": "completed", "productionStatus": "Completed"}
        return await client.order.update(
            where={"id": order_id},
            data=update_fields,
            include={
                "customer": True,
                "items": {
                    "include": {
                        "product": True,
                        "customCakeRequest": {"include": {"referenceImages": True}},
                    }
                },
                "customerFeedback": True,
            },
        )

    try:
        order = _db(mark_received)
    except ValueError as error:
        return _json_error(str(error), 409)
    except Exception:
        logger.exception("Could not update received status for order %s", order_id)
        return _json_error("Could not update order status", 500)
    if order is None:
        return _json_error("Order not found", 404)
    serialized = _serialize(order)
    if isinstance(serialized.get("customer"), dict):
        _strip_customer_secrets(serialized["customer"])
    for item in serialized.get("items", []):
        cake_req = item.get("customCakeRequest")
        if isinstance(cake_req, dict):
            for img in cake_req.get("referenceImages", []):
                img["imageUrl"] = f"/api/v1/customer/custom-cake-reference-images/{img['id']}/image"
                img.pop("imageData", None)
    return jsonify({"item": serialized})


@api.post("/customer/bookings/<string:booking_id>/received")
@_authenticated({"customer"})
def mark_customer_booking_received(booking_id: str):
    identity = _current_identity()

    async def mark_received(client: Prisma):
        booking = await client.cateringbooking.find_first(
            where={"id": booking_id, "customerId": identity["id"]}
        )
        if booking is None:
            return None
        st = str(booking.status or "").strip().lower()
        bs = str(booking.bookingStatus or "").strip().lower()
        if st == "completed" or bs == "completed":
            return booking
        pay_status = str(booking.paymentStatus or "").strip().lower()
        if pay_status not in {"paid", "completed"}:
            raise ValueError("Payment must be confirmed before marking this booking as received")
        if st != "ready" and bs != "ready":
            raise ValueError("Only ready bookings can be marked as received")
        update_fields = {"status": "completed", "bookingStatus": "Completed"}
        return await client.cateringbooking.update(
            where={"id": booking.id},
            data=update_fields,
        )

    try:
        booking = _db(mark_received)
    except ValueError as error:
        return _json_error(str(error), 409)
    except Exception:
        logger.exception("Could not update received status for booking %s", booking_id)
        return _json_error("Could not update booking status", 500)
    if booking is None:
        return _json_error("Booking not found", 404)
    return jsonify({"item": _serialize(booking)})


@api.post("/customer/bookings/<string:booking_id>/feedback")
@_authenticated({"customer"})
def create_booking_feedback(booking_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"rating", "message"}:
        return _json_error("rating and message are required", 400)
    raw_rating = data["rating"]
    if isinstance(raw_rating, bool):
        return _json_error("rating must be an integer from 1 to 5", 400)
    try:
        rating = int(raw_rating)
    except (TypeError, ValueError):
        return _json_error("rating must be an integer from 1 to 5", 400)
    message = data.get("message")
    if rating < 1 or rating > 5 or not isinstance(message, str) or not message.strip() or len(message.strip()) > 2000:
        return _json_error("rating must be 1 to 5 and message must be 1 to 2000 characters", 400)
    identity = _current_identity()

    async def save_feedback(client: Prisma):
        booking = await client.cateringbooking.find_first(
            where={"id": booking_id, "customerId": identity["id"]},
            include={"customer": True},
        )
        if booking is None:
            return None
        st = str(booking.status or "").strip().lower()
        bs = str(booking.bookingStatus or "").strip().lower()
        if st != "completed" and bs != "completed":
            raise ValueError("Feedback is available after booking completion")
        existing = await client.customerfeedback.find_first(
            where={"bookingId": booking.id, "customerId": identity["id"]}
        )
        if existing is not None:
            raise ValueError("Feedback has already been submitted for this booking")
        return await client.customerfeedback.create(data=_prepare_model_data("customerfeedback", {
            "customerId": identity["id"],
            "bookingId": booking.id,
            "branchId": booking.branchId,
            "customerName": booking.customer.name if booking.customer else booking.clientName,
            "rating": rating,
            "message": message.strip(),
            "source": "web",
        }, creating=True))

    try:
        feedback = _db(save_feedback)
    except ValueError as error:
        return _json_error(str(error), 409)
    except Exception:
        logger.exception("Could not save feedback for booking %s", booking_id)
        return _json_error("Could not save feedback", 500)
    if feedback is None:
        return _json_error("Booking not found", 404)
    return jsonify({"item": _serialize(feedback)}), 201


@api.post("/customer/orders/<int:order_id>/feedback")
@_authenticated({"customer"})
def create_order_feedback(order_id: int):
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"rating", "message"}:
        return _json_error("rating and message are required", 400)
    try:
        rating = int(data["rating"])
    except (TypeError, ValueError):
        return _json_error("rating must be an integer from 1 to 5", 400)
    message = data.get("message")
    if rating < 1 or rating > 5 or not isinstance(message, str) or not message.strip():
        return _json_error("rating must be 1 to 5 and message cannot be empty", 400)
    identity = _current_identity()

    async def save_feedback(client: Prisma):
        order = await client.order.find_first(
            where={"id": order_id, "customerId": identity["id"]},
            include={"customer": True},
        )
        if order is None:
            return None
        if order.status != "completed":
            raise ValueError("Feedback is available after order completion")
        existing = await client.customerfeedback.find_first(
            where={"orderId": order_id, "customerId": identity["id"]}
        )
        if existing is not None:
            raise ValueError("Feedback has already been submitted for this order")
        return await client.customerfeedback.create(data=_prepare_model_data("customerfeedback", {
            "customerId": identity["id"],
            "orderId": order_id,
            "branchId": order.branchId,
            "customerName": order.customer.name if order.customer else None,
            "rating": rating,
            "message": message.strip(),
            "source": "web",
        }, creating=True))

    try:
        feedback = _db(save_feedback)
    except ValueError as error:
        return _json_error(str(error), 409)
    except Exception:
        logger.exception("Could not save feedback for order %s", order_id)
        return _json_error("Could not save feedback", 500)
    if feedback is None:
        return _json_error("Order not found", 404)
    return jsonify({"item": _serialize(feedback)}), 201


@api.post("/customer/bookings/<string:booking_id>/pay")
@_authenticated({"customer"})
def pay_customer_booking(booking_id: str):
    return _json_error(
        "Direct payment confirmation is disabled. Please complete payment through /api/v1/customer/paymongo/checkout.",
        410,
    )


@api.post("/customer/orders/<int:order_id>/pay")
@_authenticated({"customer"})
def pay_customer_order(order_id: int):
    return _json_error(
        "Direct payment confirmation is disabled. Please complete payment through /api/v1/customer/paymongo/checkout.",
        410,
    )


async def _compute_server_delivery_fee(
    client: Prisma,
    delivery_address: str,
    branch_id: int | None,
    fallback_fee: Decimal = Decimal("0.00"),
) -> Decimal:
    addr = str(delivery_address or "").strip()
    if len(addr) < 2:
        return fallback_fee
    try:
        origin_lat, origin_lng = DEFAULT_MAIN_BRANCH_LAT, DEFAULT_MAIN_BRANCH_LNG
        if branch_id:
            coord_map = await _get_branch_coordinates_map(client)
            olat, olng = coord_map.get(branch_id, (None, None))
            if olat is not None and olng is not None:
                origin_lat, origin_lng = olat, olng
        candidates = await asyncio.to_thread(_search_addresses_osm, addr)
        if not candidates:
            return fallback_fee
        dlat, dlng = float(candidates[0]["lat"]), float(candidates[0]["lng"])
        if not _is_within_delivery_corridor(dlat, dlng):
            raise ValueError("Selected delivery address is outside our Albay/Sorsogon delivery area.")
        dist_m: float | None = None
        try:
            osrm_url = (
                f"https://router.project-osrm.org/route/v1/driving/"
                f"{origin_lng:.6f},{origin_lat:.6f};{dlng:.6f},{dlat:.6f}?overview=false"
            )
            osrm_res = await asyncio.to_thread(_http_get_json, osrm_url, 6.0)
            routes = osrm_res.get("routes") if isinstance(osrm_res, dict) else None
            if routes and isinstance(routes[0], dict) and routes[0].get("distance") is not None:
                dist_m = max(0.0, float(routes[0]["distance"]))
        except Exception:
            dist_m = None
        if dist_m is None:
            dist_m = round(_haversine_meters(origin_lat, origin_lng, dlat, dlng) * 1.25, 1)
        return (Decimal(str(dist_m)) / Decimal("1000") * SHIPPING_RATE_PER_KM).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
    except ValueError:
        raise
    except Exception:
        logger.warning("Could not compute server-side delivery fee; using validated client fee")
        return fallback_fee


_RESERVED_RETOUCH_KEYS = {
    "estimatedBase", "deliveryFee", "depositRequired", "depositPaid", "depositPaidAt",
    "depositPaymentRef", "depositSessionId", "lastCheckoutSessionId", "pendingPaymentStage",
    "balancePaid", "balancePaidAt", "balancePaymentRef", "balancePaymentMethod",
    "priceChangeNote", "priceConfirmed", "estimatedArrivalTime",
    "paymongoRef", "paymongoCheckoutId", "paymongoPaidAt",
    "paymentMethod", "paymentProvider", "cashSelectedAt", "paymentStatus", "cancelledByCustomer",
}


@api.post("/customer/orders")
@_authenticated({"customer"})
def create_customer_order():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    delivery_date_value = data.get("deliveryDate")
    delivery_date = None
    if delivery_date_value not in (None, ""):
        if not isinstance(delivery_date_value, str):
            return _json_error("deliveryDate must be a date in YYYY-MM-DD format", 400)
        try:
            delivery_date = datetime.combine(
                date.fromisoformat(delivery_date_value),
                datetime.min.time(),
                tzinfo=timezone.utc,
            )
        except ValueError:
            return _json_error("deliveryDate must be a valid date in YYYY-MM-DD format", 400)

    items = data.get("items")
    if not isinstance(items, list) or not items:
        return _json_error("At least one product is required", 400)
    try:
        branch_id = int(data.get("branchId"))
        normalized_items = [
            {
                "sku": str(item["sku"]).strip(),
                "quantity": int(item["quantity"]),
                "flavor": str(item.get("flavor") or "").strip(),
            }
            for item in items
        ]
    except (KeyError, TypeError, ValueError):
        return _json_error("branchId and valid product SKUs and quantities are required", 400)
    if any(
        not item["sku"] or item["quantity"] < 1 or item["quantity"] > 100
        for item in normalized_items
    ):
        return _json_error("Each item needs a SKU and a quantity between 1 and 100", 400)
    if len({item["sku"] for item in normalized_items}) != len(normalized_items):
        return _json_error("Each product may only appear once", 400)
    supported_fields = {
        "branchId", "items", "deliveryDate", "deliveryTime", "deliveryAddress",
        "deliveryCity", "deliveryPostalCode", "isPickup", "shippingFee", "deliveryFee",
        "paymentMethod", "specialInstructions", "additionalInformation", "retouches",
        "isForSomeoneElse", "recipientName",
        "recipientPhone", "recipientAddress", "giftMessage",
    }
    if set(data) - supported_fields:
        return _json_error("Unsupported order fields", 400)
    identity = _current_identity()
    is_for_someone_else = data.get("isForSomeoneElse", False)
    if type(is_for_someone_else) is not bool:
        return _json_error("isForSomeoneElse must be a boolean", 400)
    recipient_name = data.get("recipientName")
    recipient_phone = data.get("recipientPhone")
    if is_for_someone_else:
        if (
            not isinstance(recipient_name, str)
            or not recipient_name.strip()
            or len(recipient_name.strip()) > 120
            or not isinstance(recipient_phone, str)
            or not recipient_phone.strip()
            or len(recipient_phone.strip()) > 120
        ):
            return _json_error(
                "A recipient name and contact are required when ordering for someone else",
                400,
            )
    elif recipient_name not in (None, "") or recipient_phone not in (None, ""):
        return _json_error(
            "Recipient details are only accepted when ordering for someone else",
            400,
        )
    delivery_address = data.get("deliveryAddress")
    is_pickup = data.get("isPickup", False)
    if type(is_pickup) is not bool:
        return _json_error("isPickup must be a boolean", 400)
    if not is_pickup and (
        not isinstance(delivery_address, str) or not delivery_address.strip()
    ):
        return _json_error("A delivery address is required for delivery orders", 400)
    raw_delivery_fee = (
        data.get("shippingFee")
        if data.get("shippingFee") is not None
        else data.get("deliveryFee")
    )
    delivery_fee = Decimal("0.00")
    if not is_pickup and raw_delivery_fee not in (None, ""):
        if isinstance(raw_delivery_fee, bool):
            return _json_error("Delivery fee must be a valid non-negative amount", 400)
        try:
            parsed_fee = Decimal(str(raw_delivery_fee).strip())
        except (InvalidOperation, TypeError, ValueError):
            return _json_error("Delivery fee must be a valid non-negative amount", 400)
        if not parsed_fee.is_finite() or not Decimal("0") <= parsed_fee <= Decimal("100000"):
            return _json_error("Delivery fee must be between 0 and 100,000", 400)
        delivery_fee = parsed_fee.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    async def create_order(client: Prisma):
        def _clean_optional_str(value: Any) -> str | None:
            return value.strip() if isinstance(value, str) and value.strip() else None

        payment_method = data.get("paymentMethod")
        if payment_method is not None and (
            not isinstance(payment_method, str) or len(payment_method.strip()) > 64
        ):
            raise ValueError("Invalid payment method")
        normalized_payment_method = _clean_optional_str(payment_method)
        branch = await client.branch.find_unique(where={"id": branch_id})
        if branch is None or not branch.isActive:
            raise ValueError("Selected branch is unavailable")
        products = await client.product.find_many(
            where={
                "sku": {"in": [item["sku"] for item in normalized_items]},
                "isActive": True,
                "showOnline": True,
            },
            include={
                "branchInventories": {"where": {"branchId": branch_id}},
            },
        )
        products_by_sku = {product.sku: product for product in products}
        if len(products_by_sku) != len(normalized_items):
            raise ValueError("One or more selected products are unavailable")
        line_items = []
        subtotal = Decimal("0.00")
        for item in normalized_items:
            product = products_by_sku[item["sku"]]
            branch_inv = next(
                (
                    inv
                    for inv in (getattr(product, "branchInventories", None) or [])
                    if inv.branchId == branch_id
                ),
                None,
            )
            if branch_inv is not None and branch_inv.price is not None:
                unit_price = Decimal(str(branch_inv.price))
            else:
                unit_price = Decimal(str(product.basePrice))
            line_total = unit_price * item["quantity"]
            subtotal += line_total
            line_items.append({
                "productId": product.id,
                "quantity": item["quantity"],
                "pricePerUnit": unit_price,
                "subtotal": line_total,
                "customizations": item["flavor"] or None,
            })
        active_promos = await client.promotion.find_many(where={"isActive": True})
        now_utc = datetime.now(timezone.utc)
        discount_total = Decimal("0.00")
        for item, line_item in zip(normalized_items, line_items):
            product = products_by_sku[item["sku"]]
            p_targets = [
                str(product.subCategory or "").strip(),
                str(product.category or "").strip(),
            ]
            item_disc = _compute_best_promo_discount(
                active_promos,
                Decimal(str(line_item["subtotal"])),
                p_targets,
                now_utc,
            )
            discount_total += item_disc
        estimated_base = max(
            Decimal("0.00"),
            (subtotal - discount_total).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        )
        effective_delivery_fee = Decimal("0.00")
        if not is_pickup:
            effective_delivery_fee = await _compute_server_delivery_fee(
                client,
                str(delivery_address or ""),
                branch_id,
                delivery_fee,
            )
        deposit_required = (
            (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if estimated_base > 0
            else Decimal("0.00")
        )
        raw_retouches = data.get("retouches") if isinstance(data.get("retouches"), dict) else {}
        retouches_payload = {
            str(k).strip()[:80]: str(v).strip()[:400]
            for k, v in list(raw_retouches.items())[:25]
            if str(k).strip() and str(k).strip() not in _RESERVED_RETOUCH_KEYS and v not in (None, "")
        }
        retouches_payload.update({
            "estimatedBase": str(estimated_base),
            "deliveryFee": str(effective_delivery_fee),
            "depositRequired": str(deposit_required),
            "depositPaid": "0.00",
        })
        final_total = max(
            Decimal("0.00"),
            (estimated_base + effective_delivery_fee).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            ),
        )
        order_data = {
            "orderNumber": f"W-{secrets.token_hex(3).upper()}",
            "orderType": "menu",
            "customerId": identity["id"],
            "branchId": branch_id,
            "status": "pending",
            "productionStatus": "Pending",
            "deliveryDate": delivery_date,
            "deliveryTime": _clean_optional_str(data.get("deliveryTime")),
            "deliveryAddress": _clean_optional_str(delivery_address),
            "deliveryCity": _clean_optional_str(data.get("deliveryCity")),
            "deliveryPostalCode": _clean_optional_str(data.get("deliveryPostalCode")),
            "isPickup": is_pickup,
            "isForSomeoneElse": is_for_someone_else,
            "recipientName": recipient_name.strip() if is_for_someone_else else None,
            "recipientPhone": recipient_phone.strip() if is_for_someone_else else None,
            "recipientAddress": (
                _clean_optional_str(data.get("recipientAddress"))
                if is_for_someone_else
                else None
            ),
            "giftMessage": _clean_optional_str(data.get("giftMessage")),
            "subtotal": subtotal,
            "discountAmount": discount_total,
            "totalAmount": final_total,
            "paymentStatus": "unpaid",
            "paymentMethod": normalized_payment_method,
            "specialInstructions": _clean_optional_str(data.get("specialInstructions")),
            "additionalInformation": _clean_optional_str(data.get("additionalInformation")),
            "retouches": retouches_payload,
            "channel": "web",
        }
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            order = await transaction.order.create(data=_prepare_model_data(
                "order",
                order_data,
                creating=True,
            ))
            for line_item in line_items:
                await transaction.orderitem.create(data=_prepare_model_data(
                    "orderitem",
                    {"orderId": order.id, **line_item},
                    creating=True,
                ))
            await transaction.customer.update(
                where={"id": identity["id"]},
                data={
                    "totalSpent": {"increment": final_total},
                    "orderCount": {"increment": 1},
                    "lastOrderDate": datetime.now(timezone.utc),
                },
            )
        hydrated = await client.order.find_unique(
            where={"id": order.id},
            include={
                "customer": True,
                "items": {"include": {"product": True, "customCakeRequest": True}},
            },
        )
        cust_label = (hydrated.customer.name if (hydrated and hydrated.customer) else None) or identity.get("email") or "Customer"
        await _create_admin_notification(
            client,
            branch_id=branch_id,
            category="Order",
            priority="high",
            title=f"New Order {order.orderNumber or order.id}",
            message=f"{cust_label} placed a new order (₱{final_total:,.2f}).",
        )
        return hydrated or order

    try:
        order = _db(create_order)
    except ValueError as error:
        return _json_error(str(error), 400)
    except (prisma_errors.RecordNotFoundError, prisma_errors.ForeignKeyViolationError):
        logger.exception("Customer order reference error")
        return _json_error(
            "Your account or selected branch could not be verified. Please refresh and sign in again.",
            400,
        )
    except Exception:
        logger.exception("Could not create customer order")
        return _json_error("Could not place order", 500)
    serialized_order = _serialize(order)
    customer = serialized_order.get("customer")
    if isinstance(customer, dict):
        _strip_customer_secrets(customer)
    return jsonify({"item": serialized_order}), 201


@api.post("/public/inquiries")
def create_public_inquiry():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    required = ("customerName", "summary", "type")
    if any(not isinstance(data.get(field), str) or not data[field].strip() for field in required):
        return _json_error("customerName, summary, and type are required", 400)
    fields = {
        "branchId", "customerName", "phone", "email", "eventDate", "summary",
        "type", "estimatedBudget", "details", "notes",
    }
    if set(data) - fields:
        return _json_error("Unsupported inquiry fields", 400)
    if data["type"] == "website_contact":
        details = data.get("details")
        if (
            not isinstance(data.get("email"), str)
            or not data["email"].strip()
            or not isinstance(details, dict)
            or not isinstance(details.get("subject"), str)
            or not details["subject"].strip()
        ):
            return _json_error("A valid email, subject, and message are required", 400)
    record_data = {"id": secrets.token_urlsafe(18), **data}
    identity = _current_identity()
    if identity and identity.get("role") == "customer":
        record_data["customerId"] = identity["id"]
    is_website_contact = data["type"] == "website_contact"
    if is_website_contact:
        try:
            record_data["branchId"] = int(data.get("branchId"))
        except (TypeError, ValueError):
            return _json_error("Select a branch for your message", 400)

    async def create_inquiry(client: Prisma):
        if not is_website_contact:
            return await client.inquiry.create(data=_prepare_model_data(
                "inquiry",
                record_data,
                creating=True,
            ))
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            branch = await transaction.branch.find_first(
                where={"id": record_data["branchId"], "isActive": True}
            )
            if branch is None:
                raise ValueError("Selected branch is unavailable")
            inquiry = await transaction.inquiry.create(data=_prepare_model_data(
                "inquiry",
                record_data,
                creating=True,
            ))
            subject = data["details"]["subject"].strip()
            conversation_id = f"website-{record_data['id']}"
            conversation_data = {
                "id": conversation_id,
                "branchId": record_data["branchId"],
                "customerId": record_data.get("customerId"),
                "contactName": data["customerName"].strip(),
                "contact": str(data.get("phone") or "").strip() or None,
                "email": data.get("email"),
                "channel": "Website",
                "topic": subject,
                "status": "open",
                "unreadCount": 1,
                "filterType": "inquiry",
                "tag": "Website inquiry",
            }
            conversation = await transaction.conversation.create(
                data=_prepare_model_data(
                    "conversation",
                    conversation_data,
                    creating=True,
                )
            )
            await transaction.conversationmessage.create(data=_prepare_model_data(
                "conversationmessage",
                {
                    "conversationId": conversation.id,
                    "direction": "in",
                    "content": data["summary"].strip(),
                },
                creating=True,
            ))
            await _create_admin_notification(
                transaction,
                branch_id=record_data["branchId"],
                category="Inquiry",
                priority="medium",
                title=f"New Inquiry from {data['customerName'].strip()}",
                message=data["summary"].strip()[:240],
            )
            owner_account = await transaction.superadmin.find_first(
                order={"id": "asc"},
            )
            try:
                sys_rows = await transaction.query_raw(
                    'SELECT "contactEmail" FROM "SystemSetting" WHERE "id" = 1 LIMIT 1'
                )
                configured_contact_email = (sys_rows[0].get("contactEmail") or "").strip() if sys_rows else ""
            except Exception:
                configured_contact_email = ""
            owner_email = (
                configured_contact_email
                or (owner_account.email if owner_account and owner_account.email else None)
                or os.environ.get("SUPER_ADMIN_EMAIL")
                or DEFAULT_MAIN_CONTACT_EMAIL
            ).strip()
            return inquiry, branch.name, owner_email

    try:
        created_result = _db(create_inquiry)
    except Exception:
        logger.exception("Could not create public inquiry")
        return _json_error("Could not submit inquiry; verify its details", 400)

    if is_website_contact:
        inquiry_obj, branch_label, owner_email = created_result
        owner_email_sent = False
        if owner_email and "@" in owner_email:
            subject_clean = data["details"]["subject"].strip()
            sender_name = data["customerName"].strip()
            sender_email = str(data.get("email") or "").strip()
            sender_phone = str(data.get("phone") or "").strip()
            body_text = (
                f"New Contact Us inquiry submitted on Angeliz Cakes Storefront.\n\n"
                f"From: {sender_name}\n"
                f"Email: {sender_email}\n"
                + (f"Phone: {sender_phone}\n" if sender_phone else "")
                + f"Branch: {branch_label}\n"
                f"Subject: {subject_clean}\n\n"
                f"Message:\n{data['summary'].strip()}\n"
            )
            try:
                send_email_message(
                    recipient=owner_email,
                    subject=f"Angeliz Cakes — Contact Us: {subject_clean}",
                    body=body_text,
                )
                owner_email_sent = True
            except (EmailConfigurationError, EmailDeliveryError) as mail_err:
                logger.warning("Contact Us email to owner (%s) skipped: %s", owner_email, mail_err)
            except Exception:
                logger.exception("Unexpected error sending Contact Us email to owner")
        return jsonify({"item": _serialize(inquiry_obj), "emailSent": owner_email_sent}), 201

    return jsonify({"item": _serialize(created_result)}), 201


@api.post("/public/catering-bookings")
def create_public_catering_booking():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    fields = {
        "branchId", "clientName", "phone", "email", "eventDate", "eventTime",
        "eventType", "venue", "guestCount", "notes", "packageId",
        "priceOptionLabel", "fulfillmentMethod", "deliveryAddress",
        "shippingFee", "deliveryFee",
        "isForSomeoneElse", "recipientName", "recipientContact",
        "recipientAddress", "giftMessage", "additionalInformation",
        "paymentMethod", "inclusions", "unselectedInclusions",
    }
    if set(data) - fields:
        return _json_error("Unsupported catering booking fields", 400)
    required = (
        "clientName", "email", "eventDate", "eventType",
        "packageId", "priceOptionLabel",
    )
    if any(data.get(field) in (None, "") for field in required):
        return _json_error("Required catering booking details are missing", 400)
    if not all(
        isinstance(data[field], str) and data[field].strip()
        for field in ("clientName", "email", "eventDate", "eventType", "packageId", "priceOptionLabel")
    ):
        return _json_error("Catering booking text fields must be non-empty strings", 400)
    try:
        if data.get("branchId") not in (None, ""):
            int(data["branchId"])
        event_date = datetime.combine(
            date.fromisoformat(data["eventDate"]),
            datetime.min.time(),
        )
        guest_count = int(data["guestCount"]) if data.get("guestCount") not in (None, "") else None
    except (TypeError, ValueError):
        return _json_error("branchId, eventDate, or guestCount is invalid", 400)
    if guest_count is not None and not 1 <= guest_count <= 10000:
        return _json_error("guestCount must be between 1 and 10000", 400)
    identity = _current_identity()
    if not identity:
        return _json_error("Please sign in with a registered customer account to book a package.", 401)
    if identity.get("role") != "customer":
        return _json_error("Package bookings are strictly for registered customer accounts.", 403)

    async def create_booking(client: Prisma):
        package = await client.cateringpackage.find_unique(
            where={"id": data["packageId"]}
        )
        if package is None or not package.isActive:
            raise ValueError("Selected catering package is unavailable")
        options = package.priceOptions if isinstance(package.priceOptions, list) else []
        def _norm_pax_lbl(val: Any) -> str:
            s = str(val or "").strip().lower()
            return re.sub(r"\s+pax$", "", s).strip()

        target_option_label = str(data.get("priceOptionLabel") or "").strip().lower()
        target_option_norm = _norm_pax_lbl(target_option_label)
        selected_option = next(
            (
                option for option in options
                if isinstance(option, dict)
                and (
                    str(option.get("label") or "").strip().lower() == target_option_label
                    or (target_option_norm and _norm_pax_lbl(option.get("label")) == target_option_norm)
                )
            ),
            None,
        )
        if selected_option is None:
            if getattr(package, "bookingOnly", False) or not options:
                selected_option = {
                    "label": data["priceOptionLabel"] or package.pax or "Booking Request",
                    "value": float(package.price or 0),
                }
            else:
                raise ValueError("Selected package price is unavailable")

        cust = await client.customer.find_unique(where={"id": identity["id"]})
        if cust is None or not cust.isActive or cust.isBlocked:
            raise PermissionError("Your customer account is not eligible to submit bookings.")
        raw_total = Decimal(str(selected_option["value"] or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        pkg_cat_map = {
            "grazing": "Grazing Tables",
            "pastry": "Pastry Buffets",
            "party": "Party Packages",
            "bundle": "Food Bundles",
        }
        pkg_cat_key = str(package.category or "").strip().lower()
        active_promos = await client.promotion.find_many(where={"isActive": True})
        discount_amt = (
            _compute_best_promo_discount(
                active_promos,
                raw_total,
                [pkg_cat_map.get(pkg_cat_key, pkg_cat_key), pkg_cat_key, str(package.title or "")],
                datetime.now(timezone.utc),
            )
            if raw_total > 0
            else Decimal("0.00")
        )
        estimated_base = max(Decimal("0.00"), (raw_total - discount_amt).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        is_food_bundle_pkg = _is_food_bundle_category(pkg_cat_key, pkg_cat_map.get(pkg_cat_key, ""))
        is_pickup_booking = is_food_bundle_pkg and str(data.get("fulfillmentMethod") or "").strip().lower() == "pickup"
        raw_b_fee = data.get("shippingFee") if data.get("shippingFee") is not None else data.get("deliveryFee")
        booking_delivery_fee = Decimal("0.00")
        if is_food_bundle_pkg and not is_pickup_booking and raw_b_fee not in (None, ""):
            if isinstance(raw_b_fee, bool):
                raise ValueError("Delivery fee must be a valid non-negative amount")
            try:
                parsed_b_fee = Decimal(str(raw_b_fee).strip())
            except (InvalidOperation, TypeError, ValueError):
                raise ValueError("Delivery fee must be a valid non-negative amount")
            if not parsed_b_fee.is_finite() or not Decimal("0") <= parsed_b_fee <= Decimal("100000"):
                raise ValueError("Delivery fee must be between 0 and 100,000")
            booking_delivery_fee = parsed_b_fee.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if is_food_bundle_pkg and not is_pickup_booking:
            booking_delivery_fee = await _compute_server_delivery_fee(
                client,
                str(data.get("venue") or data.get("deliveryAddress") or ""),
                branch_id,
                booking_delivery_fee,
            )
        deposit_required = (
            (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if estimated_base > 0
            else Decimal("0.00")
        )
        final_total = max(
            Decimal("0.00"),
            (estimated_base + booking_delivery_fee).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        )
        payment_method_val = str(data.get("paymentMethod") or "").strip()[:64] or None
        is_for_someone_else = bool(data.get("isForSomeoneElse", False))

        record_data: dict[str, Any] = {
            "id": secrets.token_urlsafe(18),
            "bookingNumber": f"BK-{secrets.token_hex(3).upper()}",
            "branchId": None,
            "clientName": data["clientName"].strip(),
            "email": data["email"].strip().lower(),
            "eventDate": event_date,
            "eventType": data["eventType"].strip(),
            "packageId": package.id,
            "packageTitle": package.title,
            "bookingStatus": "Pending",
            "total": final_total,
            "confirmedPrice": None,
            "priceStatus": None,
            "paymentStatus": "unpaid",
            "paymentMethod": payment_method_val,
            "isForSomeoneElse": is_for_someone_else,
            "menu": {
                "packageId": package.id,
                "packageTitle": package.title,
                "packageCategory": pkg_cat_key,
                "isFoodBundle": is_food_bundle_pkg,
                "priceOption": selected_option,
                "originalTotal": str(raw_total),
                "discountAmount": str(discount_amt),
                "estimatedBase": str(estimated_base),
                "deliveryFee": str(booking_delivery_fee),
                "depositRequired": str(deposit_required),
                "depositPaid": "0.00",
            },
        }
        for field in (
            "phone", "eventTime", "venue", "notes",
            "fulfillmentMethod", "deliveryAddress", "additionalInformation",
            "giftMessage",
        ):
            value = data.get(field)
            if value is not None:
                cleaned = value.strip() if isinstance(value, str) else value
                if cleaned != "":
                    record_data[field] = cleaned
        if not is_food_bundle_pkg:
            record_data["fulfillmentMethod"] = "venue"
            venue_val = str(record_data.get("venue") or record_data.get("deliveryAddress") or "").strip()
            if venue_val:
                record_data["venue"] = venue_val
                record_data["deliveryAddress"] = venue_val
        if is_for_someone_else:
            for field in ("recipientName", "recipientContact", "recipientAddress"):
                value = data.get(field)
                if isinstance(value, str) and value.strip():
                    record_data[field] = value.strip()
        if isinstance(data.get("inclusions"), list):
            record_data["inclusions"] = data["inclusions"]
        if isinstance(data.get("unselectedInclusions"), list):
            record_data["unselectedInclusions"] = data["unselectedInclusions"]
        if guest_count is not None:
            record_data["guestCount"] = guest_count
        if identity and identity.get("role") == "customer":
            record_data["customerId"] = identity["id"]
        booking = await client.cateringbooking.create(data=_prepare_model_data(
            "cateringbooking",
            record_data,
            creating=True,
        ))
        await _create_admin_notification(
            client,
            branch_id=None,
            category="Booking",
            priority="high",
            title=f"New Package Booking {booking.bookingNumber or booking.id}",
            message=f"{booking.clientName} requested {package.title} for {event_date.strftime('%b %d, %Y')}.",
        )
        return booking

    try:
        return jsonify({"item": _serialize(_db(create_booking))}), 201
    except PermissionError as error:
        return _json_error(str(error), 401 if not identity else 403)
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not create public catering booking")
        return _json_error("Could not submit catering booking; verify its details", 400)


@api.put("/admin/customization-options/bulk")
def bulk_replace_customization_options():
    resource = RESOURCES["customization-options"]
    permission_error = _authorize_resource(resource, write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    raw_options = data.get("options")
    if not isinstance(raw_options, list):
        return _json_error("options must be a list", 400)
    delete_ids_raw = data.get("deleteIds")
    delete_ids = [str(x).strip() for x in delete_ids_raw if str(x).strip()] if isinstance(delete_ids_raw, list) else []
    raw_step = data.get("step")
    step_filter: int | None = None
    if raw_step is not None and str(raw_step).strip() != "":
        try:
            step_filter = int(str(raw_step).strip())
        except (TypeError, ValueError):
            return _json_error("step must be a valid integer", 400)

    prepared_rows: list[dict[str, Any]] = []
    seen_keys: set[tuple[int, str, str]] = set()
    for idx, entry in enumerate(raw_options):
        if not isinstance(entry, dict):
            return _json_error(f"Option at index {idx} must be an object", 400)
        filtered = {k: v for k, v in entry.items() if k in resource["fields"]}
        raw_entry_step = filtered.get("step")
        raw_field = str(filtered.get("field") or "").strip()
        raw_value = str(filtered.get("value") or "").strip()
        if raw_entry_step is None or str(raw_entry_step).strip() == "" or not raw_field or not raw_value:
            return _json_error(f"Option at index {idx} requires step, field, and value", 400)
        try:
            entry_step = int(str(raw_entry_step).strip())
        except (TypeError, ValueError):
            return _json_error(f"Option at index {idx} has an invalid step", 400)
        filtered["step"] = entry_step
        filtered["field"] = raw_field
        filtered["value"] = raw_value
        if filtered.get("displayName") is not None:
            filtered["displayName"] = str(filtered["displayName"]).strip() or None
        if filtered.get("description") is not None:
            filtered["description"] = str(filtered["description"]).strip() or None
        for money_field in ("price", "fee"):
            if filtered.get(money_field) is not None:
                try:
                    amount = Decimal(str(filtered[money_field]))
                except (InvalidOperation, TypeError, ValueError):
                    return _json_error(f"Option at index {idx} has an invalid {money_field}", 400)
                if not amount.is_finite() or not Decimal("0") <= amount <= Decimal("1000000"):
                    return _json_error(f"Option at index {idx} {money_field} must be between 0 and 1,000,000", 400)
                filtered[money_field] = amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        for int_field in ("count", "sortOrder"):
            if filtered.get(int_field) is not None:
                try:
                    filtered[int_field] = int(filtered[int_field])
                except (TypeError, ValueError):
                    return _json_error(f"Option at index {idx} has an invalid {int_field}", 400)
        unique_key = (entry_step, raw_field, raw_value)
        if unique_key in seen_keys:
            return _json_error(f"Duplicate customization option: {filtered.get('displayName') or raw_value}", 400)
        seen_keys.add(unique_key)
        prepared_rows.append(_prepare_model_data("customizationoption", filtered, creating=True))

    identity = _current_identity()

    async def apply_bulk(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            deleted_count = 0
            if delete_ids:
                deleted_count += await transaction.customizationoption.delete_many(where={"id": {"in": delete_ids}})
            if step_filter is not None:
                deleted_count += await transaction.customizationoption.delete_many(where={"step": step_filter})
            created = []
            for row in prepared_rows:
                created.append(await transaction.customizationoption.create(data=row))
            await _write_audit_log(
                transaction,
                identity,
                "customization_options_bulk_updated",
                "CustomizationOption",
                str(step_filter) if step_filter is not None else "bulk",
                None,
                {"deletedCount": deleted_count, "createdCount": len(created), "step": step_filter},
            )
            return created

    try:
        created_items = _db(apply_bulk)
    except Exception:
        logger.exception("Could not bulk-update customization options")
        return _json_error("Could not save customization options; check for duplicate values", 400)
    _CATALOG_CACHE.clear()
    return jsonify({"items": _serialize(created_items)}), 200


@api.post("/public/custom-cake-preview")
@_authenticated({"customer"})
def generate_public_custom_cake_preview():
    """Generate a custom cake preview image using Pollinations.ai."""
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    def _clean(val: Any, max_len: int = 120) -> str:
        if isinstance(val, list):
            val = ", ".join(str(x or "").strip() for x in val if str(x or "").strip())
        return re.sub(r"\s+", " ", str(val or "").strip())[:max_len]

    occasion = _clean(data.get("occasion"), 80)
    theme = _clean(data.get("theme"), 100)
    structure = _clean(data.get("structure") or data.get("structureType"), 60)
    shape = _clean(data.get("shape") or data.get("cakeShape"), 60)
    size = _clean(data.get("size") or data.get("sizeSummary"), 600)
    raw_tier_details = data.get("tierDetails", [])
    if not isinstance(raw_tier_details, list) or len(raw_tier_details) > 12:
        return _json_error("Tier details must contain no more than 12 tiers", 400)
    tier_details = []
    for index, detail in enumerate(raw_tier_details, start=1):
        if (
            not isinstance(detail, dict)
            or set(detail) != {"tier", "size"}
            or not isinstance(detail.get("tier"), int)
            or isinstance(detail.get("tier"), bool)
            or detail.get("tier") != index
            or not isinstance(detail.get("size"), str)
            or len(detail.get("size")) > 100
        ):
            return _json_error("Tier details are invalid", 400)
        tier_details.append({
            "tier": index,
            "size": _clean(detail.get("size"), 100),
        })
    flavor = _clean(data.get("flavor"), 100)
    frosting = _clean(data.get("frosting") or data.get("baseFrosting"), 100)
    outer_finish = _clean(data.get("outerFinish"), 100)
    add_ons = _clean(data.get("addOns"), 160)
    dedication = _clean(data.get("dedication"), 80)
    notes = _clean(data.get("notes"), 160)
    try:
        variation_idx = max(1, min(4, int(data.get("variationIndex") or 1)))
    except (TypeError, ValueError):
        variation_idx = 1

    angle_hint = (
        "elevated 3/4 view with the full top outline of every tier clearly visible"
        if variation_idx == 1
        else "higher elevated 3/4 view showing the complete outline of every tier"
    )
    shape_lc = shape.lower()
    structure_lc = structure.lower()
    if shape_lc == "heart":
        shape_geometry = (
            "Keep two upper lobes and one pointed lower tip. No circular, oval, or cylindrical tiers."
        )
    elif shape_lc == "square":
        shape_geometry = (
            "Keep a square footprint with four equal straight sides and four sharp 90-degree corners; "
            "do not stretch it into a rectangle. No circular, oval, or cylindrical tiers."
        )
    elif shape_lc in {"rectangle", "rectangular", "quadrilateral"}:
        shape_geometry = (
            "Keep a rectangular footprint with straight sides and four crisp 90-degree corners; "
            "do not round the corners. No circular, oval, or cylindrical tiers."
        )
    elif shape_lc in {"round", "circle", "circular"}:
        shape_geometry = (
            "Keep a circular footprint and continuous cylindrical sides. "
            "Do not use square, rectangular, or angular tiers."
        )
    elif shape:
        shape_geometry = (
            f"Make every tier's entire cake-body outline clearly recognizable as {shape}. "
            "Do not replace it with a generic circular or cylindrical tier."
        )
    else:
        shape_geometry = ""

    shape_prompt = (
        (
            f"NON-NEGOTIABLE CAKE-BODY SHAPE: {shape} only. The cake body itself must have "
            f"the exact {shape} outline when viewed from above. Every tier individually must "
            f"have this same {shape} outline; smaller tiers may be proportionally scaled but "
            "must never become a different shape. Make the outline obvious and easy to verify "
            "from the elevated camera view. Keep the cake body's sides and edges faithful to "
            "this outline. Do not substitute, combine, round off, or reinterpret the selected "
            "shape. Decorations and frosting must not change or obscure the cake silhouette. "
            f"{shape_geometry}"
        )
        if shape
        else ""
    )

    if structure_lc == "tier":
        tier_layout = "; ".join(
            f"Tier {detail['tier']}{' (bottom/base)' if detail['tier'] == 1 else ''}"
            f"{': ' + detail['size'] if detail['size'] else ''}"
            for detail in tier_details
        )
        tier_noun = "tier" if len(tier_details) == 1 else "tiers"
        structure_prompt = (
            f"EXACTLY {len(tier_details)} distinct cake {tier_noun}, stacked bottom-to-top: "
            f"{tier_layout}. Tier 1 is the bottom/base. Place each following tier centered "
            "directly on top of the previous tier. Make every tier clearly distinct with "
            "visible horizontal boundaries. Use exactly one tier per listed entry, in the "
            "listed order and size. Do not add, remove, merge, duplicate, or omit tiers."
            if tier_details
            else (
                "Multi-tier stacked cake. Follow the tier count and sizes in the selected "
                "size details exactly; Tier 1 is the bottom/base. Stack each following tier "
                "centered directly on top of the previous one. Do not add or omit tiers."
            )
        )
        if shape:
            structure_prompt += (
                f" Every tier's cake body must independently use the exact {shape} shape."
            )
    elif structure_lc == "layer":
        structure_prompt = "single-tier cake"
    else:
        structure_prompt = structure

    requirements = [
        f"- Cake shape: {shape_prompt}" if shape_prompt else "",
        f"- Cake structure: {structure_prompt}" if structure_prompt else "",
        f"- Size and tier dimensions: {size}" if size else "",
        f"- Occasion: {occasion}" if occasion else "",
        f"- Theme and colors: {theme}" if theme else "",
        f"- Flavor: {flavor}" if flavor else "",
        f"- Base frosting: {frosting}" if frosting else "",
        f"- Outer finish: {outer_finish}" if outer_finish else "",
        f"- Add-ons and decorations: {add_ons}" if add_ons else "",
        (
            f'- Exact inscription, once only: "{dedication}". Preserve its exact spelling, '
            "characters, and word order. Attach the lettering physically to the cake as "
            "piped icing or a topper secured into the cake; no floating or overlaid text, "
            "no split or altered words, and no additional writing."
        ) if dedication else "- Do not add writing or lettering to the cake.",
        f"- Additional design notes: {notes}" if notes else "",
    ]
    prompt = "\n".join(
        [
            "Create a photorealistic studio bakery product photograph of one custom cake.",
            "Show one cake only, not a collage or multiple cakes.",
            *(
                [
                    "The selected cake-body shape is the highest-priority design constraint; "
                    "styling and decoration must never override it."
                ]
                if shape
                else []
            ),
            "Follow every provided cake selection exactly. Do not omit, replace, or contradict a selected detail.",
            "Required design details:",
            *(requirement for requirement in requirements if requirement),
            (
                f"Composition: {angle_hint}; soft natural light; white cake stand; "
                "realistic icing; no watermark."
            ),
        ]
    )

    import urllib.error as _urlerr
    import urllib.parse as _urlparse
    import urllib.request as _urlreq

    base_url = (os.environ.get("POLLINATIONS_BASE_URL") or "https://gen.pollinations.ai").strip().rstrip("/")
    model = (os.environ.get("POLLINATIONS_IMAGE_MODEL") or "flux").strip() or "flux"
    api_key = (os.environ.get("POLLINATIONS_API_KEY") or "").strip()
    seed = secrets.randbelow(8999999) + 100000 + (variation_idx * 17)

    query_params: dict[str, str] = {
        "model": model,
        "width": "768",
        "height": "768",
        "seed": str(seed),
        "nologo": "true",
    }
    encoded_prompt = _urlparse.quote(prompt, safe="")
    url = f"{base_url}/image/{encoded_prompt}?{_urlparse.urlencode(query_params)}"
    headers = {
        "User-Agent": "AngelizCakes/1.0",
        "Accept": "image/*",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = _urlreq.Request(url, headers=headers, method="GET")
    try:
        with _urlreq.urlopen(req, timeout=25) as resp:
            raw_bytes = resp.read(5 * 1024 * 1024)
            ctype = str(resp.headers.get("Content-Type") or "image/jpeg").split(";")[0].strip().lower()
    except _urlerr.HTTPError as http_err:
        logger.warning("Pollinations preview HTTP %s", http_err.code)
        return _json_error("AI cake preview service returned an error. Please try again.", 502)
    except Exception as exc:
        logger.warning("Pollinations preview request failed: %s", exc)
        return _json_error("AI cake preview timed out or is temporarily unavailable.", 504)

    if not raw_bytes:
        return _json_error("AI cake preview returned an empty image.", 502)

    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif raw_bytes.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WEBP":
        mime = "image/webp"
    elif ctype in {"image/png", "image/jpeg", "image/webp"}:
        mime = ctype
    else:
        return _json_error("AI cake preview returned an unsupported image format.", 502)

    b64 = base64.b64encode(raw_bytes).decode("ascii")
    return jsonify({
        "imageDataUrl": f"data:{mime};base64,{b64}",
        "provider": "pollinations",
        "model": model,
    }), 200


@api.post("/public/custom-cake-requests")
@_authenticated({"customer"})
def create_public_custom_cake_request():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    required = (
        "branchId", "contactName", "contactPhone", "occasion", "theme", "structureType", "size",
        "flavor", "baseFrosting", "requestedDate", "fulfillmentMethod",
    )
    if any(data.get(field) in (None, "") for field in required):
        return _json_error("Required cake request details are missing", 400)
    branch_id = data["branchId"]
    if isinstance(branch_id, bool) or not isinstance(branch_id, int) or branch_id < 1:
        return _json_error("branchId must be a positive integer", 400)
    try:
        requested_date = datetime.combine(
            date.fromisoformat(data["requestedDate"]),
            datetime.min.time(),
        )
    except (TypeError, ValueError):
        return _json_error("requestedDate must be an ISO date", 400)
    fields = {
        "branchId", "contactName", "contactPhone", "contactEmail", "occasion", "theme",
        "structureType", "size", "sizePrice", "tierDimensions", "layers", "layersCount", "tiers", "tiersCount",
        "flavor", "baseFrosting", "outerFinish", "addOns", "stepNotes", "dedication",
        "requestedDate", "requestedTime", "fulfillmentMethod", "deliveryAddress",
        "isForSomeoneElse", "recipientName", "recipientContact", "recipientAddress", "giftMessage",
        "notes", "paymentMethod", "referenceImages", "shippingFee",
    }
    if set(data) - fields:
        return _json_error("Unsupported custom cake request fields", 400)
    payment_method = str(data.get("paymentMethod") or "").strip()[:64] or None
    raw_reference_images = data.get("referenceImages", [])
    if not isinstance(raw_reference_images, list) or len(raw_reference_images) > 3:
        return _json_error("Choose no more than 3 reference images", 400)
    reference_images = []
    allowed_image_types = {"image/jpeg", "image/png", "image/gif", "image/webp"}
    image_signatures = {
        "image/jpeg": lambda image: image.startswith(b"\xff\xd8\xff"),
        "image/png": lambda image: image.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/gif": lambda image: image.startswith((b"GIF87a", b"GIF89a")),
        "image/webp": lambda image: image.startswith(b"RIFF") and image[8:12] == b"WEBP",
    }
    for image in raw_reference_images:
        if not isinstance(image, dict) or set(image) != {"fileName", "contentType", "imageData"}:
            return _json_error("Each reference image needs a file name, type, and image data", 400)
        file_name = image.get("fileName")
        content_type = image.get("contentType")
        encoded_image = image.get("imageData")
        if not isinstance(file_name, str) or not isinstance(content_type, str) or not isinstance(encoded_image, str):
            return _json_error("Reference image details are invalid", 400)
        file_name = file_name.replace("\\", "/").rsplit("/", 1)[-1].strip()
        if not file_name or len(file_name) > 160:
            return _json_error("Reference image file names must be 1 to 160 characters", 400)
        if content_type not in allowed_image_types:
            return _json_error("Reference images must be JPG, PNG, or WebP", 400)
        try:
            image_bytes = base64.b64decode(encoded_image, validate=True)
        except (binascii.Error, ValueError):
            return _json_error("Reference image data is invalid", 400)
        if not image_bytes or len(image_bytes) > 512 * 1024:
            return _json_error("Each reference image must be no larger than 512 KB", 400)
        if not image_signatures[content_type](image_bytes):
            return _json_error("Reference image data does not match its file type", 400)
        reference_images.append({
            "fileName": file_name,
            "contentType": content_type,
            "imageData": encoded_image,
        })
    structure_type = str(data.get("structureType") or "Tier").strip()[:40] or "Tier"
    is_layer_mode = structure_type.lower() == "layer"
    base_frosting = str(data.get("baseFrosting") or "Standard").strip()[:160] or "Standard"
    outer_finish = str(data.get("outerFinish") or "").strip()[:160] or None
    raw_add_ons = data.get("addOns")
    if isinstance(raw_add_ons, list):
        add_ons_list = [str(item or "").strip()[:120] for item in raw_add_ons if str(item or "").strip()]
    elif isinstance(raw_add_ons, str) and raw_add_ons.strip():
        add_ons_list = [part.strip()[:120] for part in raw_add_ons.split(",") if part.strip()]
    else:
        add_ons_list = []
    raw_step_notes = data.get("stepNotes")
    step_notes = raw_step_notes if isinstance(raw_step_notes, dict) and raw_step_notes else None

    record_data = {**data, "branchId": branch_id, "requestedDate": requested_date}
    record_data.pop("referenceImages", None)
    record_data["structureType"] = structure_type
    record_data["baseFrosting"] = base_frosting
    record_data["outerFinish"] = outer_finish
    record_data["addOns"] = ", ".join(add_ons_list) if add_ons_list else None
    record_data["stepNotes"] = step_notes if step_notes else None
    record_data["preferredPaymentMethod"] = payment_method
    record_data.pop("paymentMethod", None)
    identity = _current_identity()
    record_data["customerId"] = identity["id"]

    async def create_request(client: Prisma):
        branch = await client.branch.find_unique(where={"id": branch_id})
        if branch is None or not branch.isActive:
            raise ValueError("Selected branch is unavailable")
        all_active_options = await client.customizationoption.find_many(
            where={"isActive": True}
        )
        def _match_option(field_names: tuple[str, ...], submitted_val: Any):
            needle = str(submitted_val or "").strip().lower()
            if not needle:
                return None
            lowered_fields = {f.lower() for f in field_names}
            step_opts = [
                opt for opt in all_active_options
                if str(opt.field or "").strip().lower() in lowered_fields
            ]
            if not step_opts:
                return None
            return next(
                (
                    opt for opt in step_opts
                    if str(opt.value or "").strip().lower() == needle
                    or str(opt.displayName or "").strip().lower() == needle
                ),
                None,
            )

        raw_size_text = str(data.get("size") or "").strip()
        size_label_part = raw_size_text.split("—", 1)[1].strip() if "—" in raw_size_text else raw_size_text
        is_custom_size = raw_size_text.lower().startswith("custom ")
        shape_note = ""
        if isinstance(data.get("stepNotes"), dict):
            shape_note = str(data["stepNotes"].get("Cake Shape") or "").strip().lower()
        shape_field_lookup = {
            "round": ("size_round", "size_heart"),
            "heart": ("size_round", "size_heart"),
            "square": ("size_quadrilateral",),
            "rectangle": ("size_quadrilateral",),
            "quadrilateral": ("size_quadrilateral",),
        }
        size_fields = shape_field_lookup.get(
            shape_note,
            ("size_round", "size_heart", "size_quadrilateral", "layers" if is_layer_mode else "tiers"),
        )
        matched_size_opt = None
        predefined_base_price = Decimal("0.00")
        raw_tier_dims = data.get("tierDimensions")
        if not is_custom_size:
            if (
                not is_layer_mode
                and isinstance(raw_tier_dims, list)
                and raw_tier_dims
                and all(isinstance(td, dict) and str(td.get("label") or "").strip() for td in raw_tier_dims)
            ):
                tier_price_sum = Decimal("0.00")
                for td in raw_tier_dims:
                    t_lbl = str(td.get("label") or "").strip()
                    t_opt = (
                        _match_option(size_fields, f"Tier: {t_lbl}")
                        or _match_option(size_fields, f"Layer: {t_lbl}")
                        or _match_option(size_fields, t_lbl)
                        or _match_option(("tiers", "layers"), t_lbl)
                    )
                    if t_opt is not None:
                        tier_price_sum += Decimal(str(t_opt.price or 0))
                predefined_base_price = tier_price_sum.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            else:
                struct_prefix = f"{'Layer' if is_layer_mode else 'Tier'}: {size_label_part}"
                matched_size_opt = (
                    _match_option(size_fields, struct_prefix)
                    or _match_option(size_fields, size_label_part)
                    or _match_option(("layers" if is_layer_mode else "tiers",), size_label_part)
                )
                if matched_size_opt is not None:
                    predefined_base_price = Decimal(str(matched_size_opt.price or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        layers_opt = matched_size_opt if is_layer_mode else None
        tiers_opt = matched_size_opt if not is_layer_mode else None

        fulfillment_opt = next(
            (
                opt for opt in all_active_options
                if str(opt.field or "").lower() == "fulfillment"
                and str(opt.value or "").strip().lower() == str(data.get("fulfillmentMethod") or "").strip().lower()
            ),
            None,
        )
        record_data["sizePrice"] = predefined_base_price
        record_data["selectionBasePrice"] = predefined_base_price
        record_data["layers"] = str(data.get("layers") or "").strip() or None if is_layer_mode else None
        record_data["layersCount"] = (int(layers_opt.count) if (layers_opt and layers_opt.count) else max(1, int(data.get("layersCount") or 1))) if is_layer_mode else None
        record_data["tiers"] = str(data.get("tiers") or "").strip() or None if not is_layer_mode else None
        record_data["tiersCount"] = (int(tiers_opt.count) if (tiers_opt and tiers_opt.count) else max(1, int(data.get("tiersCount") or 1))) if not is_layer_mode else None
        record_data.pop("shippingFee", None)
        is_pickup_req = "pickup" in str(data.get("fulfillmentMethod") or "").lower()
        opt_fee = Decimal(str(fulfillment_opt.fee or 0)) if fulfillment_opt else Decimal("0.00")
        computed_shipping = Decimal("0.00")
        if not is_pickup_req:
            if opt_fee > 0:
                computed_shipping = opt_fee
            else:
                delivery_addr = str(data.get("deliveryAddress") or data.get("recipientAddress") or "").strip()
                if len(delivery_addr) >= 2:
                    try:
                        origin_lat, origin_lng = DEFAULT_MAIN_BRANCH_LAT, DEFAULT_MAIN_BRANCH_LNG
                        if branch_id:
                            coord_map = await _get_branch_coordinates_map(client)
                            olat, olng = coord_map.get(branch_id, (None, None))
                            if olat is not None and olng is not None:
                                origin_lat, origin_lng = olat, olng
                        candidates = await asyncio.to_thread(_search_addresses_osm, delivery_addr)
                        if candidates:
                            dlat, dlng = float(candidates[0]["lat"]), float(candidates[0]["lng"])
                            if _is_within_delivery_corridor(dlat, dlng):
                                dist_m: float | None = None
                                try:
                                    osrm_url = (
                                        f"https://router.project-osrm.org/route/v1/driving/"
                                        f"{origin_lng:.6f},{origin_lat:.6f};{dlng:.6f},{dlat:.6f}?overview=false"
                                    )
                                    osrm_res = await asyncio.to_thread(_http_get_json, osrm_url, 6.0)
                                    routes = osrm_res.get("routes") if isinstance(osrm_res, dict) else None
                                    if routes and isinstance(routes[0], dict) and routes[0].get("distance") is not None:
                                        dist_m = max(0.0, float(routes[0]["distance"]))
                                except Exception:
                                    dist_m = None
                                if dist_m is None:
                                    dist_m = round(_haversine_meters(origin_lat, origin_lng, dlat, dlng) * 1.25, 1)
                                computed_shipping = (
                                    Decimal(str(dist_m)) / Decimal("1000") * SHIPPING_RATE_PER_KM
                                ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                    except Exception:
                        logger.warning("Could not compute server-side shipping fee for custom cake request")
        record_data["fulfillmentFee"] = computed_shipping
        record_data["preferredPaymentMethod"] = payment_method
        is_for_someone_else = bool(data.get("isForSomeoneElse", False))
        record_data["isForSomeoneElse"] = is_for_someone_else
        for opt_field in ("requestedTime", "deliveryAddress", "giftMessage"):
            v = data.get(opt_field)
            if isinstance(v, str) and v.strip():
                record_data[opt_field] = v.strip()
        if is_for_someone_else:
            for opt_field in ("recipientName", "recipientContact", "recipientAddress"):
                v = data.get(opt_field)
                if isinstance(v, str) and v.strip():
                    record_data[opt_field] = v.strip()
        if "tierDimensions" in record_data:
            raw_td = record_data.get("tierDimensions")
            record_data["tierDimensions"] = raw_td if raw_td is not None else None
        record_data["requestNumber"] = secrets.token_urlsafe(18)
        is_customer_requester = bool(identity and identity.get("role") == "customer")
        active_promos = (
            await client.promotion.find_many(where={"isActive": True})
            if is_customer_requester
            else []
        )
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            cake_request = await transaction.customcakerequest.create(data=_prepare_model_data(
                "customcakerequest",
                record_data,
                creating=True,
            ))
            for image in reference_images:
                await transaction.customcakereferenceimage.create(data={
                    "requestId": cake_request.id,
                    "storageKey": f"custom-cake-reference/{cake_request.id}/{secrets.token_urlsafe(18)}",
                    "fileName": image["fileName"],
                    "contentType": image["contentType"],
                    "imageData": image["imageData"],
                })
            order = None
            if is_customer_requester:
                base_for_promo = record_data["selectionBasePrice"]
                subtotal = base_for_promo
                now_utc = datetime.now(timezone.utc)
                discount_amount = _compute_best_promo_discount(
                    active_promos,
                    base_for_promo,
                    [str(data.get("occasion") or "").strip(), "Custom Cake", "Custom Cakes"],
                    now_utc,
                ) if base_for_promo > 0 else Decimal("0.00")
                estimated_base = max(
                    Decimal("0.00"),
                    (base_for_promo - discount_amount).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
                )
                deposit_required = (
                    (estimated_base * Decimal("0.50")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                    if estimated_base > 0
                    else Decimal("0.00")
                )
                total = max(
                    Decimal("0.00"),
                    (estimated_base + record_data["fulfillmentFee"]).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    ),
                )
                order_data = {
                    "orderNumber": f"W-{secrets.token_hex(3).upper()}",
                    "referenceNumber": cake_request.requestNumber,
                    "orderType": "custom-cake",
                    "customerId": identity["id"],
                    "branchId": branch_id,
                    "status": "pending",
                    "productionStatus": "Pending",
                    "deliveryDate": requested_date,
                    "deliveryTime": record_data.get("requestedTime"),
                    "deliveryAddress": record_data.get("deliveryAddress"),
                    "isPickup": "pickup" in str(data["fulfillmentMethod"]).lower(),
                    "isForSomeoneElse": is_for_someone_else,
                    "recipientName": record_data.get("recipientName"),
                    "recipientPhone": record_data.get("recipientContact"),
                    "recipientAddress": record_data.get("recipientAddress"),
                    "giftMessage": record_data.get("giftMessage"),
                    "subtotal": subtotal,
                    "discountAmount": discount_amount,
                    "totalAmount": total,
                    "paymentStatus": "unpaid",
                    "paymentMethod": payment_method,
                    "specialInstructions": data.get("notes"),
                    "retouches": {
                        "estimatedBase": str(estimated_base),
                        "deliveryFee": str(record_data["fulfillmentFee"]),
                        "depositRequired": str(deposit_required),
                        "depositPaid": "0.00",
                    },
                    "channel": "web",
                }
                order = await transaction.order.create(data=_prepare_model_data(
                    "order",
                    order_data,
                    creating=True,
                ))
                await transaction.orderitem.create(data=_prepare_model_data(
                    "orderitem",
                    {
                        "orderId": order.id,
                        "customCakeRequestId": cake_request.id,
                        "quantity": 1,
                        "pricePerUnit": subtotal,
                        "subtotal": subtotal,
                        "customizations": json.dumps({
                            "requestNumber": cake_request.requestNumber,
                            "occasion": cake_request.occasion,
                            "size": cake_request.size,
                            "layers": cake_request.layers,
                            "tiers": cake_request.tiers,
                            "flavor": cake_request.flavor,
                            "frosting": cake_request.baseFrosting,
                            "theme": cake_request.theme,
                            "outerFinish": cake_request.outerFinish,
                        }),
                    },
                    creating=True,
                ))
                await transaction.customer.update(
                    where={"id": identity["id"]},
                    data={
                        "orderCount": {"increment": 1},
                        "totalSpent": {"increment": total},
                        "lastOrderDate": datetime.now(timezone.utc),
                    },
                )
                await _create_admin_notification(
                    transaction,
                    branch_id=branch_id,
                    category="Custom Cake",
                    priority="high",
                    title=f"New Custom Cake Request {cake_request.requestNumber}",
                    message=f"{cake_request.contactName} requested a custom {cake_request.occasion} cake" + (f" (est. ₱{total:,.2f})." if total > 0 else " (price to be confirmed)."),
                )
            return cake_request, order

    try:
        cake_request, order = _db(create_request)
        return jsonify({"item": _serialize(cake_request), "order": _serialize(order) if order else None}), 201
    except ValueError as error:
        return _json_error(str(error), 400)
    except Exception:
        logger.exception("Could not create public custom cake request")
        return _json_error("Could not submit cake request; verify its details", 400)


@api.patch("/customer/profile")
@_authenticated({"customer"})
def update_customer_profile():
    data = request.get_json(silent=True)
    editable = {"name", "phone", "address", "city", "postalCode", "preferredContactMethod", "specialRequests", "preferences"}
    if not isinstance(data, dict) or set(data) - editable:
        return _json_error("A valid profile object is required", 400)
    identity = _current_identity()

    async def update_profile(client: Prisma):
        prepared_data = _prepare_model_data(
            "customer",
            data,
            creating=False,
        )
        return await client.customer.update(
            where={"id": identity["id"]},
            data=prepared_data,
        )

    try:
        customer = _db(update_profile)
    except Exception:
        logger.exception("Could not update customer profile")
        return _json_error("Could not update customer profile", 400)
    result = _serialize(customer)
    _strip_customer_secrets(result)
    return jsonify({"profile": result})


def _extract_login_location(data: dict[str, Any]) -> dict[str, Any]:
    client_ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()
    raw_loc = data.get("location") if isinstance(data.get("location"), dict) else {}
    lat = raw_loc.get("latitude")
    lng = raw_loc.get("longitude")
    acc = raw_loc.get("accuracy")
    parsed_lat = None
    parsed_lng = None
    try:
        if lat is not None and lng is not None:
            f_lat = float(lat)
            f_lng = float(lng)
            if -90.0 <= f_lat <= 90.0 and -180.0 <= f_lng <= 180.0 and math.isfinite(f_lat) and math.isfinite(f_lng):
                parsed_lat = round(f_lat, 6)
                parsed_lng = round(f_lng, 6)
    except (TypeError, ValueError):
        pass
    location_text = (
        f"{parsed_lat:.5f}, {parsed_lng:.5f}"
        if parsed_lat is not None and parsed_lng is not None
        else (f"IP: {client_ip}" if client_ip else "Location unavailable")
    )
    return {
        "latitude": parsed_lat,
        "longitude": parsed_lng,
        "accuracy": int(round(float(acc))) if isinstance(acc, (int, float)) and math.isfinite(float(acc)) else None,
        "ipAddress": client_ip,
        "location": location_text,
    }


async def _get_all_branch_admin_trusted_device_counts(client: Prisma) -> dict[int, int]:
    rows = await client.query_raw(
        'SELECT "adminId", COUNT(*)::INTEGER AS cnt '
        'FROM "TrustedDevice" WHERE "adminId" IS NOT NULL GROUP BY "adminId"'
    )
    return {
        int(r["adminId"]): int(r.get("cnt") or 0)
        for r in (rows or [])
        if r.get("adminId") is not None
    }


@api.route("/admin/branch-admins/<int:admin_id>/trusted-devices", methods=["GET", "POST"])
def manage_branch_admin_trusted_devices(admin_id: int):
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error

    if request.method == "GET":
        current_cookie = request.cookies.get("angeliz_branch_trusted_device", "").strip()
        current_hash = hashlib.sha256(current_cookie.encode("utf-8")).hexdigest() if current_cookie else ""
        try:
            _get_system_settings_row()
            async def load_devices(client: Prisma):
                admin_acc = await client.admin.find_unique(where={"id": admin_id})
                if admin_acc is None:
                    return None
                return await client.query_raw(
                    'SELECT "id", "deviceTokenHash", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt" '
                    'FROM "TrustedDevice" WHERE "adminId" = $1 ORDER BY "lastUsedAt" DESC',
                    int(admin_id),
                )
            rows = _db(load_devices)
        except Exception:
            logger.exception("Could not load trusted devices for branch admin %s", admin_id)
            return _json_error("Could not load trusted devices", 500)
        if rows is None:
            return _json_error("Branch admin account not found", 404)
        serialized = []
        for row in _serialize(rows):
            token_hash = row.pop("deviceTokenHash", "")
            row["isCurrent"] = bool(current_hash and token_hash and hmac.compare_digest(token_hash, current_hash))
            serialized.append(row)
        return jsonify({"items": serialized})

    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    ua = (request.user_agent.string or "Unknown browser")[:250]
    device_name = _parse_device_name(ua)
    client_ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()
    existing_cookie = request.cookies.get("angeliz_branch_trusted_device", "").strip()
    try:
        _get_system_settings_row()
        async def check_admin_and_existing(client: Prisma):
            admin_acc = await client.admin.find_unique(where={"id": admin_id})
            if admin_acc is None:
                return None, None
            if existing_cookie:
                existing_hash = hashlib.sha256(existing_cookie.encode("utf-8")).hexdigest()
                found = await client.query_raw(
                    'SELECT "id", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt" '
                    'FROM "TrustedDevice" WHERE "adminId" = $1 AND "deviceTokenHash" = $2 LIMIT 1',
                    int(admin_id),
                    existing_hash,
                )
                if found:
                    return admin_acc, found[0]
            return admin_acc, None
        admin_acc, found = _db(check_admin_and_existing)
        if admin_acc is None:
            return _json_error("Branch admin account not found", 404)
        if found:
            item = _serialize(found)
            item["isCurrent"] = True
            return jsonify({"item": item, "alreadyTrusted": True})

        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        async def create_device(client: Prisma):
            rows = await client.query_raw(
                'INSERT INTO "TrustedDevice" ("adminId", "deviceTokenHash", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt") '
                'VALUES ($1, $2, $3, $4, $5, NOW(), NOW()) '
                'RETURNING "id", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt"',
                int(admin_id),
                token_hash,
                device_name[:120],
                ua,
                client_ip,
            )
            return rows[0] if rows else None
        created = _db(create_device)
    except Exception:
        logger.exception("Could not register trusted device for branch admin %s", admin_id)
        return _json_error("Could not trust this device", 500)
    item = _serialize(created) if created else {"deviceName": device_name}
    item["isCurrent"] = True
    resp = jsonify({"item": item})
    resp.set_cookie(
        "angeliz_branch_trusted_device",
        raw_token,
        max_age=90 * 24 * 3600,
        path="/",
        httponly=True,
        samesite="Lax",
        secure=os.getenv("APP_ENV", "").strip().lower() == "production",
    )
    return resp, 201


@api.delete("/admin/branch-admins/<int:admin_id>/trusted-devices/<int:device_id>")
def delete_branch_admin_trusted_device(admin_id: int, device_id: int):
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    try:
        _get_system_settings_row()
        async def remove_device(client: Prisma):
            await client.execute_raw(
                'DELETE FROM "TrustedDevice" WHERE "id" = $1 AND "adminId" = $2',
                int(device_id),
                int(admin_id),
            )
        _db(remove_device)
    except Exception:
        logger.exception("Could not delete trusted device %s for branch admin %s", device_id, admin_id)
        return _json_error("Could not remove trusted device", 500)
    return jsonify({"deleted": True})


@api.route("/admin/branch-admins", methods=["GET", "POST"])
def manage_branch_admins():
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error

    if request.method == "GET":
        _get_system_settings_row()
        async def load_admins(client: Prisma):
            accounts, branches, staff_members, device_counts = await asyncio.gather(
                client.admin.find_many(order={"id": "asc"}),
                client.branch.find_many(),
                client.staffmember.find_many(),
                _get_all_branch_admin_trusted_device_counts(client),
            )
            branch_map = {b.id: b for b in branches}
            staff_by_email = {
                (s.email or "").strip().lower(): s
                for s in staff_members
                if s.email
            }
            items = []
            for account in accounts:
                email = (account.email or "").strip().lower()
                staff = staff_by_email.get(email)
                branch = branch_map.get(account.assignedBranchId)
                items.append({
                    "id": account.id,
                    "email": account.email,
                    "name": staff.name if staff else account.email,
                    "phone": staff.phone if staff else "",
                    "role": staff.role if staff else "Branch Manager",
                    "branchId": account.assignedBranchId,
                    "branchName": branch.name if branch else "Assigned Branch",
                    "status": "Active" if account.isActive else "Inactive",
                    "mustChangePassword": account.mustChangePassword,
                    "lastLogin": account.lastLogin,
                    "trustedDeviceCount": device_counts.get(account.id, 0),
                })
            return items

        try:
            items = _db(load_admins)
        except Exception:
            logger.exception("Could not load branch admin accounts")
            return _json_error("Could not load branch admin accounts", 500)
        return jsonify({"items": _serialize(items)})

    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    first_name = str(data.get("firstName") or "").strip()
    last_name = str(data.get("lastName") or "").strip()
    email = str(data.get("email") or "").strip().lower()
    previous_email = str(data.get("previousEmail") or "").strip().lower()
    phone = str(data.get("phone") or "").strip()
    role_title = str(data.get("role") or "Branch Manager").strip() or "Branch Manager"
    branch_ref = data.get("branchId") or data.get("branchName")
    status_value = str(data.get("status") or "Active").strip()
    password = data.get("password")

    if not first_name or not last_name or not email or (not previous_email and not phone):
        return _json_error("First name, last name, email, and contact number are required", 400)
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return _json_error("A valid email address is required", 400)
    password_str = password.strip() if isinstance(password, str) else ""
    if password_str and not 12 <= len(password_str) <= 128:
        return _json_error("Temporary password must be between 12 and 128 characters", 400)

    full_name = f"{first_name} {last_name}".strip()
    is_active = status_value.lower() == "active"

    async def save_branch_admin(client: Prisma):
        async with client.tx(max_wait=10_000, timeout=30_000) as transaction:
            branch = None
            parsed_branch_id = None
            if isinstance(branch_ref, int):
                parsed_branch_id = branch_ref
            elif isinstance(branch_ref, str) and branch_ref.strip().isdigit():
                parsed_branch_id = int(branch_ref.strip())
            if parsed_branch_id is not None:
                branch = await transaction.branch.find_unique(where={"id": parsed_branch_id})
            elif isinstance(branch_ref, str) and branch_ref.strip():
                branches = await transaction.branch.find_many()
                target = branch_ref.strip().lower()
                branch = next(
                    (b for b in branches if b.name.lower() == target or target in b.name.lower()),
                    None,
                )
            if branch is None:
                raise ValueError("Selected branch was not found")

            if (
                await transaction.customer.find_unique(where={"email": email}) is not None
                or await transaction.superadmin.find_unique(where={"email": email}) is not None
            ):
                raise AdminAccountConflict("This email is already used by another account role")

            lookup_email = previous_email if (previous_email and previous_email != email) else email
            if previous_email and previous_email != email:
                if await transaction.admin.find_unique(where={"email": email}) is not None:
                    raise AdminAccountConflict("Another branch admin account already uses this email")

            existing_staff = await transaction.staffmember.find_first(where={"email": lookup_email})
            if existing_staff is None and lookup_email != email:
                existing_staff = await transaction.staffmember.find_first(where={"email": email})
            if existing_staff is None:
                staff_id = f"STAFF-{secrets.token_hex(4).upper()}"
                await transaction.staffmember.create(data={
                    "id": staff_id,
                    "branchId": branch.id,
                    "name": full_name,
                    "role": role_title,
                    "phone": phone,
                    "email": email,
                    "status": "Active" if is_active else "Inactive",
                })
            else:
                await transaction.staffmember.update(
                    where={"id": existing_staff.id},
                    data={
                        "branchId": branch.id,
                        "name": full_name,
                        "role": role_title,
                        "phone": phone or existing_staff.phone or "",
                        "email": email,
                        "status": "Active" if is_active else "Inactive",
                    },
                )

            existing_admin = await transaction.admin.find_unique(where={"email": lookup_email})
            if existing_admin is None and lookup_email != email:
                existing_admin = await transaction.admin.find_unique(where={"email": email})
            if existing_admin is None and not password_str:
                raise ValueError("Temporary password must be between 12 and 128 characters")
            admin_payload = {
                "email": email,
                "permissions": [
                    "manage_orders",
                    "manage_inventory",
                    "view_customers",
                    "view_reports",
                ],
                "assignedBranchId": branch.id,
                "isActive": is_active,
                "mustChangePassword": True if (existing_admin is None or password_str) else bool(existing_admin.mustChangePassword),
            }
            if password_str:
                admin_payload["password"] = generate_password_hash(password_str)
            if existing_admin is None:
                account = await transaction.admin.create(data=admin_payload)
                action = "branch_admin_created"
            else:
                account = await transaction.admin.update(
                    where={"id": existing_admin.id},
                    data=admin_payload,
                )
                action = "branch_admin_updated"

            await _write_audit_log(
                transaction,
                identity,
                action,
                "Admin",
                account.id,
                branch.id,
                {"email": email, "branchName": branch.name, "role": role_title, "isActive": is_active},
            )
            return {
                "id": account.id,
                "email": account.email,
                "name": full_name,
                "phone": phone,
                "role": role_title,
                "branchId": branch.id,
                "branchName": branch.name,
                "status": "Active" if account.isActive else "Inactive",
                "mustChangePassword": account.mustChangePassword,
            }

    try:
        item = _db(save_branch_admin)
    except AdminAccountConflict as exc:
        return _json_error(str(exc), 409)
    except ValueError as exc:
        return _json_error(str(exc), 400)
    except Exception:
        logger.exception("Could not save branch admin account")
        return _json_error("Could not save branch admin account", 500)
    return jsonify({"item": _serialize(item)}), 201


_ALLOWED_TIMEZONES = {
    "Asia/Manila",
    "UTC",
    "Asia/Singapore",
    "Asia/Tokyo",
    "America/Los_Angeles",
    "America/New_York",
    "Europe/London",
}
_ALLOWED_MFA_ROLES = {"super_admin", "admin", "customer"}

DEFAULT_MAIN_BRANCH_NAME = "Angeliz Cakes Main Branch"
DEFAULT_MAIN_PICKUP_ADDRESS = (
    "Brgy.18 Cabangan West Casa Erin Building Ground Flr. "
    "Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay"
)
DEFAULT_MAIN_CONTACT_PHONE = "0917-187-8820"
DEFAULT_MAIN_CONTACT_EMAIL = "maeguiriba@gmail.com"
DEFAULT_MAIN_OPERATING_HOURS = "8am-8pm (Mon-Sat) 8am-6pm (Sun)"


def _default_system_settings() -> dict[str, Any]:
    return {
        "businessName": "Angeliz Cakes",
        "currency": "PHP (₱)",
        "timezone": "Asia/Manila",
        "mainBranchName": DEFAULT_MAIN_BRANCH_NAME,
        "pickupAddress": DEFAULT_MAIN_PICKUP_ADDRESS,
        "contactPhone": DEFAULT_MAIN_CONTACT_PHONE,
        "contactEmail": DEFAULT_MAIN_CONTACT_EMAIL,
        "operatingHours": DEFAULT_MAIN_OPERATING_HOURS,
        "mfaRoles": [],
    }


def _get_system_settings_row() -> dict[str, Any]:
    async def fetch_settings(client: Prisma):
        global _SYSTEM_SETTINGS_TABLES_ENSURED
        if not _SYSTEM_SETTINGS_TABLES_ENSURED:
            await client.execute_raw(
                'CREATE TABLE IF NOT EXISTS "SystemSetting" ('
                '"id" INTEGER PRIMARY KEY DEFAULT 1, '
                '"businessName" TEXT NOT NULL DEFAULT \'Angeliz Cakes\', '
                '"currency" TEXT NOT NULL DEFAULT \'PHP (₱)\', '
                '"timezone" TEXT NOT NULL DEFAULT \'Asia/Manila\', '
                '"mainBranchName" TEXT NOT NULL DEFAULT \'Angeliz Cakes Main Branch\', '
                '"pickupAddress" TEXT NOT NULL DEFAULT \'Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay\', '
                '"contactPhone" TEXT NOT NULL DEFAULT \'0917-187-8820\', '
                '"contactEmail" TEXT NOT NULL DEFAULT \'maeguiriba@gmail.com\', '
                '"operatingHours" TEXT NOT NULL DEFAULT \'8am-8pm (Mon-Sat) 8am-6pm (Sun)\', '
                '"mfaRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], '
                '"updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()'
                ')'
            )
            await client.execute_raw(
                'ALTER TABLE "SystemSetting" ADD COLUMN IF NOT EXISTS "mainBranchName" TEXT NOT NULL DEFAULT \'Angeliz Cakes Main Branch\''
            )
            await client.execute_raw(
                'ALTER TABLE "SystemSetting" ADD COLUMN IF NOT EXISTS "pickupAddress" TEXT NOT NULL DEFAULT \'Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay\''
            )
            await client.execute_raw(
                'ALTER TABLE "SystemSetting" ADD COLUMN IF NOT EXISTS "contactPhone" TEXT NOT NULL DEFAULT \'0917-187-8820\''
            )
            await client.execute_raw(
                'ALTER TABLE "SystemSetting" ADD COLUMN IF NOT EXISTS "contactEmail" TEXT NOT NULL DEFAULT \'maeguiriba@gmail.com\''
            )
            await client.execute_raw(
                'ALTER TABLE "SystemSetting" ADD COLUMN IF NOT EXISTS "operatingHours" TEXT NOT NULL DEFAULT \'8am-8pm (Mon-Sat) 8am-6pm (Sun)\''
            )
            await client.execute_raw(
                'CREATE TABLE IF NOT EXISTS "TrustedDevice" ('
                '"id" SERIAL PRIMARY KEY, '
                '"superAdminId" INTEGER, '
                '"adminId" INTEGER, '
                '"deviceTokenHash" TEXT NOT NULL UNIQUE, '
                '"deviceName" TEXT NOT NULL, '
                '"userAgent" TEXT, '
                '"ipAddress" TEXT, '
                '"lastUsedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), '
                '"createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()'
                ')'
            )
            await client.execute_raw(
                'ALTER TABLE "TrustedDevice" ALTER COLUMN "superAdminId" DROP NOT NULL'
            )
            await client.execute_raw(
                'ALTER TABLE "TrustedDevice" ADD COLUMN IF NOT EXISTS "adminId" INTEGER'
            )
            await client.execute_raw(
                'CREATE INDEX IF NOT EXISTS "TrustedDevice_adminId_idx" ON "TrustedDevice" ("adminId")'
            )
            _SYSTEM_SETTINGS_TABLES_ENSURED = True
        rows = await client.query_raw(
            'SELECT "businessName", "currency", "timezone", "mainBranchName", '
            '"pickupAddress", "contactPhone", "contactEmail", "operatingHours", "mfaRoles" '
            'FROM "SystemSetting" WHERE "id" = 1 LIMIT 1'
        )
        if not rows:
            return _default_system_settings()
        row = rows[0]
        return {
            "businessName": row.get("businessName") or "Angeliz Cakes",
            "currency": "PHP (₱)",
            "timezone": row.get("timezone") or "Asia/Manila",
            "mainBranchName": row.get("mainBranchName") or DEFAULT_MAIN_BRANCH_NAME,
            "pickupAddress": row.get("pickupAddress") or DEFAULT_MAIN_PICKUP_ADDRESS,
            "contactPhone": row.get("contactPhone") or DEFAULT_MAIN_CONTACT_PHONE,
            "contactEmail": row.get("contactEmail") or DEFAULT_MAIN_CONTACT_EMAIL,
            "operatingHours": row.get("operatingHours") or DEFAULT_MAIN_OPERATING_HOURS,
            "mfaRoles": list(row.get("mfaRoles") or []),
        }

    return _db(fetch_settings)


@api.get("/system-settings")
def get_public_system_settings():
    try:
        settings = _get_system_settings_row()
    except Exception:
        logger.exception("Could not load system settings")
        return _json_error("Could not load system settings", 500)
    identity = _current_identity()
    is_admin_caller = bool(identity and identity.get("role") in {"super_admin", "admin"})
    if not is_admin_caller:
        settings = {k: v for k, v in settings.items() if k != "mfaRoles"}
    return jsonify({"settings": settings})


@api.patch("/admin/system-settings")
def update_admin_system_settings():
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    current = _get_system_settings_row()
    business_name = str(data.get("businessName", current["businessName"]) or "").strip() or "Angeliz Cakes"
    currency = "PHP (₱)"
    timezone_val = str(data.get("timezone", current["timezone"]) or "").strip()
    if timezone_val not in _ALLOWED_TIMEZONES:
        return _json_error("Unsupported timezone selection", 400)

    main_branch_name = (
        str(data.get("mainBranchName", current["mainBranchName"]) or "").strip()
        or DEFAULT_MAIN_BRANCH_NAME
    )[:140]
    pickup_address = (
        str(data.get("pickupAddress", current["pickupAddress"]) or "").strip()
        or DEFAULT_MAIN_PICKUP_ADDRESS
    )[:300]
    contact_phone = (
        str(data.get("contactPhone", current["contactPhone"]) or "").strip()
        or DEFAULT_MAIN_CONTACT_PHONE
    )[:60]
    contact_email = (
        str(data.get("contactEmail", current["contactEmail"]) or "").strip()
        or DEFAULT_MAIN_CONTACT_EMAIL
    )[:140]
    if "@" not in contact_email or "." not in contact_email.split("@")[-1]:
        return _json_error("Please enter a valid contact email address", 400)
    operating_hours = (
        str(data.get("operatingHours", current["operatingHours"]) or "").strip()
        or DEFAULT_MAIN_OPERATING_HOURS
    )[:140]

    raw_mfa = data.get("mfaRoles", current["mfaRoles"])
    if not isinstance(raw_mfa, list) or any(r not in _ALLOWED_MFA_ROLES for r in raw_mfa):
        return _json_error("Invalid MFA role selection", 400)
    mfa_roles = sorted(set(raw_mfa))

    async def save_settings(client: Prisma):
        await client.execute_raw(
            'INSERT INTO "SystemSetting" '
            '("id", "businessName", "currency", "timezone", "mainBranchName", "pickupAddress", "contactPhone", "contactEmail", "operatingHours", "mfaRoles", "updatedAt") '
            'VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9::text[], NOW()) '
            'ON CONFLICT ("id") DO UPDATE SET '
            '"businessName" = EXCLUDED."businessName", '
            '"currency" = EXCLUDED."currency", '
            '"timezone" = EXCLUDED."timezone", '
            '"mainBranchName" = EXCLUDED."mainBranchName", '
            '"pickupAddress" = EXCLUDED."pickupAddress", '
            '"contactPhone" = EXCLUDED."contactPhone", '
            '"contactEmail" = EXCLUDED."contactEmail", '
            '"operatingHours" = EXCLUDED."operatingHours", '
            '"mfaRoles" = EXCLUDED."mfaRoles", '
            '"updatedAt" = NOW()',
            business_name[:120],
            currency,
            timezone_val,
            main_branch_name,
            pickup_address,
            contact_phone,
            contact_email,
            operating_hours,
            mfa_roles,
        )
        await _write_audit_log(
            client,
            identity,
            "system_settings_updated",
            "SystemSetting",
            "1",
            None,
            {
                "businessName": business_name[:120],
                "currency": currency,
                "timezone": timezone_val,
                "mainBranchName": main_branch_name,
                "pickupAddress": pickup_address,
                "contactPhone": contact_phone,
                "contactEmail": contact_email,
                "operatingHours": operating_hours,
                "mfaRoles": mfa_roles,
            },
        )

    try:
        _db(save_settings)
    except Exception:
        logger.exception("Could not save system settings")
        return _json_error("Could not save system settings", 500)
    _CATALOG_CACHE.clear()
    return jsonify({
        "settings": {
            "businessName": business_name[:120],
            "currency": currency,
            "timezone": timezone_val,
            "mainBranchName": main_branch_name,
            "pickupAddress": pickup_address,
            "contactPhone": contact_phone,
            "contactEmail": contact_email,
            "operatingHours": operating_hours,
            "mfaRoles": mfa_roles,
        }
    })


_MFA_CHALLENGE_TABLE_ENSURED = False


async def _ensure_mfa_challenge_table(client: Prisma) -> None:
    global _MFA_CHALLENGE_TABLE_ENSURED
    if _MFA_CHALLENGE_TABLE_ENSURED:
        return
    await client.execute_raw(
        'CREATE TABLE IF NOT EXISTS "MfaChallenge" ('
        '"tokenHash" TEXT PRIMARY KEY, '
        '"identityJson" TEXT NOT NULL, '
        '"codeHash" TEXT NOT NULL, '
        '"attempts" INTEGER NOT NULL DEFAULT 0, '
        '"trustDevice" BOOLEAN NOT NULL DEFAULT FALSE, '
        '"markEmailVerified" BOOLEAN NOT NULL DEFAULT FALSE, '
        '"loginLocationJson" TEXT, '
        '"expiresAt" TIMESTAMPTZ NOT NULL, '
        '"createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()'
        ')'
    )
    await client.execute_raw(
        'CREATE INDEX IF NOT EXISTS "MfaChallenge_expiresAt_idx" ON "MfaChallenge" ("expiresAt")'
    )
    _MFA_CHALLENGE_TABLE_ENSURED = True


def _create_mfa_challenge(
    *,
    identity: dict[str, Any],
    code: str,
    trust_device: bool = False,
    mark_email_verified: bool = False,
    login_location: dict[str, Any] | None = None,
) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    code_hash = generate_password_hash(code)
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)
    identity_json = json.dumps(identity)
    loc_json = json.dumps(login_location) if isinstance(login_location, dict) else None

    async def insert_challenge(client: Prisma):
        await _ensure_mfa_challenge_table(client)
        await client.execute_raw('DELETE FROM "MfaChallenge" WHERE "expiresAt" < NOW()')
        await client.execute_raw(
            'INSERT INTO "MfaChallenge" '
            '("tokenHash", "identityJson", "codeHash", "attempts", "trustDevice", "markEmailVerified", "loginLocationJson", "expiresAt") '
            'VALUES ($1, $2, $3, 0, $4, $5, $6, $7)',
            token_hash,
            identity_json,
            code_hash,
            bool(trust_device),
            bool(mark_email_verified),
            loc_json,
            expires_at,
        )

    _db(insert_challenge)
    return raw_token


def _delete_mfa_challenge(raw_token: str | None) -> None:
    if not isinstance(raw_token, str) or not raw_token.strip():
        return
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    try:
        async def drop(client: Prisma):
            await _ensure_mfa_challenge_table(client)
            await client.execute_raw('DELETE FROM "MfaChallenge" WHERE "tokenHash" = $1', token_hash)
        _db(drop)
    except Exception:
        logger.debug("Could not delete expired/cancelled MFA challenge", exc_info=True)


@api.post("/auth/mfa/verify")
def verify_mfa_login():
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    pending = session.get("pending_mfa")
    raw_token = pending.get("token") if isinstance(pending, dict) else None
    if not isinstance(raw_token, str) or not raw_token.strip():
        return _json_error("No pending verification challenge. Please sign in again.", 400)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    code = str(data.get("code") or "").strip()
    if not code:
        return _json_error("Verification code is required", 400)

    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

    async def load_challenge(client: Prisma):
        await _ensure_mfa_challenge_table(client)
        rows = await client.query_raw(
            'SELECT "tokenHash", "identityJson", "codeHash", "attempts", "trustDevice", '
            '"markEmailVerified", "loginLocationJson", "expiresAt" '
            'FROM "MfaChallenge" WHERE "tokenHash" = $1 LIMIT 1',
            token_hash,
        )
        return rows[0] if rows else None

    try:
        challenge = _db(load_challenge)
    except Exception:
        logger.exception("Could not read MFA verification challenge")
        return _json_error("Verification service is temporarily unavailable. Please try again.", 503)

    if not challenge:
        session.pop("pending_mfa", None)
        return _json_error("Verification challenge expired. Please sign in again.", 400)

    try:
        identity = json.loads(challenge["identityJson"])
    except Exception:
        session.pop("pending_mfa", None)
        _delete_mfa_challenge(raw_token)
        return _json_error("Verification challenge is invalid. Please sign in again.", 400)

    mfa_email = str((identity or {}).get("email") or "").strip().lower()
    rate_limit_error = _check_auth_rate_limit(f"mfa:{mfa_email}")
    if rate_limit_error is not None:
        return rate_limit_error

    raw_exp = challenge.get("expiresAt")
    try:
        expires_at = raw_exp if isinstance(raw_exp, datetime) else datetime.fromisoformat(str(raw_exp).replace("Z", "+00:00"))
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
    except Exception:
        session.pop("pending_mfa", None)
        _delete_mfa_challenge(raw_token)
        return _json_error("Verification challenge expired. Please sign in again.", 400)

    if datetime.now(timezone.utc) > expires_at:
        session.pop("pending_mfa", None)
        _delete_mfa_challenge(raw_token)
        return _json_error("Verification code expired. Please sign in again.", 400)

    if not check_password_hash(challenge["codeHash"], code):
        _record_auth_failure(f"mfa:{mfa_email}")
        async def bump_attempt(client: Prisma):
            rows = await client.query_raw(
                'UPDATE "MfaChallenge" SET "attempts" = "attempts" + 1 '
                'WHERE "tokenHash" = $1 RETURNING "attempts"',
                token_hash,
            )
            attempts_now = int(rows[0]["attempts"]) if rows else 5
            if attempts_now >= 5:
                await client.execute_raw('DELETE FROM "MfaChallenge" WHERE "tokenHash" = $1', token_hash)
            return attempts_now
        try:
            attempts = _db(bump_attempt)
        except Exception:
            attempts = 5
        if attempts >= 5:
            session.pop("pending_mfa", None)
            return _json_error("Too many invalid verification attempts. Please sign in again.", 401)
        return _json_error("Invalid verification code", 401)

    async def consume_challenge(client: Prisma):
        rows = await client.query_raw(
            'DELETE FROM "MfaChallenge" WHERE "tokenHash" = $1 RETURNING "tokenHash"',
            token_hash,
        )
        return bool(rows)

    try:
        consumed = _db(consume_challenge)
    except Exception:
        logger.exception("Could not consume MFA verification challenge")
        return _json_error("Verification service is temporarily unavailable. Please try again.", 503)

    if not consumed:
        session.pop("pending_mfa", None)
        return _json_error("Verification challenge already used or expired. Please sign in again.", 400)

    _clear_auth_failures(f"mfa:{mfa_email}")

    trust_device = bool(challenge.get("trustDevice"))
    mark_email_verified = bool(challenge.get("markEmailVerified"))
    parsed_loc = None
    if challenge.get("loginLocationJson"):
        try:
            parsed_loc = json.loads(challenge["loginLocationJson"])
        except Exception:
            parsed_loc = None
    mfa_login_loc = parsed_loc if isinstance(parsed_loc, dict) else _extract_login_location({})
    session.pop("pending_mfa", None)

    if mark_email_verified and identity.get("role") == "customer":
        try:
            async def mark_verified(client: Prisma):
                await client.customer.update(
                    where={"id": identity["id"]},
                    data={"emailVerified": True},
                )
            _db(mark_verified)
        except Exception:
            logger.exception("Could not mark customer %s emailVerified after signup MFA", identity.get("id"))

    raw_device_token = None
    trusted_cookie_name = None
    if trust_device and identity.get("role") in {"super_admin", "admin"}:
        is_super = identity.get("role") == "super_admin"
        trusted_cookie_name = "angeliz_trusted_device" if is_super else "angeliz_branch_trusted_device"
        owner_col = '"superAdminId"' if is_super else '"adminId"'
        raw_device_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_device_token.encode("utf-8")).hexdigest()
        ua = (request.user_agent.string or "Unknown browser")[:250]
        device_name = _parse_device_name(ua)
        client_ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()
        try:
            _get_system_settings_row()
            async def save_trusted_device(client: Prisma):
                await client.execute_raw(
                    f'INSERT INTO "TrustedDevice" ({owner_col}, "deviceTokenHash", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt") '
                    'VALUES ($1, $2, $3, $4, $5, NOW(), NOW())',
                    identity["id"],
                    token_hash,
                    device_name[:120],
                    ua,
                    client_ip,
                )
            _db(save_trusted_device)
        except Exception:
            logger.exception("Could not save trusted device")
            raw_device_token = None
            trusted_cookie_name = None

    try:
        async def log_mfa_login(client: Prisma):
            await _write_audit_log(
                client,
                identity,
                "login_success",
                "Session",
                str(identity.get("id", "0")),
                identity.get("branchId"),
                {
                    "accountName": identity.get("name") or identity.get("email", ""),
                    "email": identity.get("email", ""),
                    "role": identity.get("role", ""),
                    "result": "Successful (MFA)",
                    "device": (request.user_agent.string or "Unknown device")[:200],
                    "location": mfa_login_loc.get("location") or "",
                    "latitude": mfa_login_loc.get("latitude"),
                    "longitude": mfa_login_loc.get("longitude"),
                    "ipAddress": mfa_login_loc.get("ipAddress") or "",
                },
            )
        _db(log_mfa_login)
    except Exception:
        logger.exception("Could not log MFA login audit")

    response = _login_result(identity)
    if raw_device_token and trusted_cookie_name:
        resp_obj = response[0] if isinstance(response, tuple) else response
        resp_obj.set_cookie(
            trusted_cookie_name,
            raw_device_token,
            max_age=90 * 24 * 3600,
            path="/",
            httponly=True,
            samesite="Lax",
            secure=os.getenv("APP_ENV", "").strip().lower() == "production",
        )
    return response


def _parse_device_name(ua_string: str) -> str:
    ua = ua_string or ""
    ua_l = ua.lower()
    if "edg/" in ua_l or "edge/" in ua_l:
        browser = "Edge"
    elif "opr/" in ua_l or "opera" in ua_l:
        browser = "Opera"
    elif "firefox/" in ua_l:
        browser = "Firefox"
    elif "chrome/" in ua_l or "crios/" in ua_l:
        browser = "Chrome"
    elif "safari/" in ua_l:
        browser = "Safari"
    else:
        browser = "Browser"

    if "iphone" in ua_l:
        platform = "iPhone"
    elif "ipad" in ua_l:
        platform = "iPad"
    elif "android" in ua_l:
        platform = "Android"
    elif "windows" in ua_l:
        platform = "Windows"
    elif "mac os" in ua_l or "macintosh" in ua_l:
        platform = "macOS"
    elif "linux" in ua_l:
        platform = "Linux"
    else:
        platform = "Device"
    return f"{browser} on {platform}"


@api.get("/admin/trusted-devices")
def list_trusted_devices():
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    current_cookie = request.cookies.get("angeliz_trusted_device", "").strip()
    current_hash = hashlib.sha256(current_cookie.encode("utf-8")).hexdigest() if current_cookie else ""
    try:
        _get_system_settings_row()
        async def load_devices(client: Prisma):
            return await client.query_raw(
                'SELECT "id", "deviceTokenHash", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt" '
                'FROM "TrustedDevice" WHERE "superAdminId" = $1 ORDER BY "lastUsedAt" DESC',
                identity["id"],
            )
        rows = _db(load_devices)
    except Exception:
        logger.exception("Could not load trusted devices")
        return _json_error("Could not load trusted devices", 500)
    serialized = []
    for row in _serialize(rows):
        token_hash = row.pop("deviceTokenHash", "")
        row["isCurrent"] = bool(current_hash and token_hash and hmac.compare_digest(token_hash, current_hash))
        serialized.append(row)
    return jsonify({"items": serialized})


@api.post("/admin/trusted-devices")
def register_trusted_device():
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    ua = (request.user_agent.string or "Unknown browser")[:250]
    device_name = _parse_device_name(ua)
    client_ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()
    existing_cookie = request.cookies.get("angeliz_trusted_device", "").strip()
    try:
        _get_system_settings_row()
        if existing_cookie:
            existing_hash = hashlib.sha256(existing_cookie.encode("utf-8")).hexdigest()
            async def find_existing(client: Prisma):
                return await client.query_raw(
                    'SELECT "id", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt" '
                    'FROM "TrustedDevice" WHERE "superAdminId" = $1 AND "deviceTokenHash" = $2 LIMIT 1',
                    identity["id"],
                    existing_hash,
                )
            found = _db(find_existing)
            if found:
                item = _serialize(found[0])
                item["isCurrent"] = True
                return jsonify({"item": item, "alreadyTrusted": True})

        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        async def create_device(client: Prisma):
            rows = await client.query_raw(
                'INSERT INTO "TrustedDevice" ("superAdminId", "deviceTokenHash", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt") '
                'VALUES ($1, $2, $3, $4, $5, NOW(), NOW()) '
                'RETURNING "id", "deviceName", "userAgent", "ipAddress", "lastUsedAt", "createdAt"',
                identity["id"],
                token_hash,
                device_name[:120],
                ua,
                client_ip,
            )
            return rows[0] if rows else None
        created = _db(create_device)
    except Exception:
        logger.exception("Could not register trusted device")
        return _json_error("Could not trust this device", 500)
    item = _serialize(created) if created else {"deviceName": device_name}
    item["isCurrent"] = True
    resp = jsonify({"item": item})
    resp.set_cookie(
        "angeliz_trusted_device",
        raw_token,
        max_age=90 * 24 * 3600,
        path="/",
        httponly=True,
        samesite="Lax",
        secure=os.getenv("APP_ENV", "").strip().lower() == "production",
    )
    return resp, 201


@api.delete("/admin/trusted-devices/<int:device_id>")
def delete_trusted_device(device_id: int):
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    try:
        async def remove_device(client: Prisma):
            await client.execute_raw(
                'DELETE FROM "TrustedDevice" WHERE "id" = $1 AND "superAdminId" = $2',
                device_id,
                identity["id"],
            )
        _db(remove_device)
    except Exception:
        logger.exception("Could not delete trusted device")
        return _json_error("Could not remove trusted device", 500)
    return jsonify({"deleted": True})


@api.get("/admin/login-history")
def list_login_history():
    identity, permission_error = _require_super_admin()
    if permission_error:
        return permission_error
    try:
        async def load_history(client: Prisma):
            return await client.auditlog.find_many(
                where={"entity": "Session"},
                order={"createdAt": "desc"},
                take=150,
            )
        rows = _db(load_history)
    except Exception:
        logger.exception("Could not load login/logout history")
        return _json_error("Could not load login/logout history", 500)

    items = []
    for row in rows:
        details = {}
        if row.details:
            try:
                details = json.loads(row.details)
            except Exception:
                details = {}
        items.append({
            "id": row.id,
            "action": row.action,
            "account": details.get("accountName") or row.changedBy,
            "email": details.get("email") or row.changedBy,
            "role": details.get("actorRole") or details.get("role") or "",
            "device": details.get("device") or details.get("userAgent") or "Browser",
            "location": details.get("location") or (f"IP: {details['ipAddress']}" if details.get("ipAddress") else "—"),
            "latitude": details.get("latitude"),
            "longitude": details.get("longitude"),
            "ipAddress": details.get("ipAddress") or "",
            "result": details.get("result") or (
                "Logged Out" if row.action == "logout"
                else "Failed" if row.action == "login_failed"
                else "Successful"
            ),
            "createdAt": row.createdAt,
        })
    return jsonify({"items": _serialize(items)})


@api.get("/public/booked-dates")
def public_booked_dates():
    """Return counts of active upcoming scheduled orders & bookings per YYYY-MM-DD date."""
    global _BOOKED_DATES_CACHE
    now_mono = time.monotonic()
    if _BOOKED_DATES_CACHE is not None and (now_mono - _BOOKED_DATES_CACHE[0]) < 30.0:
        resp = jsonify({"bookedDates": _BOOKED_DATES_CACHE[1]})
        resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
        return resp

    async def load_dates(client: Prisma):
        order_rows, booking_rows = await asyncio.gather(
            client.query_raw(
                'SELECT TO_CHAR("deliveryDate" AT TIME ZONE \'UTC\', \'YYYY-MM-DD\') AS "dkey", COUNT(*)::int AS "cnt" '
                'FROM "Order" '
                'WHERE "deliveryDate" IS NOT NULL '
                'AND "deliveryDate" >= (CURRENT_DATE - INTERVAL \'1 day\') '
                'AND LOWER(COALESCE("status", \'\')) NOT IN (\'cancelled\', \'completed\') '
                'AND LOWER(COALESCE("productionStatus", \'\')) NOT IN (\'cancelled\', \'completed\') '
                'AND LOWER(COALESCE("channel", \'\')) <> \'pos\' '
                'AND LOWER(COALESCE("orderType", \'\')) NOT IN (\'pos\', \'walk-in\', \'walk_in\') '
                'GROUP BY 1'
            ),
            client.query_raw(
                'SELECT TO_CHAR("eventDate", \'YYYY-MM-DD\') AS "dkey", COUNT(*)::int AS "cnt" '
                'FROM "CateringBooking" '
                'WHERE "eventDate" IS NOT NULL '
                'AND "eventDate" >= (CURRENT_DATE - INTERVAL \'1 day\') '
                'AND LOWER(COALESCE("status", \'\')) NOT IN (\'cancelled\', \'completed\') '
                'AND LOWER(COALESCE("bookingStatus", \'\')) NOT IN (\'cancelled\', \'completed\') '
                'GROUP BY 1'
            ),
        )
        counts: dict[str, int] = {}
        for row in (*order_rows, *booking_rows):
            dkey = row.get("dkey")
            if dkey:
                counts[str(dkey)] = counts.get(str(dkey), 0) + int(row.get("cnt") or 0)
        return counts

    try:
        booked = _db(load_dates)
        _BOOKED_DATES_CACHE = (time.monotonic(), booked)
        resp = jsonify({"bookedDates": booked})
        resp.headers["Cache-Control"] = "public, max-age=30, stale-while-revalidate=60"
        return resp
    except Exception:
        logger.exception("Could not load booked dates")
        return jsonify({"bookedDates": {}})


@api.get("/admin/calendar-events")
def admin_calendar_events():
    """Return scheduled orders and bookings for the Admin header calendar modal."""
    permission_error = _authorize_resource(RESOURCES["orders"], write=False)
    if permission_error:
        return permission_error
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    branch_id = None if is_super_admin else identity.get("branchId")
    if not is_super_admin and branch_id is None:
        return _json_error("Branch assignment required", 403)

    async def load_events(client: Prisma):
        order_where: dict[str, Any] = {
            "deliveryDate": {"not": None},
            "NOT": {"status": {"in": ["cancelled"]}},
        }
        booking_where: dict[str, Any] = {
            "NOT": {"status": {"in": ["cancelled"]}},
        }
        if branch_id is not None:
            order_where["branchId"] = branch_id
            booking_where["branchId"] = branch_id

        orders, bookings = await asyncio.gather(
            client.order.find_many(
                where=order_where,
                include={"customer": True, "branch": True, "items": {"include": {"product": True, "customCakeRequest": True}}},
                order={"deliveryDate": "asc"},
            ),
            client.cateringbooking.find_many(
                where=booking_where,
                include={"branch": True},
                order={"eventDate": "asc"},
            ),
        )
        events: list[dict[str, Any]] = []
        for o in orders:
            if not o.deliveryDate:
                continue
            first_it = (o.items or [None])[0]
            title = (
                (first_it.product.name if first_it and first_it.product else None)
                or (f"Custom Cake ({first_it.customCakeRequest.occasion})" if first_it and first_it.customCakeRequest else None)
                or o.orderNumber
                or f"Order #{o.id}"
            )
            events.append({
                "id": o.id,
                "kind": "order",
                "number": o.orderNumber or f"ORD-{o.id}",
                "title": title,
                "customerName": (o.customer.name if o.customer else None) or "Customer",
                "date": o.deliveryDate.strftime("%Y-%m-%d"),
                "time": o.deliveryTime or "",
                "status": o.productionStatus or o.status or "Pending",
                "fulfillment": "Pickup" if o.isPickup else "Delivery",
                "total": str(o.totalAmount or 0),
                "branchName": (o.branch.name if o.branch else None) or "",
            })
        for b in bookings:
            if not b.eventDate:
                continue
            events.append({
                "id": b.id,
                "kind": "booking",
                "number": b.bookingNumber or b.id,
                "title": b.packageTitle or b.eventType or "Event Package",
                "customerName": b.clientName or "Customer",
                "date": b.eventDate.strftime("%Y-%m-%d"),
                "time": b.eventTime or "",
                "status": b.bookingStatus or b.status or "Pending",
                "fulfillment": b.fulfillmentMethod or "Booking",
                "total": str(b.confirmedPrice if b.confirmedPrice is not None else (b.total or 0)),
                "branchName": (b.branch.name if b.branch else None) or "",
            })
        return events

    try:
        items = _db(load_events)
        return jsonify({"events": items})
    except Exception:
        logger.exception("Could not load admin calendar events")
        return _json_error("Could not load calendar events", 500)


@api.get("/customer/messages")
@_authenticated({"customer"})
def list_customer_direct_messages():
    """List direct messaging threads between the logged-in customer and Owner / Branches."""
    identity = _current_identity()

    async def load_threads(client: Prisma):
        branches, convs = await asyncio.gather(
            client.branch.find_many(where={"isActive": True}, order={"id": "asc"}),
            client.conversation.find_many(
                where={
                    "channel": "direct",
                    "customerId": identity["id"],
                },
                include={
                    "branch": True,
                    "messages": {"order_by": {"sentAt": "asc"}},
                },
                order={"updatedAt": "desc"},
            ),
        )
        return branches, convs

    try:
        branches, convs = _db(load_threads)
        return jsonify({
            "branches": [{"id": b.id, "name": b.name} for b in branches],
            "conversations": _serialize(convs),
        })
    except Exception:
        logger.exception("Could not load customer direct messages")
        return _json_error("Could not load messages", 500)


@api.post("/customer/messages")
@_authenticated({"customer"})
def send_customer_direct_message():
    """Send a direct message from a logged-in customer to Owner (branchId=None) or a specific Branch."""
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    identity = _current_identity()
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)
    content = str(data.get("content") or data.get("message") or "").strip()
    if not content or len(content) > 2000:
        return _json_error("Message must be between 1 and 2000 characters", 400)

    raw_branch = data.get("branchId")
    target_branch_id: int | None = None
    if raw_branch not in (None, "", "owner", "0", 0):
        try:
            target_branch_id = int(raw_branch)
            if target_branch_id <= 0:
                target_branch_id = None
        except (TypeError, ValueError):
            return _json_error("Invalid branchId", 400)

    async def save_msg(client: Prisma):
        customer = await client.customer.find_unique(where={"id": identity["id"]})
        if customer is None:
            raise ValueError("Customer account not found")
        target_label = "Owner"
        if target_branch_id is not None:
            branch = await client.branch.find_unique(where={"id": target_branch_id})
            if branch is None or not branch.isActive:
                raise ValueError("Selected branch is unavailable")
            target_label = branch.name

        conv_id = f"cmsg-{customer.id}-{target_branch_id or 'owner'}"
        existing = await client.conversation.find_unique(where={"id": conv_id})
        if existing is None:
            await client.conversation.create(data={
                "id": conv_id,
                "customerId": customer.id,
                "branchId": target_branch_id,
                "contactName": customer.name or "Customer",
                "contact": customer.phone or "",
                "email": customer.email,
                "channel": "direct",
                "topic": f"Direct Message · {target_label}",
                "status": "open",
                "unreadCount": 1,
            })
        else:
            await client.conversation.update(
                where={"id": conv_id},
                data={"status": "open", "unreadCount": {"increment": 1}},
            )

        await client.conversationmessage.create(data={
            "conversationId": conv_id,
            "direction": "incoming",
            "content": content,
        })
        await _create_admin_notification(
            client,
            branch_id=target_branch_id,
            category="Message",
            priority="medium",
            title=f"Message from {customer.name or customer.email}",
            message=content[:240],
        )
        return await client.conversation.find_unique(
            where={"id": conv_id},
            include={"branch": True, "messages": {"order_by": {"sentAt": "asc"}}},
        )

    try:
        conv = _db(save_msg)
        return jsonify({"conversation": _serialize(conv)}), 201
    except ValueError as err:
        return _json_error(str(err), 400)
    except Exception:
        logger.exception("Could not send customer direct message")
        return _json_error("Could not send message", 500)


@api.get("/admin/stock-requests")
def list_stock_requests():
    """List branch stock requests for Owner Admin (all branches) or Branch Admin (own branch)."""
    permission_error = _authorize_resource(RESOURCES["inventory-lots"], write=False)
    if permission_error:
        return permission_error
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    branch_id = identity.get("branchId")
    if not is_super_admin and branch_id is None:
        return _json_error("Branch assignment required", 403)

    async def load_reqs(client: Prisma):
        rows = await client.notification.find_many(
            where={"id": {"startswith": "stock-req-"}},
            order={"createdAt": "desc"},
            take=200,
        )
        out = []
        for n in rows:
            d = n.details if isinstance(n.details, dict) else {}
            src_id = d.get("sourceBranchId")
            tgt_id = d.get("targetBranchId")
            if not is_super_admin:
                if branch_id is None:
                    continue
                if src_id != branch_id and tgt_id != branch_id and n.branchId != branch_id:
                    continue
            out.append({
                "id": n.id,
                "ref": d.get("ref") or "",
                "createdAt": n.createdAt,
                "title": n.title,
                "message": n.message,
                "isRead": n.isRead,
                "details": d,
                "status": d.get("status") or ("Reviewed" if n.isRead else "Pending"),
                "isOwnRequest": True if is_super_admin else (
                    (src_id == branch_id) if src_id is not None else (n.branchId == branch_id)
                ),
                "sourceBranchId": src_id,
                "sourceBranchName": d.get("sourceBranchName") or "Branch",
                "targetBranchId": tgt_id,
                "targetBranchName": d.get("targetBranchName") or "Owner / Main",
                "productId": d.get("productId"),
                "productName": d.get("productName") or n.title or "Product",
                "qty": d.get("qty") or 0,
                "approvedQty": d.get("approvedQty") if d.get("approvedQty") is not None else (d.get("qty") or 0),
                "receivedQty": d.get("receivedQty"),
                "missingQty": d.get("missingQty") if d.get("missingQty") is not None else (d.get("wasteQty") or 0),
                "missingReason": d.get("missingReason") or d.get("wasteReason") or "",
                "missingReasonLabel": d.get("missingReasonLabel") or d.get("wasteReasonLabel") or "",
                "wasteQty": d.get("missingQty") if d.get("missingQty") is not None else (d.get("wasteQty") or 0),
                "preferredDate": d.get("preferredDate") or "",
                "reason": d.get("reason") or "",
                "ownerNote": d.get("ownerNote") or "",
            })
        return out

    try:
        items = _db(load_reqs)
        return jsonify({"items": _serialize(items)})
    except Exception:
        logger.exception("Could not list stock requests")
        return _json_error("Could not load stock requests", 500)


@api.patch("/admin/stock-requests/<string:req_id>/decision")
def decide_stock_request(req_id: str):
    """Owner approves/rejects a stock request (notifies branch), or Branch marks an approved request Received (notifies owner)."""
    permission_error = _authorize_resource(RESOURCES["inventory-lots"], write=True)
    if permission_error:
        return permission_error
    csrf_error = _require_csrf()
    if csrf_error:
        return csrf_error
    if not req_id.startswith("stock-req-"):
        return _json_error("Invalid stock request ID", 400)
    identity = _current_identity()
    is_super_admin = identity["role"] == "super_admin"
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return _json_error("A JSON object is required", 400)

    next_status = str(data.get("status") or "").strip()
    owner_note = str(data.get("ownerNote") or "").strip()[:400]
    raw_approved_qty = data.get("approvedQty")
    approved_qty_override: int | None = None
    if raw_approved_qty is not None and raw_approved_qty != "":
        if isinstance(raw_approved_qty, bool):
            return _json_error("Maximum delivery quantity must be a whole number", 400)
        try:
            approved_qty_override = int(raw_approved_qty)
        except (TypeError, ValueError):
            return _json_error("Maximum delivery quantity must be a whole number", 400)
        if not 1 <= approved_qty_override <= 100000:
            return _json_error("Maximum delivery quantity must be between 1 and 100,000", 400)
    raw_received_qty = data.get("receivedQty")
    received_qty_val: int | None = None
    if raw_received_qty is not None and raw_received_qty != "":
        if isinstance(raw_received_qty, bool):
            return _json_error("Received quantity must be a whole number", 400)
        try:
            received_qty_val = int(raw_received_qty)
        except (TypeError, ValueError):
            return _json_error("Received quantity must be a whole number", 400)
        if not 0 <= received_qty_val <= 100000:
            return _json_error("Received quantity must be between 0 and 100,000", 400)
    if is_super_admin:
        if next_status not in {"Approved", "Rejected", "Received"}:
            return _json_error("Status must be Approved, Rejected, or Received", 400)
    else:
        if next_status != "Received":
            return _json_error("Branch administrators can only mark approved requests as Received", 403)

    async def apply_decision(client: Prisma):
        await _ensure_notification_role_read_columns(client)
        async with client.tx(max_wait=10_000, timeout=30_000) as tx:
            existing = await tx.notification.find_unique(where={"id": req_id})
            if existing is None:
                return None
            details = dict(existing.details) if isinstance(existing.details, dict) else {}
            src_branch_id = details.get("sourceBranchId") or existing.branchId
            if not is_super_admin and src_branch_id != identity.get("branchId"):
                raise PermissionError("You can only update stock requests submitted by your branch")
            current_status = str(details.get("status") or "Pending").strip()
            if next_status == "Received" and current_status != "Approved":
                raise ValueError("Only approved stock requests can be marked as Received")
            if next_status in {"Approved", "Rejected"} and current_status not in {"Pending", "Reviewed"}:
                raise ValueError("Only pending stock requests can be approved or rejected")

            details["status"] = next_status
            if is_super_admin:
                details["reviewedBy"] = identity.get("email") or "Owner"
                details["reviewedAt"] = datetime.now(timezone.utc).isoformat()
                if next_status == "Approved":
                    req_qty_int = int(details.get("qty") or 0)
                    details["approvedQty"] = approved_qty_override if approved_qty_override is not None else max(1, req_qty_int)
                elif next_status == "Received":
                    details["receivedBy"] = identity.get("email") or "Owner"
                    details["receivedAt"] = datetime.now(timezone.utc).isoformat()
                    approved_base_int = int(details.get("approvedQty") if details.get("approvedQty") is not None else (details.get("qty") or 0))
                    logged_rcv_int = received_qty_val if received_qty_val is not None else approved_base_int
                    details["receivedQty"] = logged_rcv_int
                    details["missingQty"] = max(0, approved_base_int - logged_rcv_int)
                    if details["missingQty"] > 0:
                        details["missingReason"] = "missing"
                        details["missingReasonLabel"] = "Missing"
                if owner_note:
                    details["ownerNote"] = owner_note
            else:
                details["receivedBy"] = identity.get("email") or "Branch Manager"
                details["receivedAt"] = datetime.now(timezone.utc).isoformat()
                approved_base_int = int(details.get("approvedQty") if details.get("approvedQty") is not None else (details.get("qty") or 0))
                logged_rcv_int = received_qty_val if received_qty_val is not None else approved_base_int
                details["receivedQty"] = logged_rcv_int
                details["missingQty"] = max(0, approved_base_int - logged_rcv_int)
                if details["missingQty"] > 0:
                    details["missingReason"] = "missing"
                    details["missingReasonLabel"] = "Missing"

            updated = await tx.notification.update(
                where={"id": req_id},
                data={"isRead": True, "details": Json(details)},
            )
            await tx.execute_raw(
                'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                True,
                True,
                str(updated.id),
            )

            product_name = str(details.get("productName") or "Product")
            qty = details.get("qty") or 0
            approved_qty_final = details.get("approvedQty") if details.get("approvedQty") is not None else qty
            src_name = str(details.get("sourceBranchName") or "Branch")

            if is_super_admin and next_status in {"Approved", "Rejected"} and src_branch_id:
                reply_id = f"stock-dec-{int(datetime.now().timestamp() * 1000)}-{secrets.token_hex(3)}"
                if next_status == "Approved":
                    reply_msg = f"Owner approved your stock request for {product_name} (max delivery: {approved_qty_final} units; requested: {qty})."
                else:
                    reply_msg = f"Owner rejected your request for {qty} units of {product_name}."
                if owner_note:
                    reply_msg += f" Note: {owner_note}"
                await tx.notification.create(data=_prepare_model_data(
                    "notification",
                    {
                        "id": reply_id,
                        "branchId": int(src_branch_id),
                        "category": "Inventory",
                        "categoryKey": "inventory",
                        "priority": "high" if next_status == "Approved" else "normal",
                        "iconType": "inventory",
                        "title": f"Stock Request {next_status}: {product_name} ({approved_qty_final if next_status == 'Approved' else qty} units)",
                        "message": reply_msg[:400],
                        "details": {"requestId": req_id, "status": next_status, "approvedQty": approved_qty_final, "ownerNote": owner_note},
                    },
                    creating=True,
                ))
                await tx.execute_raw(
                    'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                    True,
                    False,
                    reply_id,
                )
            elif not is_super_admin and next_status == "Received":
                ack_id = f"stock-rcv-{int(datetime.now().timestamp() * 1000)}-{secrets.token_hex(3)}"
                rcv_display = details.get("receivedQty") if details.get("receivedQty") is not None else approved_qty_final
                await tx.notification.create(data=_prepare_model_data(
                    "notification",
                    {
                        "id": ack_id,
                        "branchId": int(src_branch_id) if src_branch_id else None,
                        "category": "Inventory",
                        "categoryKey": "inventory",
                        "priority": "normal",
                        "iconType": "inventory",
                        "title": f"Stock Received ({src_name}): {product_name} ({rcv_display} units)",
                        "message": f"{src_name} logged receipt of {rcv_display} units of {product_name}.",
                        "details": {"requestId": req_id, "status": "Received", "receivedQty": rcv_display},
                    },
                    creating=True,
                ))
                await tx.execute_raw(
                    'UPDATE "Notification" SET "isReadByOwner" = $1, "isReadByBranch" = $2 WHERE "id" = $3',
                    False,
                    True,
                    ack_id,
                )

            await _write_audit_log(
                tx,
                identity,
                f"stock_request_{next_status.lower()}",
                "Notification",
                req_id,
                int(src_branch_id) if src_branch_id else None,
                {"status": next_status, "ownerNote": owner_note},
            )
            return updated

    try:
        updated = _db(apply_decision)
    except PermissionError as err:
        return _json_error(str(err), 403)
    except ValueError as err:
        return _json_error(str(err), 400)
    except Exception:
        logger.exception("Could not update stock request %s", req_id)
        return _json_error("Could not update stock request", 500)
    if updated is None:
        return _json_error("Stock request not found", 404)
    return jsonify({"item": _serialize(updated)})
