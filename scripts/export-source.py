"""Create a portable source download without private data or deployment identity."""

import json
import sys
import zipfile
from pathlib import Path


def build_source_archive(destination: Path, project_root: Path | None = None) -> int:
    root = (project_root or Path(__file__).resolve().parents[1]).resolve()
    excluded = {
        "node_modules",
        ".git",
        "dist",
        ".next",
        ".vinext",
        ".wrangler",
        ".sites-runtime",
        ".agents",
        ".codex",
        "outputs",
        "work",
        "coverage",
        "out",
        "__pycache__",
    }
    excluded_suffixes = {
        ".zip",
        ".gz",
        ".sqlite",
        ".db",
        ".pem",
        ".key",
        ".p12",
        ".crt",
        ".log",
        ".tsbuildinfo",
        ".pyc",
    }
    allowed_roots = {
        "app",
        "components",
        "hooks",
        "lib",
        "db",
        "drizzle",
        "scripts",
        "public",
        "vendor",
        "worker",
        ".openai",
    }

    destination.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with zipfile.ZipFile(
        destination, "w", zipfile.ZIP_DEFLATED, compresslevel=9
    ) as archive:
        for file in sorted(root.rglob("*")):
            relative = file.relative_to(root)
            if (
                not file.is_file()
                or file.is_symlink()
                or any(part in excluded for part in relative.parts)
            ):
                continue
            resolved_file = file.resolve()
            if not resolved_file.is_relative_to(root):
                continue
            if len(relative.parts) > 1 and relative.parts[0] not in allowed_roots:
                continue
            if (
                file.suffix in excluded_suffixes
                or file.name.startswith((".env", ".dev.vars"))
                or file.name == "next-env.d.ts"
            ):
                continue
            if relative.parts[0] == ".openai":
                if str(relative) != ".openai/hosting.json":
                    continue
                content = json.dumps({"d1": "DB", "r2": None}, indent=2).encode()
            else:
                content = resolved_file.read_bytes()
            archive.writestr("Daily-Digest/" + relative.as_posix(), content)
            count += 1
    return count


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        sys.stderr.write("Usage: export-source.py <destination.zip>\n")
        return 2
    destination = Path(argv[1]).resolve()
    count = build_source_archive(destination)
    print(f"Exported {count} source files to {destination.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
