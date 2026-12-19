import test from "node:test";
import assert from "node:assert/strict";
import {
  ChunkCollector, DATA_PER_CHUNK, HEADER_SIZE, MAX_CHUNKS, chunkCount, parseEnvelope, reassemble, splitBlob,
} from "../../app/js/core/envelope.js";
import { ErrorCodes } from "../../app/js/core/errors.js";

function sampleBlob(length, seed = 0) {
  return Uint8Array.from({ length }, (_, i) => (i * 37 + seed * 101 + 13) & 0xff);
}

function envelopeOf(index, total, chunk) {
  const env = new Uint8Array(HEADER_SIZE + chunk.length);
  env[0] = index;
  env[1] = total;
  env[2] = (chunk.length >> 8) & 0xff;
  env[3] = chunk.length & 0xff;
  env.set(chunk, HEADER_SIZE);
  return env;
}

test("chunkCount and split sizes follow the 256-byte chunk rule", () => {
  assert.equal(DATA_PER_CHUNK, 256);
  assert.equal(HEADER_SIZE, 4);
  assert.equal(MAX_CHUNKS, 255);
  assert.equal(chunkCount(0), 1);
  assert.equal(chunkCount(1), 1);
  assert.equal(chunkCount(256), 1);
  assert.equal(chunkCount(257), 2);
  assert.equal(chunkCount(28 + 256), 2);
  assert.equal(chunkCount(512), 2);
  assert.equal(chunkCount(513), 3);

  // An empty payload still yields one envelope with a 0-length chunk.
  const empty = splitBlob(new Uint8Array(0));
  assert.equal(empty.length, 1);
  assert.deepEqual(empty[0], Uint8Array.of(0, 1, 0, 0));

  const blob = sampleBlob(600);
  const envelopes = splitBlob(blob);
  assert.equal(envelopes.length, 3);
  assert.equal(envelopes[0].length, HEADER_SIZE + 256);
  assert.equal(envelopes[1].length, HEADER_SIZE + 256);
  assert.equal(envelopes[2].length, HEADER_SIZE + 88);
  assert.deepEqual(Array.from(envelopes, (e) => [e[0], e[1]]), [[0, 3], [1, 3], [2, 3]]);
  // big-endian chunk length
  assert.equal((envelopes[2][2] << 8) | envelopes[2][3], 88);
  assert.deepEqual(reassemble(envelopes), blob);
});

test("splitBlob rejects payloads that need more than 255 chunks", () => {
  const tooBig = new Uint8Array(MAX_CHUNKS * DATA_PER_CHUNK + 1);
  assert.throws(() => splitBlob(tooBig), (error) => error.code === ErrorCodes.TOO_MANY_CHUNKS);
  const justFits = new Uint8Array(MAX_CHUNKS * DATA_PER_CHUNK);
  assert.equal(splitBlob(justFits).length, MAX_CHUNKS);
});

test("parseEnvelope validates every header invariant", () => {
  assert.throws(() => parseEnvelope(new Uint8Array(3)), (e) => e.code === ErrorCodes.ENVELOPE_TOO_SHORT);
  assert.throws(() => parseEnvelope(envelopeOf(0, 1, new Uint8Array(10)).subarray(0, 12)), (e) => e.code === ErrorCodes.ENVELOPE_BAD_LENGTH);
  assert.throws(() => parseEnvelope(envelopeOf(0, 1, new Uint8Array(257))), (e) => e.code === ErrorCodes.ENVELOPE_CHUNK_TOO_LONG);
  assert.throws(() => parseEnvelope(envelopeOf(0, 0, new Uint8Array(1))), (e) => e.code === ErrorCodes.ENVELOPE_ZERO_TOTAL);
  assert.throws(() => parseEnvelope(envelopeOf(2, 2, new Uint8Array(1))), (e) => e.code === ErrorCodes.ENVELOPE_INDEX_RANGE);
  const parsed = parseEnvelope(Uint8Array.of(1, 3, 0, 2, 0xaa, 0xbb));
  assert.deepEqual(Array.from(parsed.chunk), [0xaa, 0xbb]);
  assert.equal(parsed.index, 1);
  assert.equal(parsed.total, 3);
});

test("reassemble is order-independent", () => {
  const blob = sampleBlob(1000, 2);
  const envelopes = splitBlob(blob);
  for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [2, 0, 3, 1], [1, 1, 3, 0, 2, 2]]) {
    assert.deepEqual(reassemble(order.map((i) => envelopes[i])), blob);
  }
});

