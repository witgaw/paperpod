import { describe, expect, it } from "vitest";
import { type FusionInput, fuseTouch } from "./fusion";

const t0 = 1000;
const contact = (t: number, zoneId = "t1", trackId = 1) => ({ t, contacts: [{ zoneId, trackId }] });
const empty = (t: number) => ({ t, contacts: [] });
const input = (over: Partial<FusionInput>): FusionInput => ({
  t0,
  timeoutMs: 3000,
  frames: [],
  touches: [],
  onsets: [],
  ...over,
});

describe("fuseTouch", () => {
  it("nothing happened: null", () => {
    expect(fuseTouch(input({}))).toBeNull();
  });

  it("audio times, vision places", () => {
    const r = fuseTouch(
      input({
        frames: [empty(1300), contact(1340, "t3")],
        touches: [{ t: 1340, zoneId: "t3", trackId: 1 }],
        onsets: [1321.5],
      }),
    );
    expect(r).toEqual({ t: 1321.5, zoneId: "t3", trackId: 1, source: "audio" });
  });

  it("an onset with no hand in a zone is ignored (a door slam)", () => {
    expect(fuseTouch(input({ frames: [empty(1300), empty(1333)], onsets: [1310] }))).toBeNull();
  });

  it.each([
    ["at -100 ms", -100, true],
    ["at -101 ms", -101, false],
    ["at +250 ms", 250, true],
    ["at +251 ms", 251, false],
  ])("a frame %s from the onset %s", (_label, offset, matches) => {
    const r = fuseTouch(input({ frames: [contact(1500 + offset)], onsets: [1500] }));
    expect(r !== null).toBe(matches);
  });

  it("picks the frame nearest the onset when the hand passes over several zones", () => {
    const r = fuseTouch(
      input({
        frames: [contact(1420, "t1"), contact(1460, "t2"), contact(1600, "t2")],
        onsets: [1450],
      }),
    );
    expect(r?.zoneId).toBe("t2");
  });

  it("on an exact tie the earlier frame wins", () => {
    const r = fuseTouch(
      input({ frames: [contact(1440, "t1"), contact(1460, "t2")], onsets: [1450] }),
    );
    expect(r?.zoneId).toBe("t1");
  });

  it("vision-only when the touch was silent", () => {
    const r = fuseTouch(
      input({ frames: [contact(1400)], touches: [{ t: 1400, zoneId: "t1", trackId: 1 }] }),
    );
    expect(r).toEqual({ t: 1400, zoneId: "t1", trackId: 1, source: "vision" });
  });

  it("an onset accounting for the vision touch replaces it, even if later", () => {
    const r = fuseTouch(
      input({
        frames: [contact(1400), contact(1433)],
        touches: [{ t: 1400, zoneId: "t1", trackId: 1 }],
        onsets: [1420],
      }),
    );
    expect(r?.source).toBe("audio");
    expect(r?.t).toBe(1420);
  });

  it("a silent touch before a loud touch elsewhere: the first touch wins", () => {
    const r = fuseTouch(
      input({
        frames: [contact(1400, "t1"), contact(1433, "t1"), contact(1800, "t2", 2)],
        touches: [
          { t: 1400, zoneId: "t1", trackId: 1 },
          { t: 1800, zoneId: "t2", trackId: 2 },
        ],
        onsets: [1790],
      }),
    );
    expect(r).toMatchObject({ zoneId: "t1", source: "vision", t: 1400 });
  });

  it("an onset in a different zone does not cover a vision touch", () => {
    const r = fuseTouch(
      input({
        frames: [contact(1500, "t2", 2)],
        touches: [{ t: 1480, zoneId: "t1", trackId: 1 }],
        onsets: [1505],
      }),
    );
    expect(r).toMatchObject({ zoneId: "t1", source: "vision" });
  });

  it("ignores onsets and touches before t0 or after the timeout", () => {
    const r = fuseTouch(
      input({
        frames: [contact(990), contact(4010)],
        touches: [
          { t: 990, zoneId: "t1", trackId: 1 },
          { t: 4010, zoneId: "t1", trackId: 1 },
        ],
        onsets: [995, 4005],
      }),
    );
    expect(r).toBeNull();
  });

  it("includes the window edges t0 and t0 + timeout", () => {
    expect(fuseTouch(input({ frames: [contact(t0)], onsets: [t0] }))?.t).toBe(t0);
    expect(fuseTouch(input({ frames: [contact(4000)], onsets: [4000] }))?.t).toBe(4000);
  });

  it("keeps an anticipation onset so the caller can reject it", () => {
    const r = fuseTouch(input({ frames: [contact(1060)], onsets: [1050] }));
    expect(r).toMatchObject({ t: 1050, source: "audio" });
  });

  it("does not depend on onset order", () => {
    const frames = [contact(1500, "t2"), contact(2500, "t1")];
    const a = fuseTouch(input({ frames, onsets: [2500, 1500] }));
    expect(a).toMatchObject({ t: 1500, zoneId: "t2" });
  });
});
