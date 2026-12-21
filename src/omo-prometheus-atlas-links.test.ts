import { expect, test } from "bun:test";

import { parseAtlasLink } from "../plugins/omo-prometheus/src/atlas-links.ts";

const planId = "checkout--00000000-0000-0000-0000-000000000001";

test("Atlas inspection links accept only stable plan IDs and actual row-shaped locators", () => {
  expect(parseAtlasLink(`atlas:${planId}`)).toEqual({ planId });
  for (const rowId of ["T2", "D1", "X9", "F4", "P1"]) expect(parseAtlasLink(`atlas:${planId}/${rowId}`)).toEqual({ planId, rowId });
  for (const url of [
    `atlas://${planId}/plan.md`,
    `atlas:${planId}/`,
    `atlas:${planId}/T1/extra`,
    `atlas:${planId}/%54%31`,
    `atlas:${planId}/../T1`,
    `atlas:${planId}/T1?write=true`,
    `atlas:${planId}/T1#evidence`,
    `atlas:${planId}/F5`,
    `atlas:${planId}\n`,
    "atlas:checkout",
  ])
    expect(parseAtlasLink(url)).toBeUndefined();
});
