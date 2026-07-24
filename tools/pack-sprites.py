#!/usr/bin/env python3
"""Deterministically pack Trash Battle sprites into content-hashed atlas pages."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageSequence


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = REPOSITORY_ROOT / "tools" / "sprite-atlas.config.json"


@dataclass
class Frame:
    key: str
    source: str
    index: int
    duration_ms: int
    image: Image.Image
    x: int = 0
    y: int = 0
    page: int = 0


def load_config(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def discover_sources(source_dir: Path, config: dict) -> list[Path]:
    extensions = {extension.lower() for extension in config["includeExtensions"]}
    excluded = tuple(config["excludePatterns"])
    return sorted(
        (
            path
            for path in source_dir.rglob("*")
            if path.is_file()
            and path.suffix.lower() in extensions
            and not any(pattern in path.name for pattern in excluded)
        ),
        key=lambda path: path.relative_to(source_dir).as_posix(),
    )


def decode_frames(path: Path, source_dir: Path) -> list[Frame]:
    source = path.relative_to(source_dir).as_posix()
    decoded: list[Frame] = []
    with Image.open(path) as image:
        for index, source_frame in enumerate(ImageSequence.Iterator(image)):
            frame = source_frame.convert("RGBA")
            duration = int(source_frame.info.get("duration", image.info.get("duration", 0)))
            decoded.append(
                Frame(
                    key=f"{source}#{index}",
                    source=source,
                    index=index,
                    duration_ms=max(duration, 0),
                    image=frame.copy(),
                )
            )
    if not decoded:
        raise ValueError(f"No decodable frames in {source}")
    return decoded


def pack_frames(frames: list[Frame], max_size: int, padding: int) -> int:
    ordered = sorted(
        frames,
        key=lambda frame: (-frame.image.height, -frame.image.width, frame.key),
    )
    page = 0
    x = padding
    y = padding
    row_height = 0
    for frame in ordered:
        width, height = frame.image.size
        if width + padding * 2 > max_size or height + padding * 2 > max_size:
            raise ValueError(
                f"{frame.key} is {width}x{height}, larger than a {max_size}px atlas page"
            )
        if x + width + padding > max_size:
            x = padding
            y += row_height + padding
            row_height = 0
        if y + height + padding > max_size:
            page += 1
            x = padding
            y = padding
            row_height = 0
        frame.page = page
        frame.x = x
        frame.y = y
        x += width + padding
        row_height = max(row_height, height)
    return page + 1


def extrude_edges(page: Image.Image, frame: Frame) -> None:
    x, y = frame.x, frame.y
    width, height = frame.image.size
    page.paste(frame.image.crop((0, 0, width, 1)), (x, y - 1))
    page.paste(frame.image.crop((0, height - 1, width, height)), (x, y + height))
    page.paste(frame.image.crop((0, 0, 1, height)), (x - 1, y))
    page.paste(frame.image.crop((width - 1, 0, width, height)), (x + width, y))


def write_output(
    frames: list[Frame],
    output_dir: Path,
    max_size: int,
    page_count: int,
) -> dict:
    temporary_dir = output_dir.with_name(f"{output_dir.name}.tmp")
    shutil.rmtree(temporary_dir, ignore_errors=True)
    temporary_dir.mkdir(parents=True)
    page_files: list[str] = []
    page_dimensions: list[dict[str, int]] = []
    for page_index in range(page_count):
        page = Image.new("RGBA", (max_size, max_size), (0, 0, 0, 0))
        page_frames = [
            candidate for candidate in frames if candidate.page == page_index
        ]
        for frame in page_frames:
            page.paste(frame.image, (frame.x, frame.y), frame.image)
            extrude_edges(page, frame)
        used_width = max(
            frame.x + frame.image.width + 1 for frame in page_frames
        )
        used_height = max(
            frame.y + frame.image.height + 1 for frame in page_frames
        )
        page = page.crop((0, 0, used_width, used_height))
        raw_path = temporary_dir / f"page-{page_index}.png"
        page.save(raw_path, format="PNG", optimize=True, compress_level=9)
        digest = hashlib.sha256(raw_path.read_bytes()).hexdigest()[:16]
        hashed_name = f"atlas-{page_index}-{digest}.png"
        raw_path.rename(temporary_dir / hashed_name)
        page_files.append(hashed_name)
        page_dimensions.append({"width": used_width, "height": used_height})

    sprites: dict[str, dict] = {}
    for frame in sorted(frames, key=lambda candidate: candidate.key):
        width, height = frame.image.size
        sprite = sprites.setdefault(
            frame.source,
            {
                "width": width,
                "height": height,
                "frames": [],
            },
        )
        sprite["frames"].append(
            {
                "page": frame.page,
                "x": frame.x,
                "y": frame.y,
                "width": width,
                "height": height,
                "durationMs": frame.duration_ms,
            }
        )

    manifest = {
        "version": 1,
        "pageSize": max_size,
        "pages": page_files,
        "pageDimensions": page_dimensions,
        "sprites": sprites,
    }
    manifest_bytes = (
        json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")
    (temporary_dir / "manifest.json").write_bytes(manifest_bytes)
    shutil.rmtree(output_dir, ignore_errors=True)
    temporary_dir.rename(output_dir)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--check", action="store_true")
    arguments = parser.parse_args()
    config_path = arguments.config.resolve()
    config = load_config(config_path)
    source_dir = (REPOSITORY_ROOT / config["sourceDir"]).resolve()
    output_dir = (REPOSITORY_ROOT / config["outputDir"]).resolve()
    sources = discover_sources(source_dir, config)
    frames = [
        frame
        for source in sources
        for frame in decode_frames(source, source_dir)
    ]
    page_count = pack_frames(
        frames,
        int(config["maxPageSize"]),
        int(config["padding"]),
    )
    if arguments.check:
        print(
            f"Validated {len(sources)} sprites / {len(frames)} frames "
            f"for {page_count} atlas page(s)"
        )
        return
    manifest = write_output(
        frames,
        output_dir,
        int(config["maxPageSize"]),
        page_count,
    )
    print(
        f"Packed {len(sources)} sprites / {len(frames)} frames into "
        f"{len(manifest['pages'])} page(s): {config['outputDir']}/manifest.json"
    )


if __name__ == "__main__":
    main()
