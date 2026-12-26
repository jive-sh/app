import { describe, expect, test } from "bun:test";
import { Result, Schema } from "effect";
import { decodeRead, LiveRead } from "./liveRead";

const readCount = Schema.decodeUnknownResult(Schema.Struct({ count: Schema.Number }));

describe("a read whose data is decoded", () => {
  test("keeps how fresh it is", () => {
    expect(decodeRead(LiveRead.Live({ data: { count: 1, more: true } }), readCount)).toEqual(LiveRead.Live({ data: { count: 1 } }));
    expect(decodeRead(LiveRead.Saved({ data: { count: 1 } }), readCount)).toEqual(LiveRead.Saved({ data: { count: 1 } }));
  });

  test("is loading or failed as it was, and decodes nothing", () => {
    const decode = () => Result.fail(new Error("Nothing to decode"));
    const failed = LiveRead.Failed({ error: new Error("Network request failed") });
    expect(decodeRead(LiveRead.Loading(), decode)).toEqual(LiveRead.Loading());
    expect(decodeRead(failed, decode)).toBe(failed);
  });

  test("fails for an answer this version can't read", () => {
    expect(decodeRead(LiveRead.Live({ data: { count: "one" } }), readCount)._tag).toBe("Failed");
  });
});
