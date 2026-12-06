import { describe, expect, it } from "vitest";
import { tidyReading } from "./read.ts";

describe("tidyReading", () => {
  it("keeps the first line, once, and drops a reading stuck in a loop", () => {
    expect(tidyReading("1. change doctor -> NEXT year")).toBe("1. change doctor -> NEXT year");
    expect(tidyReading("② sign up for sign up for sign up for sign up")).toBe("② sign up for");
    expect(tidyReading("expense -vending -vending")).toBe("expense -vending");
    expect(tidyReading("- switch\n- schedule\n- appointment")).toBe("- switch");
    expect(tidyReading("dakdakdakdakdakdakdakdak")).toBe("");
    expect(tidyReading("daunakayakayakayakayakayakayakay")).toBe("");
    expect(tidyReading("New\u202e signs w/katie\u0000")).toBe("New signs w/katie");
    expect(tidyReading("x ".repeat(200)).length).toBeLessThanOrEqual(160);
  });
});
