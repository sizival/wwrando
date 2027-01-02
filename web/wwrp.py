#!/usr/bin/env python3
"""Unencrypted, bounded WWR patch container support."""

import argparse
from io import BytesIO
import hashlib
import json
from pathlib import Path, PurePosixPath
import struct
import subprocess
import zlib

MAGIC = b"WWRP"
FORMAT_MAJOR = 1
FORMAT_MINOR = 0
FLAGS = 0
BASE_HEADER = struct.Struct(">4sBBHIIII32sB")
MAX_VERSION_LENGTH = 64
MAX_MANIFEST_SIZE = 32 * 1024 * 1024
MAX_ENTRY_COUNT = 20000
MAX_ENTRY_BUFFER = 64 * 1024 * 1024
MAX_PATCH_SIZE = 64 * 1024 * 1024
MAX_OUTPUT_SIZE = 1459978240
IO_CHUNK_SIZE = 8 * 1024 * 1024


class WWRPError(Exception):
  pass


def sha256_bytes(data):
  return hashlib.sha256(data).hexdigest()


def stream_bytes(data_stream):
  position = data_stream.tell()
  try:
    data_stream.seek(0)
    return data_stream.read()
  finally:
    data_stream.seek(position)


def align(value, alignment):
  return value + (alignment - value % alignment) % alignment


def validate_path(path):
  if not isinstance(path, str) or not path or len(path.encode("utf-8")) > 1024:
    raise WWRPError("Invalid manifest path")
  if "\\" in path or path.startswith("/"):
    raise WWRPError("Manifest paths must be relative POSIX paths")
  parts = PurePosixPath(path).parts
  if any(part in ["", ".", ".."] for part in parts):
    raise WWRPError("Manifest path contains traversal")


def is_sha256(value):
  if not isinstance(value, str) or len(value) != 64:
    return False
  return all(character in "0123456789abcdef" for character in value)


def hash_region(file, offset, size):
  digest = hashlib.sha256()
  file.seek(offset)
  remaining = size
  while remaining:
    block = file.read(min(IO_CHUNK_SIZE, remaining))
    if not block:
      raise WWRPError("Source ISO ended before a manifest region")
    digest.update(block)
    remaining -= len(block)
  return digest.hexdigest()


def read_region(file, offset, size):
  if size > MAX_ENTRY_BUFFER:
    raise WWRPError("Patch entry exceeds the 64 MiB buffer limit")
  file.seek(offset)
  data = file.read(size)
  if len(data) != size:
    raise WWRPError("Source ISO ended before a manifest region")
  return data


def write_temp(path, data):
  with path.open("wb") as output_file:
    output_file.write(data)


def run_vcdiff_encode(encoder_path, source, target, work_directory, entry_index):
  if len(source) > MAX_ENTRY_BUFFER or len(target) > MAX_ENTRY_BUFFER:
    raise WWRPError("VCDIFF input exceeds the per-entry buffer limit")
  source_path = work_directory / ("vcdiff-%05d-source.bin" % entry_index)
  target_path = work_directory / ("vcdiff-%05d-target.bin" % entry_index)
  delta_path = work_directory / ("vcdiff-%05d-delta.bin" % entry_index)
  write_temp(source_path, source)
  write_temp(target_path, target)
  result = subprocess.run(
    [str(encoder_path), "encode", str(source_path), str(target_path), str(delta_path)],
    capture_output=True,
    text=True,
    check=False,
  )
  if result.returncode != 0:
    raise WWRPError("VCDIFF encoder failed: %s" % result.stderr.strip())
  delta = delta_path.read_bytes()
  if len(delta) > MAX_ENTRY_BUFFER:
    raise WWRPError("VCDIFF output exceeds the per-entry buffer limit")
  for path in [source_path, target_path, delta_path]:
    path.unlink(missing_ok=True)
  return delta


