"""Protect the ESYY Energy server credential for this Windows user."""
from __future__ import annotations

import ctypes
import os
import tempfile
from ctypes import wintypes
from pathlib import Path


class DataBlob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def credential_path() -> Path:
    return Path(os.environ["LOCALAPPDATA"]) / "EsyyEnergy" / "supabase.dpapi"


def transform(data: bytes, decrypt: bool) -> bytes:
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    kernel.LocalFree.restype = ctypes.c_void_p
    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    original = DataBlob(len(data), buffer)
    result = DataBlob()
    call = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    description_type = ctypes.c_void_p if decrypt else wintypes.LPCWSTR
    call.argtypes = [ctypes.POINTER(DataBlob), description_type, ctypes.c_void_p,
                     ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(DataBlob)]
    call.restype = wintypes.BOOL
    description = None if decrypt else "ESYY Energy Supabase"
    # UI forbidden. No machine-scope flag, so decryption requires the same Windows account.
    if not call(ctypes.byref(original), description, None, None, None, 1, ctypes.byref(result)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        kernel.LocalFree(result.data)


def save_key(key: str) -> None:
    save_protected(credential_path(), key.encode("utf-8"))


def save_protected(path: Path, data: bytes) -> None:
    payload = transform(data, decrypt=False)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(payload)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def read_key() -> str | None:
    data = read_protected(credential_path())
    return data.decode("utf-8") if data is not None else None


def read_protected(path: Path) -> bytes | None:
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return None
    return transform(data, decrypt=True)
