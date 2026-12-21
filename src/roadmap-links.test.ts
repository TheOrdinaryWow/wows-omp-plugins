import { expect, test } from "bun:test";

import { parseRoadmapLink } from "../plugins/roadmap/src/links.ts";

test.each([
  ["roadmap:stage/S01", { kind: "stage" as const, id: "S01" }],
  ["roadmap:round/R120", { kind: "round" as const, id: "R120" }],
  ["roadmap:todo/T0001", { kind: "todo" as const, id: "T0001" }],
])("opens the canonical destination %s", (url, expected) => {
  expect(parseRoadmapLink(url)).toEqual(expected);
});

test.each([
  "Roadmap:stage/S01",
  "roadmap://stage/S01",
  "roadmap:stage/s01",
  "roadmap:stage/S1",
  "roadmap:stage/S00",
  "roadmap:stage/S01/",
  "roadmap:stage/S01?write=true",
  "roadmap:stage/S01#confirm",
  "roadmap:stage/S01\n",
  "roadmap:stage/%53%30%31",
  "roadmap:stage/../S01",
  "roadmap:stage/R1",
  "roadmap:round/R01",
  "roadmap:todo/T000",
  "roadmap:confirm/123456abcdef",
])("refuses malformed or non-navigation URL %j", (url) => {
  expect(parseRoadmapLink(url)).toBeUndefined();
});