def prepare_layout(gcm):
  """Mirror GCM's ISO layout so the patch can describe file offsets before export."""
  system_output = BytesIO()
  gcm.output_iso = system_output
  try:
    gcm.export_system_data_to_iso()
  finally:
    gcm.output_iso = None

  file_entries = [entry for entry in gcm.file_entries if not entry.is_dir]
  file_entries.sort(key=lambda entry: entry.file_data_offset)
  next_offset = align(system_output.tell(), 4)
  layout = []
  for entry in file_entries:
    if entry.file_path in gcm.changed_files:
      data = stream_bytes(gcm.changed_files[entry.file_path])
      size = len(data)
    else:
      data = None
      size = entry.file_size
    destination_offset = next_offset
    file_entry_offset = gcm.fst_offset + entry.file_index * 0xC
    system_output.seek(file_entry_offset + 4)
    system_output.write(struct.pack(">I", destination_offset))
    system_output.write(struct.pack(">I", size))
    layout.append({
      "entry": entry,
      "path": entry.file_path,
      "destination_offset": destination_offset,
      "destination_size": size,
      "data": data,
    })
    next_offset = align(destination_offset + size, 4)

  if not layout:
    raise WWRPError("GCM has no filesystem files")
  first_file_offset = layout[0]["destination_offset"]
  system_bytes = bytearray(system_output.getvalue())
  if len(system_bytes) > first_file_offset:
    raise WWRPError("System data overlaps the first filesystem file")
  system_bytes.extend(b"\0" * (first_file_offset - len(system_bytes)))
  return bytes(system_bytes), layout, align(next_offset, 2048)


