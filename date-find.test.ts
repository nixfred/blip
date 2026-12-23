import { describe, expect, test } from "bun:test";
import { dayComesFirst, findWhens } from "./date-find";
import { clockText, eventHref, eventLinks, eventTitle, eventWhen, firstAhead, parseClock, shiftDay, whenFrom } from "./event-links";
import { linkify } from "./thread";

const MONDAY = "2026-12-21T16:10:00Z";
const found = (text: string, ts = MONDAY, dayFirst = false) =>
  findWhens(text, ts, dayFirst).map((s) => [text.slice(s.start, s.end), eventHref(s.when).replace("blip-event:", "")]);

describe("days and times in a message", () => {
  test("each says when it is, from when it was sent", () => {
    const cases: [string, string, string][] = [
      ["dinner tomorrow at 7?", "tomorrow at 7", "20261222T1900"],
      ["Fri 3pm", "Fri 3pm", "20261225T1500"],
      ["between 5 and 6pm Thursday", "between 5 and 6pm Thursday", "20261224T1700-20261224T1800"],
      ["Dec 30th, 2026 at noon", "Dec 30th, 2026 at noon", "20261230T1200"],
      ["11-1pm on Jan 4", "11-1pm on Jan 4", "20270104T1100-20270104T1300"],
      ["9-5 Friday", "9-5 Friday", "20261225T0900-20261225T1700"],
      ["10pm-2am tonight", "10pm-2am tonight", "20261221T2200-20261222T0200"],
      ["2026-12-30 17:00", "2026-12-30 17:00", "20261230T1700"],
      ["12/30/26, 5:15 p.m.", "12/30/26, 5:15 p.m.", "20261230T1715"],
      ["Saturday 8:00 - 9:30 AM", "Saturday 8:00 - 9:30 AM", "20261226T0800-20261226T0930"],
      ["Tomorrow morning", "Tomorrow morning", "20261222"],
      ["see you Friday", "Friday", "20261225"],
      ["next Friday", "next Friday", "20270101"],
      ["it was on 11/20", "11/20", "20261120"],
      ["30 Dec", "30 Dec", "20261230"],
      ["meet at 5", "at 5", "20261221T1700"],
    ];
    for (const [text, words, when] of cases) expect([text, found(text)]).toEqual([text, [[words, when]]]);
  });

  test("a day and a time that stand apart are one event", () => {
    const both = "20261230T1700-20261230T1750";
    expect(found("Any concerns with adding a practice on Wednesday 12/30 - at the rink from 5-5:50?")).toEqual([["Wednesday 12/30", both], ["from 5-5:50", both]]);
    // with two days, each keeps to itself and a time goes with the day before it
    expect(found("Friday is out. Tuesday works, doors open 5:30pm")).toEqual([["Friday", "20261225"], ["Tuesday", "20261222"], ["5:30pm", "20261222T1730"]]);
  });

  test("numbers and words that are neither stay as they are", () => {
    for (const text of ["open 24/7", "3/4 cup of 1/2", "call 555-1234", "John 3:16", "look at 5 houses", "from 5 to 10 people",
      "may 5 people come?", "May 5 of us come?", "last Friday was fun", "$5:30", "v1.2.30", "the score was 3-2", "at 10.5", "Monday's game",
      "10 min", "Between 2 and 3 of us", "room 12", "2-3 days", "he sat at 5 tables", "the sun is out", "tonight was fun", "every Tuesday",
      "2/30 is on no calendar", "on 2/30", "at 25:10", "13pm", ""]) expect([text, found(text)]).toEqual([text, []]);
    expect(found("we won 5-4 Friday")).toEqual([["Friday", "20261225"]]);
  });

  test("the year nobody wrote is the near one, and the locale says which number is the day", () => {
    expect(found("on 12/30", "2027-01-02T12:00:00Z")).toEqual([["12/30", "20261230"]]);
    expect(found("on 5/1", MONDAY, true)).toEqual([["5/1", "20270105"]]);
    expect([dayComesFirst({ LANG: "en_US.UTF-8" }), dayComesFirst({ LANG: "C" }), dayComesFirst({ LANG: "en_US.UTF-8", LC_TIME: "en_GB.UTF-8" })]).toEqual([false, false, true]);
  });

  test("a long message costs little", () => {
    const began = performance.now();
    findWhens("at 5 or 12/30 maybe Dec ".repeat(800), MONDAY);
    expect(performance.now() - began).toBeLessThan(500);
  });
});

