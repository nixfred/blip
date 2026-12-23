import { describe, expect, test } from "bun:test";
import { linkify } from "./thread";
import { findTracking, isTrackLink, trackHref, trackLabel, trackLinks, trackPage } from "./track-links";

const found = (text: string) => findTracking(text).map((f) => f.name + " " + f.number);

describe("parcel numbers in a message", () => {
  test("each carrier's own, by its check digit alone", () => {
    expect(found("It shipped! 1Z5R89390357567127")).toEqual(["UPS 1Z5R89390357567127"]);
    expect(found("1Z879E930346834440.")).toEqual(["UPS 1Z879E930346834440"]);
    expect(found("1z999aa10123456784 (UPS)")).toEqual(["UPS 1Z999AA10123456784"]);
    expect(found("9101026837331000039521")).toEqual(["USPS 9101026837331000039521"]);
    expect(found("9611020987654312345672")).toEqual(["FedEx 9611020987654312345672"]);
    expect(found("RB123456785US")).toEqual(["USPS RB123456785US"]);
    expect(found("TBA010000000000 is out for delivery")).toEqual(["Amazon TBA010000000000"]);
  });
  test("a number that could be anything needs its carrier named", () => {
    expect(found("FedEx 986578788855")).toEqual(["FedEx 986578788855"]);
    expect(found("Tracking number: 477179081230")).toEqual(["FedEx 477179081230"]);
    expect(found("fedex ground 0414 4176 0228 964")).toEqual(["FedEx 041441760228964"]);
    expect(found("DHL waybill 3318810025")).toEqual(["DHL 3318810025"]);
    expect(found("certified mail 0307 1790 0005 2348 3741")).toEqual(["USPS 03071790000523483741"]);
    for (const alone of ["986578788855", "0414 4176 0228 964", "3318810025", "0307 1790 0005 2348 3741", "order 986578788855"])
      expect(found(alone)).toEqual([]);
  });
  test("written in groups, and as the bar code reads", () => {
    expect(found("9101 0268 3733 1000 0395 21")).toEqual(["USPS 9101026837331000039521"]);
    expect(found("1Z 5R8 939 03 5756 7127")).toEqual(["UPS 1Z5R89390357567127"]);
    const text = "420 22153 9101026837331000039521";
    const [f] = findTracking(text);
    expect(text.slice(f!.start, f!.end)).toBe("9101026837331000039521");
  });
  test("one wrong digit is no parcel", () => {
    for (const n of ["1Z5R89390357567128", "9101026837331000039522", "RB123456784US", "FedEx 986578788856", "DHL 3318810026"])
      expect(found(n)).toEqual([]);
  });
  test("phones, cards, prices, dates and links are left alone", () => {
    for (const t of ["call dhl at +1 555 010 0001", "track me at 555-010-0001", "card 4111 1111 1111 1111 for fedex", "fedex $986578788855",
      "fedex 986578788855.50", "tracking 12/30/2026 at 5", "x1Z5R89390357567127", "1Z5R893903575671270"])
      expect(found(t)).toEqual([]);
  });
  test("two in one message, in order", () => {
    expect(found("1Z5R89390357567127 and FedEx 986578788855")).toEqual(["UPS 1Z5R89390357567127", "FedEx 986578788855"]);
  });
  test("a long run of digits is quick to look through", () => {
    const start = performance.now();
    findTracking("1 ".repeat(20000) + "tracking");
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("the link", () => {
  test("only one this file makes is read back", () => {
    const href = trackHref({ carrier: "ups", number: "1Z5R89390357567127" });
    expect(href).toBe("blip-track:ups:1Z5R89390357567127");
    expect(trackPage(href)).toBe("https://www.ups.com/track?tracknum=1Z5R89390357567127");
    expect(trackLabel(href)).toBe("UPS  …567127");
    for (const bad of ["", null, "blip-track:ups:1Z&x=1", "blip-track:evil:1Z5R89390357567127", "https://x.com", href + "\n"]) {
      expect(isTrackLink(bad)).toBe(false);
      expect(trackPage(bad)).toBe("");
    }
  });
  test("a bubble's markup carries it, the words as they were written", () => {
    const html = linkify("Shipped: 1Z 5R8 939 03 5756 7127 <b>", "2026-12-23T12:00:00Z");
    expect(html).toBe('Shipped: <a href="blip-track:ups:1Z5R89390357567127">1Z 5R8 939 03 5756 7127</a> &lt;b&gt;');
    expect(trackLinks(html)).toEqual(["blip-track:ups:1Z5R89390357567127"]);
  });
  test("a page's own address keeps its number", () => {
    expect(trackLinks(linkify("https://www.ups.com/track?tracknum=1Z5R89390357567127"))).toEqual([]);
  });
});
