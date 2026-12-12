"""Prepare a private writable container home from a verified offline recovery capture."""

import argparse
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backup import check_capture
from runtime import publish


PROVISION_SEPARATELY = frozenset({
    ".aws", ".cli-proxy-api", ".env", ".gnupg", ".npmrc", ".openclaw", ".ssh",
    "cli-proxy-api", "credentials", "extensions", "gateway-token", "identity",
    "node_modules", "proxy-auth", "secrets", "secret-store", "telegram-bot-token", "telegram-token",
})
PROVISION_PREFIXES = (
    ".env.", "auth.json", "auth-profiles.json", "cliproxyapi.", "credentials.json", "device-auth.json",
    "device.json", "exec-approvals.json", "models.json", "openclaw.json", "secrets.json",
)
PROVISION_SUFFIXES = (".env", ".key", ".pem", ".p12", ".pfx", ".token")
RUNTIME_LAYOUT = {"mcp", "node", "npm", "openclaw", "runtime", "tools"}
CAPTURED_RECEIPTS = "pantheon-receipts"
TRANSIENT_SQLITE = (".sqlite-shm", ".sqlite3-shm", ".db-shm")


def fail_walk(error: OSError) -> None:
    raise error


def check_paths(recovered: Path, home: Path) -> None:
    for path in (recovered, home):
        if (path.anchor != "/" or path == path.parent or
                {"..", ".openclaw", ".git"}.intersection(path.parts)):
            raise ValueError("use absolute offline paths outside live state and Git metadata")
    if home.is_relative_to(recovered) or recovered.is_relative_to(home):
        raise ValueError("the capture and new home must be separate, non-nested directories")
    for path in (recovered, home.parent):
        for directory in (*reversed(path.parents), path):
            if not stat.S_ISDIR(directory.lstat().st_mode):
                raise ValueError("the capture and home parent must be existing directories without symlinks")
    if os.path.lexists(home):
        raise ValueError("the home destination already exists")


def check_state_layout(state: Path) -> None:
    if not stat.S_ISDIR(state.lstat().st_mode):
        raise ValueError("the captured state must be a real directory")
    receipts = state / CAPTURED_RECEIPTS
    if os.path.lexists(receipts) and not stat.S_ISDIR(receipts.lstat().st_mode):
        raise ValueError("pantheon-receipts must be a real directory when present")
    for folder, dirs, files in state.walk(on_error=fail_walk):
        for name in dirs + files:
            name = name.lower()
            if (name in PROVISION_SEPARATELY or (folder == state and name in RUNTIME_LAYOUT) or
                    name.startswith(PROVISION_PREFIXES) or name.endswith(PROVISION_SUFFIXES)):
                raise ValueError("captured state contains an entry that must be provisioned separately")


def make_private_writable(state: Path) -> None:
    for folder, _, files in state.walk(on_error=fail_walk):
        folder.chmod(0o700)
        for name in files:
            file = folder / name
            file.chmod(0o600 | (file.stat().st_mode & stat.S_IXUSR))


def ignore_transient_sqlite(directory: str, names: list[str]) -> list[str]:
    folder = Path(directory)
    return [name for name in names if name.endswith(TRANSIENT_SQLITE) and
            stat.S_ISREG((folder / name).lstat().st_mode)]


def prepare(recovered: Path, home: Path) -> None:
    check_paths(recovered, home)
    check_state_layout(recovered / "state")
    check_capture(recovered)
    manifest = (recovered / "manifest.json").read_bytes()

    with tempfile.TemporaryDirectory(prefix=".pantheon-prepare-", dir=home.parent) as temp:
        root = Path(temp)
        copy = root / "capture"
        shutil.copytree(recovered, copy, symlinks=True, copy_function=shutil.copy,
                        ignore=ignore_transient_sqlite)
        check_state_layout(copy / "state")
        check_capture(copy)
        if (copy / "manifest.json").read_bytes() != manifest:
            raise ValueError("the copied manifest does not match the verified original")

        copy.chmod(0o700)
        state = copy / "state"
        make_private_writable(state)
        payload = root / "home"
        payload.mkdir(mode=0o700)
        for directory in (".local", ".local/state"):
            (payload / directory).mkdir(mode=0o700)
        receipts = state / CAPTURED_RECEIPTS
        helper_state = payload / ".local/state/pantheon"
        if receipts.is_dir():
            receipts.rename(helper_state)
        else:
            helper_state.mkdir(mode=0o700)
        state.rename(payload / ".openclaw")
        publish(payload, home)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recovered", type=Path, help="absolute path to the restored offline capture")
    parser.add_argument("home", type=Path, help="new absolute directory to use as PANTHEON_HOME")
    args = parser.parse_args()
    try:
        prepare(args.recovered, args.home)
    except (OSError, ValueError, RecursionError):
        parser.exit(1, "prepare: refused to prepare the container home; check paths, capture, and permissions\n")


if __name__ == "__main__":
    main()