describe("the link and the event", () => {
  test("the bubble's markup: escaped, beside other links, and only when the time is known", () => {
    expect(linkify("<b> Friday & https://example.com/12/30", MONDAY)).toBe(
      '&lt;b&gt; <a href="blip-event:20261225">Friday</a> &amp; <a href="https://example.com/12/30">https://example.com/12/30</a>');
    expect(linkify("see you Friday")).toBe("");
    expect(eventLinks(linkify("Friday at 5, or Friday at 5", MONDAY))).toEqual(["blip-event:20261225T1700"]);
  });

  test("only a link this file makes is read back", () => {
    expect(eventWhen("blip-event:20261230T1700-20261230T1750")).toEqual({ day: "20261230", start: "1700", endDay: "20261230", end: "1750" });
    for (const bad of ["blip-event:20260230", "blip-event:20261230T2500", "blip-event:20261230T1700-20261230T1600", "blip-event:20261230 x", "BLIP-EVENT:20261230", "", null])
      expect(eventWhen(bad)).toBeNull();
  });

  test("a first title", () => {
    const title = (text: string) => eventTitle(linkify(text, MONDAY), "Ava Brooks");
    expect(title("Any concerns with adding a practice for Sam's team on Wednesday 12/30 from 5-5:50?")).toBe("Practice for Sam's team");
    expect(title("Want to grab dinner tomorrow at 7?")).toBe("Grab dinner");
    expect(title("Yes! Let's do lunch Tuesday at noon")).toBe("Lunch");
    expect(title("Friday: team photos & cake")).toBe("Team photos & cake");
    expect(title("tomorrow at 7")).toBe("Event with Ava Brooks");
    expect(eventTitle(linkify("at 5?", MONDAY), "")).toBe("");
  });

  test("with none clicked, the first that is not over", () => {
    const links = ["blip-event:20261221", "blip-event:20261222T1700", "blip-event:20261230T1700-20261230T1750"];
    const at = (now: string) => firstAhead(links, new Date(now).getTime());
    expect(["2026-12-20T09:00:00", "2026-12-21T23:59:00", "2026-12-22T00:00:00", "2026-12-22T17:59:00", "2026-12-22T18:00:00", "2026-12-30T17:50:00"].map(at)).toEqual([0, 0, 1, 1, 2, 0]);
    expect(firstAhead(["blip-event:20261226", "blip-event:20261226T1730"], 0)).toBe(1);
  });

  test("what is typed in the card", () => {
    expect(["5", "5:30p", "17:30", "9 am", "12 AM", "0530", "530 pm"].map(parseClock)).toEqual(["1700", "1730", "1730", "0900", "0000", "0530", "1730"]);
    expect(["", "soon", "25", "13 pm", "5:75"].map(parseClock)).toEqual(["", "", "", "", ""]);
    expect([clockText("1705", true), clockText("0005", true), clockText("1705", false), clockText("", true)]).toEqual(["5:05 PM", "12:05 AM", "17:05", ""]);
    expect(shiftDay("20261231", 1)).toBe("20270101");
    expect(whenFrom("20261230", "2330", "")).toEqual({ day: "20261230", start: "2330", endDay: "20261231", end: "0030" });
    expect(whenFrom("20261230", "", "")).toEqual({ day: "20261230", start: "", endDay: "", end: "" });
  });
});
