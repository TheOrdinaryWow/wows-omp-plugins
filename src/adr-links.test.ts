import { expect, test } from "bun:test";

import { parseAdrLink } from "../plugins/adr/src/links.ts";

test("ADR links accept only canonical nonzero ADR ids", () => {
  expect(parseAdrLink("adr:ADR-0001")).toBe("ADR-0001");
  expect(parseAdrLink("adr:ADR-10000")).toBe("ADR-10000");
  for (const url of [
    "adr:ADR-0000",
    "ADR-0001",
    "adr:ADR-1",
    "adr:adr-0001",
    "adr://ADR-0001",
    "adr:ADR-0001?x",
    "adr:ADR-0001#x",
    "adr:ADR-0001\n",
    "adr:ADR-0001/..",
    "adr:ADR-0001%20",
  ]) {
    expect(parseAdrLink(url)).toBeUndefined();
  }
});
