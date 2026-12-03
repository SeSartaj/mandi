"""Readable Licensing addresses built from semantic fields, never database metadata."""
import unicodedata

# Prefer the native spelling; keep one variant of each component.
_COMPONENTS = {
    "village": ("village_name", "village"),
    "neighborhood": ("neighborhood", "neighbourhood"),
    "street": ("street", "street_name"),
    "market": ("market", "market_name"),
    "landmark": ("land_mark", "landmark"),
    "floor": ("floor",),
    "house_number": ("house_number", "house number"),
    "description": ("not_precise_address", "exact_address", "description", "address"),
}


def address_text(value):
    if isinstance(value, dict):
        return next((text for key in ("name_fa", "name_ps", "name_en", "name") if (text := address_text(value.get(key)))), "")
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return ""
    return " ".join(str(value).split())


def address_components(value):
    if not isinstance(value, dict):
        return {"description": address_text(value)}
    result = {}
    for component, aliases in _COMPONENTS.items():
        keys = [key for alias in aliases for key in (alias + "_fa", alias + "_ps", alias, alias + "_en")]
        text = next((text for key in keys if (text := address_text(value.get(key)))), "")
        if text:
            result[component] = text
    return result


def deduplicate_address(value):
    """Clean legacy flattened text without guessing which address details to drop."""
    seen, parts = set(), []
    for part in address_text(value).split(" · "):
        part = part.strip()
        key = unicodedata.normalize("NFKC", part).casefold()
        if key and key not in seen:
            seen.add(key)
            parts.append(part)
    return " · ".join(parts)


def readable_address(value):
    if not isinstance(value, dict):
        return deduplicate_address(value)
    components = address_components(value)
    # The precise/free-text description is already a usable address. Repeating
    # its component translations afterwards makes it harder to read.
    if components.get("description"):
        return deduplicate_address(components["description"])
    return deduplicate_address(" · ".join(components[key] for key in _COMPONENTS if components.get(key)))