class PatchBuilder:
  def __init__(
    self, source_iso_path, encoder_path, work_directory,
    vcdiff_total, progress_callback=None,
  ):
    self.source_iso_path = Path(source_iso_path)
    self.encoder_path = Path(encoder_path)
    self.work_directory = Path(work_directory)
    self.entries = []
    self.payloads = []
    self.payload_size = 0
    self.vcdiff_total = vcdiff_total
    self.vcdiff_completed = 0
    self.vcdiff_milestones = {
      max(1, (vcdiff_total + 2) // 3): "building_patch_one_third",
      max(1, (vcdiff_total * 2 + 2) // 3): "building_patch_two_thirds",
    }
    self.progress_callback = progress_callback

  def report_vcdiff_completed(self):
    self.vcdiff_completed += 1
    stage = self.vcdiff_milestones.get(self.vcdiff_completed)
    if stage is not None and self.progress_callback is not None:
      self.progress_callback(stage, self.vcdiff_completed, self.vcdiff_total)

  def add_payload(self, entry, payload):
    entry["payload_offset"] = self.payload_size
    entry["payload_length"] = len(payload)
    self.payloads.append(payload)
    self.payload_size += len(payload)
    if self.payload_size > MAX_PATCH_SIZE:
      raise WWRPError("Patch payload exceeds the format limit")

  def add_zero(self, destination_offset, size, index):
    if size <= 0:
      return
    self.entries.append({
      "operation": "zero",
      "path": "@padding/%05d" % index,
      "destination_offset": destination_offset,
      "destination_size": size,
      "codec": "none",
    })

  def add_copy(self, source_file, path, source_offset, destination_offset, size):
    self.entries.append({
      "operation": "copy",
      "path": path,
      "source_offset": source_offset,
      "source_size": size,
      "destination_offset": destination_offset,
      "destination_size": size,
      "destination_sha256": hash_region(source_file, source_offset, size),
      "codec": "none",
    })

  def add_delta(self, path, source_offset, source, destination_offset, target, chunk_index):
    entry = {
      "operation": "delta",
      "path": path,
      "chunk": chunk_index,
      "source_offset": source_offset,
      "source_size": len(source),
      "destination_offset": destination_offset,
      "destination_size": len(target),
      "destination_sha256": sha256_bytes(target),
      "codec": "vcdiff",
    }
    delta = run_vcdiff_encode(
      self.encoder_path, source, target, self.work_directory, len(self.entries)
    )
    self.add_payload(entry, delta)
    self.entries.append(entry)
    self.report_vcdiff_completed()

  def add_raw(self, path, destination_offset, target, chunk_index):
    compressed = zlib.compress(target, level=6)
    if len(compressed) < len(target):
      payload = compressed
      codec = "deflate"
    else:
      payload = target
      codec = "raw"
    entry = {
      "operation": "add",
      "path": path,
      "chunk": chunk_index,
      "destination_offset": destination_offset,
      "destination_size": len(target),
      "destination_sha256": sha256_bytes(target),
      "codec": codec,
    }
    self.add_payload(entry, payload)
    self.entries.append(entry)


def build_patch(
  gcm, commissioned_version, encoder_path, output_path, work_directory,
  progress_callback=None,
):
  version_bytes = commissioned_version.encode("ascii")
  if not version_bytes or len(version_bytes) > MAX_VERSION_LENGTH:
    raise WWRPError("Invalid commissioned version")
  encoder_path = Path(encoder_path)
  if not encoder_path.is_file():
    raise WWRPError("VCDIFF encoder is not a readable file")
  work_directory = Path(work_directory)
  work_directory.mkdir(parents=True, exist_ok=True)
  source_system_size = align(max(
    gcm.fst_offset + gcm.fst_size,
    max(
      entry.file_data_offset + entry.file_size
      for path, entry in gcm.files_by_path.items()
      if path.startswith("sys/") and entry.file_size is not None
    ),
  ), 4)
  system_target, layout, output_size = prepare_layout(gcm)
  vcdiff_total = 1 + sum(
    (item["destination_size"] + MAX_ENTRY_BUFFER - 1) // MAX_ENTRY_BUFFER
    for item in layout
    if item["data"] is not None
    and item["entry"].file_size is not None
    and item["entry"].file_data_offset < (1 << 32)
  )
  builder = PatchBuilder(
    gcm.iso_path, encoder_path, work_directory, vcdiff_total, progress_callback
  )

  with open(gcm.iso_path, "rb") as source_iso:
    source_system = read_region(source_iso, 0, source_system_size)
    builder.add_delta("sys/system-area", 0, source_system, 0, system_target, 0)
    expected_offset = len(system_target)
    padding_index = 0
    for item in layout:
      destination_offset = item["destination_offset"]
      if destination_offset < expected_offset:
        raise WWRPError("Overlapping GCM output layout")
      builder.add_zero(expected_offset, destination_offset - expected_offset, padding_index)
      padding_index += 1
      entry = item["entry"]
      path = item["path"]
      validate_path(path)
      size = item["destination_size"]
      if item["data"] is None:
        builder.add_copy(source_iso, path, entry.file_data_offset, destination_offset, size)
      elif entry.file_size is None or entry.file_data_offset >= (1 << 32):
        for chunk_index, chunk_offset in enumerate(range(0, size, MAX_ENTRY_BUFFER)):
          target = item["data"][chunk_offset:chunk_offset + MAX_ENTRY_BUFFER]
          builder.add_raw(path, destination_offset + chunk_offset, target, chunk_index)
      else:
        for chunk_index, chunk_offset in enumerate(range(0, size, MAX_ENTRY_BUFFER)):
          target = item["data"][chunk_offset:chunk_offset + MAX_ENTRY_BUFFER]
          source_size = max(0, min(MAX_ENTRY_BUFFER, entry.file_size - chunk_offset))
          source = read_region(source_iso, entry.file_data_offset + chunk_offset, source_size)
          builder.add_delta(
            path,
            entry.file_data_offset + chunk_offset,
            source,
            destination_offset + chunk_offset,
            target,
            chunk_index,
          )
      expected_offset = destination_offset + size
    builder.add_zero(expected_offset, output_size - expected_offset, padding_index)

  if len(builder.entries) > MAX_ENTRY_COUNT:
    raise WWRPError("Patch has too many entries")
  manifest = {
    "output_size": output_size,
    "entries": builder.entries,
  }
  manifest_bytes = json.dumps(
    manifest, ensure_ascii=True, sort_keys=True, separators=(",", ":")
  ).encode("ascii")
  if len(manifest_bytes) > MAX_MANIFEST_SIZE:
    raise WWRPError("Patch manifest exceeds the format limit")
  header_length = BASE_HEADER.size + len(version_bytes)
  manifest_offset = header_length
  header = BASE_HEADER.pack(
    MAGIC,
    FORMAT_MAJOR,
    FORMAT_MINOR,
    FLAGS,
    header_length,
    len(builder.entries),
    manifest_offset,
    len(manifest_bytes),
    hashlib.sha256(manifest_bytes).digest(),
    len(version_bytes),
  ) + version_bytes
  output_path = Path(output_path)
  with output_path.open("wb") as patch_file:
    patch_file.write(header)
    patch_file.write(manifest_bytes)
    for payload in builder.payloads:
      patch_file.write(payload)
  return inspect_patch(output_path)


def parse_patch(path):
  """Validate the header, manifest and byte ranges before applying any payloads."""
  path = Path(path)
  patch_size = path.stat().st_size
  if patch_size < BASE_HEADER.size or patch_size > MAX_PATCH_SIZE:
    raise WWRPError("Invalid patch file size")
  with path.open("rb") as patch_file:
    base = patch_file.read(BASE_HEADER.size)
    (
      magic, major, minor, flags, header_length, entry_count,
      manifest_offset, manifest_length, manifest_sha256, version_length,
    ) = BASE_HEADER.unpack(base)
    if magic != MAGIC or major != FORMAT_MAJOR or minor > FORMAT_MINOR or flags != FLAGS:
      raise WWRPError("Unsupported WWRP header")
    if version_length == 0 or version_length > MAX_VERSION_LENGTH:
      raise WWRPError("Invalid commissioned version length")
    if header_length != BASE_HEADER.size + version_length or manifest_offset != header_length:
      raise WWRPError("Invalid WWRP header lengths")
    if entry_count > MAX_ENTRY_COUNT or manifest_length > MAX_MANIFEST_SIZE:
      raise WWRPError("WWRP manifest limits exceeded")
    if manifest_offset + manifest_length > patch_size:
      raise WWRPError("WWRP manifest exceeds the patch file")
    version_bytes = patch_file.read(version_length)
    try:
      commissioned_version = version_bytes.decode("ascii")
    except UnicodeDecodeError as error:
      raise WWRPError("Invalid commissioned version") from error
    patch_file.seek(manifest_offset)
    manifest_bytes = patch_file.read(manifest_length)
    if hashlib.sha256(manifest_bytes).digest() != manifest_sha256:
      raise WWRPError("WWRP manifest checksum mismatch")
    try:
      manifest = json.loads(manifest_bytes)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
      raise WWRPError("Invalid WWRP manifest JSON") from error

  if not isinstance(manifest, dict):
    raise WWRPError("Invalid WWRP manifest root")
  entries = manifest.get("entries")
  output_size = manifest.get("output_size")
  if not isinstance(entries, list) or len(entries) != entry_count:
    raise WWRPError("WWRP entry count mismatch")
  if type(output_size) is not int or output_size <= 0 or output_size > MAX_OUTPUT_SIZE:
    raise WWRPError("Invalid WWRP output size")
  payload_base = manifest_offset + manifest_length
  expected_destination_offset = 0
  expected_payload_offset = 0
  seen_path_chunks = set()
  seen_path_case = {}
  for entry in entries:
    if not isinstance(entry, dict):
      raise WWRPError("Invalid WWRP entry")
    validate_path(entry.get("path"))
    operation = entry.get("operation")
    if operation not in ["zero", "copy", "delta", "add"]:
      raise WWRPError("Unsupported WWRP operation")
    path_key = entry["path"].lower()
    if path_key in seen_path_case and seen_path_case[path_key] != entry["path"]:
      raise WWRPError("Case-colliding WWRP paths")
    seen_path_case[path_key] = entry["path"]
    chunk = entry.get("chunk", 0)
    if type(chunk) is not int or chunk < 0:
      raise WWRPError("Invalid WWRP chunk index")
    destination_offset = entry.get("destination_offset")
    destination_size = entry.get("destination_size")
    if type(destination_offset) is not int or type(destination_size) is not int or destination_size <= 0:
      raise WWRPError("Invalid WWRP destination range")
    if destination_offset != expected_destination_offset:
      raise WWRPError("WWRP destination entries are not contiguous")
    expected_destination_offset += destination_size
    if expected_destination_offset > output_size:
      raise WWRPError("WWRP destination exceeds output size")
    chunk_key = (path_key, chunk)
    if chunk_key in seen_path_chunks:
      raise WWRPError("Duplicate WWRP path chunk")
    seen_path_chunks.add(chunk_key)
    if operation != "zero" and not is_sha256(entry.get("destination_sha256")):
      raise WWRPError("Invalid WWRP destination checksum")
    if operation in ["copy", "delta"]:
      source_offset = entry.get("source_offset")
      source_size = entry.get("source_size")
      if type(source_offset) is not int or type(source_size) is not int or source_offset < 0 or source_size < 0:
        raise WWRPError("Invalid WWRP source range")
      if operation == "copy" and source_size != destination_size:
        raise WWRPError("Invalid WWRP copy entry")
    if operation in ["delta", "add"]:
      payload_offset = entry.get("payload_offset")
      payload_length = entry.get("payload_length")
      if type(payload_offset) is not int or type(payload_length) is not int or payload_offset < 0 or payload_length < 0:
        raise WWRPError("Invalid WWRP payload range")
      if payload_offset != expected_payload_offset or payload_length == 0:
        raise WWRPError("WWRP payload entries are not contiguous")
      expected_payload_offset += payload_length
      if payload_base + payload_offset + payload_length > patch_size:
        raise WWRPError("WWRP payload exceeds patch file")
      if destination_size > MAX_ENTRY_BUFFER or payload_length > MAX_ENTRY_BUFFER:
        raise WWRPError("WWRP entry exceeds the per-entry buffer limit")
    codec = entry.get("codec")
    if (operation in ["zero", "copy"] and codec != "none") or (
      operation == "delta" and codec != "vcdiff"
    ) or (operation == "add" and codec not in ["deflate", "raw"]):
      raise WWRPError("Invalid WWRP codec")
    if operation == "delta" and source_size > MAX_ENTRY_BUFFER:
      raise WWRPError("WWRP entry exceeds the per-entry buffer limit")
  if expected_destination_offset != output_size:
    raise WWRPError("WWRP entries do not cover the output")
  if payload_base + expected_payload_offset != patch_size:
    raise WWRPError("WWRP payload length does not match the patch file")
  return {
    "path": path,
    "patch_size": patch_size,
    "commissioned_version": commissioned_version,
    "format_major": major,
    "format_minor": minor,
    "manifest": manifest,
    "payload_base": payload_base,
  }


def inspect_patch(path):
  parsed = parse_patch(path)
  codecs = sorted({entry.get("codec", "none") for entry in parsed["manifest"]["entries"]})
  return {
    "patch_size": parsed["patch_size"],
    "commissioned_version": parsed["commissioned_version"],
    "format_major": parsed["format_major"],
    "format_minor": parsed["format_minor"],
    "entry_count": len(parsed["manifest"]["entries"]),
    "output_size": parsed["manifest"]["output_size"],
    "codecs": codecs,
  }


def copy_region(source_file, output_file, source_offset, destination_offset, size, expected_hash):
  digest = hashlib.sha256()
  source_file.seek(source_offset)
  output_file.seek(destination_offset)
  remaining = size
  while remaining:
    block = source_file.read(min(IO_CHUNK_SIZE, remaining))
    if not block:
      raise WWRPError("Source ISO ended before a copy entry")
    output_file.write(block)
    digest.update(block)
    remaining -= len(block)
  if digest.hexdigest() != expected_hash:
    raise WWRPError("Destination checksum mismatch for copy entry")


def decode_deflate(payload, expected_size):
  decompressor = zlib.decompressobj()
  output = decompressor.decompress(payload, expected_size + 1)
  output += decompressor.flush()
  if decompressor.unconsumed_tail or decompressor.unused_data or len(output) != expected_size:
    raise WWRPError("Invalid bounded deflate payload")
  return output


def apply_patch(source_iso_path, patch_path, output_path, decoder_path, work_directory):
  parsed = parse_patch(patch_path)
  decoder_path = Path(decoder_path)
  if not decoder_path.is_file():
    raise WWRPError("VCDIFF decoder is not a readable file")
  work_directory = Path(work_directory)
  work_directory.mkdir(parents=True, exist_ok=True)
  output_path = Path(output_path)
  with open(source_iso_path, "rb") as source_file, open(patch_path, "rb") as patch_file, output_path.open("w+b") as output_file:
    output_file.truncate(parsed["manifest"]["output_size"])
    for index, entry in enumerate(parsed["manifest"]["entries"]):
      operation = entry["operation"]
      if operation == "zero":
        continue
      if operation == "copy":
        copy_region(
          source_file,
          output_file,
          entry["source_offset"],
          entry["destination_offset"],
          entry["destination_size"],
          entry["destination_sha256"],
        )
        continue

      patch_file.seek(parsed["payload_base"] + entry["payload_offset"])
      payload = patch_file.read(entry["payload_length"])
      if len(payload) != entry["payload_length"]:
        raise WWRPError("Patch payload ended before the expected length")
      if operation == "add":
        if entry["codec"] == "deflate":
          target = decode_deflate(payload, entry["destination_size"])
        elif entry["codec"] == "raw" and len(payload) == entry["destination_size"]:
          target = payload
        else:
          raise WWRPError("Invalid add codec")
      else:
        source = read_region(source_file, entry["source_offset"], entry["source_size"])
        source_path = work_directory / ("apply-%05d-source.bin" % index)
        delta_path = work_directory / ("apply-%05d-delta.bin" % index)
        target_path = work_directory / ("apply-%05d-target.bin" % index)
        write_temp(source_path, source)
        write_temp(delta_path, payload)
        result = subprocess.run(
          [
            str(decoder_path), "decode", str(source_path), str(delta_path), str(target_path),
            str(entry["destination_size"]),
          ],
          capture_output=True,
          text=True,
          check=False,
        )
        if result.returncode != 0:
          raise WWRPError("VCDIFF decoder failed: %s" % result.stderr.strip())
        target = target_path.read_bytes()
        for path in [source_path, delta_path, target_path]:
          path.unlink(missing_ok=True)
      if len(target) != entry["destination_size"] or sha256_bytes(target) != entry["destination_sha256"]:
        raise WWRPError("Destination checksum mismatch")
      output_file.seek(entry["destination_offset"])
      output_file.write(target)
  return inspect_patch(patch_path)


def main():
  parser = argparse.ArgumentParser(description="Inspect or reference-apply an unencrypted WWRP file.")
  subparsers = parser.add_subparsers(dest="operation", required=True)

  inspect_parser = subparsers.add_parser("inspect")
  inspect_parser.add_argument("patch", type=Path)

  apply_parser = subparsers.add_parser("apply")
  apply_parser.add_argument("source_iso", type=Path)
  apply_parser.add_argument("patch", type=Path)
  apply_parser.add_argument("output_iso", type=Path)
  apply_parser.add_argument("vcdiff_decoder", type=Path)
  apply_parser.add_argument("work_directory", type=Path)

  args = parser.parse_args()
  if args.operation == "inspect":
    result = inspect_patch(args.patch)
  else:
    result = apply_patch(
      args.source_iso,
      args.patch,
      args.output_iso,
      args.vcdiff_decoder,
      args.work_directory,
    )
  print(json.dumps(result, sort_keys=True))
  return 0


if __name__ == "__main__":
  raise SystemExit(main())
