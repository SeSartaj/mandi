"""Readable labels for the registry values exported to ODK."""

import ast
import json


DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩"
ASCII_DIGITS = "01234567890123456789"

# Licensing uses numeric codes; Survey uses these corresponding names.
_PHARMACY_TYPES = (
    ("1", "hostel_pharmacy", "دواخانه شبانه‌روزی", "۲۴ ساعته درملتون"),
    ("2", "pharmacy", "دواخانه فارمسست", "د فارمسست درملتون"),
    ("3", "medical_store", "ادویه‌فروشی معاون فارمسست", "د فارمسست د معاون درملتون"),
    ("4", "governmental_pharmacy", "دواخانه دولتی", "دولتي درملتون"),
    ("5", "hospital_pharmacy", "دواخانه شفاخانه", "د روغتون درملتون"),
    ("6", "supermarket_medical_store", "ادویه‌فروشی فروشگاهی", "د پلورنځي درمل پلورنځی"),
    ("7", "traditional_remedies_store", "دواخانه سنتی", "سنتي درملتون"),
)
PHARMACY_TYPES = {
    key: (dari, pashto)
    for code, alias, dari, pashto in _PHARMACY_TYPES
    for key in (code, alias)
}
PHARMACY_GRADES = {
    "1": ("درجۀ اول", "لومړۍ درجه"),
    "2": ("درجۀ دوم", "دویمه درجه"),
    "3": ("درجۀ سوم", "درېیمه درجه"),
    "none": ("", ""),
}


def display_text(value):
    """Read registry names without exporting dictionary or list syntax."""
    if isinstance(value, str):
        value = value.strip()
        if not value.startswith(("{", "[")):
            return value
        if len(value) > 4096:
            return ""
        try:
            value = json.loads(value)
        except (ValueError, RecursionError):
            # Older projections stored the Python representation of these objects.
            try:
                value = ast.literal_eval(value)
            except (SyntaxError, ValueError, RecursionError):
                return ""
    if isinstance(value, dict):
        for key in ("name_fa", "name_ps", "name_local", "name", "label", "name_en", "value", "code"):
            if text := display_text(value.get(key)):
                return text
        return ""
    if isinstance(value, (list, tuple)):
        return "، ".join(dict.fromkeys(filter(None, map(display_text, value))))
    return str(value) if isinstance(value, (str, bool, int, float)) else ""


def pharmacy_type_label(value):
    text = display_text(value)
    key = text.translate(str.maketrans(DIGITS, ASCII_DIGITS)).casefold()
    if key in PHARMACY_TYPES:
        return PHARMACY_TYPES[key][0]
    if key and not (key.isdecimal() or key in {"none", "null"} or "_" in key):
        return text
    return ""


def classification_expression(ref, labels, *, pashto=False):
    """Build a portable ODK calculation for a translated display value."""
    uppercase = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    normalized = (
        f"translate(normalize-space({ref}), '{DIGITS}{uppercase}', "
        f"'{ASCII_DIGITS}{uppercase.lower()}')"
    )
    expression = ref
    for code, names in reversed(list(labels.items())):
        name = names[1] if pashto else names[0]
        expression = f"if({normalized} = '{code}', '{name}', {expression})"
    return expression
