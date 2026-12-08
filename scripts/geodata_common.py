#!/usr/bin/env python3
"""Shared, deterministic helpers for downloading and validating exercise geodata."""
import http.client
import json
import os
import re
import socket
import tempfile
import time
import unicodedata
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

USER_AGENT = "SlepaMapa-geodata-builder/1.2"
DEFAULT_RETRIES = 6
DEFAULT_TIMEOUT = 120
TRANSIENT_HTTP_CODES = {408, 425, 429, 500, 502, 503, 504}


def norm(value):
    """Normalize names for matching while ignoring diacritics and punctuation."""
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(char for char in value if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def request_json(url, params=None, retries=DEFAULT_RETRIES, timeout=DEFAULT_TIMEOUT):
    """Fetch one JSON page with bounded retries and transient-error backoff."""
    query = urlencode(params or {}, doseq=True)
    full_url = url + (("&" if "?" in url else "?") + query if query else "")
    request = Request(full_url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "application/geo+json, application/json",
    })
    for attempt in range(retries):
        try:
            with urlopen(request, timeout=timeout) as response:
                data = json.loads(response.read().decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object response")
            if data.get("error"):
                raise RuntimeError("Source API error: " + json.dumps(data["error"], ensure_ascii=False))
            return data
        except HTTPError as error:
            if error.code not in TRANSIENT_HTTP_CODES or attempt == retries - 1:
                raise RuntimeError(f"Download failed ({error.code}): {full_url}") from error
            delay = min(2 ** attempt, 20)
        except (URLError, TimeoutError, socket.timeout, ConnectionError,
                http.client.IncompleteRead, http.client.RemoteDisconnected,
                json.JSONDecodeError, OSError, ValueError) as error:
            if attempt == retries - 1:
                raise RuntimeError(f"Download failed after {retries} attempts: {full_url}: {error}") from error
            delay = min(2 ** attempt, 20)
        print(f"  Retry {attempt + 1}/{retries - 1} in {delay}s", flush=True)
        time.sleep(delay)
    raise RuntimeError("Unreachable retry state")


def atomic_write_text(path, content, encoding="utf-8"):
    """Write beside the destination, fsync, then atomically replace it."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(fd, "w", encoding=encoding, newline="\n") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    except Exception:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass
        raise


def atomic_write_json(path, value, *, indent=None):
    """Serialize UTF-8 JSON deterministically and replace the target atomically."""
    content = json.dumps(value, ensure_ascii=False, indent=indent,
                         separators=None if indent else (",", ":")) + "\n"
    atomic_write_text(path, content)


def refresh_required(paths, force_env="FORCE_GEODATA_REFRESH"):
    """Return true if refresh is forced or any expected local file is absent/empty."""
    if os.environ.get(force_env) == "1":
        return True
    return any(not Path(path).is_file() or Path(path).stat().st_size == 0 for path in paths)


def validate_feature_collection(path):
    """Validate a local GeoJSON FeatureCollection and reject empty/broken geometry."""
    path = Path(path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise RuntimeError(f"Cannot read valid GeoJSON {path}: {error}") from error
    if data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise RuntimeError(f"{path}: expected a GeoJSON FeatureCollection")
    if not data["features"]:
        raise RuntimeError(f"{path}: FeatureCollection is empty")
    for index, feature in enumerate(data["features"]):
        if feature.get("type") != "Feature" or not feature.get("geometry"):
            raise RuntimeError(f"{path}: feature {index} has no geometry")
    return data


def local_geodata_report(root):
    """Check every local GeoJSON source referenced by an exercise and its item coverage."""
    root = Path(root)
    exercise_root = root / "exercises"
    checked, errors = [], []
    for config_path in sorted(exercise_root.glob("*/*.json")):
        if config_path.name.startswith("_") or config_path.name == "index.json":
            continue
        try:
            config = json.loads(config_path.read_text(encoding="utf-8"))
            sources = config.get("dataSources") or ([config["dataSource"]] if config.get("dataSource") else [])
            local_sources = [source for source in sources if str(source.get("url", "")).startswith("/geodata/")]
            if not local_sources:
                continue
            covered_names, covered_codes = set(), set()
            file_start = len(checked)
            for source in local_sources:
                path = root / source["url"].lstrip("/")
                data = validate_feature_collection(path)
                name_fields = {field for field in ("name", source.get("nameField")) if field}
                code_fields = {field for field in (source.get("codeField"), source.get("idField")) if field}
                for feature in data["features"]:
                    props = feature.get("properties") or {}
                    covered_names.update(norm(props.get(field)) for field in name_fields if props.get(field) is not None)
                    covered_codes.update(norm(props.get(field)) for field in code_fields if props.get(field) is not None)
                checked.append({"exercise": config.get("id", config_path.stem),
                                "file": source["url"], "features": len(data["features"])})
            missing = []
            for item in config.get("items", []):
                aliases = [item.get("name", ""), *(item.get("aliases") or [])]
                name_match = any(norm(alias) in covered_names for alias in aliases if alias)
                code = norm(item.get("code"))
                code_match = bool(code and code in covered_codes)
                if not name_match and not code_match:
                    missing.append(item["name"])
            if missing:
                raise RuntimeError("missing exercise items (checked name/aliases and configured codes): " + ", ".join(missing))
            for record in checked[file_start:]:
                record["items_checked"] = len(config.get("items", []))
                record["items_covered"] = len(config.get("items", []))
        except Exception as error:
            errors.append(f"{config_path.relative_to(root)}: {error}")
    if errors:
        raise RuntimeError("\n".join(errors))
    return checked
