import assert from "node:assert/strict";
import test from "node:test";
import { applyKeyTransform, matchPrefixRule } from "@harrhy/orbit/bucket-audit";
import { isActiveAssetType } from "@harrhy/orbit/http";
import { invertKeyTransform } from "@harrhy/orbit/storage";
import { BUCKET_PREFIX_SPECS } from "../src/bucket-layout.gen.ts";
import { STORAGE_DRT_VECTORS } from "../src/drt-vectors.gen.ts";

test("Lean Storage DRT: 100% agreement between OrbitFormal and @harrhy/orbit runtime", () => {
  assert.ok(
    STORAGE_DRT_VECTORS.matchPrefixCases.length > 0,
    "expected Lean-generated matchPrefixCases",
  );
  for (const c of STORAGE_DRT_VECTORS.matchPrefixCases) {
    const actual = matchPrefixRule(BUCKET_PREFIX_SPECS, c.bucketName, c.key)?.id ?? null;
    assert.equal(
      actual,
      c.expectedRuleId,
      `matchPrefixRule(${c.bucketName}, ${c.key}) drifted from Lean`,
    );
  }

  assert.ok(
    STORAGE_DRT_VECTORS.transformCases.length > 0,
    "expected Lean-generated transformCases",
  );
  for (const c of STORAGE_DRT_VECTORS.transformCases) {
    const actualApplied = applyKeyTransform(c.raw, c.transform);
    assert.equal(
      actualApplied,
      c.expectedApplied,
      `applyKeyTransform(${c.label}) drifted from Lean`,
    );
    const actualInverted = invertKeyTransform(actualApplied, c.transform);
    assert.equal(
      actualInverted,
      c.expectedInverted,
      `invertKeyTransform(${c.label}) drifted from Lean`,
    );
  }

  assert.ok(
    STORAGE_DRT_VECTORS.activeAssetCases.length > 0,
    "expected Lean-generated activeAssetCases",
  );
  for (const c of STORAGE_DRT_VECTORS.activeAssetCases) {
    const actual = isActiveAssetType({
      filename: c.filename,
      contentType: c.contentType ?? undefined,
    });
    assert.equal(
      actual,
      c.expectedActive,
      `isActiveAssetType(${c.filename}, ${c.contentType}) drifted from Lean`,
    );
  }
});