test("reassemble rejects missing, empty, inconsistent, conflicting and out-of-range sets", () => {
  const blob = sampleBlob(700, 3);
  const envelopes = splitBlob(blob);
  assert.throws(() => reassemble([]), (e) => e.code === ErrorCodes.ENVELOPE_EMPTY);
  assert.throws(() => reassemble([envelopes[0], envelopes[2]]), (e) => e.code === ErrorCodes.ENVELOPE_MISSING && e.details.missing.join() === "1");

  // Sample the second page with the same length so its total also matches:
  // only the chunk-0 payload differs, which must be caught as a conflict.
  const otherPage = splitBlob(sampleBlob(700, 9));
  assert.equal(otherPage[0][1], envelopes[0][1], "both pages declare the same total");
  assert.throws(
    () => reassemble([envelopes[0], otherPage[0], envelopes[1], envelopes[2]]),
    (e) => e.code === ErrorCodes.ENVELOPE_CONFLICT && e.details.index === 0,
  );

  const inconsistent = envelopes.map((e) => e.slice());
  inconsistent[1][1] = 4; // total says 4 while others say 3
  assert.throws(() => reassemble(inconsistent), (e) => e.code === ErrorCodes.ENVELOPE_INCONSISTENT_TOTAL);

  const range = envelopes.map((e) => e.slice());
  range[2][0] = 7;
  assert.throws(() => reassemble(range), (e) => e.code === ErrorCodes.ENVELOPE_INDEX_RANGE);
});

test("ChunkCollector accumulates chunks across frames in any order", () => {
  const blob = sampleBlob(700, 4);
  const envelopes = splitBlob(blob);
  const collector = new ChunkCollector();

  let r = collector.add(envelopes[2]);
  assert.equal(r.status, "collecting");
  assert.deepEqual([r.have, r.total, r.added], [1, 3, true]);
  assert.deepEqual(collector.missing(), [0, 1]);

  // identical duplicate is a no-op
  r = collector.add(envelopes[2]);
  assert.deepEqual([r.status, r.have, r.added, r.restarted], ["collecting", 1, false, false]);

  r = collector.add(envelopes[0]);
  assert.deepEqual([r.have, r.added], [2, true]);
  assert.throws(() => collector.blob(), (e) => e.code === ErrorCodes.ENVELOPE_MISSING);

  r = collector.add(envelopes[1]);
  assert.equal(r.status, "complete");
  assert.deepEqual(collector.indices(), [0, 1, 2]);
  assert.deepEqual(collector.blob(), blob);
});

test("ChunkCollector restarts when another page starts arriving", () => {
  const pageA = splitBlob(sampleBlob(700, 5)); // 3 chunks
  const pageB = splitBlob(sampleBlob(700, 6)); // 3 chunks
  const single = splitBlob(sampleBlob(100, 7)); // 1 chunk

  // Conflicting chunk for a held index = new page: restart from the new chunk.
  let collector = new ChunkCollector();
  collector.add(pageA[0]);
  collector.add(pageA[1]);
  let r = collector.add(pageB[1]);
  assert.deepEqual([r.status, r.have, r.total, r.restarted, r.added], ["collecting", 1, 3, true, true]);
  collector.add(pageB[0]);
  r = collector.add(pageB[2]);
  assert.equal(r.status, "complete");
  assert.deepEqual(collector.blob(), reassemble(pageB));

  // A different chunk total = a different page: restart silently.
  collector = new ChunkCollector();
  collector.add(pageA[0]);
  collector.add(pageA[1]);
  r = collector.add(single[0]);
  assert.deepEqual([r.status, r.have, r.total, r.restarted], ["complete", 1, 1, true]);
  assert.deepEqual(collector.blob(), reassemble(single));

  assert.ok(collector.resets >= 1);
});

test("ChunkCollector rejects malformed envelopes without corrupting its state", () => {
  const page = splitBlob(sampleBlob(400, 8));
  const collector = new ChunkCollector();
  collector.add(page[0]);
  assert.throws(() => collector.add(Uint8Array.of(0, 2, 0, 255, 1, 2, 3)), (e) => e.code === ErrorCodes.ENVELOPE_BAD_LENGTH);
  assert.equal(collector.have, 1);
  assert.equal(collector.total, 2);
  assert.equal(collector.add(page[1]).status, "complete");
});
